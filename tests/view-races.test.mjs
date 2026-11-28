import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { reset, failNextGetAll } from './fake-idb.mjs';
import { createViewContext, watchHistory } from '../src/view-context.js';
import { debounce, emit } from '../src/utils.js';
import { renderExercisesTab, renderExerciseDetailPage } from '../src/views/exercises.js';
import { renderProgressTab } from '../src/views/progress.js';
import { renderWorkoutTab } from '../src/views/workout.js';
const tick = () => new Promise(setImmediate);
const settle = async () => { for (let i = 0; i < 35; i++) await tick(); };
function context() {
  const nav = [];
  const container = { innerHTML: '', scrollTop: 0, querySelector: () => null, querySelectorAll: () => [] };
  const ctx = createViewContext({ container, setTitle: (v) => nav.push(v), setBack() {}, setAction() {}, refresh() {} });
  return { ctx, nav, container };
}

test('Exercises, Progress, Workout and exercise detail cannot paint or change nav after a tab switch', async () => {
  for (const render of [renderExercisesTab, renderProgressTab, renderWorkoutTab,
    (ctx) => renderExerciseDetailPage(ctx, 'e', () => {})]) {
    reset({ exercises: [{ id: 'e', name: 'Bench', equipment: 'Barbell' }] });
    const f = context();
    render(f.ctx);
    f.ctx.dispose();
    f.container.innerHTML = 'new tab';
    const before = f.nav.length;
    await settle();
    assert.equal(f.container.innerHTML, 'new tab');
    assert.equal(f.nav.length, before);
  }
});

test('a superseded exercise detail request cannot replace the newer sub-page', async () => {
  reset({ exercises: [{ id: 'e', name: 'Bench' }] });
  const f = context();
  const pending = renderExerciseDetailPage(f.ctx, 'e', () => {});
  f.ctx.page();
  f.container.innerHTML = 'history';
  await pending;
  assert.equal(f.container.innerHTML, 'history');
  f.ctx.dispose();
});

test('current read failures render errorState; stale read failures are ignored', async () => {
  for (const stale of [false, true]) {
    reset();
    const f = context();
    failNextGetAll('exercises');
    renderExercisesTab(f.ctx);
    if (stale) { f.ctx.dispose(); f.container.innerHTML = 'new tab'; }
    await settle();
    if (stale) assert.equal(f.container.innerHTML, 'new tab');
    else assert.match(f.container.innerHTML, /simulated read failure/);
    f.ctx.dispose();
  }
});

test('teardown cancels debounced work and retires nav callbacks', async () => {
  let calls = 0, back;
  const ctx = createViewContext({ container: {}, setTitle() {}, setAction() {}, setBack(fn) { back = fn; }, refresh() {} });
  const child = ctx.page();
  const replan = debounce(() => calls++, 5);
  child.onDispose(replan.cancel);
  child.setBack(() => calls++);
  replan();
  ctx.page();
  back();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(calls, 0);
  ctx.dispose();
});

test('history refresh waits for sheet dismissal and ignores retired parents', async () => {
  const f = context();
  let top = { contains: () => false }, refreshes = 0;
  globalThis.document = { querySelectorAll: () => top ? [top] : [] };
  watchHistory(f.ctx, () => refreshes++);
  emit('history:changed');
  await tick();
  assert.equal(refreshes, 0);
  top = null;
  emit('sheet:closed');
  await tick();
  assert.equal(refreshes, 1);
  f.ctx.dispose();
  emit('history:changed');
  await tick();
  assert.equal(refreshes, 1);
});

// Drive the real debounced callback with its goal-save await held open.
test('a replan already awaiting saves cannot repaint a different page', async () => {
  const source = readFileSync(new URL('../src/views/workout.js', import.meta.url), 'utf8');
  const start = source.indexOf('      const replan = debounce(');
  const end = source.indexOf('      replans.add(replan);', start);
  let release, callback, current = true, writes = 0;
  const replan = runInNewContext(`${source.slice(start, end)}; replan`, {
    debounce: (fn) => { callback = fn; return fn; },
    ctx: { isCurrent: () => current, fail: () => writes++ }, mounted: true, closing: false,
    refreshGoals: () => new Promise((r) => { release = r; }), syncRowsInPlace: () => writes++,
    updateRunningStats: () => writes++, set: { completed: true },
  });
  const pending = replan();
  current = false;
  release();
  await pending;
  assert.equal(writes, 0);
});
