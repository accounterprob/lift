import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareHistory, suggestExercises, isCompound, libraryOwned, LIBRARY_EXERCISES, DEFAULT_PARAMS } from '../src/goals.js';
import { primaryMuscleFor } from '../src/seed.js';
import { dayForMuscle } from '../src/days.js';
import { libraryKey } from '../src/prefs.js';
const DAY = 86400000, now = Date.UTC(2026, 10, 30, 17);
const exercises = [
  { id: 'press', name: 'Chest Press', muscle: 'Pectorals', equipment: 'Machine' },
  { id: 'fly', name: 'Chest Fly', muscle: 'Pectorals', equipment: 'Machine' },
  { id: 'triceps', name: 'Triceps Pushdown', muscle: 'Triceps', equipment: 'Cable' },
  { id: 'shoulders', name: 'Shoulder Press', muscle: 'Anterior Deltoid', equipment: 'Machine' },
  { id: 'lateral', name: 'Lateral Raise', muscle: 'Lateral Deltoid', equipment: 'Machine' },
  { id: 'abs', name: 'Crunch', muscle: 'Abs', equipment: 'Machine' },
  { id: 'obliques', name: 'Torso Rotation', muscle: 'Obliques', equipment: 'Machine', perSide: false },
];
function setup({ owned = exercises, counts = { press: 3, fly: 3, triceps: 8, shoulders: 2, lateral: 3, abs: 2, obliques: 2 }, coreAgo = null } = {}) {
  const workouts = [], sets = [];
  const pastWorkoutIds = [];
  for (let i = 0; i < 6; i++) {
    const w = { id: `w${i}`, name: 'Chest Day', startedAt: now - (4 + i * 4) * DAY, endedAt: now - (4 + i * 4) * DAY + 3600000 };
    workouts.push(w); pastWorkoutIds.push(w.id);
    let order = 0;
    for (const e of owned) for (let n = 0; n < (counts[e.id] ?? 0); n++) sets.push({ id: `s${i}-${order}`, workoutId: w.id, exerciseId: e.id,
      weight: 100, reps: 10, completed: true, setType: 'working', order: order++, completedAt: w.startedAt });
  }
  if (coreAgo != null) {
    const t = now - coreAgo * 3600000;
    workouts.push({ id: 'recent', startedAt: t, endedAt: t + 1000 });
    sets.push({ id: 'recent-core', workoutId: 'recent', exerciseId: 'abs', weight: 100, reps: 10, completed: true, completedAt: t });
  }
  const history = prepareHistory({ workouts, sets, exercises: owned });
  return { history, params: DEFAULT_PARAMS, exercises: owned, sets: [], now, pastWorkoutIds,
    day: 'Chest Day', gymId: 'a', library: [], targets: {}, anyDayMuscle: (m) => dayForMuscle(m) == null,
    allow: (e) => [null, 'Chest Day'].includes(dayForMuscle(primaryMuscleFor(e))) };
}
const done = (id, count = 1) => Array.from({ length: count }, (_, i) => ({ id: `${id}-${i}`, exerciseId: id, completed: true, weight: 100, reps: 10 }));
const library = [
  { id: 'new-press', name: 'Incline Press', muscle: 'Pectorals', equipment: 'Machine' },
  { id: 'new-shoulder', name: 'Overhead Press', muscle: 'Anterior Deltoid', equipment: 'Barbell' },
  { id: 'new-legs', name: 'Back Squat', muscle: 'Quadriceps', equipment: 'Barbell' },
];

test('compound classification uses helpers or a clear name, with isolation remaining isolation', () => {
  assert.ok(isCompound(exercises[0]));
  assert.ok(isCompound({ name: 'Squat', muscle: 'Quadriceps' }));
  assert.ok(isCompound({ name: 'Pulldown', muscle: 'Lats' }));
  assert.ok(!isCompound(exercises[1]));
  assert.ok(!isCompound(exercises[2]));
});

test('compounds outrank a bigger isolation shortfall early, including within the same primary muscle', () => {
  const out = suggestExercises(setup());
  assert.deepEqual(out.slice(0, 2).map((x) => x.exercise.id), ['press', 'shoulders']);
  assert.equal(out[2].exercise.id, 'triceps');
  const after = suggestExercises({ ...setup(), sets: [...done('press'), ...done('shoulders')] });
  assert.equal(after[0].exercise.id, 'triceps');
});

test('core is absent early and after only queued or warm-up exercises', () => {
  for (const sets of [[], exercises.slice(0, 5).map((e) => ({ exerciseId: e.id, reps: 10 })),
    exercises.slice(0, 5).map((e) => ({ exerciseId: e.id, completed: true, setType: 'warmup', reps: 10 }))]) {
    assert.ok(suggestExercises({ ...setup(), sets }).every((x) => !['Abs', 'Obliques'].includes(x.muscle)));
  }
});

