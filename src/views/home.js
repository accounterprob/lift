import { esc } from '../utils.js';
import {
  SNAP_KEY, OPS_KEY, SENT_KEY, NAMES, normalizeStored, loadJSON, saveJSON, parseSnapshot, applyOps, pruneOps,
  makeOp, changesFile, relTime, isStale, sentLabel, localDay, calendarDays, dayLayout, clock12, ink, placedKeys,
} from '../life-home.js';

// Life's Home: the Mac's to-dos (hiding one or Nothing to add goes back to the Mac with Send), the calendar
// (a day timeline, Today first; read-only), and a heading per app that opens its page. Logic and file formats: src/life-home.js.

const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function renderHomeTab(ctx) {
  const root = ctx.container;
  const onClick = (e) => handleClick(ctx, e);
  root.addEventListener('click', onClick);
  // A sideways swipe on the calendar steps a day, like ‹ › (Colin, 2026-12-01: same as the Mac's trackpad).
  let sx = 0, sy = 0, on = false;
  const down = (e) => { on = !!e.target.closest('.life-cal'); if (on) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; } };
  const up = (e) => {
    if (!on || !calNav || !ctx.isCurrent()) return;
    on = false;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const j = calNav.i + (dx < 0 ? 1 : -1);
    if (j < 0 || j >= calNav.dates.length) return;
    calSel = calNav.dates[j]; closeEvent();
    const y = root.scrollTop; draw(ctx); root.scrollTop = y;
  };
  root.addEventListener('touchstart', down, { passive: true });
  root.addEventListener('touchend', up, { passive: true });
  ctx.onDispose(() => { root.removeEventListener('click', onClick); root.removeEventListener('touchstart', down); root.removeEventListener('touchend', up); });
  draw(ctx);
  return () => ctx.dispose();
}

const state = () => {
  const snapshot = normalizeStored(loadJSON(SNAP_KEY, null)); // may be from an older version
  const ops = loadJSON(OPS_KEY, []);
  return { snapshot, ops, view: applyOps(snapshot, ops) };
};
// A new edit means there's something unsent again (sending everything again is safe: the Mac skips applied ids).
const addOp = (fields) => { saveJSON(OPS_KEY, [...loadJSON(OPS_KEY, []), makeOp(fields)]); saveJSON(SENT_KEY, null); };

// Size an hour so the day fits the screen once scrolled to the calendar heading (Colin, 2026-12-01: see the whole
// day without scrolling). Nothing above the timeline depends on the hour size, so one redraw settles it; 28-72 px.
function fitCalendar(ctx, depth = 0) {
  const root = ctx.container, head = root.querySelector('.life-cal-head'), tl = root.querySelector('.life-cal .tl');
  if (!head || !tl || !calHours || depth > 2) return;
  const cs = getComputedStyle(root), visible = root.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) + 16;
  const above = tl.getBoundingClientRect().top - head.getBoundingClientRect().top;
  const h = Math.max(28, Math.min(72, Math.floor((visible - above - 12) / calHours)));
  if (Math.abs(h - HOUR) >= 1) { HOUR = h; const y = root.scrollTop; draw(ctx, depth + 1); root.scrollTop = y; }
}

function draw(ctx, depth = 0) {
  if (!ctx.isCurrent()) return;
  ctx.setTitle('Home');
  ctx.setBack(null);
  openApp = null;
  const { view, ops } = state();
  const picker = '<input type="file" id="life-file" accept=".json,application/json" hidden>';
  if (!view) {
    ctx.container.innerHTML = `<div class="empty-state life-start"><div class="empty-icon">⌂</div><h2>Your Life Home</h2>
      <p>Open Life on your Mac once. It saves life-phone.json to Lift/backups in iCloud Drive. Tap Update and pick that file.</p>
      <button class="btn-primary life-start-btn" data-act="update">Update</button></div>${picker}`;
    return;
  }
  ctx.container.innerHTML = `<div class="life-home">
    <div class="life-status${isStale(view.at) ? ' stale' : ''}"><span>Updated ${esc(relTime(view.at))}</span><button class="life-pill" data-act="update">Update</button></div>
    <div class="section">To do</div>
    <div class="list life-todo">${todoRows(view)}</div>
    ${sendBlock(ops)}
    ${calendarBlock(view)}
    <div class="section">Apps</div>
    <div class="life-notes-list">${['study', 'money', 'health', 'career', 'books'].map((k) => headBlock(view, k)).join('')}</div>
  </div>${picker}`;
  fitCalendar(ctx, depth);
}

