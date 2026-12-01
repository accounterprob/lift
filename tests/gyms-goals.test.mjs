import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareHistory, goalsForWorkout, DEFAULT_PARAMS } from '../src/goals.js';
import { buildPrevSlotMaps, prevSlotIn } from '../src/db.js';
import { gymForWorkout, gymForNewWorkout } from '../src/prefs.js';

const DAY = 86400000, now = Date.UTC(2026, 10, 30, 17);
const prefs = { gyms: [{ id: 'a', name: 'Gym A' }, { id: 'b', name: 'Gym B' }, { id: 'c', name: 'Gym C' }] };
function fixture({ gym = 'a', maxWeight = { a: 170, b: 200 }, hit = true, perSide = false, live = [] } = {}) {
  const exercise = { id: 'press', name: 'Chest Press', equipment: 'Machine', maxWeight, perSide };
  const workouts = [], sets = [];
  for (let i = 0; i < 8; i++) {
    const w = { id: `w${i}`, startedAt: now - (8 - i) * 3 * DAY, endedAt: now - (8 - i) * 3 * DAY + 3600000, gym: 'a' };
    workouts.push(w);
    for (let j = 0; j < 4; j++) sets.push({ id: `s${i}-${j}`, workoutId: w.id, exerciseId: 'press', weight: 170, reps: 10,
      goalWeight: 170, goalReps: hit ? 10 : 11, completed: true, setType: 'working', order: j });
    for (let k = 0; k < 3; k++) sets.push({ id: `warm${i}-${k}`, workoutId: w.id, exerciseId: 'press', weight: 190, reps: 5, completed: true, setType: 'warmup', order: -3 + k });
  }
  const workout = { id: 'today', startedAt: now, gym };
  const active = (live.length ? live : [{}]).map((r, i) => ({ id: `today${i}`, workoutId: workout.id, exerciseId: exercise.id,
    weight: 170, reps: 10, setType: 'working', completed: false, autofill: true, order: i, ...r }));
  const history = prepareHistory({ sets, workouts, exercises: [exercise] });
  const maps = buildPrevSlotMaps(sets, workouts);
  const goals = goalsForWorkout({ history, params: DEFAULT_PARAMS, workout, sets: active,
    prevFor: (s) => prevSlotIn(active, maps, s), now, prefs });
  return { goals: [...goals.values()], active };
}

test('gym cap replaces a weight increase with exactly one rep, with a plain explanation', () => {
  const [g] = fixture().goals;
  assert.deepEqual([g.weight, g.reps], [170, 11]);
  assert.match(g.reasons.find((r) => r.label === 'Machine max').detail, /170.*Gym A.*adds a rep/);
});

test('no max at this gym leaves the model alone; another gym cap does not apply', () => {
  const noLimit = fixture({ gym: 'c' }).goals;
  const otherLimit = fixture({ gym: 'b' }).goals;
  const uncapped = fixture({ maxWeight: {} }).goals;
  assert.deepEqual(noLimit, uncapped);
  assert.deepEqual(otherLimit, uncapped);
  assert.deepEqual([uncapped[0].weight, uncapped[0].reps], [175, 10]);
});

test('legacy workout without gym uses default; a different gym uses its own max', () => {
  assert.equal(fixture({ gym: null, maxWeight: { a: 160 } }).goals[0].weight, 160);
  assert.equal(fixture({ gym: 'b', maxWeight: { a: 160, b: 165 } }).goals[0].weight, 165);
});

test('a missed goal at max keeps normal reps when no weight increase is planned', () => {
  const [g] = fixture({ hit: false }).goals;
  assert.deepEqual([g.weight, g.reps], [170, 10]);
});

test('cap adds one over actual reps today and does not compound through autofilled sets', () => {
  const { goals } = fixture({ live: [{ completed: true, weight: 170, reps: 12 }, {}, {}] });
  assert.deepEqual(goals.map((g) => [g.weight, g.reps]), [[170, 13], [170, 13]]);
});

test('paired sides share the capped goal without adding a second rep', () => {
  const { goals } = fixture({ perSide: true, live: [{}, {}, {}, {}] });
  assert.deepEqual(goals.map((g) => [g.weight, g.reps]), [[170, 11], [170, 11], [170, 11], [170, 11]]);
});

test('ramp and trailing warm-ups stay below max even when a working load is typed above it', () => {
  const { goals } = fixture({ live: [{ setType: 'warmup' }, { setType: 'warmup' }, { weight: 300, autofill: false }, { setType: 'warmup' }] });
  const warmups = goals.filter((g) => g.kind === 'warmup');
  assert.equal(warmups.length, 3);
  assert.ok(warmups.every((g) => g.weight <= 170));
  assert.ok(warmups.every((g) => !g.target || g.target.weight <= 170));
});

test('gym defaults and new workout inheritance include untagged historical workouts', () => {
  assert.equal(gymForWorkout(prefs, {}).id, 'a');
  assert.equal(gymForNewWorkout(prefs, []).id, 'a');
  const history = [{ startedAt: 10, endedAt: 20, gym: 'b' }, { startedAt: 30, endedAt: null, gym: 'c' }];
  assert.equal(gymForNewWorkout(prefs, history).id, 'b');
  history.push({ startedAt: 25, endedAt: 26 });
  assert.equal(gymForNewWorkout(prefs, history).id, 'a');
});
