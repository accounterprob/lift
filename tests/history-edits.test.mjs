import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { reset, rows, faults } from './fake-idb.mjs';
import { performedSets } from '../src/db.js';
import { saveHistorySet } from '../src/history-edits.js';
import { flushSaves } from '../src/save-status.js';
import { formatVolumeLbs, on, emit } from '../src/utils.js';
import { createViewContext } from '../src/view-context.js';
import { renderExerciseDetailPage } from '../src/views/exercises.js';
import { renderProgressTab } from '../src/views/progress.js';
const source = readFileSync(new URL('../src/views/progress.js', import.meta.url), 'utf8');
const start = source.indexOf('function wireSetEditors(');
const end = source.indexOf('\nasync function renderWorkoutDetail', start);
const wire = runInNewContext(`${source.slice(start, end)}; wireSetEditors`, { performedSets, formatVolumeLbs, saveHistorySet });
const tick = () => new Promise(setImmediate);
async function settle() { for (let i = 0; i < 40; i++) await tick(); }
function seed() {
  reset({ exercises: [{ id: 'e', name: 'Bench Press', equipment: 'Barbell' }],
    workouts: [{ id: 'w', name: 'Chest Day', startedAt: 100, endedAt: 200 }],
    sets: [{ id: 's', workoutId: 'w', exerciseId: 'e', weight: 100, reps: 5, completed: true }] });
}
function editor() {
  const input = { dataset: { setId: 's', field: 'weight' }, value: '125', addEventListener(_, fn) { this.input = fn; } };
  const volume = {}, count = {};
  const root = { querySelectorAll: () => [input], querySelector: (s) => s.includes('volume') ? volume : count };
  const sets = [structuredClone(rows.sets.get('s'))];
  wire(root, sets);
  return { input, volume, count, root };
}
function context() {
  const container = { innerHTML: '', querySelectorAll: () => [], querySelector: (s) => s === '.strength-chart-mount' ? {} : null };
  const ctx = createViewContext({ container, setTitle() {}, setBack() {}, setAction() {}, refresh() {} });
  return { ctx, container };
}

test('history edits update only summary text, retain input focus, and notify after commit', async () => {
  seed();
  const f = editor();
  globalThis.document = { activeElement: f.input };
  let notifications = 0;
  const off = on('history:changed', () => { notifications++; assert.equal(rows.sets.get('s').weight, 125); });
  const pending = f.input.input();
  assert.equal(f.volume.textContent, formatVolumeLbs(625));
  assert.equal(f.count.textContent, '1');
  assert.equal(document.activeElement, f.input);
  assert.equal(f.input.value, '125');
  assert.equal(notifications, 0);
  await pending;
  assert.equal(notifications, 1);
  off();
});

test('failed history saves notify parents only when the later retry commits', async () => {
  seed();
  let notifications = 0;
  const off = on('history:changed', () => notifications++);
  faults.commit = Error('intentional history save failure');
  await saveHistorySet({ ...rows.sets.get('s'), weight: 125 });
  assert.equal(notifications, 0);
  assert.equal(rows.sets.get('s').weight, 100);
  assert.equal(await flushSaves(), true);
  assert.equal(notifications, 1);
  off();
});

test('exercise detail and Progress totals refresh after the editing sheet is dismissed', async () => {
  for (const render of [(ctx) => renderExerciseDetailPage(ctx, 'e', () => {}), renderProgressTab]) {
    seed();
    const f = context();
    let sheet = null;
    globalThis.document = { querySelectorAll: () => sheet ? [sheet] : [] };
    render(f.ctx);
    await settle();
    assert.ok(f.container.innerHTML.includes(formatVolumeLbs(500)));
    sheet = { contains: () => false };
    await saveHistorySet({ ...rows.sets.get('s'), weight: 125 });
    await settle();
    assert.ok(f.container.innerHTML.includes(formatVolumeLbs(500)), 'parent stays stable while sheet is open');
    sheet = null;
    emit('sheet:closed');
    await settle();
    assert.ok(f.container.innerHTML.includes(formatVolumeLbs(625)), 'parent reads committed history after dismissal');
    f.ctx.dispose();
  }
});
