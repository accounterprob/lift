import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rows, reset, faults } from './fake-idb.mjs';
import { openDB, put, del, get, getAll, getByIndex, finishWorkoutAndSets, deleteWorkoutAndSets } from '../src/db.js';
const tick = () => new Promise(setImmediate);

for (const operation of ['put', 'del']) {
  test(`${operation} waits for commit and rejects an abort after request success`, async () => {
    reset({ sets: [{ id: 's', weight: 10 }] });
    let settled = false;
    let requestSucceeded = false;
    faults.afterRequest = () => {
      requestSucceeded = true;
      queueMicrotask(() => assert.equal(settled, false));
    };
    faults.commit = new Error('late commit failure');
    const pending = operation === 'put' ? put('sets', { id: 's', weight: 20 }) : del('sets', 's');
    pending.then(() => { settled = true; }, () => { settled = true; });
    await assert.rejects(pending, /late commit failure/);
    faults.afterRequest = null;
    assert.equal(requestSucceeded, true);
    assert.equal(rows.sets.get('s').weight, 10);
    if (operation === 'put') await put('sets', { id: 's', weight: 20 });
    else await del('sets', 's');
    assert.equal(rows.sets.get('s')?.weight, operation === 'put' ? 20 : undefined);
  });
}

test('onclose and versionchange close and forget the cached connection; concurrent opens share one connection', async () => {
  for (const event of ['onclose', 'onversionchange']) {
    const old = await openDB();
    old[event]();
    assert.equal(old.closed, true);
    const before = faults.opens;
    const [one, two] = await Promise.all([openDB(), openDB()]);
    assert.notEqual(one, old);
    assert.equal(one, two);
    assert.equal(faults.opens, before + 1);
    old[event]();
    assert.equal(await openDB(), one);
  }
});

for (const name of ['InvalidStateError', 'UnknownError']) {
  test(`${name}: writes and reads reconnect once, and repeated failure rejects`, async () => {
    reset({ sets: [{ id: 's', workoutId: 'w' }] });
    for (const op of [() => put('sets', { id: 's', workoutId: 'w' }), () => get('sets', 's'), () => getAll('sets'), () => getByIndex('sets', 'workoutId', 'w'), () => del('sets', 's')]) {
      const before = faults.opens;
      faults.transaction = [name];
      await op();
      assert.equal(faults.opens, before + 1);
      faults.transaction = [name, name];
      const again = faults.opens;
      await assert.rejects(op(), { name });
      assert.equal(faults.opens, again + 1);
    }
  });
}

test('unrelated transaction errors are not retried', async () => {
  const before = faults.opens;
  faults.transaction = ['NotFoundError'];
  await assert.rejects(getAll('missing'), { name: 'NotFoundError' });
  assert.equal(faults.opens, before);
});

test('Finish and Discard are atomic on late failure and commit before success', async () => {
  const workout = { id: 'w', endedAt: null };
  const sets = [{ id: 's', workoutId: 'w' }, { id: 'unused', workoutId: 'w' }];
  for (const discard of [false, true]) {
    reset({ workouts: [workout], sets });
    const close = () => discard ? deleteWorkoutAndSets('w') : finishWorkoutAndSets({ ...workout, endedAt: 100 }, ['unused']);
    faults.commit = new Error('disk full');
    await assert.rejects(close(), /disk full/);
    assert.equal(rows.workouts.get('w').endedAt, null);
    assert.equal(rows.sets.size, 2);
    await close();
    assert.equal(rows.workouts.get('w')?.endedAt, discard ? undefined : 100);
    assert.equal(rows.sets.size, discard ? 0 : 1);
  }
  await tick();
});

test('a failed Finish leaves pause state and unused sets untouched; retry commits the finished copy', async () => {
  const { finishWorkout } = await import('../src/views/workout.js');
  const workout = { id: 'w', startedAt: 1000, endedAt: null, pausedAt: 2000, pausedMs: 100 };
  const sets = [{ id: 'unused', workoutId: 'w', weight: 0, reps: 0 }];
  reset({ workouts: [workout], sets });
  faults.commit = Error('disk full');
  await assert.rejects(finishWorkout(workout, sets), /disk full/);
  assert.equal(workout.endedAt, null);
  assert.equal(workout.pausedAt, 2000);
  assert.equal(rows.sets.size, 1);
  await finishWorkout(workout, sets);
  assert.ok(rows.workouts.get('w').endedAt > 2000);
  assert.equal(rows.workouts.get('w').pausedAt, null);
  assert.ok(rows.workouts.get('w').pausedMs > 100);
  assert.equal(rows.sets.size, 0);
});
