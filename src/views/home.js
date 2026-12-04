import { esc } from '../utils.js';
import {
  SNAP_KEY, OPS_KEY, SENT_KEY, NAMES, normalizeStored, loadJSON, saveJSON, parseSnapshot, applyOps, pruneOps,
  makeOp, changesFile, relTime, isStale, sentLabel, localDay, calendarDays, dayLayout, stableHours, clock12, ink, placedKeys,
} from '../life-home.js';

// Life's Home: the Mac's to-dos (hiding one or Nothing to add goes back to the Mac with Send), the calendar
// (a day timeline, Today first; read-only), and a heading per app that opens its page. Logic and file formats: src/life-home.js.

const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function renderHomeTab(ctx) {
  const root = ctx.container;
  const onClick = (e) => handleClick(ctx, e);
  root.addEventListener('click', onClick);
  // The calendar strip scrolls natively (a finger swipe glides and settles on a day): keep the month and ‹ Today › in step.
  // Once the strip settles, redraw only near the edge of the days drawn: the hours and the all-day row stay put (2026-12-04).
  let fitT = 0;
  const onScroll = (e) => { if (e.target.classList?.contains('cal-scroll')) { calNavState(root, e.target); clearTimeout(fitT); fitT = setTimeout(() => { if (!ctx.isCurrent()) return; if (calOffDrawn()) { const y = root.scrollTop; draw(ctx); root.scrollTop = y; } else fitCalendar(ctx); }, 250); } };
  root.addEventListener('scroll', onScroll, true);
  ctx.onDispose(() => { clearTimeout(fitT); root.removeEventListener('click', onClick); root.removeEventListener('scroll', onScroll, true); });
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
  const cal = calendarBlock(view, ctx.container.clientWidth - 32); // first: it says which Study classes didn't fit (To do shows them)
  ctx.container.innerHTML = `<div class="life-home">
    <div class="life-status${isStale(view.at) ? ' stale' : ''}"><span>Updated ${esc(relTime(view.at))}</span><button class="life-pill" data-act="update">Update</button></div>
    ${todoBlock(view)}
    ${sendBlock(ops)}
    ${cal}
    <div class="section">Apps</div>
    <div class="life-notes-list">${['study', 'money', 'health', 'career', 'library'].map((k) => headBlock(view, k)).join('')}</div>
  </div>${picker}`;
  placeStrip(ctx.container);
  fitCalendar(ctx, depth);
}

