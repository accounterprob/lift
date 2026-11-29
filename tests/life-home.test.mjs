import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSnapshot, normalizeStored, applyOps, pruneOps, changesFile, makeOp, relTime, localDay } from '../src/life-home.js';

const SAMPLE = readFileSync(new URL('../tools/sample-life-phone.json', import.meta.url), 'utf8');
const snap = () => parseSnapshot(SAMPLE).snapshot;

test('parse accepts a Life file and rejects workout backups and junk', () => {
  const s = snap();
  assert.equal(s.todo.length, 3);
  assert.equal(s.todo[1].copy, null);
  assert.equal(s.todo[1].mac, 'On your Mac');
  assert.deepEqual(s.todo[2].days, ['2026-11-28', '2026-11-29']);
  assert.equal(s.notes.study.improve.length, 2);
  assert.deepEqual(s.notes.health, { good: [], improve: [] });
  assert.match(parseSnapshot(JSON.stringify({ workouts: [], sets: [], exercises: [] })).error, /workout backup/);
  assert.match(parseSnapshot('{nope').error, /can't be read/);
  assert.match(parseSnapshot(JSON.stringify({ kind: 'life-phone', v: 2, todo: [], mine: [], at: '2026-11-29T00:00:00Z' })).error, /isn't a Life file/);
});

test('ops apply in order on top of the snapshot', () => {
  const today = '2026-11-29';
  const ops = [
    makeOp({ op: 'add', item: { id: 'p1', text: 'New one' } }),
    makeOp({ op: 'check', item: 'm1', done: today }),
    makeOp({ op: 'check', item: 'p1', done: today }),
    makeOp({ op: 'check', item: 'p1', done: null }),
    makeOp({ op: 'del', item: 'm2' }),
    makeOp({ op: 'hide', keys: ['study:handoff'], day: today }),
    makeOp({ op: 'nospend', days: ['2026-11-28', '2026-11-29'] }),
  ];
  const v = applyOps(snap(), ops, today);
  assert.deepEqual(v.mine.map((t) => [t.id, t.done]), [['m1', today], ['p1', null]]);
  assert.deepEqual(v.todo.map((r) => r.key), ['study|study:x:2026-11-29']);
  // Partly answered days keep the row.
  assert.equal(applyOps(snap(), [makeOp({ op: 'nospend', days: ['2026-11-28'] })], today).todo.length, 3);
});

test('a checked to-do disappears once its day has passed', () => {
  const v = applyOps(snap(), [makeOp({ op: 'check', item: 'm1', done: '2026-11-28' })], '2026-11-29');
  assert.deepEqual(v.mine.map((t) => t.id), ['m2']);
});

test('ops the Mac applied are dropped, the rest kept', () => {
  const a = makeOp({ op: 'del', item: 'm1' }), b = makeOp({ op: 'del', item: 'm2' });
  assert.notEqual(a.id, b.id);
  assert.deepEqual(pruneOps([a, b], [a.id]), [b]);
});

test('changes file has the agreed shape and name', () => {
  const now = new Date(2026, 10, 29, 15, 4, 5);
  const op = makeOp({ op: 'del', item: 'm1' });
  const { name, doc } = changesFile([op], now);
  assert.equal(name, 'life-changes-20261129-150405.json');
  assert.equal(doc.kind, 'life-changes');
  assert.equal(doc.v, 1);
  assert.deepEqual(doc.ops, [op]);
});

test('relative time reads naturally', () => {
  const now = new Date(2026, 10, 29, 15, 0);
  assert.equal(relTime(new Date(2026, 10, 29, 14, 55).toISOString(), now), '5 min ago');
  assert.match(relTime(new Date(2026, 10, 28, 21, 14).toISOString(), now), /^Yesterday 9:14/);
  assert.equal(localDay(now), '2026-11-29');
});

test('app pages: tabs, cards, charts and rows are kept; junk dropped; old array form is one tab', () => {
  const s = snap();
  assert.deepEqual(s.apps.money.tabs.map((t) => t.label), ['Overview', 'Transactions']);
  const ov = s.apps.money.tabs[0].sections;
  assert.equal(ov[0].cards[1].tone, 'good');
  assert.deepEqual(ov[0].cards[2].spark, [4000, 4200, 4500, 5000]);
  assert.equal(ov[1].chart.bars.length, 2);
  assert.deepEqual(s.apps.health.tabs[0].sections[0].chart.bars[0].stack, [600, 1200]);
  assert.equal(s.apps.study.tabs[1].sections[0].rows[0].mark, 80);
  assert.equal(s.apps.money.tabs[1].sections[0].rows[0].items[0].value, '$12.34');
  assert.deepEqual(s.apps.books.tabs.map((t) => t.label), ['']); // array form
  const doc = JSON.parse(SAMPLE);
  doc.apps = { money: { tabs: [{ label: 'X', sections: [null, { rows: [{ sub: 'no title' }] }, { title: 'Kept', rows: [{ title: 'x', value: 5, bar: 140, tone: 'odd' }] }] }, { label: 'Empty', sections: [] }] } };
  const p = parseSnapshot(JSON.stringify(doc)).snapshot;
  assert.equal(p.apps.money.tabs.length, 1);
  assert.deepEqual(p.apps.money.tabs[0].sections[0].rows[0], { title: 'x', sub: '', value: '', tone: '', bar: 100, mark: null, items: [] });
  assert.deepEqual(p.apps.study, { sub: '', tabs: [] });
});

test('a snapshot saved by the first version (app pages as section lists) still loads', () => {
  const old = { at: '2026-11-29T21:05:00.000Z', applied: [], todo: [], mine: [], notes: {},
    apps: { money: [{ title: 'Overview', heading: '', note: '', stats: [{ label: 'Spent', value: '$1', note: '' }], rows: [{ title: 'x', sub: '', value: '' }] }], study: undefined } };
  const s = normalizeStored(old);
  assert.equal(s.apps.money.tabs.length, 1);
  assert.equal(s.apps.money.tabs[0].sections[0].cards[0].label, 'Spent');
  assert.deepEqual(s.apps.study, { sub: '', tabs: [] });
  assert.ok(applyOps(s, []).apps.health);
  assert.equal(normalizeStored(null), null);
  // Already-current snapshots pass through unchanged in substance.
  const cur = parseSnapshot(SAMPLE).snapshot;
  assert.deepEqual(normalizeStored(JSON.parse(JSON.stringify(cur))).apps, cur.apps);
});
