import { esc } from '../utils.js';
import {
  SNAP_KEY, OPS_KEY, SENT_KEY, AREAS, NAMES, loadJSON, saveJSON, parseSnapshot, applyOps, pruneOps,
  makeOp, newId, changesFile, relTime, isStale, sentLabel, localDay,
} from '../life-home.js';

// Life's Home: the Mac's to-dos and notes (from life-phone.json), the owner's own to-dos (edits go back to the
// Mac with Send), notes per area and Books. Logic and file formats: src/life-home.js.
let openNotes = null; // one area's notes expanded at a time

const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function renderHomeTab(ctx) {
  const root = ctx.container;
  const onClick = (e) => handleClick(ctx, e);
  const onSubmit = (e) => handleSubmit(ctx, e);
  root.addEventListener('click', onClick);
  root.addEventListener('submit', onSubmit);
  ctx.onDispose(() => { root.removeEventListener('click', onClick); root.removeEventListener('submit', onSubmit); });
  draw(ctx);
  return () => ctx.dispose();
}

const state = () => {
  const snapshot = loadJSON(SNAP_KEY, null);
  const ops = loadJSON(OPS_KEY, []);
  return { snapshot, ops, view: applyOps(snapshot, ops) };
};
// A new edit means there's something unsent again (sending everything again is safe: the Mac skips applied ids).
const addOp = (fields) => { saveJSON(OPS_KEY, [...loadJSON(OPS_KEY, []), makeOp(fields)]); saveJSON(SENT_KEY, null); };