function todoRows(view) {
  const placed = placedKeys(view.calendar); // Study's classes shown in today's Study block
  if (!view.todo.some((r) => !placed.has(r.key))) return '<div class="life-empty">All caught up.</div>';
  return view.todo.map((r, i) => {
    if (placed.has(r.key)) return '';
    const main = r.copy ? `<button class="life-pill primary" data-copy="${i}">Copy for Claude</button>` : r.mac ? `<span class="life-mac">${esc(r.mac)}</span>` : '';
    const none = r.noneLabel && r.days.length ? `<button class="life-pill" data-none="${i}">${esc(r.noneLabel)}</button>` : '';
    return `<div class="list-row life-row"><div class="row-main">
      ${r.tag ? `<span class="life-tag">${esc(r.tag)}</span>` : ''}<div class="row-title">${esc(r.title)}</div>${r.note ? `<div class="row-subtitle">${esc(r.note)}</div>` : ''}
      <div class="life-actions">${main}${none}</div></div>
      <button class="life-x" data-hide="${i}" aria-label="Hide ${esc(r.title)}">×</button></div>`;
  }).join('');
}

function sendBlock(ops) {
  if (!ops.length) return '';
  const sent = loadJSON(SENT_KEY, null);
  const n = ops.length;
  const label = sent ? `Sent at ${sentLabel(sent)}. Send again` : `Send ${n} ${n === 1 ? 'change' : 'changes'} to your Mac`;
  const hint = sent ? 'Your Mac picks it up while Life is open there.' : 'Saves a small file to iCloud for Life on your Mac.';
  return `<div class="life-send"><button class="btn-secondary" data-act="send">${esc(label)}</button><p>${hint}</p></div>`;
}

