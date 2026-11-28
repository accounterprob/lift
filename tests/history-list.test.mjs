import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountHistoryList } from '../src/history-list.js';

function fixture() {
  let current = true;
  const handlers = new Map();
  const list = { html: '', insertAdjacentHTML(_, html) { this.html += html; }, contains: () => true,
    addEventListener: (type, fn) => handlers.set(type, fn), removeEventListener: (type) => handlers.delete(type) };
  const more = { hidden: false, addEventListener(_, fn) { this.click = fn; }, removeEventListener() {} };
  const selected = [];
  const workouts = Array.from({ length: 105 }, (_, i) => ({ id: String(105 - i) }));
  const dispose = mountHistoryList({ list, more, workouts, renderRow: (w) => `<row>${w.id}</row>`,
    onSelect: (id) => selected.push(id), root: {}, isCurrent: () => current });
  return { list, more, selected, handlers, dispose, retire: () => { current = false; }, count: () => (list.html.match(/<row>/g) || []).length };
}

test('history fallback appends 40 newest rows per click and delegates selection for later batches', () => {
  const f = fixture();
  assert.equal(f.count(), 40);
  assert.ok(f.list.html.startsWith('<row>105</row>'));
  f.more.click();
  assert.equal(f.count(), 80);
  f.handlers.get('click')({ target: { closest: () => ({ dataset: { workoutId: '30' } }) } });
  assert.deepEqual(f.selected, ['30']);
  assert.equal(f.handlers.size, 1);
  f.more.click();
  assert.equal(f.count(), 105);
  assert.equal(f.more.hidden, true);
  f.dispose();
  f.more.click();
  assert.equal(f.count(), 105);
  assert.equal(f.handlers.size, 0);
});

test('history observer appends near the bottom and disconnects on navigation', () => {
  let callback, disconnected = 0, options;
  globalThis.IntersectionObserver = class {
    constructor(fn, opts) { callback = fn; options = opts; }
    observe() {}
    disconnect() { disconnected++; }
  };
  try {
    const f = fixture();
    assert.equal(options.rootMargin, '240px');
    callback([{ isIntersecting: false }]);
    assert.equal(f.count(), 40);
    callback([{ isIntersecting: true }]);
    assert.equal(f.count(), 80);
    f.retire();
    callback([{ isIntersecting: true }]);
    assert.equal(f.count(), 80);
    f.dispose();
    assert.equal(disconnected, 1);
  } finally { delete globalThis.IntersectionObserver; }
});

// Execute the actual page navigation callbacks, including their async reads.
test('history detail Back reloads the snapshot and returns to a working paged list', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const { createViewContext } = await import('../src/view-context.js');
  const source = readFileSync(new URL('../src/views/progress.js', import.meta.url), 'utf8');
  const history = source.slice(source.indexOf('function renderHistoryList('), source.indexOf('function renderHistoryRow('));
  const detail = source.slice(source.indexOf('async function renderWorkoutDetail('), source.indexOf('/**\n * Opens a finished workout'));
  const refresh = source.slice(source.indexOf('async function refreshProgress('), source.indexOf('async function loadSnapshot('));
  let back, title, snapshotReads = 0;
  const list = { html: '', insertAdjacentHTML(_, s) { this.html += s; }, contains: () => true,
    addEventListener(_, fn) { this.click = fn; }, removeEventListener() {} };
  const more = { addEventListener(_, fn) { this.click = fn; }, removeEventListener() {} };
  const container = { querySelector: (s) => s === '.history-list' ? list : more, querySelectorAll: () => [],
    set innerHTML(value) { this.html = value; list.html = ''; } };
  const parent = createViewContext({ container, setTitle: (v) => { title = v; }, setBack: (v) => { back = v; }, setAction() {}, refresh() {} });
  const snapshot = { workouts: Array.from({ length: 85 }, (_, i) => ({ id: String(85 - i) })), setsByWorkout: new Map(), exMap: new Map() };
  const render = runInNewContext(`${refresh}\n${history}\n${detail}\nrenderHistoryList`, {
    snapshot, loadSnapshot: async () => { snapshotReads++; return snapshot; },
    watchHistory() {}, mountHistoryList, renderHistoryRow: (w) => `<row>${w.id}</row>`, renderOverview() {}, trashIcon: () => '',
    buildWorkoutDetail: async (id) => ({ workout: { name: `Workout ${id}` }, html: 'detail', sets: [] }),
    wireExerciseLinks() {}, wireSetEditors() {},
  });
  render(parent);
  more.click();
  assert.equal((list.html.match(/<row>/g) || []).length, 80);
  list.click({ target: { closest: () => ({ dataset: { workoutId: '30' } }) } });
  await new Promise(setImmediate);
  assert.equal(title, 'Workout 30');
  await back();
  assert.equal(title, 'Workout History');
  assert.equal(snapshotReads, 1);
  assert.equal((list.html.match(/<row>/g) || []).length, 40);
  more.click();
  assert.equal((list.html.match(/<row>/g) || []).length, 80);
  parent.dispose();
});