function draw(ctx, focusAdd = false) {
  if (!ctx.isCurrent()) return;
  ctx.setTitle('Home');
  ctx.setBack(null);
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
    <div class="list life-todo">${todoRows(view)}${mineRows(view)}
      <form class="list-row life-add" autocomplete="off"><input name="text" type="text" maxlength="200" placeholder="Add a to-do" aria-label="Add a to-do" enterkeyhint="done"><button class="life-pill" type="submit">Add</button></form>
    </div>
    ${sendBlock(ops)}
    <div class="section">Notes</div>
    <div class="life-notes-list">${AREAS.map(([key, name]) => notesBlock(view, key, name)).join('')}${booksBlock(view)}</div>
  </div>${picker}`;
  if (focusAdd) ctx.container.querySelector('.life-add input')?.focus();
}

function todoRows(view) {
  if (!view.todo.length && !view.mine.length) return '<div class="life-empty">All caught up.</div>';
  return view.todo.map((r, i) => {
    const main = r.copy ? `<button class="life-pill primary" data-copy="${i}">Copy for Claude</button>` : r.mac ? `<span class="life-mac">${esc(r.mac)}</span>` : '';
    const none = r.noneLabel && r.days.length ? `<button class="life-pill" data-none="${i}">${esc(r.noneLabel)}</button>` : '';
    return `<div class="list-row life-row"><div class="row-main">
      ${r.tag ? `<span class="life-tag">${esc(r.tag)}</span>` : ''}<div class="row-title">${esc(r.title)}</div>${r.note ? `<div class="row-subtitle">${esc(r.note)}</div>` : ''}
      <div class="life-actions">${main}${none}</div></div>
      <button class="life-x" data-hide="${i}" aria-label="Hide ${esc(r.title)}">×</button></div>`;
  }).join('');
}

function mineRows(view) {
  return view.mine.map((t) => `<div class="list-row life-mine${t.done ? ' done' : ''}">
    <button class="life-check" data-check="${esc(t.id)}" aria-pressed="${t.done ? 'true' : 'false'}" aria-label="${t.done ? 'Not done' : 'Done'}: ${esc(t.text)}">${CHECK}</button>
    <div class="row-main"><div class="row-title">${esc(t.text)}</div></div>
    <button class="life-x" data-del="${esc(t.id)}" aria-label="Delete ${esc(t.text)}">×</button></div>`).join('');
}

function sendBlock(ops) {
  if (!ops.length) return '';
  const sent = loadJSON(SENT_KEY, null);
  const n = ops.length;
  const label = sent ? `Sent at ${sentLabel(sent)}. Send again` : `Send ${n} ${n === 1 ? 'change' : 'changes'} to your Mac`;
  const hint = sent ? 'Your Mac picks it up while Life is open there.' : 'Saves a small file to iCloud for Life on your Mac.';
  return `<div class="life-send"><button class="btn-secondary" data-act="send">${esc(label)}</button><p>${hint}</p></div>`;
}

function notesBlock(view, key, name) {
  const { good, improve } = view.notes[key] || { good: [], improve: [] };
  const count = good.length + improve.length;
  const full = openNotes === key;
  const part = (list, cls, label) => {
    const shown = full ? list : list.slice(0, 1);
    return shown.length ? `<h4 class="${cls}">${label}</h4><ul>${shown.map((i) => `<li><b>${esc(i.title)}</b>${full && i.detail ? `<span>${esc(i.detail)}</span>` : ''}</li>`).join('')}</ul>` : '';
  };
  const body = count ? part(good, 'good', 'Doing well') + part(improve, 'improve', 'Work on next') : '<p class="life-none">No notes yet.</p>';
  const toggle = count ? `<button class="life-link" data-notes="${key}" aria-expanded="${full}">${full ? 'Hide notes' : `Read all ${count} ${count === 1 ? 'note' : 'notes'}`}</button>` : '';
  return `<div class="life-notes">${areaHead(view, key, name)}${body}${toggle}</div>`;
}

function booksBlock(view) {
  const facts = view.books.length
    ? `<ul class="life-facts">${view.books.map((i) => `<li><b>${esc(i.label)}</b><span>${esc(i.value)}${i.note ? ` · ${esc(i.note)}` : ''}</span></li>`).join('')}</ul>`
    : '<p class="life-none">Nothing yet.</p>';
  return `<div class="life-notes">${areaHead(view, 'books', 'Books')}${facts}</div>`;
}

const areaHead = (view, key, name) => (view.apps?.[key]?.length
  ? `<button class="life-notes-head life-open" data-app="${key}" aria-label="Open ${name}">${name}${CHEVRON}</button>`
  : `<div class="life-notes-head">${name}</div>`);

// One app's page: the sections that app built on the Mac (stats and rows), read-only.
function drawApp(ctx, key) {
  const { view } = state();
  if (!ctx.isCurrent() || !view) return;
  ctx.setTitle(NAMES[key] || 'Life');
  ctx.setBack(() => draw(ctx));
  const row = (title, sub, value, strong) => `<div class="list-row life-detail"><div class="row-main"><div class="row-title">${esc(title)}</div>${sub ? `<div class="row-subtitle">${esc(sub)}</div>` : ''}</div>${value ? `<div class="row-trailing${strong ? ' life-val' : ''}">${esc(value)}</div>` : ''}</div>`;
  const body = (view.apps?.[key] || []).map((s) => `${s.title ? `<div class="section">${esc(s.title)}</div>` : ''}${s.heading ? `<div class="life-sub">${esc(s.heading)}</div>` : ''}${
    s.stats.length || s.rows.length ? `<div class="list">${s.stats.map((x) => row(x.label, x.note, x.value, true)).join('')}${s.rows.map((x) => row(x.title, x.sub, x.value)).join('')}</div>` : ''}${
    s.note ? `<p class="life-note">${esc(s.note)}</p>` : ''}`).join('');
  ctx.container.innerHTML = `<div class="life-home life-app">${body || `<div class="empty-state"><h2>Nothing yet</h2><p>Open ${esc(NAMES[key])} in Life on your Mac, then tap Update.</p></div>`}<p class="life-note life-asof">Updated ${esc(relTime(view.at))}</p></div>`;
  ctx.container.scrollTop = 0;
}

function handleClick(ctx, e) {
  const t = e.target.closest('button');
  if (!t || !ctx.isCurrent()) return;
  const { view } = state();
  const d = t.dataset;
  if (d.act === 'update') { pickFile(ctx); return; }
  if (d.act === 'send') { send(ctx); return; }
  if (d.app) { drawApp(ctx, d.app); return; }
  if (d.notes) { openNotes = openNotes === d.notes ? null : d.notes; draw(ctx); return; }
  if (!view) return;
  if (d.copy != null) { copy(t, view.todo[+d.copy]?.copy); return; }
  if (d.none != null) { const r = view.todo[+d.none]; if (r) addOp({ op: 'nospend', days: r.days }); }
  else if (d.hide != null) { const r = view.todo[+d.hide]; if (r) addOp({ op: 'hide', keys: r.hide.length ? r.hide : [r.key], day: localDay() }); }
  else if (d.check) { const item = view.mine.find((m) => m.id === d.check); if (item) addOp({ op: 'check', item: item.id, done: item.done ? null : localDay() }); }
  else if (d.del) addOp({ op: 'del', item: d.del });
  else return;
  draw(ctx);
}

function handleSubmit(ctx, e) {
  if (!e.target.matches('.life-add')) return;
  e.preventDefault();
  const input = e.target.querySelector('input');
  const text = input.value.trim().replace(/\s+/g, ' ');
  if (!text) { input.focus(); return; }
  addOp({ op: 'add', item: { id: newId('p'), text } });
  draw(ctx, true);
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
  draw(ctx);
}