// Calendar (2026-12-01; replaced the Life notes): the Mac's copy, one day as a timeline like Apple Calendar's Day view
// (Colin: not a list), Today first, ‹ › through the next 7 days. Read-only.
let calSel = '';
let HOUR = 48; // px per hour; fitCalendar sets it so the day fits the screen once scrolled to the calendar
const hourLabel = (h) => (h === 12 ? 'Noon' : h % 24 === 0 ? '12 AM' : `${h % 12} ${h < 12 ? 'AM' : 'PM'}`);
const shortClock = (hm) => clock12(hm).replace(':00 ', ' ');
const toMin = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
// Solid color blocks like a planner (Colin, 2026-12-01, from a screenshot he liked); the Mac's timed to-dos as pills.
let calHours = 0;
let calNav = null; // { dates, i }: the day drawn, for swiping
// Sleep (2026-12-01): striped above the wake-up and below bedtime; usual times (no night recorded) a dashed line.
function sleepHTML(s, px, from, to, bedMin) {
  if (!s) return '';
  let out = '';
  if (s.wake) out += `<div class="tl-sleep wake${s.wakeUsual ? ' usual' : ''}" style="top:0;height:${px(Math.max(from, toMin(s.wake))) - px(from)}px"><span>${s.wakeUsual ? 'Usually up' : 'Woke'} ${esc(clock12(s.wake))}</span></div>`;
  if (s.bed) {
    const b = bedMin(s.bed), y = b < to ? px(b) : px(to) - 14;
    out += `<div class="tl-sleep bed${s.bedUsual ? ' usual' : ''}${b < to ? '' : ' late'}" style="top:${y}px;height:${px(to) - y}px"><span>${s.bedUsual ? 'Usually asleep' : 'Asleep'} ${esc(clock12(s.bed))}</span></div>`;
  }
  return out;
}
let calEvents = []; // events drawn, by data-ev index, for the details sheet
const evRef = (e, date) => calEvents.push({ ...e, date }) - 1;
function calendarBlock(view) {
  calEvents = [];
  const today = localDay(), days = calendarDays(view.calendar, today);
  if (!days) return '<div class="section">Today</div><div class="life-empty">Your calendar shows here once Life on your Mac sends it. Tap Update.</div>';
  const t0 = days.findIndex((d) => d.date === today);
  const tomorrow = (() => { const x = new Date(`${today}T12:00:00`); x.setDate(x.getDate() + 1); return localDay(x); })();
  let i = calSel ? days.findIndex((d) => d.date === calSel) : t0; if (i < 0) i = t0;
  calNav = { dates: days.map((x) => x.date), i };
  const day = days[i], date = new Date(`${day.date}T12:00:00`), extra = view.calendar.today?.date === day.date ? view.calendar.today : null;
  const d = new Date(), nowM = d.getHours() * 60 + d.getMinutes(), nowHM = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const L = dayLayout(day.events, view.calendar.range || undefined);
  // Room for the day's sleep marks: wake-up and bedtime inside the view, with ~20 min for their labels.
  const sl = (view.calendar.sleep || []).find((s) => s.date === day.date), bedMin = (t) => { const m = toMin(t); return m < 720 ? m + 1440 : m; };
  if (sl?.wake) { const w = toMin(sl.wake); let f = Math.floor(w / 30) * 30; if (w - f < 20) f -= 30; L.from = Math.min(L.from, Math.max(0, f)); }
  if (sl?.bed && bedMin(sl.bed) < 1440) { const b = bedMin(sl.bed); let t2 = Math.ceil(b / 30) * 30; if (t2 - b < 20) t2 += 30; L.to = Math.max(L.to, Math.min(1440, t2)); }
  const px = (m) => ((m - L.from) / 60) * HOUR;
  calHours = (L.to - L.from) / 60;
  const hours = []; for (let h = Math.ceil(L.from / 60); h <= Math.floor(L.to / 60); h++) hours.push(`<div class="tl-hour" style="top:${px(h * 60)}px"><span>${hourLabel(h)}</span></div>`);
  const isToday = i === t0, blocks = (view.calendar.study || []).filter((s) => s.date === day.date);
  const evs = L.timed.map((x) => {
    const e = x.e, h = Math.max(px(x.f) - px(x.s) - 2, 16), mine = e.title === 'Study' ? blocks.find((s) => s.at === e.start) : null;
    const size = mine ? '' : h < 30 ? 'short' : h < 50 ? 'mid' : '';
    const time = `${shortClock(e.start)} – ${shortClock(e.end)}`, bg = e.color || '#8E8E93';
    const exam = /\b(EXAM|FINAL)\b/i.test(e.title) && (view.calendar.exams || []).find((y) => y.date === day.date && e.title.includes(y.cls)), ready = exam ? `${exam.ready}% ready` : '';
    // Study's classes as white pills after "Study  time" (today: points left + Copy; later days: the plan, dashed circle).
    const classes = mine ? `<div class="tl-study"><span class="tl-study-head"><b>${esc(e.title)}</b><small>${esc(shortClock(e.start))}</small></span>${mine.rows.map((s) => { const k = s.key ? view.todo.findIndex((r) => r.key === s.key && r.copy) : -1;
      const [name, ...pts] = s.label.split(' · ');
      return `<div class="tl-study-row${s.key ? '' : ' planned'}"><i></i><span><b>${esc(name)}</b>${pts.length ? ` <em>${esc(pts.join(' · ').replace(/ left today$/, ' left'))}</em>` : ''}</span>${k >= 0 ? `<button class="tl-copy" data-copy="${k}" aria-label="Copy for Claude: ${esc(name)}">Copy</button>` : ''}</div>`; }).join('')}</div>` : '';
    const body = classes || (size === 'short' ? `<b>${esc(e.title)}</b> <small>${esc([shortClock(e.start), e.location, ready].filter(Boolean).join(' · '))}</small>`
      : size === 'mid' ? `<b>${esc(e.title)}</b><small>${esc([time, e.location, ready].filter(Boolean).join(' · '))}</small>`
      : `<b>${esc(e.title)}</b><small>${esc(time)}</small>${e.location ? `<small>${esc(e.location)}</small>` : ''}${ready ? `<small class="tl-ready">${esc(ready)}</small>` : ''}`);
    return `<div class="tl-ev${size ? ` ${size}` : ''}" data-ev="${evRef(e, day.date)}" style="--c:${bg};--ink:${ink(bg)};top:${px(x.s)}px;height:${h}px;left:calc(${x.col} * 100% / ${x.cols});width:calc(100% / ${x.cols} - 2px)">${body}</div>`;
  }).join('');
  // A to-do that was "later" when the Mac saved the copy is due once its time passes.
  const groups = {};
  for (const t of (isToday && extra ? extra.todos : [])) if (toMin(t.at) >= L.from && toMin(t.at) <= L.to) (groups[t.at] ||= []).push({ ...t, due: t.due || t.at <= nowHM });
  const marks = Object.entries(groups).map(([at, ts]) => `<div class="tl-mark" style="top:${px(toMin(at))}px">${ts.map((t) =>
    `<span class="tl-todo${t.due ? ' due' : ''}" data-app="${esc(t.app)}"><i></i>${esc(t.title)}<small>${esc(shortClock(at))}</small></span>`).join('')}</div>`).join('');
  const now = isToday && nowM >= L.from && nowM <= L.to ? `<div class="tl-now" style="top:${px(nowM)}px"><span>${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}</span></div>` : '';
  const allDay = L.allDay.length ? `<div class="tl-allday"><span>all-day</span><div>${L.allDay.map((e) => { const bg = e.color || '#8E8E93'; return `<div class="tl-chip" data-ev="${evRef(e, day.date)}" style="--c:${bg};--ink:${ink(bg)}">${esc([e.title, e.location].filter(Boolean).join(' · '))}</div>`; }).join('')}</div></div>` : '';
  return `<div class="life-cal-head"><div><div class="life-cal-name">${esc(date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }))}</div>
      <div class="life-cal-day"><span>${esc(date.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase())}</span><b${isToday ? ' class="today"' : ''}>${date.getDate()}</b>${day.date === tomorrow ? '<em>Tomorrow</em>' : ''}</div></div>
    <div class="life-cal-nav"><button class="life-pill" data-calday="${esc(days[i - 1]?.date || '')}" ${i ? '' : 'disabled'} aria-label="Previous day">‹</button><button class="life-pill" data-calday="" ${isToday ? 'disabled' : ''}>Today</button><button class="life-pill" data-calday="${esc(days[i + 1]?.date || '')}" ${days[i + 1] ? '' : 'disabled'} aria-label="Next day">›</button></div></div>
    <div class="life-cal">${day.events.length ? '' : '<div class="life-empty">Nothing on your calendar.</div>'}${allDay}<div class="tl" style="height:${px(L.to) + 10}px">${hours.join('')}<div class="tl-events">${sleepHTML(sl, px, L.from, L.to, bedMin)}${evs}${marks}</div>${now}</div></div>`;
}