test('core is last and at most one after four non-core exercises, only outside the 72-hour window', () => {
  const sets = ['press', 'fly', 'shoulders', 'lateral'].flatMap((id) => done(id));
  for (const hours of [24, 71.9, 72]) {
    const out = suggestExercises({ ...setup({ coreAgo: hours }), sets });
    assert.ok(out.every((x) => !['Abs', 'Obliques'].includes(x.muscle)));
  }
  const out = suggestExercises({ ...setup({ coreAgo: 72.1 }), sets });
  assert.equal(out.filter((x) => ['Abs', 'Obliques'].includes(x.muscle)).length, 1);
  assert.ok(['Abs', 'Obliques'].includes(out.at(-1).muscle));
});

test('70 percent coverage permits core before four exercises; core already done today blocks it', () => {
  const base = setup({ counts: { press: 3, abs: 2, obliques: 2 } });
  const sets = done('press', 3);
  assert.equal(suggestExercises({ ...base, sets }).filter((x) => ['Abs', 'Obliques'].includes(x.muscle)).length, 1);
  assert.equal(suggestExercises({ ...base, sets: [...sets, ...done('abs')] }).length, 0);
});

test('at most one New suggestion, restricted to a short muscle of today, as an extra row after one owned pick per primary muscle', () => {
  const base = setup({ owned: exercises.filter((e) => !['press', 'shoulders'].includes(e.id)), counts: { fly: 4, triceps: 5, lateral: 3 } });
  const out = suggestExercises({ ...base, library });
  assert.equal(out.filter((x) => x.isNew).length, 1);
  const owned = out.filter((x) => !x.isNew);
  assert.equal(new Set(owned.map((x) => x.muscle)).size, owned.length);
  assert.ok(out.at(-1).isNew);
  assert.ok(!out.some((x) => x.exercise.id === 'new-legs'));
  const covered = suggestExercises({ ...base, library, sets: done('fly', 4) });
  assert.ok(!covered.some((x) => x.exercise.id === 'new-press'));
});

test('Never suggest and gym exclusions apply to owned rows and can be undone', () => {
  const owned = exercises.map((e) => ({ ...e, ...(e.id === 'press' ? { noSuggest: true } : {}), ...(e.id === 'shoulders' ? { noSuggestAt: ['a'] } : {}) }));
  const base = setup({ owned });
  const ids = (over) => suggestExercises({ ...base, ...over }).map((x) => x.exercise.id);
  assert.ok(!ids({}).includes('press'));
  assert.ok(!ids({}).includes('shoulders'));
  assert.ok(ids({ gymId: 'b' }).includes('shoulders'));
  owned.find((e) => e.id === 'press').noSuggest = false;
  assert.ok(ids({}).includes('press'));
});

test('library dismissals skip globally or at only the named gym without creating owned rows', () => {
  const base = setup({ owned: exercises.filter((e) => e.id !== 'press') });
  const item = library[0];
  const call = (value, gymId = 'a') => suggestExercises({ ...base, library: [item], gymId,
    prefs: { libraryDismissals: { [libraryKey(item)]: value } } });
  assert.ok(call({}).some((x) => x.isNew));
  assert.ok(!call({ noSuggest: true }).some((x) => x.isNew));
  assert.ok(!call({ noSuggestAt: ['a'] }).some((x) => x.isNew));
  assert.ok(call({ noSuggestAt: ['a'] }, 'b').some((x) => x.isNew));
  assert.ok(!base.exercises.some((e) => e.id === item.id));
});

test('library dedupe ignores punctuation and filler, but requires equipment and primary muscle', () => {
  const squat = LIBRARY_EXERCISES.find((e) => /back squat/i.test(e.name) && e.equipment === 'Barbell');
  assert.ok(squat);
  const owned = [{ id: 'squat', name: 'Squat', equipment: 'Barbell' }];
  assert.ok(libraryOwned(squat, owned));
  assert.ok(!libraryOwned(squat, [{ ...owned[0], equipment: 'Machine' }]));
  assert.ok(!libraryOwned(squat, [{ ...owned[0], muscle: 'Biceps' }]));
  assert.ok(libraryOwned({ name: 'Seated Cable Row (Machine)', equipment: 'Machine' }, [{ name: 'Row', equipment: 'Machine' }]));
  const base = setup({ owned: exercises.concat(owned), counts: { press: 3, squat: 3 } });
  const out = suggestExercises({ ...base, library: [squat], day: 'Leg Day', allow: () => true });
  assert.ok(!out.some((x) => x.isNew));
});


test('weekly fallback never mistakes earlier days’ volume for core readiness today', () => {
  const base = setup();
  const out = suggestExercises({ ...base, pastWorkoutIds: [] });
  assert.ok(out.every((x) => !['Abs', 'Obliques'].includes(x.muscle)));
});

test('session targets keep suggesting past a short usual, only for today\'s day muscles', () => {
  const base = setup({ counts: { press: 2, fly: 1, triceps: 2 } });
  const sets = done('press', 3);
  assert.equal(suggestExercises({ ...base, sets }).filter((x) => x.muscle === 'Pectorals').length, 0);
  const out = suggestExercises({ ...base, sets, targets: { Pectorals: 6, Quadriceps: 6 } });
  const pecs = out.find((x) => x.muscle === 'Pectorals');
  assert.equal(pecs?.exercise.id, 'fly');
  assert.equal(pecs.usual, 6);
  assert.ok(!out.some((x) => x.muscle === 'Quadriceps'));
});
