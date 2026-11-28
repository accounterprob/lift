import { isFilledSet, performedSets } from '../src/db.js';
import { saveHistorySet } from '../src/history-edits.js';
import { formatVolumeLbs } from '../src/utils.js';
// Exercise the actual UI callbacks with small DOM/service stand-ins. These
// tests do not claim to reproduce Safari or verify the rendered appearance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { rows, reset, faults } from './fake-idb.mjs';
import { trackedPut, flushSaves, initSaveStatus, hasUnsavedSaves } from '../src/save-status.js';
import { isAppBusy, setWorkoutActive } from '../src/app-busy.js';
const workoutSource = readFileSync(new URL('../src/views/workout.js', import.meta.url), 'utf8');
const tick = () => new Promise(setImmediate);

function closeFlow({ flush = true, failure, discard = false, confirm = true, empty = false } = {}) {
  const alerts = [], toasts = [], calls = [];
  const controls = [{ disabled: false }];
  const container = {};
  const scope = {
    closing: false, mounted: true, changes: new Set(),
    ctx: { container, isCurrent: () => true }, allExercises: [], isFilledSet, document: { querySelectorAll: () => controls },
    sets: empty ? [] : [{ id: 's', weight: 100, reps: 10, completed: true }],
    workout: { id: 'w', endedAt: null },
    refreshGoals: async () => {},
    flushSaves: async () => { calls.push('flush'); if (failure === 'flush') throw Error('read error'); return flush; },
    ui: {
      alert: async (...args) => alerts.push(args),
      confirm: async () => { assert.equal(controls[0].disabled, true); return confirm; },
    },
    finishWorkout: async () => { calls.push('finish'); if (failure === 'finish') throw Error('disk full'); },
    deleteWorkoutAndSets: async () => { calls.push('discard'); if (failure === 'discard') throw Error('disk full'); },
    downloadBackup: async () => { calls.push('backup'); if (failure === 'backup') throw Error('download failed'); return { filename: 'backup.json' }; },
    showToast: (s) => toasts.push(s), emit: () => calls.push('ended'),
    setWorkoutActive: (active) => { assert.equal(active, false); calls.push('idle'); },
    setTimeout() {}, warmCalibration() {}, console: { error() {} },
  };
  const start = workoutSource.indexOf('  async function closeWorkout(discard)');
  const end = workoutSource.indexOf("  ctx.container.querySelector('#finish-btn')", start);
  const close = runInNewContext(`${workoutSource.slice(start, end)}; closeWorkout`, scope);
  return { scope, calls, alerts, toasts, controls, container, run: () => close(discard) };
}

test('Finish and Discard refuse failed flushes, retain the screen, and restore controls', async () => {
  for (const discard of [false, true]) {
    const f = closeFlow({ flush: false, discard });
    await f.run();
    assert.deepEqual(f.calls, ['flush']);
    assert.match(f.alerts[0][0], /data is still on screen/);
    assert.equal(f.scope.mounted, true);
    assert.equal(f.controls[0].disabled, false);
    assert.equal(f.container.inert, false);
    assert.equal(f.toasts.length, 0);
  }
});

test('Finish and Discard catch commit/read errors and never announce Saved', async () => {
  for (const failure of ['finish', 'discard', 'flush']) {
    const f = closeFlow({ failure, discard: failure === 'discard' });
    await f.run();
    assert.equal(f.alerts.length, 1);
    assert.equal(f.toasts.length, 0);
    assert.ok(!f.calls.includes('ended'));
    assert.ok(!f.calls.includes('idle'));
    assert.equal(f.scope.workout.endedAt, null);
  }
});

test('Finish waits for additions and commits before backup, Saved, and safe reload; duplicate taps are ignored', async () => {
  const f = closeFlow();
  let release;
  f.scope.changes.add(new Promise((r) => { release = r; }));
  const pending = f.run();
  await f.run();
  assert.deepEqual(f.calls, []);
  release();
  await pending;
  assert.deepEqual(f.calls, ['flush', 'finish', 'backup', 'ended', 'idle']);
  assert.match(f.toasts[0], /^Saved/);
  assert.equal(f.scope.mounted, false);
});

test('Discard and empty Finish delete only after flush; cancellation retains the workout', async () => {
  for (const options of [{ discard: true }, { empty: true }]) {
    const f = closeFlow(options);
    await f.run();
    assert.deepEqual(f.calls, ['flush', 'discard', 'ended', 'idle']);
  }
  const f = closeFlow({ confirm: false });
  await f.run();
  assert.deepEqual(f.calls, ['flush']);
  assert.equal(f.scope.mounted, true);
});

test('a backup failure is distinguished from a failed workout save', async () => {
  const f = closeFlow({ failure: 'backup' });
  await f.run();
  assert.match(f.toasts[0], /Saved · backup failed/);
  assert.equal(f.alerts.length, 0);
  assert.ok(f.calls.indexOf('finish') < f.calls.indexOf('backup'));
});

