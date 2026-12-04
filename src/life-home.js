// Life's Home on the phone: a copy of the Mac's Life Home (life-phone.json, picked with Update) plus the owner's
// edits, kept as ops (hide / nospend; custom to-dos were removed 2026-11-29) that go back to the Mac in life-changes-*.json.
// Every op has an id; the Mac lists the ids it applied in the next life-phone.json and the phone drops them.
// The Mac side is Life's app/home.js (syncPhone). No personal content lives in this repo: it all comes from the file.

export const SNAP_KEY = 'lifehome.snapshot';
export const OPS_KEY = 'lifehome.ops';
export const SENT_KEY = 'lifehome.sentAt';
export const NAMES = { study: 'Study', money: 'Money', health: 'Health', library: 'Library', career: 'Career' };

// Old name kept: saved phone files / snapshots may still have apps.books.
const appId = (id) => id === 'books' ? 'library' : id; // old name kept: saved check operations

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^\d{2}:\d{2}$/;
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
  if (!doc || doc.kind !== 'life-phone' || doc.v !== 1 || !Array.isArray(doc.todo) || Number.isNaN(Date.parse(doc.at))) {
    return { error: "That isn't a Life file. Pick life-phone.json." };
  }
  const apps = Object.fromEntries(Object.keys(NAMES).map((k) => [k, appPage(doc.apps?.[k] ?? (k === 'library' ? doc.apps?.books : undefined))]));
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
      calendar: calendarOf(doc.calendar),
      apps,
      // Old name kept: saved data (book-summary field).
      books: arr(doc.books).filter((i) => i && str(i.label) && str(i.value)).map((i) => ({ label: i.label, value: i.value, note: str(i.note) })),
    },
  };
}

