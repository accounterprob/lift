import { errorState, on } from './utils.js';

// Each tab and sub-page owns a generation. Retired async work cannot paint.
export function createViewContext(base) {
  let current = true;
  let page = null;
  const cleanups = new Set();
  const ctx = {
    ...base,
    isCurrent: () => current && (base.isCurrent?.() ?? true),
    onDispose(fn) { cleanups.add(fn); },
    dispose() {
      if (!current) return;
      current = false;
      page?.dispose();
      for (const fn of cleanups) fn();
      cleanups.clear();
    },
    page() {
      page?.dispose();
      page = createViewContext(ctx);
      return page;
    },
    fail(err) {
      if (ctx.isCurrent()) ctx.container.innerHTML = errorState(err);
    },
  };
  const guard = (fn) => (...args) => {
    if (!ctx.isCurrent()) return;
    try { return Promise.resolve(fn(...args)).catch(ctx.fail); } catch (err) { ctx.fail(err); }
  };
  for (const name of ['setTitle', 'refresh']) {
    ctx[name] = (...args) => { if (ctx.isCurrent()) return base[name](...args); };
  }
  ctx.setBack = (fn) => { if (ctx.isCurrent()) base.setBack(fn && guard(fn)); };
  ctx.setAction = (config) => {
    if (ctx.isCurrent()) base.setAction(config && { ...config, onClick: guard(config.onClick) });
  };
  return ctx;
}

// Refresh a parent only once it is visible again, preserving the editor's focus.
export function watchHistory(ctx, refresh) {
  let dirty = false;
  function check() {
    const top = [...document.querySelectorAll('.sheet-backdrop')].at(-1);
    if (!dirty || !ctx.isCurrent() || (top && !top.contains(ctx.container))) return;
    dirty = false;
    Promise.resolve().then(() => { if (ctx.isCurrent()) return refresh(); }).catch(ctx.fail);
  }
  const offChange = on('history:changed', () => { dirty = true; check(); });
  const offClose = on('sheet:closed', check);
  ctx.onDispose(() => { offChange(); offClose(); });
}