test('history editor failures use the shared status and visibility retries commit the latest edit', async () => {
  reset({ sets: [{ id: 's', weight: 10, reps: 5 }] });
  const document = new EventTarget();
  document.visibilityState = 'hidden';
  const status = { setAttribute() {} };
  document.createElement = () => status;
  document.body = { appendChild() {} };
  globalThis.document = document;
  globalThis.window = new EventTarget();
  initSaveStatus();
  assert.equal(status.hidden, true);
  setWorkoutActive(false);
  const source = readFileSync(new URL('../src/views/progress.js', import.meta.url), 'utf8');
  const start = source.indexOf('function wireSetEditors(');
  const end = source.indexOf('\nasync function renderWorkoutDetail', start);
  const wire = runInNewContext(`${source.slice(start, end)}; wireSetEditors`, { saveHistorySet, performedSets, formatVolumeLbs });
  const input = { dataset: { setId: 's', field: 'weight' }, value: '125', addEventListener(_, fn) { this.input = fn; } };
  const sets = [{ id: 's', weight: 10, reps: 5 }];
  wire({ querySelectorAll: () => [input], querySelector: () => null }, sets);
  faults.commit = Error('disk full');
  const save = input.input();
  assert.equal(isAppBusy(), true);
  await save;
  assert.equal(status.hidden, false);
  assert.equal(rows.sets.get('s').weight, 10);
  assert.equal(sets[0].weight, 125);
  document.visibilityState = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  while (hasUnsavedSaves()) await tick();
  assert.equal(rows.sets.get('s').weight, 125);
  assert.equal(status.hidden, true);
  assert.equal(isAppBusy(), false);
  setWorkoutActive(true);
  assert.equal(isAppBusy(), true);
  await flushSaves();
});

test('global unhandled rejections log the reason and show a themed toast', () => {
  const source = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const start = source.indexOf("window.addEventListener('unhandledrejection'");
  const end = source.indexOf('\n});', start) + 4;
  const window = new EventTarget(), logs = [], toasts = [];
  runInNewContext(source.slice(start, end), { window, console: { error: (...args) => logs.push(args) }, showToast: (s) => toasts.push(s) });
  const event = new Event('unhandledrejection');
  event.reason = Error('unexpected failure');
  window.dispatchEvent(event);
  assert.equal(logs[0][1], event.reason);
  assert.match(toasts[0], /Please try again/);
});

test('workout weight, reps and completion callbacks retain failed inputs and commit the latest goal snapshot', async () => {
  reset({ sets: [{ id: 's', weight: 10, reps: 5, completed: false }] });
  const control = (value) => ({ value, addEventListener(type, fn) { this[type] = fn; } });
  const weightInput = control('135'), repsInput = control('8'), completeBtn = control();
  const set = { id: 's', weight: 10, reps: 5, completed: false, autofill: true };
  const scope = { ctx: { isCurrent: () => true }, set, weightInput, repsInput, completeBtn, trackedPut,
    replan() {}, goals: new Map([['s', { weight: 130, reps: 8 }]]), ratingSetId: null,
    isWorkingSet: () => true, refreshGoals: async () => {}, renderSections() {}, updateRunningStats() {}, maybeShowPRToast: async () => {},
  };
  const start = workoutSource.indexOf("      weightInput.addEventListener('input'");
  const end = workoutSource.indexOf('      // Goal cell:', start);
  runInNewContext(workoutSource.slice(start, end), scope);
  for (const input of [weightInput, repsInput]) {
    faults.commit = Error('disk full');
    input.input();
    // Wait for the deliberate failure without forcing another retry.
    await new Promise((resolve) => {
      const poll = () => faults.commit ? setImmediate(poll) : setImmediate(resolve);
      poll();
    });
  }
  assert.equal(set.weight, 135);
  assert.equal(set.reps, 8);
  assert.equal(set.autofill, undefined);
  await completeBtn.click();
  assert.equal(await flushSaves(), true);
  assert.equal(rows.sets.get('s').weight, 135);
  assert.equal(rows.sets.get('s').reps, 8);
  assert.equal(rows.sets.get('s').completed, true);
  assert.equal(rows.sets.get('s').goalWeight, 130);
  assert.equal(rows.sets.get('s').goalReps, 8);
});


test('Finish treats an unchecked Bodyweight 0 × 10 as filled, not an empty workout', async () => {
  const f = closeFlow();
  f.scope.sets = [{ id: 'bw', exerciseId: 'bw', weight: 0, reps: 10 }];
  f.scope.allExercises = [{ id: 'bw', equipment: 'Bodyweight' }];
  await f.run();
  assert.deepEqual(f.calls, ['flush', 'finish', 'backup', 'ended', 'idle']);
});
