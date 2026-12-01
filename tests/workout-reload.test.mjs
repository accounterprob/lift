import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { buildPrevSlotMaps, prevSlotIn, performedSets } from '../src/db.js';
import { prepareHistory, goalsForWorkout, DEFAULT_PARAMS } from '../src/goals.js';
import { gymForWorkout } from '../src/prefs.js';
import { muscleShares } from '../src/seed.js';

const source = readFileSync(new URL('../src/views/workout.js', import.meta.url), 'utf8');
const body = source.slice(source.indexOf('  let historyReady = null;'), source.indexOf('  /** The set PREV'));
const muscleSource = source.slice(source.indexOf('  function computeMuscleRecords('), source.indexOf('  /** Bottom sheet explaining'));
const records = runInNewContext(`${muscleSource}; computeMuscleRecords`, { performedSets, sharesFor: muscleShares });
const now = 1806000000000;
const data = () => ({
  exercises: [{ id: 'e', name: 'Bench Press', equipment: 'Barbell' }],
  workouts: [{ id: 'old', startedAt: now - 7 * 86400000, endedAt: now - 7 * 86400000 + 1000 }, { id: 'live', startedAt: now, endedAt: null }],
  sets: [{ id: 'old-set', workoutId: 'old', exerciseId: 'e', weight: 100, reps: 10, completed: true, order: 0 },
    { id: 's', workoutId: 'live', exerciseId: 'e', weight: 100, reps: 10, order: 0, autofill: true }],
});
function fixture({ hold, fail } = {}) {
  const db = data(), counts = {}, errors = [], paints = [];
  let current = true, release;
  const hit = async (name) => {
    counts[name] = (counts[name] || 0) + 1;
    if (hold === name) await new Promise((r) => { release = r; });
    if (fail === name) throw Error(`${name} failed`);
  };
  const scope = {
    ensureGyms: async () => { await hit('prefs'); return { gyms: [{ id: 'gym-a', name: 'Gym A' }] }; },
    gymForWorkout, prefs: {},
    ctx: { container: { querySelector: () => ({ textContent: '', disabled: true }) }, isCurrent: () => current, fail: (err) => errors.push(err.message) }, workout: db.workouts[1],
    allExercises: [], allWorkouts: [], sets: [], prevByExercise: null, muscleRecords: null, goalHistory: null, calibration: null, setCountByExercise: null,
    getAll: async (store) => { await hit(store); return structuredClone(db[store]); },
    getWorkoutSetsWithSaves: async () => { await hit('active'); return structuredClone(db.sets.filter((s) => s.workoutId === 'live')); },
    buildPrevSlotMaps: (...args) => { counts.prev = (counts.prev || 0) + 1; return buildPrevSlotMaps(...args); },
    computeMuscleRecords: (...args) => { counts.records = (counts.records || 0) + 1; return records(...args); },
    prepareHistory: (...args) => { counts.history = (counts.history || 0) + 1; return prepareHistory(...args); },
    loadCalibration: async () => { await hit('calibration'); return { params: DEFAULT_PARAMS }; },
    adoptLegacyBumps: () => hit('legacy'),
    refreshGoals: async () => {
      await hit('goals');
      scope.goals = goalsForWorkout({ history: scope.goalHistory, params: scope.calibration.params, workout: scope.workout,
        sets: scope.sets, prevFor: (s) => prevSlotIn(scope.sets, scope.prevByExercise, s), now });
    },
    renderSections: () => paints.push('sections'), updateRunningStats: () => paints.push('stats'),
  };
  const reload = runInNewContext(`${body}; reload`, scope);
  return { db, counts, errors, paints, scope, reload, retire: () => { current = false; },
    release: async () => { while (!release) await new Promise(setImmediate); release(); } };
}

test('add/delete reloads read only active sets and preserve history-derived records, counts and goals', async () => {
  const f = fixture();
  for (let i = 0; i < 3; i++) {
    if (i === 1) f.db.sets.push({ ...f.db.sets[1], id: 's2', order: 1 });
    if (i === 2) f.db.sets.splice(1, 1);
    await f.reload();
    const all = f.db.sets;
    const active = all.filter((s) => s.workoutId === 'live');
    const prev = buildPrevSlotMaps(all, f.db.workouts, 'live');
    const history = prepareHistory({ ...f.db, excludeWorkoutId: 'live' });
    const expected = goalsForWorkout({ history, params: DEFAULT_PARAMS, workout: f.scope.workout, sets: active,
      prevFor: (s) => prevSlotIn(active, prev, s), now });
    assert.deepEqual([...f.scope.goals], [...expected]);
    assert.deepEqual([...f.scope.muscleRecords], [...records(all, f.db.exercises, 'live')]);
    assert.equal(f.scope.setCountByExercise.get('e'), all.length);
  }
  for (const name of ['sets', 'workouts', 'exercises', 'prev', 'records', 'history', 'calibration']) assert.equal(f.counts[name], 1, name);
  assert.equal(f.counts.active, 3);
  assert.equal(f.paints.length, 6);
  // A data change/restore creates a new view and therefore rebuilds its history.
  const reopened = fixture();
  await reopened.reload();
  assert.equal(reopened.counts.history, 1);
});

test('workout reload cannot repaint after teardown at any async boundary', async () => {
  for (const hold of ['sets', 'prefs', 'calibration', 'active', 'legacy', 'goals']) {
    const f = fixture({ hold });
    const pending = f.reload();
    await f.release();
    f.retire();
    await pending;
    assert.deepEqual(f.paints, [], hold);
    assert.deepEqual(f.errors, [], hold);
  }
});

test('reload failures are handled by errorState only for the current view', async () => {
  for (const fail of ['sets', 'prefs', 'calibration', 'active', 'legacy', 'goals']) {
    const f = fixture({ fail });
    await f.reload();
    assert.deepEqual(f.errors, [`${fail} failed`]);
    assert.deepEqual(f.paints, []);
    const stale = fixture({ hold: fail, fail });
    const pending = stale.reload();
    await stale.release();
    stale.retire();
    await pending;
    assert.deepEqual(stale.errors, []);
  }
});
