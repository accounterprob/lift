import { put, del, getAll, getWorkoutSets } from './db.js';

// Keep the latest intent for each record until its transaction has committed.
// Writes to one record are serialized, so an older retry cannot win a race.
export function createSaveTracker({ write = put, remove = del, schedule = setTimeout,
  cancel = clearTimeout, report = console.error } = {}) {
  const entries = new Map();
  const listeners = new Set();
  let timer = null;
  let delay = 1000;
  const status = () => ({ pending: entries.size > 0, failed: [...entries.values()].some((e) => e.failed) });
  function notify() {
    const state = status();
    for (const listener of listeners) listener(state);
    if (!state.pending) {
      if (timer != null) cancel(timer);
      timer = null;
      delay = 1000;
    } else if (state.failed && timer == null) {
      timer = schedule(() => {
        timer = null;
        retry();
      }, delay);
      delay = Math.min(delay * 2, 10000);
    }
  }
  function attempt(entry) {
    if (entry.running) return entry.running;
    entry.running = Promise.resolve().then(async () => {
      for (;;) {
        const revision = entry.revision;
        const value = entry.value;
        const deleted = entry.deleted;
        let saved = false;
        try {
          if (deleted) await remove(entry.store, entry.id);
          else await write(entry.store, value);
          saved = true;
        } catch (err) {
          entry.failed = true;
          report('Save failed; keeping latest edit for retry', err);
        }
        if (revision !== entry.revision) continue;
        if (saved) entries.delete(entry.key);
        return saved;
      }
    }).finally(() => {
      entry.running = null;
      notify();
    });
    return entry.running;
  }
  function retry() {
    return Promise.all([...entries.values()].map(attempt));
  }
  function track(store, id, value, deleted) {
    const key = JSON.stringify([store, id]);
    let entry = entries.get(key);
    if (!entry) {
      entry = { key, store, id, revision: 0, failed: false, running: null };
      entries.set(key, entry);
    }
    entry.value = value && { ...value };
    entry.deleted = deleted;
    entry.revision++;
    notify();
    // A new edit also gives previously failed records another chance.
    retry();
    return entry.running;
  }
  return {
    put: (store, value) => track(store, value.id ?? value.key, value, false),
    del: (store, id) => track(store, id, null, true),
    async flush() {
      await retry();
      // Include edits registered while the original flush was waiting.
      while ([...entries.values()].some((e) => e.running)) {
        await Promise.all([...entries.values()].map((e) => e.running));
      }
      return entries.size === 0;
    },
    status,
    subscribe(listener) {
      listeners.add(listener);
      listener(status());
      return () => listeners.delete(listener);
    },
    overlay(store, rows) {
      const merged = new Map(rows.map((row) => [row.id ?? row.key, row]));
      for (const entry of entries.values()) {
        if (entry.store !== store) continue;
        if (entry.deleted) merged.delete(entry.id);
        else merged.set(entry.id, { ...entry.value });
      }
      return [...merged.values()];
    },
  };
}

const saves = createSaveTracker();
export const trackedPut = saves.put;
export const trackedDel = saves.del;
export const flushSaves = saves.flush;
export const hasUnsavedSaves = () => saves.status().pending;
export const onSaveStatus = saves.subscribe;
export const trackedPutMany = (store, values) => Promise.all(values.map((value) => trackedPut(store, value)));
export const trackedDelMany = (store, ids) => Promise.all(ids.map((id) => trackedDel(store, id)));

// Re-rendering a workout must retain edits that storage has not accepted yet.
export async function getAllWithSaves(store) {
  return saves.overlay(store, await getAll(store));
}

export const getActiveWorkoutWithSaves = async () => (await getAllWithSaves('workouts')).find((w) => !w.endedAt);

export async function getWorkoutSetsWithSaves(workoutId) {
  return saves.overlay('sets', await getWorkoutSets(workoutId))
    .filter((s) => s.workoutId === workoutId).sort((a, b) => a.order - b.order);
}

export function initSaveStatus() {
  const el = document.createElement('div');
  el.className = 'save-status';
  el.setAttribute('role', 'status');
  el.textContent = 'Not saved, retrying...';
  document.body.appendChild(el);
  onSaveStatus(({ failed }) => { el.hidden = !failed; });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flushSaves();
  });
}