// ---------- Calendar (read-only copy of the Mac's Home calendar, 2026-12-01; replaced the Life notes) ----------
//   calendar: { at, days: [{ date: 'YYYY-MM-DD', events: [{ title, calendar, color: '#RRGGBB', allDay, start: 'HH:MM', end: 'HH:MM', location, notes, url }] }],
//     range: { from, to } = the Mac's typical wake to bedtime (from sleep): the hours every day shows, widened for events
//       in the next two weeks (stableHours),
//     today: { date, todos: [{ tag, app, title, at: 'HH:MM', due, block? }] },   the Mac's timed to-dos for that day
//       (block: the event title it's drawn in when there's room, e.g. Health's meals in Dinner; 2026-12-04)
//     study: [{ date, at: 'HH:MM', rows: [{ key, label }] }],   Study's classes in the Study block starting at `at` that day
//       (key = a To do row with Copy, today only; those rows show there instead of in the list; later days: the plan),
//     (copy on a to-do or a later day's row: its key in `copies`, so Copy works before it's due; 2026-12-04)
//     copies: { key: prompt text },   the calendar's Copy texts: today's timed to-dos ('health|meals:...'), each class ('study:<id>')
//     exams: [{ date, cls, ready }],   readiness % for that class's EXAM/FINAL block that day,
//     sleep: [{ date, wake, bed, wakeUsual, bedUsual }],   wake-up and bedtime (usual = no night recorded: dashed)
//     other: { label, color, days: [{ date, events }], range: { from, to } } }   one more person's calendar (same event
//       shape) and the hours with it, added only while Home's pill named `label` is on (2026-12-02)
// The past year, today and the next year as of `at` (2026-12-02; was 2 weeks back, 7 days ahead); the Mac already left out the calendars Home hides. null = none sent.
const calDaysOf = (list) => arr(list).filter((d) => d && DAY.test(d.date)).map((d) => ({
  date: d.date,
  events: arr(d.events).filter((e) => e && str(e.title)).map((e) => ({
    title: e.title, calendar: str(e.calendar), color: /^#[0-9A-F]{6}$/i.test(e.color) ? e.color : '', allDay: !!e.allDay,
    start: HM.test(e.start) ? e.start : '', end: HM.test(e.end) ? e.end : '', location: str(e.location),
    notes: str(e.notes), url: /^https?:\/\//.test(str(e.url)) ? e.url : '',
  })),
}));
const rangeOf = (r) => (Number.isFinite(r?.from) && Number.isFinite(r?.to) && r.from >= 0 && r.to <= 1440 && r.to - r.from >= 120 ? { from: r.from, to: r.to } : null);
export function calendarOf(c) {
  if (!c || typeof c !== 'object' || Number.isNaN(Date.parse(c.at))) return null;
  return {
    at: c.at,
    days: calDaysOf(c.days),
    range: rangeOf(c.range),
    other: c.other && typeof c.other === 'object' && str(c.other.label) ? {
      label: c.other.label, color: /^#[0-9A-F]{6}$/i.test(c.other.color) ? c.other.color : '', range: rangeOf(c.other.range),
      days: calDaysOf(c.other.days).map((d) => ({ ...d, events: d.events.map((e) => ({ ...e, other: true })) })).filter((d) => d.events.length),
    } : null,
    today: c.today && DAY.test(c.today.date) ? {
      date: c.today.date,
      allday: arr(c.today.allday).map(String),
      todos: arr(c.today.todos).filter((t) => t && str(t.title) && HM.test(t.at)).map((t) => ({ tag: str(t.tag), app: str(t.app), title: t.title, at: t.at, due: !!t.due, ...(str(t.block) ? { block: str(t.block) } : {}), ...(str(t.copy) ? { copy: str(t.copy) } : {}) })),
    } : null,
    study: arr(c.study).filter((s) => s && DAY.test(s.date) && HM.test(s.at)).map((s) => ({ date: s.date, at: s.at,
      rows: arr(s.rows).filter((r) => r && str(r.label)).map((r) => ({ key: str(r.key), label: r.label, ...(str(r.copy) ? { copy: str(r.copy) } : {}) })) })).filter((s) => s.rows.length),
    copies: c.copies && typeof c.copies === 'object' ? Object.fromEntries(Object.entries(c.copies).filter(([k, v]) => str(k) && str(v))) : {},
    exams: arr(c.exams).filter((x) => x && DAY.test(x.date) && str(x.cls) && Number.isFinite(x.ready)).map((x) => ({ date: x.date, cls: x.cls, ready: x.ready })),
    sleep: arr(c.sleep).filter((s) => s && DAY.test(s.date)).map((s) => ({ date: s.date, wake: HM.test(s.wake) ? s.wake : '', bed: HM.test(s.bed) ? s.bed : '', wakeUsual: !!s.wakeUsual, bedUsual: !!s.bedUsual })),
  };
}
/** Every day in the copy, oldest first (the Mac sends the past year and the next year), with today added (empty)
 * if the copy lacks it. Home starts on today; ‹ › step back into past days too (Colin, 2026-12-01). */
export function calendarDays(cal, today = localDay(), withOther = false) {
  if (!cal) return null;
  const days = cal.days.map((d) => ({ ...d, events: d.events.slice() }));
  // The other calendar's events (its pill on): onto their days; a day only it has is added.
  const byDate = new Map(days.map((d) => [d.date, d])); // (2026-12-02, speed: was a search through every day per day)
  if (withOther) for (const b of cal.other?.days || []) { const d = byDate.get(b.date); if (d) d.events.push(...b.events); else days.push({ date: b.date, events: b.events.slice() }); }
  if (!days.some((d) => d.date === today)) days.push({ date: today, events: [] });
  return days.sort((a, b) => (a.date < b.date ? -1 : 1));
}
const mins = (hm) => { const [h, m] = String(hm).split(':').map(Number); return h * 60 + (m || 0); };
/** One day as a timeline (like Apple Calendar's Day view): timed events with start/finish minutes and a column where
 * they overlap (col of cols), all-day events apart, and the minutes to draw: base (the waking day; default 7 AM to
 * 10 PM) stretched to the hour around any earlier or later event. */
