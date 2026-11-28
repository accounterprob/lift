import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSaveTracker } from '../src/save-status.js';
const tick = () => new Promise(setImmediate);
function setup(write, remove) {
  const timers = new Map();
  let id = 0;
  const tracker = createSaveTracker({ write, remove, report() {},
    schedule(fn, delay) { timers.set(++id, { fn, delay }); return id; },
    cancel(id) { timers.delete(id); },
  });
  return { tracker, timers };
}

test('normal saves remain silent and pending until commit; flush waits', async () => {
  let commit;
  const { tracker } = setup(() => new Promise((r) => { commit = r; }));
  const states = [];
  tracker.subscribe((s) => states.push(s));
  const save = tracker.put('sets', { id: 's', weight: 10 });
  assert.deepEqual(tracker.status(), { pending: true, failed: false });
  let done = false;
  const flush = tracker.flush().then((ok) => { done = ok; });
  await tick();
  assert.equal(done, false);
  commit();
  assert.equal(await save, true);
  await flush;
  assert.equal(done, true);
  assert.ok(states.every((s) => !s.failed));
});

test('failures retain latest snapshot per store and id; next save retries and clears status', async () => {
  let fail = true;
  const saved = new Map();
  const { tracker, timers } = setup(async (store, row) => {
    if (fail) throw Error('offline');
    saved.set(`${store}:${row.id}`, row);
  });
  const row = { id: 's', weight: 10 };
  assert.equal(await tracker.put('sets', row), false);
  row.weight = 99;
  assert.equal(tracker.overlay('sets', [])[0].weight, 10);
  assert.equal(await tracker.flush(), false);
  assert.deepEqual(tracker.status(), { pending: true, failed: true });
  await tracker.put('sets', { id: 's', weight: 20 });
  assert.equal(tracker.overlay('sets', [])[0].weight, 20);
  fail = false;
  await tracker.put('workouts', { id: 's', name: 'Chest' });
  assert.equal(await tracker.flush(), true);
  assert.equal(saved.get('sets:s').weight, 20);
  assert.equal(saved.get('workouts:s').name, 'Chest');
  assert.deepEqual(tracker.status(), { pending: false, failed: false });
  assert.equal(timers.size, 0);
});

test('newer edit during an older failed write is committed last; flush includes it', async () => {
  const attempts = [];
  let reject;
  const { tracker } = setup(async (_, row) => {
    attempts.push(row.weight);
    if (attempts.length === 1) await new Promise((_, r) => { reject = r; });
  });
  const first = tracker.put('sets', { id: 's', weight: 10 });
  await tick();
  const flush = tracker.flush();
  tracker.put('sets', { id: 's', weight: 20 });
  tracker.put('sets', { id: 's', weight: 30 });
  reject(Error('lost connection'));
  await first;
  assert.equal(await flush, true);
  assert.deepEqual(attempts, [10, 30]);
});

test('short capped backoff retries failures without more input', async () => {
  let fail = true;
  const { tracker, timers } = setup(async () => { if (fail) throw Error('offline'); });
  await tracker.put('sets', { id: 's' });
  for (const delay of [1000, 2000, 4000, 8000, 10000, 10000]) {
    const [id, timer] = [...timers][0];
    assert.equal(timer.delay, delay);
    timers.delete(id);
    timer.fn();
    await tick();
  }
  fail = false;
  const [id, timer] = [...timers][0];
  timers.delete(id);
  timer.fn();
  await tick();
  assert.equal(tracker.status().pending, false);
});

test('delete supersedes a failed put and cannot resurrect a removed set', async () => {
  let fail = true;
  const saved = new Map();
  const { tracker } = setup(async (_, row) => {
    if (fail) throw Error('offline');
    saved.set(row.id, row);
  }, async (_, id) => { saved.delete(id); });
  await tracker.put('sets', { id: 's', weight: 10 });
  fail = false;
  await tracker.del('sets', 's');
  assert.equal(await tracker.flush(), true);
  assert.equal(saved.size, 0);
});
