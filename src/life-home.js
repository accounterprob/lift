// Life's Home on the phone: a copy of the Mac's Life Home (life-phone.json, picked with Update) plus the owner's
// edits, kept as ops (add / check / del / hide / nospend) that go back to the Mac in life-changes-*.json.
// Every op has an id; the Mac lists the ids it applied in the next life-phone.json and the phone drops them.
// The Mac side is Life's app/home.js (syncPhone). No personal content lives in this repo: it all comes from the file.

export const SNAP_KEY = 'lifehome.snapshot';
export const OPS_KEY = 'lifehome.ops';
export const SENT_KEY = 'lifehome.sentAt';
export const AREAS = [['study', 'Study'], ['money', 'Money'], ['health', 'Health']];
export const NAMES = { study: 'Study', money: 'Money', health: 'Health', books: 'Books' };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const str = (v) => (typeof v === 'string' ? v : '');
const arr = (v) => (Array.isArray(v) ? v : []);
const pad = (n) => String(n).padStart(2, '0');

export const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function loadJSON(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
}
export function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

/** Parse a picked file. Returns { snapshot } or { error } (a friendly sentence). */
export function parseSnapshot(text) {
  let doc;
  try { doc = JSON.parse(text); } catch { return { error: "That file can't be read. Pick life-phone.json." }; }
  if (doc && (Array.isArray(doc.workouts) || Array.isArray(doc.sets) || Array.isArray(doc.exercises))) {
    return { error: "That's a workout backup. Pick life-phone.json." };
  }
  if (!doc || doc.kind !== 'life-phone' || doc.v !== 1 || !Array.isArray(doc.todo) || !Array.isArray(doc.mine) || Number.isNaN(Date.parse(doc.at))) {
    return { error: "That isn't a Life file. Pick life-phone.json." };
  }
  const list = (v) => arr(v).filter((i) => i && str(i.title)).map((i) => ({ title: i.title, detail: str(i.detail) }));
  const notes = {};
  // Each app's detail page: display-ready sections built by that app on the Mac (window.lifePhone there).
  const sections = (v) => arr(v).filter((s) => s && typeof s === 'object').map((s) => ({
    title: str(s.title), heading: str(s.heading), note: str(s.note),
    stats: arr(s.stats).filter((x) => x && str(x.label)).map((x) => ({ label: x.label, value: str(x.value), note: str(x.note) })),
    rows: arr(s.rows).filter((x) => x && str(x.title)).map((x) => ({ title: x.title, sub: str(x.sub), value: str(x.value) })),
  })).filter((s) => s.title || s.heading || s.stats.length || s.rows.length);
  const apps = Object.fromEntries(Object.keys(NAMES).map((k) => [k, sections(doc.apps?.[k])]));
  for (const [key] of AREAS) notes[key] = { good: list(doc.notes?.[key]?.good), improve: list(doc.notes?.[key]?.improve) };
  return {
    snapshot: {
      at: doc.at,
      applied: arr(doc.applied).map(String),
      todo: doc.todo.filter((r) => r && str(r.title)).map((r) => ({
        key: str(r.key), tag: str(r.tag), title: r.title, note: str(r.note),
        copy: str(r.copy) || null, mac: str(r.mac) || null,
        days: arr(r.days).filter((d) => DAY.test(d)), noneLabel: str(r.noneLabel) || null,
        hide: arr(r.hide).map(String),
      })),
      mine: doc.mine.filter((t) => t && str(t.id) && str(t.text)).map((t) => ({ id: t.id, text: t.text, done: DAY.test(t.done) ? t.done : null })),
      notes,
      apps,
      books: arr(doc.books).filter((i) => i && str(i.label) && str(i.value)).map((i) => ({ label: i.label, value: i.value, note: str(i.note) })),
    },
  };
}

/** What Home shows: the snapshot with every stored op applied on top, in order. */
export function applyOps(snapshot, ops, today = localDay()) {
  if (!snapshot) return null;
  let mine = snapshot.mine.map((t) => ({ ...t }));
  const hidden = new Set();
  const marked = new Set();
  for (const o of arr(ops)) {
    if (o.op === 'add' && o.item?.id && !mine.some((t) => t.id === o.item.id)) mine.push({ id: o.item.id, text: o.item.text, done: null });
    else if (o.op === 'check') mine = mine.map((t) => (t.id === o.item ? { ...t, done: o.done || null } : t));
    else if (o.op === 'del') mine = mine.filter((t) => t.id !== o.item);
    else if (o.op === 'hide') arr(o.keys).forEach((k) => hidden.add(k));
    else if (o.op === 'nospend') arr(o.days).forEach((d) => marked.add(d));
  }
  return {
    ...snapshot,
    todo: snapshot.todo.filter((r) => !r.hide.some((k) => hidden.has(k)) && !(r.days.length && r.days.every((d) => marked.has(d)))),
    mine: mine.filter((t) => !t.done || t.done >= today), // a checked to-do stays until its day ends
  };
}

/** Drop ops the Mac already merged. */
export function pruneOps(ops, applied) {
  const done = new Set(arr(applied));
  return arr(ops).filter((o) => !done.has(o.id));
}

let seq = 0;
export const newId = (prefix, now = Date.now()) => `${prefix}${now.toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const makeOp = (fields, now = Date.now()) => ({ id: newId('o', now), ...fields });

/** The file "Send to Mac" downloads. */
export function changesFile(ops, now = new Date()) {
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return { name: `life-changes-${stamp}.json`, doc: { kind: 'life-changes', v: 1, at: now.toISOString(), ops: arr(ops) } };
}

const clock = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
/** "Just now", "5 min ago", "3:42 PM", "Yesterday 9:14 PM", "Mon 9:14 PM", "Nov 20". */
export function relTime(iso, now = new Date()) {
  const d = new Date(iso);
  const mins = Math.round((now - d) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const days = Math.round((new Date(`${localDay(now)}T12:00`) - new Date(`${localDay(d)}T12:00`)) / 864e5);
  if (days <= 0) return `Today ${clock(d)}`;
  if (days === 1) return `Yesterday ${clock(d)}`;
  if (days < 7) return `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${clock(d)}`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
export const isStale = (iso, now = new Date()) => now - new Date(iso) > 24 * 3600e3;
export const sentLabel = (iso) => clock(new Date(iso));