export function dayLayout(events, base = { from: 7 * 60, to: 22 * 60 }) {
  const timed = events.filter((e) => !e.allDay && e.start && e.end).map((e) => ({ e, s: mins(e.start), f: Math.max(mins(e.end), mins(e.start) + 15) }))
    .sort((a, b) => a.s - b.s || b.f - a.f);
  const out = []; let group = [], ends = [], groupEnd = -1;
  const flush = () => { group.forEach((x) => { x.cols = ends.length; out.push(x); }); group = []; ends = []; };
  for (const x of timed) {
    if (x.s >= groupEnd) flush();
    let c = ends.findIndex((end) => end <= x.s);
    if (c < 0) { c = ends.length; ends.push(0); }
    ends[c] = x.f; x.col = c; group.push(x); groupEnd = Math.max(groupEnd, x.f);
  }
  flush();
  return { allDay: events.filter((e) => e.allDay), timed: out,
    from: Math.min(base.from, ...timed.map((x) => Math.floor(x.s / 60) * 60)), to: Math.max(base.to, ...timed.map((x) => Math.ceil(x.f / 60) * 60)) };
}
/** The hours every day shows (2026-12-04: they stay put while swiping, so days line up to compare; was each day's own
 *  first start to last end): `fallback` (the Mac's usual waking day; none: 7 AM to 10 PM), widened for any event from
 *  `today` through two weeks ahead, to the half hour. Same rule as the Mac's viewRange. */
