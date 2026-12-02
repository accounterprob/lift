import { esc } from '../utils.js';
import {
  SNAP_KEY, OPS_KEY, SENT_KEY, NAMES, normalizeStored, loadJSON, saveJSON, parseSnapshot, applyOps, pruneOps,
  makeOp, changesFile, relTime, isStale, sentLabel, localDay, calendarView, clock12,
} from '../life-home.js';

// Life's Home: the Mac's to-dos (hiding one or Nothing to add goes back to the Mac with Send), the calendar
// (Today, Next 7 days; read-only), and a heading per app that opens its page. Logic and file formats: src/life-home.js.

const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function renderHomeTab(ctx) {
  const root = ctx.container;
  const onClick = (e) => handleClick(ctx, e);
  root.addEventListener('click', onClick);
  ctx.onDispose(() => root.removeEventListener('click', onClick));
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

function draw(ctx) {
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
}

function todoRows(view) {
  if (!view.todo.length) return '<div class="life-empty">All caught up.</div>';
  return view.todo.map((r, i) => {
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

// Calendar (2026-12-01; replaced the Life notes): the Mac's copy of Today and the next 7 days, read-only.
function calendarBlock(view) {
  const cal = calendarView(view.calendar);
  if (!cal) return '<div class="section">Today</div><div class="life-empty">Your calendar shows here once Life on your Mac sends it. Tap Update.</div>';
  const today = localDay();
  const now = (() => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; })();
  const row = (e, day) => {
    const cls = day === today && !e.allDay ? (e.end <= now ? ' past' : e.start <= now ? ' now' : '') : '';
    const sub = [e.allDay ? '' : `${clock12(e.start)} to ${clock12(e.end)}`, e.location].filter(Boolean).join(' · ');
    return `<div class="list-row life-ev${cls}" style="--c:${e.color || 'var(--separator)'}"><div class="life-ev-time">${e.allDay ? 'All day' : esc(clock12(e.start))}</div>
      <div class="row-main life-ev-main"><div class="row-title">${esc(e.title)}</div>${sub ? `<div class="row-subtitle">${esc(sub)}</div>` : ''}</div></div>`;
  };
  const dayName = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `<div class="section">Today</div>
    <div class="list">${cal.today.length ? cal.today.map((e) => row(e, today)).join('') : '<div class="life-empty">Nothing on your calendar today.</div>'}</div>
    <div class="section">Next 7 days</div>
    ${cal.rest.length ? cal.rest.map((d) => `<div class="life-sub">${esc(dayName(d.date))}</div><div class="list">${d.events.map((e) => row(e, d.date)).join('')}</div>`).join('') : '<div class="list"><div class="life-empty">Nothing else this week.</div></div>'}`;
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

function handleClick(ctx, e) {
  const t = e.target.closest('button');
  if (!t || !ctx.isCurrent()) return;
  const { view } = state();
  const d = t.dataset;
  if (d.act === 'update') { pickFile(ctx); return; }
  if (d.act === 'send') { send(ctx); return; }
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
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Copied';
    setTimeout(() => { if (btn.isConnected) btn.textContent = 'Copy for Claude'; }, 3000);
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
