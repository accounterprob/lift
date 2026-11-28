import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rows, reset } from './fake-idb.mjs';
import { isFilledSet, previousWorkoutSetsForExercise, buildPrevSlotMaps } from '../src/db.js';
import { finishWorkout } from '../src/views/workout.js';

const exercises = [{ id: 'bw', equipment: 'Bodyweight' }, { id: 'bar', equipment: 'Barbell' }];
const set = (id, exerciseId, weight, reps, extra = {}) => ({ id, exerciseId, weight, reps, workoutId: 'w', order: 0, ...extra });

test('filled sets accept zero added weight only for Bodyweight and still require reps', () => {
  for (const [weight, reps, bw, bar] of [[0, 10, true, false], [155, 0, false, false], [0, 0, false, false], [20, 8, true, true], [-5, 10, false, false]]) {
    assert.equal(isFilledSet({ weight, reps }, exercises[0]), bw);
    assert.equal(isFilledSet({ weight, reps }, exercises[1]), bar);
  }
});

test('finish keeps unchecked 0 × 10 Bodyweight and removes weighted empty rows atomically', async () => {
  const workout = { id: 'w', startedAt: 1, endedAt: null };
  const sets = [set('bw', 'bw', 0, 10), set('bar-zero', 'bar', 0, 10), set('no-reps', 'bar', 155, 0), set('filled', 'bar', 155, 10)];
  reset({ exercises, workouts: [workout], sets });
  await finishWorkout(workout, sets);
  assert.deepEqual([...rows.sets.keys()], ['bw', 'filled']);
  assert.ok(rows.workouts.get('w').endedAt > 0);
});

test('prefill includes Bodyweight zeroes, skips unperformed workouts, and retains imported history', async () => {
  reset({ exercises,
    workouts: [{ id: 'old', startedAt: 1 }, { id: 'recent', startedAt: 2 }, { id: 'w', startedAt: 3 }],
    sets: [set('old-bw', 'bw', 0, 12, { workoutId: 'old' }),
      set('skipped-bw', 'bw', 0, 20, { workoutId: 'recent' }),
      set('done-bar', 'bar', 100, 5, { workoutId: 'recent', completed: true }),
      set('active-bw', 'bw', 0, 15)],
  });
  assert.deepEqual((await previousWorkoutSetsForExercise('bw', 'w')).map((s) => s.id), ['old-bw']);
  rows.sets.get('skipped-bw').completed = true;
  assert.deepEqual((await previousWorkoutSetsForExercise('bw', 'w')).map((s) => s.id), ['skipped-bw']);
  rows.sets.get('done-bar').reps = 0;
  assert.deepEqual(await previousWorkoutSetsForExercise('bar', 'w'), []);
});

test('goal-model previous-slot inputs retain the existing positive-load rule', () => {
  const maps = buildPrevSlotMaps([set('bw', 'bw', 0, 10), set('bar', 'bar', 100, 10)], [{ id: 'w', startedAt: 1 }]);
  assert.equal(maps.has('bw'), false);
  assert.equal(maps.get('bar').get('any#1').id, 'bar');
});