export function stableHours(days, today = localDay(), fallback) {
  const end = new Date(`${today}T12:00:00`); end.setDate(end.getDate() + 14);
  const hi = localDay(end);
  let a = fallback?.from ?? 420, b = fallback?.to ?? 1320;
  for (const d of days || []) if (d?.date >= today && d.date <= hi) for (const e of d.events || []) if (!e.allDay && e.start && e.end) { a = Math.min(a, mins(e.start)); b = Math.max(b, mins(e.end)); }
  return { from: Math.floor(a / 30) * 30, to: Math.min(1440, Math.ceil(b / 30) * 30) };
}
/** To do keys shown inside today's Study block instead of the list (only when that copy is today's). */
export function placedKeys(cal, today = localDay()) {
  const day = cal?.days?.find((d) => d.date === today);
  return new Set(arr(cal?.study).filter((s) => s.date === today && day?.events.some((e) => e.title === 'Study' && e.start === s.at))
    .flatMap((s) => s.rows.map((r) => r.key)).filter(Boolean));
}
/** Text color for a solid calendar color: dark on light colors (yellow), white otherwise. */
export function ink(hex) {
  if (!/^#[0-9A-F]{6}$/i.test(hex || '')) return '#fff';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#141414' : '#fff';
}
/** '13:05' -> '1:05 PM'; '24:00' (an event running past midnight) -> '12:00 AM'. */
export function clock12(hm) {
  const [h, m] = String(hm).split(':').map(Number);
  return `${h % 12 || 12}:${pad(m || 0)} ${h < 12 || h === 24 ? 'AM' : 'PM'}`;
}

// ---------- App pages (one format for every Mac app) ----------
// Each Mac app's window.lifePhone() returns its page, mirroring its tabs on the Mac:
//   { sub: 'status line', tabs: [{ label: 'Overview', sections: [Section] }] }
//   Section = { title?, heading?, note?,
//     cards?: [{ label, value, unit?, note?, tone?, spark?: [numbers] }],      stat cards (the Mac's metric tiles)
//     chart?: { unit?, legend?: [names], bars: [{ label, value, stack?: [numbers] }] },   bar chart (stacks share the legend)
//     rows?: [{ title, sub?, value?, tone?, bar?: 0-100, mark?: 0-100, items?: [{ title, sub?, value? }],  list; items expand
//              tab?: 'Tab label'   tapping the row opens that tab of the same page (items then always show)
//              check?: { app, key, done } }] }   a check mark the owner can tap: becomes op 'check' {app, key, done},
//              which the Mac hands to that app's window.lifeCheck(key, done) (e.g. Library's study sessions)
//   tone: good | warn | bad. A plain array of sections (the first version) is one untitled tab.
const TONES = new Set(['good', 'warn', 'bad']);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pct = (v) => (num(v) == null ? null : Math.max(0, Math.min(100, v)));
const line = (x) => ({ title: x.title, sub: str(x.sub), value: str(x.value) });
function section(s) {
  const bars = arr(s.chart?.bars).filter((b) => b && typeof b === 'object').slice(-62);
  return {
    title: str(s.title), heading: str(s.heading), note: str(s.note),
    cards: arr(s.cards ?? s.stats).filter((x) => x && str(x.label)).map((x) => ({
      label: x.label, value: str(x.value), unit: str(x.unit), note: str(x.note), tone: TONES.has(x.tone) ? x.tone : '',
      spark: arr(x.spark).map(num).filter((v) => v != null).slice(-120),
    })),
    chart: bars.length ? { unit: str(s.chart.unit), legend: arr(s.chart.legend).map(String).slice(0, 6), bars: bars.map((b) => ({ label: str(b.label), value: num(b.value) ?? 0, stack: arr(b.stack).map((v) => Math.max(0, num(v) ?? 0)).slice(0, 6) })) } : null,
    rows: arr(s.rows).filter((x) => x && str(x.title)).map((x) => ({
      ...line(x), tone: TONES.has(x.tone) ? x.tone : '', tab: str(x.tab), bar: pct(x.bar), mark: pct(x.mark), items: arr(x.items).filter((i) => i && str(i.title)).map(line),
      ...(str(x.check?.app) && str(x.check?.key) ? { check: { app: appId(x.check.app), key: x.check.key, done: !!x.check.done } } : {}),
    })),
  };
}
export function appPage(v) {
  const tabs = Array.isArray(v) ? [{ label: '', sections: v }] : arr(v?.tabs);
  return {
    sub: Array.isArray(v) ? '' : str(v?.sub),
    tabs: tabs.filter((t) => t && typeof t === 'object').map((t) => ({
      label: str(t.label),
      sections: arr(t.sections).filter((s) => s && typeof s === 'object').map(section).filter((s) => s.title || s.heading || s.cards.length || s.chart || s.rows.length),
    })).filter((t) => t.sections.length),
  };
}

/** A snapshot saved by an older version (e.g. app pages as plain section lists) in today's shape. */
export function normalizeStored(snap) {
  if (!snap || typeof snap !== 'object') return null;
  // Old name kept: saved data (book-summary field).
  return { ...snap, todo: arr(snap.todo), books: arr(snap.books), applied: arr(snap.applied), calendar: calendarOf(snap.calendar),
    apps: Object.fromEntries(Object.keys(NAMES).map((k) => [k, appPage(snap.apps?.[k] ?? (k === 'library' ? snap.apps?.books : undefined))])) };
}

/** What Home shows: the snapshot with the owner's stored edits (hide, Nothing to add, check marks) applied on top. */
export function applyOps(snapshot, ops) {
  if (!snapshot) return null;
  const hidden = new Set();
  const marked = new Set();
  const checks = new Map(); // "app|key" -> done; the latest tap wins
  for (const o of arr(ops)) {
    if (o.op === 'hide') arr(o.keys).forEach((k) => hidden.add(k));
    else if (o.op === 'nospend') arr(o.days).forEach((d) => marked.add(d));
    else if (o.op === 'check') checks.set(`${appId(o.app)}|${o.key}`, !!o.done);
  }
  const todo = snapshot.todo.filter((r) => !r.hide.some((k) => hidden.has(k)) && !(r.days.length && r.days.every((d) => marked.has(d))));
  if (!checks.size || !snapshot.apps) return { ...snapshot, todo };
  const row = (r) => {
    const id = r.check && `${r.check.app}|${r.check.key}`;
    if (!id || !checks.has(id) || checks.get(id) === r.check.done) return r;
    const done = checks.get(id);
    return { ...r, check: { ...r.check, done }, value: done ? 'Done' : '', tone: done ? 'good' : '' };
  };
  const apps = Object.fromEntries(Object.entries(snapshot.apps).map(([k, page]) => [k, { ...page,
    tabs: arr(page?.tabs).map((t) => ({ ...t, sections: t.sections.map((s) => ({ ...s, rows: s.rows.map(row) })) })) }]));
  return { ...snapshot, todo, apps };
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
