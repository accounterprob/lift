import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rows, reset } from './fake-idb.mjs';
import { ensureGyms, getPrefs } from '../src/prefs.js';
import { addExercisesToWorkout, addSet } from '../src/views/workout.js';
import { flushSaves } from '../src/save-status.js';
const prefs = { gyms: [{ id: 'a', name: 'Gym A' }, { id: 'b', name: 'Gym B' }] };

test('first need creates My gym once and persists it as user preferences', async () => {
  reset();
  const [first, simultaneous] = await Promise.all([ensureGyms(), ensureGyms()]);
  assert.deepEqual(simultaneous, first);
  assert.equal(first.gyms.length, 1);
  assert.equal(first.gyms[0].name, 'My gym');
  assert.deepEqual(await ensureGyms(), first);
  assert.deepEqual(await getPrefs(), first);
});

test('adding exercises and copying sets cap autofills before persisting, including warm-ups', async () => {
  const exercise = { id: 'press', name: 'Chest Press', equipment: 'Machine', maxWeight: { a: 170 } };
  const old = { id: 'old', startedAt: 1, endedAt: 10 };
  const workout = { id: 'today', startedAt: 100, endedAt: null, gym: 'a' };
  const originalSets = ['warmup', 'working'].map((setType, order) => ({ id: `old-${order}`, workoutId: old.id, exerciseId: exercise.id,
    weight: 200, reps: 10, completed: true, order, setType }));
  reset({ exercises: [exercise], workouts: [old, workout], sets: originalSets, appMeta: [{ key: 'prefs', value: prefs }] });
  await addExercisesToWorkout(workout, [], ['press']);
  await flushSaves();
  const added = [...rows.sets.values()].filter((s) => s.workoutId === workout.id);
  assert.equal(added.length, 2);
  assert.ok(added.every((s) => s.weight === 170 && s.autofill && !s.completed));
  assert.deepEqual(added.map((s) => s.setType), ['warmup', 'working']);
  await addSet(workout, [{ ...added[1], weight: 300 }], 'press');
  await flushSaves();
  assert.ok([...rows.sets.values()].filter((s) => s.workoutId === workout.id).every((s) => s.weight === 170));
  const elsewhere = { ...workout, id: 'elsewhere', gym: 'b' };
  reset({ exercises: [exercise], workouts: [old, elsewhere], sets: originalSets, appMeta: [{ key: 'prefs', value: prefs }] });
  await addExercisesToWorkout(elsewhere, [], ['press']);
  await flushSaves();
  assert.ok([...rows.sets.values()].filter((s) => s.workoutId === elsewhere.id).every((s) => s.weight === 200));
});