// Each app: a heading that opens its page (the per-app notes went 2026-12-01 to make room for the calendar).
function headBlock(view, key) {
  return `<div class="life-notes" data-app="${key}">${areaHead(view, key, NAMES[key])}</div>`;
}

const areaHead = (view, key, name) => (view.apps?.[key]?.tabs?.length
  ? `<button class="life-notes-head life-open" data-app="${key}" aria-label="Open ${name}">${name}${CHEVRON}</button>`
  : `<div class="life-notes-head">${name}</div>`);

// ---------- App pages: one renderer for every app (format: src/life-home.js) ----------
let openApp = null;
const appTab = {}; // last tab shown per app
const clampPct = (v) => Math.max(0, Math.min(100, v));

function spark(vals) {
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * 100).toFixed(1)},${(26 - ((v - lo) / span) * 24).toFixed(1)}`).join(' ');
  return `<svg class="life-spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}"/></svg>`;
}
const cardHTML = (c) => `<div class="life-card"><div class="life-card-label">${esc(c.label)}</div>
  <div class="life-card-value">${esc(c.value)}${c.unit ? `<small>${esc(c.unit)}</small>` : ''}</div>
  ${c.note ? `<div class="life-card-note ${c.tone}">${esc(c.note)}</div>` : ''}${c.spark.length > 1 ? spark(c.spark) : ''}</div>`;

function chartHTML(ch) {
  const max = Math.max(...ch.bars.map((b) => b.value), 0) || 1, step = Math.ceil(ch.bars.length / 7);
  const bars = ch.bars.map((b) => {
    const total = b.stack.reduce((x, y) => x + y, 0);
    const parts = b.stack.length && total ? b.stack.map((v) => `<i style="height:${((v / total) * 100).toFixed(1)}%"></i>`).join('') : '<i style="height:100%"></i>';
    return `<div class="life-bar" style="height:${clampPct((b.value / max) * 100).toFixed(1)}%">${parts}</div>`;
  }).join('');
  const labels = ch.bars.map((b, i) => `<span>${i % step === 0 || i === ch.bars.length - 1 ? esc(b.label) : ''}</span>`).join('');
  const legend = ch.legend.length > 1 ? `<div class="life-legend">${ch.legend.map((l) => `<span><i></i>${esc(l)}</span>`).join('')}</div>` : '';
  return `<div class="life-chart"><div class="life-bars" aria-hidden="true">${bars}</div><div class="life-bar-labels">${labels}</div>${legend}</div>`;
}

const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// A row the owner can check off (see check in src/life-home.js): the mark sits left of the row.
function rowHTML(r) {
  if (!r.check) return rowInner(r);
  const c = r.check;
  return `<div class="life-checkrow${c.done ? ' done' : ''}"><button class="life-check" data-check-app="${esc(c.app)}" data-check-key="${esc(c.key)}" data-check-done="${c.done ? 1 : 0}"
    aria-pressed="${c.done}" aria-label="${c.done ? 'Mark not done' : 'Mark done'}: ${esc(r.title)}">${CHECK}</button>${rowInner(r)}</div>`;
}
function rowInner(r) {
  const track = r.bar != null ? `<div class="life-track"><i style="width:${r.bar}%"></i>${r.mark != null ? `<b style="left:${r.mark}%"></b>` : ''}</div>` : '';
  const inner = `<div class="row-main"><div class="row-title">${esc(r.title)}</div>${r.sub ? `<div class="row-subtitle">${esc(r.sub)}</div>` : ''}${track}</div>${r.value ? `<div class="row-trailing ${r.tone}">${esc(r.value)}</div>` : ''}`;
  if (!r.items.length) return `<div class="list-row life-detail">${inner}</div>`;
  const items = r.items.map((i) => `<div class="life-item"><div><div>${esc(i.title)}</div>${i.sub ? `<small>${esc(i.sub)}</small>` : ''}</div>${i.value ? `<span>${esc(i.value)}</span>` : ''}</div>`).join('');
  return `<div class="life-xwrap"><button class="list-row life-detail" data-expand aria-expanded="false">${inner}<span class="life-chev">${CHEVRON}</span></button><div class="life-items">${items}</div></div>`;
}

const sectionHTML = (s) => `${s.title ? `<div class="section">${esc(s.title)}</div>` : ''}${s.heading ? `<div class="life-sub">${esc(s.heading)}</div>` : ''}${
  s.cards.length ? `<div class="life-cards">${s.cards.map(cardHTML).join('')}</div>` : ''}${s.chart ? chartHTML(s.chart) : ''}${
  s.rows.length ? `<div class="list">${s.rows.map(rowHTML).join('')}</div>` : ''}${s.note ? `<p class="life-note">${esc(s.note)}</p>` : ''}`;

// One app's page, read-only: its tabs (like the Mac app's), then that tab's sections.
function drawApp(ctx, key, tab = appTab[key] || 0, keepScroll = false) {
  const { view } = state();
  if (!ctx.isCurrent() || !view) return;
  const page = view.apps?.[key] || { sub: '', tabs: [] };
  tab = Math.min(tab, Math.max(0, page.tabs.length - 1));
  openApp = key; appTab[key] = tab;
  ctx.setTitle(NAMES[key] || 'Life');
  ctx.setBack(() => { openApp = null; draw(ctx); });
  const tabs = page.tabs.length > 1 ? `<div class="life-tabs" role="tablist">${page.tabs.map((t, i) => `<button class="life-tab" role="tab" data-tab-i="${i}" aria-selected="${i === tab}">${esc(t.label || NAMES[key])}</button>`).join('')}</div>` : '';
  const body = (page.tabs[tab]?.sections || []).map(sectionHTML).join('')
    || `<div class="empty-state"><h2>Nothing yet</h2><p>Open ${esc(NAMES[key])} in Life on your Mac, then tap Update.</p></div>`;
  ctx.container.innerHTML = `<div class="life-home life-app" data-app="${key}">${page.sub ? `<p class="life-app-sub">${esc(page.sub)}</p>` : ''}${tabs}${body}${sendBlock(loadJSON(OPS_KEY, []))}<p class="life-note life-asof">Updated ${esc(relTime(view.at))}</p></div>`;
  if (!keepScroll) ctx.container.scrollTop = 0;
}

// Tapping an event shows a popup by it, like Apple Calendar's (Colin, 2026-12-01): no dimming, a tap anywhere else or
// scrolling closes it. Only what the block doesn't show (no date, time or calendar): title, location, notes, link.
const linkify = (text) => esc(text).replace(/https?:\/\/[^\s<>"']+/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
const closeEvent = () => document.querySelector('.ev-pop')?.remove();
function showEvent(e, anchor) {
  closeEvent();
  const pop = document.createElement('div');
  pop.className = 'ev-pop';
  pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', e.title);
  pop.style.setProperty('--c', e.color || '#8E8E93');
  pop.innerHTML = `<h3>${esc(e.title)}</h3>${e.location ? `<p class="ev-loc">${esc(e.location)}</p>` : ''}
    ${e.notes ? `<div class="ev-notes">${linkify(e.notes)}</div>` : ''}${e.url ? `<p class="ev-url"><a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">${esc(e.url)}</a></p>` : ''}`;
  document.body.append(pop);
  // Below the event if it fits, else above it, else as low as it fits.
  const r = anchor.getBoundingClientRect(), h = pop.offsetHeight, vh = window.innerHeight, gap = 8;
  const top = r.bottom + gap + h <= vh - 70 ? r.bottom + gap : r.top - gap - h >= 8 ? r.top - gap - h : Math.max(8, vh - 70 - h);
  pop.style.top = `${top}px`;
}
document.addEventListener('pointerdown', (e) => { const p = document.querySelector('.ev-pop'); if (p && !p.contains(e.target)) closeEvent(); }, true);
document.addEventListener('scroll', (e) => { const p = document.querySelector('.ev-pop'); if (p && !p.contains(e.target)) closeEvent(); }, true);

function handleClick(ctx, e) {
  const evEl = e.target.closest('[data-ev]');
  if (evEl && !e.target.closest('button') && ctx.isCurrent()) { const x = calEvents[+evEl.dataset.ev]; if (x) showEvent(x, evEl); return; }
  const t = e.target.closest('button');
  if (!t || !ctx.isCurrent()) return;
  const { view } = state();
  const d = t.dataset;
  if (d.act === 'update') { pickFile(ctx); return; }
  if (d.act === 'send') { send(ctx); return; }
  if (d.calday != null) { calSel = d.calday; draw(ctx); return; }
  if (d.app) { drawApp(ctx, d.app); return; }
  if (d.tabI != null && openApp) { drawApp(ctx, openApp, +d.tabI); return; }
  if (d.checkKey && openApp) {
    // Keep open rows open across the redraw.
    const open = [...ctx.container.querySelectorAll('.life-xwrap.open')].map((w) => [...ctx.container.querySelectorAll('.life-xwrap')].indexOf(w));
    addOp({ op: 'check', app: d.checkApp, key: d.checkKey, done: d.checkDone !== '1' });
    drawApp(ctx, openApp, appTab[openApp], true);
    const wraps = ctx.container.querySelectorAll('.life-xwrap');
    for (const i of open) { const w = wraps[i]; if (w) { w.classList.add('open'); w.querySelector('[data-expand]')?.setAttribute('aria-expanded', 'true'); } }
    return;
  }
  if (d.expand != null) { const open = t.parentElement.classList.toggle('open'); t.setAttribute('aria-expanded', String(open)); return; }
  if (!view) return;
  if (d.copy != null) { copy(t, view.todo[+d.copy]?.copy); return; }
  if (d.none != null) { const r = view.todo[+d.none]; if (r) addOp({ op: 'nospend', days: r.days }); }
  else if (d.hide != null) { const r = view.todo[+d.hide]; if (r) addOp({ op: 'hide', keys: r.hide.length ? r.hide : [r.key], day: localDay() }); }
  else return;
  draw(ctx);
}

async function copy(btn, text) {
  if (!text) return;
  const label = btn.textContent;
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Copied';
    setTimeout(() => { if (btn.isConnected) btn.textContent = label; }, 3000);
  } catch {
    await window.ui.alert("Couldn't copy. Try again.");
  }
}

function pickFile(ctx) {
  const input = ctx.container.querySelector('#life-file');
  if (!input) return;
  input.value = '';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    const { snapshot, error } = parseSnapshot(await file.text());
    if (error) { await window.ui.alert(error); return; }
    const old = loadJSON(SNAP_KEY, null);
    if (old?.at && Date.parse(snapshot.at) < Date.parse(old.at)
      && !(await window.ui.confirm(`That file is older than the one you have (${relTime(old.at)}). Use it anyway?`))) return;
    saveJSON(SNAP_KEY, snapshot);
    const ops = pruneOps(loadJSON(OPS_KEY, []), snapshot.applied);
    saveJSON(OPS_KEY, ops);
    if (!ops.length) saveJSON(SENT_KEY, null);
    draw(ctx);
    ctx.toast('Updated from your Mac');
  };
  input.click();
}

function send(ctx) {
  const ops = loadJSON(OPS_KEY, []);
  if (!ops.length) return;
  const { name, doc } = changesFile(ops);
  const url = URL.createObjectURL(new Blob([JSON.stringify(doc)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
  saveJSON(SENT_KEY, new Date().toISOString());
  if (openApp) drawApp(ctx, openApp, appTab[openApp], true); else draw(ctx);
}
