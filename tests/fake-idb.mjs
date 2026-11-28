// Small deterministic IndexedDB test double. Not a browser or iOS storage test.
export const rows = Object.fromEntries(['exercises', 'workouts', 'sets', 'appMeta'].map((n) => [n, new Map()]));
export const faults = { transaction: [], commit: null, afterRequest: null, opens: 0, connections: [] };
let failStore = null;
let failAfter = 0;
const queue = [];
const later = (fn) => setImmediate(fn);
export function failNextGetAll(store, n = 1) { failStore = store; failAfter = n; }
export function reset(data = {}) {
  for (const [name, m] of Object.entries(rows)) {
    m.clear();
    for (const row of data[name] ?? []) m.set(row.id ?? row.key, structuredClone(row));
  }
}
class Tx {
  constructor(names, mode) {
    this.names = [names].flat();
    this.mode = mode;
    this.requests = [];
    this.pending = 0;
    this.aborted = false;
    queue.push(this);
    if (queue.length === 1) later(() => this.start());
  }
  start() {
    this.stage = Object.fromEntries(this.names.map((n) => [n, new Map(rows[n])]));
    this.started = true;
    for (const fn of this.requests) later(fn);
    later(() => this.finish());
  }
  objectStore(name) {
    const key = name === 'appMeta' ? 'key' : 'id';
    const req = (fn) => {
      const r = {};
      this.pending++;
      const run = () => {
        if (this.aborted) return;
        try {
          r.result = fn(this.stage[name]);
          r.onsuccess?.();
          faults.afterRequest?.(this);
        } catch (e) {
          r.error = e;
          r.onerror?.();
          this.error = e;
          this.abort();
        }
        this.pending--;
        later(() => this.finish());
      };
      if (this.started) later(run);
      else this.requests.push(run);
      return r;
    };
    return {
      getAll: () => req((m) => {
        if (failStore === name && --failAfter === 0) { failStore = null; throw Error('simulated read failure.'); }
        return structuredClone([...m.values()]);
      }),
      get: (id) => req((m) => structuredClone(m.get(id))),
      put: (v) => {
        if (v?.[key] === undefined) throw Error('DataError');
        const copy = structuredClone(v);
        return req((m) => { m.set(copy[key], copy); return copy[key]; });
      },
      delete: (id) => req((m) => m.delete(id)),
      clear: () => req((m) => m.clear()),
      index: (field) => ({ getAll: (value) => req((m) => structuredClone([...m.values()].filter((r) => r[field] === value))) }),
    };
  }
  release() {
    const wasFirst = queue[0] === this;
    queue.splice(queue.indexOf(this), 1);
    if (wasFirst && queue[0]) later(() => queue[0].start());
  }
  finish() {
    if (this.pending || this.done || this.aborted) return;
    if (this.mode === 'readwrite' && faults.commit) {
      this.error = faults.commit;
      faults.commit = null;
      this.abort();
      return;
    }
    this.done = true;
    if (this.mode === 'readwrite') for (const n of this.names) rows[n] = this.stage[n];
    this.oncomplete?.();
    this.release();
  }
  abort() {
    if (this.aborted || this.done) return;
    this.aborted = true;
    later(() => { this.onabort?.(); this.release(); });
  }
}
globalThis.indexedDB = {
  open: () => {
    faults.opens++;
    const r = {};
    later(() => {
      const db = {
        closed: false,
        close() { this.closed = true; },
        transaction(n, m) {
          const error = faults.transaction.shift();
          if (error) throw new DOMException('simulated transaction failure', error);
          if (this.closed) throw new DOMException('closed', 'InvalidStateError');
          return new Tx(n, m);
        },
      };
      faults.connections.push(db);
      r.result = db;
      r.onsuccess?.();
    });
    return r;
  },
};