// To do shows only when something's left, like the Mac's Home (Colin, 2026-12-02: no "All caught up").
function todoBlock(view) {
  const rows = todoRows(view);
  return rows ? `<div class="section">To do</div><div class="list life-todo">${rows}</div>` : '';
}
function todoRows(view) {
  const placed = placedKeys(view.calendar); // Study's classes shown in today's Study block
  studyCut.forEach((k) => placed.delete(k)); // ...except ones the phone's narrower block couldn't fit
  if (view.calendar?.today?.date === localDay()) (view.calendar.today.allday || []).forEach((k) => placed.add(k)); // no-time to-dos: today's all-day row
  if (!view.todo.some((r) => !placed.has(r.key))) return '';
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

// Calendar (2026-12-01; replaced the Life notes): the Mac's copy as one strip of days that scrolls sideways (Colin: smooth,
// like the Mac's trackpad), a day per screen width, solid color blocks like a planner; ‹ Today › slide. Read-only.
let calPos = null; // scroll position in days; null = start on today
let HOUR = 48; // px per hour; fitCalendar sets it so the day fits the screen once scrolled to the calendar
const hourLabel = (h) => (h === 12 ? 'Noon' : h % 24 === 0 ? '12 AM' : `${h % 12} ${h < 12 ? 'AM' : 'PM'}`);
const shortClock = (hm) => clock12(hm).replace(':00 ', ' ');
const toMin = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const bedMin = (t) => { const m = toMin(t); return m < 720 ? m + 1440 : m; }; // after-midnight bedtimes stay late
let calHours = 0;
let calNav = null; // { dates, t0, colW, lo, hi }: the strip drawn (lo..hi: the days with their events drawn)
const CAL_WIN = 14; // days drawn on each side of the strip's spot (see calendarBlock)
const WEEKDAY = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
// Settled near the edge of the days drawn: redraw around the new spot.
function calOffDrawn() {
  const v = calNav; if (!v || calPos == null || v.lo == null) return false;
  return (v.lo > 0 && Math.floor(calPos) < v.lo + 3) || (v.hi < v.dates.length - 1 && Math.ceil(calPos) > v.hi - 3);
}
// Sleep (2026-12-01): striped above the wake-up and below bedtime; usual times (no night recorded) a dashed line. A band
// too thin for its label (or a time past the view's edge) puts the label just outside the line, in the day.
function sleepHTML(s, px, from, to) {
  if (!s) return '';
  let out = '';
  if (s.wake) { const h = px(Math.min(to, Math.max(from, toMin(s.wake)))) - px(from);
    out += `<div class="tl-sleep wake${s.wakeUsual ? ' usual' : ''}${h < 16 ? ' thin' : ''}" style="top:0;height:${h}px"><span>${s.wakeUsual ? 'Usually up' : 'Woke'} ${esc(clock12(s.wake))}</span></div>`; }
  if (s.bed) { const y = px(Math.max(from, Math.min(to, bedMin(s.bed))));
    out += `<div class="tl-sleep bed${s.bedUsual ? ' usual' : ''}${px(to) - y < 16 ? ' thin' : ''}" style="top:${y}px;height:${px(to) - y}px"><span>${s.bedUsual ? 'Usually asleep' : 'Asleep'} ${esc(clock12(s.bed))}</span></div>`; }
  return out;
}
let calEvents = []; // events drawn, by data-ev index, for the details popup
let studyCut = new Set(); // keys of Study classes that didn't fit their block on this phone (they stay in To do)
const evRef = (e, date) => calEvents.push({ ...e, date }) - 1;
function eventHTML(view, x, px, date, cards = '') {
  const e = x.e, h = Math.max(px(x.f) - px(x.s) - 3, Math.min(15, Math.max(px(x.f) - px(x.s) - 1, 12)));
  const loc = String(e.location || '').split('\n')[0].trim(); // the place's name; the full address is in the details popup (2026-12-03 audit)
  const mine = e.title === 'Study' && !e.other ? (view.calendar.study || []).find((s) => s.date === date && s.at === e.start) : null;
  const size = mine || cards ? '' : h < 30 ? 'short' : h < 50 ? 'mid' : '';
  const time = `${shortClock(e.start)} – ${shortClock(e.end)}`, bg = e.color || '#8E8E93';
  const d0 = new Date(), nowM = d0.getHours() * 60 + d0.getMinutes(), isNow = date === localDay() && x.s <= nowM && nowM < x.f; // happening now: red outline (Colin, 2026-12-03)
  const exam = !e.other && /\b(EXAM|FINAL)\b/i.test(e.title) && (view.calendar.exams || []).find((y) => y.date === date && e.title.includes(y.cls)), ready = exam ? `${exam.ready}% ready` : '';
  // Study's classes as white pills after "Study  time" (today: points left + Copy; later days: the plan, dashed circle).
  // The Mac plans the classes for its own width; this block may be narrower (another event beside it, or the phone's
  // column), so show only the pills that fit: "Study  time" ~110px then pills of 130px+, rows of 21px (Colin, 2026-12-03).
  const w = (calNav?.colW || 300) / x.cols - 16, lines = Math.floor((h - 1) / 21);
  const fit = lines < 1 ? 0 : Math.max(0, Math.floor((w - 110) / 133)) + (lines - 1) * Math.max(1, Math.floor((w + 3) / 133));
  if (mine) mine.rows.slice(fit).forEach((s) => s.key && studyCut.add(s.key));
  const classes = mine || cards ? `<div class="tl-study"><span class="tl-study-head"><b>${esc(e.title)}</b><small>${esc(shortClock(e.start))}</small></span>${(mine ? mine.rows.slice(0, fit) : []).map((s) => { const k = s.key ? view.todo.findIndex((r) => r.key === s.key && r.copy) : -1;
    const [name, ...pts] = s.label.split(' · ');
    return `<div class="tl-study-row${s.key ? '' : ' planned'}"><i></i><span><b>${esc(name)}</b>${pts.length ? ` <em>${esc(pts.join(' · ').replace(/ left today$/, ' left'))}</em>` : ''}</span>${k >= 0 ? `<button class="tl-copy" data-copy="${k}" aria-label="Copy for Claude: ${esc(name)}">Copy</button>` : s.copy && view.calendar.copies?.[s.copy] ? `<button class="tl-copy" data-copytext="${esc(s.copy)}" aria-label="Copy for Claude: ${esc(name)}">Copy</button>` : ''}</div>`; }).join('')}${cards}</div>` : '';
  const body = classes || (size === 'short' ? `<b>${esc(e.title)}</b> <small>${esc([shortClock(e.start), loc, ready].filter(Boolean).join(' · '))}</small>`
    : size === 'mid' ? `<b>${esc(e.title)}</b><small>${esc([time, loc, ready].filter(Boolean).join(' · '))}</small>`
    // Too short for title, time, room and readiness on four lines (about 64px): time and room share a line, so
    // "% ready" never gets cut off (Colin, 2026-12-03).
    : ready && loc && h < 64 ? `<b>${esc(e.title)}</b><small>${esc(`${time} · ${loc}`)}</small><small class="tl-ready">${esc(ready)}</small>`
    : `<b>${esc(e.title)}</b><small>${esc(time)}</small>${loc ? `<small>${esc(loc)}</small>` : ''}${ready ? `<small class="tl-ready">${esc(ready)}</small>` : ''}`);
  return `<div class="tl-ev${size ? ` ${size}` : ''}${isNow ? ' now' : ''}" data-ev="${evRef(e, date)}" style="--c:${bg};--ink:${ink(bg)};top:${px(x.s)}px;height:${h}px;left:calc(${x.col} * 100% / ${x.cols} + ${isNow ? 4 : 2}px);width:calc(100% / ${x.cols} - ${isNow ? 6 : 4}px)">${body}</div>`;
}
// One more person's calendar (2026-12-02): off until Home's pill (named by the Mac) turns it on; remembered on this phone.
const OTHER_KEY = 'lifehome.otherCal';
const otherOn = () => localStorage.getItem(OTHER_KEY) === '1';
function calendarBlock(view, W) {
  calEvents = []; studyCut = new Set();
  const today = localDay(), other = view.calendar.other, on = !!other && otherOn(), days = calendarDays(view.calendar, today, on);
  if (!days) return '<div class="section">Today</div><div class="life-empty">Your calendar shows here once Life on your Mac sends it. Tap Update.</div>';
  const t0 = days.findIndex((d) => d.date === today), colW = Math.max(200, Math.floor(W - 54));
  // Only the days near the strip's spot (and the two weeks around today) get their events drawn; the rest are empty days
  // of the same width, so swiping and the year back/ahead are unchanged, and a swipe that settles near the edge redraws
  // around the new spot (2026-12-02, speed: same as the Mac's Home).
  const at = Math.round(Math.max(0, Math.min(calPos ?? t0, days.length - 1))), lo = Math.max(0, at - CAL_WIN), hi = Math.min(days.length - 1, at + CAL_WIN);
  const drawn = (k) => (k >= lo && k <= hi) || (t0 >= 0 && k >= t0 - 7 && k <= t0 + 14);
  calNav = { dates: days.map((x) => x.date), t0, colW, lo, hi };
  const tomorrow = (() => { const x = new Date(`${today}T12:00:00`); x.setDate(x.getDate() + 1); return localDay(x); })();
  const range = (on && other.range) || view.calendar.range || undefined, layouts = [];
  const L = (k) => (layouts[k] ||= dayLayout(days[k].events, range));
  const tNoon = new Date(`${today}T12:00:00`).getTime(), near = (d) => Math.abs(new Date(`${d.date}T12:00:00`) - tNoon) <= 7 * 864e5 + 3600e3;
  // Hours: the same for every day (stableHours; same as the Mac, 2026-12-04), so swiping doesn't move the hour lines.
  // An event outside them is clipped to the edge, at least 15 minutes tall (its block still says its real time).
  const { from, to } = stableHours(days, today, range);
  const px = (m) => ((m - from) / 60) * HOUR;
  const clip = (y) => { const s = Math.min(Math.max(y.s, from), to - 15), f = Math.max(Math.min(y.f, to), s + 15); return s === y.s && f === y.f ? y : { ...y, s, f }; };
  calHours = (to - from) / 60;
  const d = new Date(), nowM = d.getHours() * 60 + d.getMinutes(), nowHM = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, showNow = t0 >= 0 && nowM >= from && nowM <= to;
  const grid = `grid-template-columns:54px repeat(${days.length}, ${colW}px)`;
  const heads = `<div class="cal-row cal-dh" style="${grid}"><span class="cal-gut"></span>${days.map((x) => { const dt = new Date(`${x.date}T12:00:00`);
    return `<div><span>${WEEKDAY[dt.getDay()]}</span><b${x.date === today ? ' class="today"' : ''}>${dt.getDate()}</b>${x.date === tomorrow ? '<em>Tomorrow</em>' : ''}</div>`; }).join('')}</div>`;
  const adKeys = view.calendar.today?.date === today ? view.calendar.today.allday || [] : [];
  const adTodo = adKeys.map((key) => { const k = view.todo.findIndex((r) => r.key === key); const r = view.todo[k]; return r ? `<div class="tl-adtodo"><i></i><span>${esc(r.title)}</span>${r.copy ? `<button class="tl-copy" data-copy="${k}">Copy</button>` : ''}</div>` : ''; }).filter(Boolean);
  // Timed to-dos (8 PM meals...) sit in today's all-day cell with their time, not over that hour's event (Colin, 2026-12-02).
  const extraToday = view.calendar.today?.date === today ? view.calendar.today : null, nowHM0 = `${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`;
  // A timed to-do with a block (Health's meals: Dinner) sits in today's block of that name as a card when it has room
  // (one line beside the title, or two lines), else in the all-day row (2026-12-04, same as the Mac).
  // A block's cards go in together or not at all (meals and spending side by side), cards 120px+, the first row after
  // the block's title (~100px); in a block the title drops "Log (today's)". Copy before it's due too (2026-12-04, as the Mac).
  const copyBtn = (m) => (m.copy && view.calendar.copies?.[m.copy] ? `<button class="tl-copy" data-copytext="${esc(m.copy)}" aria-label="Copy for Claude: ${esc(m.title)}">Copy</button>` : '');
  const cardTitle = (s) => s.replace(/^Log (today's )?/i, '').replace(/^./, (c) => c.toUpperCase());
  const allTimed = extraToday ? extraToday.todos : [], blockOf = (m) => m.block && t0 >= 0 && L(t0).timed.find((z) => z.e.title === m.block && !z.e.other);
  const fits = (y) => {
    const hh = px(Math.min(y.f, to)) - px(Math.max(y.s, from)) - 3, ww = colW / y.cols, rows = Math.floor((hh + 3) / 21);
    return rows < 1 ? 0 : Math.floor((ww - 100) / 123) + (rows - 1) * Math.floor((ww - 8) / 123);
  };
  const inBlock = new Map(), adTimedList = allTimed.filter((m) => {
    const y = blockOf(m);
    if (!y || allTimed.filter((n) => blockOf(n) === y).length > fits(y)) return true;
    const due = m.due || m.at <= nowHM0;
    inBlock.set(y.e.start, (inBlock.get(y.e.start) || '') + `<div class="tl-study-row tl-block-todo${due ? ' due' : ' planned'}" data-app="${esc(m.app)}"><i></i><span><b>${esc(cardTitle(m.title))}</b> <em>${esc(shortClock(m.at))}</em></span>${copyBtn(m)}</div>`);
    return false;
  });
  const adTimed = adTimedList.map((m) => `<span class="tl-todo tl-adtimed${m.due || m.at <= nowHM0 ? ' due' : ''}" data-app="${esc(m.app)}"><i></i><span>${esc(m.title)}</span><small>${esc(shortClock(m.at))}</small>${copyBtn(m)}</span>`);
  // At most 4 lines (one finals day has 22 Canvas items), or what today needs: its to-dos always show (same as the Mac).
  // One line for every day (2026-12-04, same as the Mac: a tall fixed row wasted space on days with none, and sizing it
  // per day refit the hours after every swipe): items side by side, today's to-dos first; the rest behind "+N more",
  // which opens the whole list over the calendar (showAllDay).
  const per = Math.max(3, Math.floor((colW - 64) / 120)); // 3 before "+N more" (Colin, 2026-12-04)
  calAd = new Map();
  const adCells = days.map((x, k) => {
    if (!drawn(k)) return '<div></div>';
    // Today's to-dos: in the narrow phone column a short pill ("○ Spending"); a tap opens the list, with each one's
    // full title, time and Copy (2026-12-04: the day splits evenly, which left a to-do with Copy no room for its name).
    const todosHere = k === t0 ? [...adTodo, ...adTimed] : [], chips = L(k).allDay.map((e) => { const bg = e.color || '#8E8E93'; return `<div class="tl-chip" data-ev="${evRef(e, x.date)}" style="--c:${bg};--ink:${ink(bg)}">${esc([e.title, e.location].filter(Boolean).join(' · '))}</div>`; });
    const short = todosHere.map((h) => h.replace(/^<(div|span) class="([^"]*)"([^>]*)>/, `<button class="$2 tl-adshort"$3 data-admore="${x.date}">`).replace(/<\/(div|span)>$/, '</button>')
      .replace(/<small>.*?<\/small>|<button class="tl-copy".*?<\/button>/g, '').replace(/<span>Log (today(?:'|&#39;|&#039;)s )?(.)/i, (_, _t, c) => `<span>${c.toUpperCase()}`));
    const items = [...todosHere, ...chips], row = [...short, ...chips];
    if (todosHere.length || items.length > per) calAd.set(x.date, items.join(''));
    if (items.length <= per) return `<div>${row.join('')}</div>`;
    return `<div>${row.slice(0, per).join('')}<button class="tl-more" data-admore="${x.date}">+${items.length - per} more</button></div>`;
  }).join('');
  const allDay = `<div class="cal-row cal-allday" style="${grid}"><span class="cal-gut">all-day</span>${adCells}</div>`;
  // The all-day row keeps that height while swiping (2026-12-04, same as the Mac: resizing it per day refit the hours
  // after every swipe); a busier day further off shows what fits and "+N more".
  const labels = []; for (let h = Math.ceil(from / 60); h <= Math.floor(to / 60); h++) if (!showNow || Math.abs(px(h * 60) - px(nowM)) >= 15) labels.push(`<span style="top:${px(h * 60)}px">${hourLabel(h)}</span>`); // the now label wins a tie
  const gutter = `<div class="cal-gut tl-gut">${labels.join('')}${showNow ? `<span class="tl-now-label" style="top:${px(nowM)}px">${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}</span>` : ''}</div>`;
  const lines = `background-position:0 ${px(Math.ceil(from / 60) * 60)}px;--hour:${HOUR}px`;
  const extra = view.calendar.today?.date === today ? view.calendar.today : null;
  const cols = days.map((x, k) => {
    if (!drawn(k)) return `<div class="tl-col" style="${lines}"></div>`;
    const isToday = k === t0;
    // A to-do that was "later" when the Mac saved the copy is due once its time passes.
    const groups = {};
    for (const t of (isToday && extra ? extra.todos : [])) if (toMin(t.at) >= from && toMin(t.at) <= to) (groups[t.at] ||= []).push({ ...t, due: t.due || t.at <= nowHM });
    const marks = Object.entries(groups).map(([at, ts]) => `<div class="tl-mark" style="top:${px(toMin(at))}px">${ts.map((t) =>
      `<span class="tl-todo${t.due ? ' due' : ''}" data-app="${esc(t.app)}"><i></i>${esc(t.title)}<small>${esc(shortClock(at))}</small></span>`).join('')}</div>`).join('');
    return `<div class="tl-col${isToday ? ' today' : ''}" style="${lines}">${L(k).timed.map((y) => eventHTML(view, clip(y), px, x.date, isToday ? inBlock.get(y.e.start) || '' : '')).join('')}${isToday && showNow ? `<div class="tl-now" style="top:${px(nowM)}px"></div>` : ''}</div>`;
  }).join('');
  return `<div class="life-cal-head"><div class="life-cal-name" id="life-cal-month">${esc(new Date(`${today}T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }))}</div>
    <div class="life-cal-nav">${other ? `<button class="life-pill cal-other" data-other-cal aria-pressed="${on}" style="--c:${other.color || '#8E8E93'};--ink:${ink(other.color || '#8E8E93')}"><i></i>${esc(other.label)}</button>` : ''}<button class="life-pill" data-calstep="-1" aria-label="Previous day">‹</button><button class="life-pill" data-calstep="0">Today</button><button class="life-pill" data-calstep="1" aria-label="Next day">›</button></div></div>
    <div class="life-cal"><div class="cal-scroll">${heads}${allDay}<div class="cal-row tl" style="${grid};height:${px(to) + 10}px">${gutter}${cols}</div></div></div>`;
}
// After each draw: the strip goes back to the same day (or today); the month and ‹ Today › follow the scroll.
function placeStrip(root) {
  const sc = root.querySelector('.cal-scroll'), v = calNav;
  if (!sc || !v || !sc.clientWidth) return; // hidden: a scroll set now is dropped and would read back as the first day (a year ago)
  sc.scrollLeft = Math.max(0, Math.min(calPos ?? v.t0, v.dates.length - 1)) * v.colW;
  calNavState(root, sc);
}
function calNavState(root, sc) {
  const v = calNav; if (!v) return;
  const pos = sc.scrollLeft / v.colW, day = v.dates[Math.max(0, Math.min(v.dates.length - 1, Math.round(pos)))];
  calPos = pos;
  const m = root.querySelector('#life-cal-month');
  if (m && day) m.textContent = new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const [prev, today, next] = root.querySelectorAll('.life-cal-nav [data-calstep]');
  if (prev) prev.disabled = pos < 0.05;
  if (next) next.disabled = pos > v.dates.length - 1.05;
  if (today) today.disabled = Math.abs(pos - v.t0) < 0.05;
}
function stepStrip(root, step) {
  const sc = root.querySelector('.cal-scroll'), v = calNav;
  if (!sc || !v) return;
  const target = step === 0 ? v.t0 : Math.round(sc.scrollLeft / v.colW) + step;
  sc.scrollTo({ left: Math.max(0, Math.min(target, v.dates.length - 1)) * v.colW, behavior: 'smooth' });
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
  const items = r.items.map((i) => `<div class="life-item"><div><div>${esc(i.title)}</div>${i.sub ? `<small>${esc(i.sub)}</small>` : ''}</div>${i.value ? `<span>${esc(i.value)}</span>` : ''}</div>`).join('');
  // A row that opens a tab (Career's path cards): tap goes there; its items always show.
  if (r.tab) return `<div class="life-xwrap life-go"><button class="list-row life-detail" data-go-tab="${esc(r.tab)}">${inner}<span class="life-chev">${CHEVRON}</span></button>${items ? `<div class="life-items">${items}</div>` : ''}</div>`;
  if (!r.items.length) return `<div class="list-row life-detail">${inner}</div>`;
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
// "+N more" in the all-day row: that day's whole list over the calendar (2026-12-04, same as the Mac). Inside Home's
// container, so its Copy and event taps go through handleClick. A tap elsewhere or a scroll closes it.
let calAd = new Map();
const closeAllDay = () => document.querySelector('.ad-pop')?.remove();
function showAllDay(root, btn) {
  closeAllDay();
  const date = btn.dataset.admore, html = calAd.get(date), cell = btn.parentElement;
  if (!html || !cell) return;
  const pop = document.createElement('div');
  pop.className = 'ad-pop';
  pop.innerHTML = `<h3>${esc(new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }))}</h3><div class="ad-list">${html}</div>`;
  root.append(pop);
  pop.style.top = `${Math.max(8, Math.min(cell.getBoundingClientRect().top - 6, innerHeight - pop.offsetHeight - 8))}px`;
}
const inPop = (el) => el?.closest?.('.ad-pop, .ev-pop');
document.addEventListener('pointerdown', (e) => { if (!inPop(e.target)) closeAllDay(); }, true);
document.addEventListener('scroll', (e) => { if (!inPop(e.target)) closeAllDay(); }, true);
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
  if (d.admore) { showAllDay(ctx.container, t); return; }
  if (d.act === 'update') { pickFile(ctx); return; }
  if (d.act === 'send') { send(ctx); return; }
  if (d.otherCal != null) { localStorage.setItem(OTHER_KEY, otherOn() ? '0' : '1'); draw(ctx); return; }
  if (d.calstep != null) { stepStrip(ctx.container, +d.calstep); return; }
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
  if (d.goTab != null && openApp) { const i = (view?.apps?.[openApp]?.tabs || []).findIndex((x) => x.label === d.goTab); if (i >= 0) drawApp(ctx, openApp, i); return; }
  if (d.expand != null) { const open = t.parentElement.classList.toggle('open'); t.setAttribute('aria-expanded', String(open)); return; }
  if (!view) return;
  if (d.copy != null) { copy(t, view.todo[+d.copy]?.copy); return; }
  if (d.copytext != null) { copy(t, view.calendar?.copies?.[d.copytext]); return; }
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
