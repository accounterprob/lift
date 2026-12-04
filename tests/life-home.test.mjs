import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSnapshot, normalizeStored, applyOps, pruneOps, changesFile, makeOp, relTime, localDay, calendarDays, dayLayout, stableHours, clock12, ink, placedKeys } from '../src/life-home.js';

const SAMPLE = readFileSync(new URL('../tools/sample-life-phone.json', import.meta.url), 'utf8');
const snap = () => parseSnapshot(SAMPLE).snapshot;

test('parse accepts a Life file and rejects workout backups and junk', () => {
  const s = snap();
  assert.equal(s.todo.length, 3);
  assert.equal(s.todo[1].copy, null);
  assert.equal(s.todo[1].mac, 'On your Mac');
  assert.deepEqual(s.todo[2].days, ['2026-11-28', '2026-11-29']);
  assert.equal(s.calendar.days.length, 3);
  assert.equal(s.calendar.days[0].events[1].start, '09:30');
  assert.equal(s.calendar.days[2].events.length, 1); // the untitled event is dropped
  assert.equal(s.calendar.days[2].events[0].color, ''); // a bad color is dropped
  assert.deepEqual([s.calendar.days[0].events[1].location, s.calendar.days[0].events[1].notes, s.calendar.days[0].events[1].url], ['Room 1', 'Example notes', '']); // non-web url dropped
  assert.equal(parseSnapshot(JSON.stringify({ ...JSON.parse(SAMPLE), calendar: undefined })).snapshot.calendar, null);
  assert.match(parseSnapshot(JSON.stringify({ workouts: [], sets: [], exercises: [] })).error, /workout backup/);
  assert.match(parseSnapshot('{nope').error, /can't be read/);
  assert.match(parseSnapshot(JSON.stringify({ kind: 'life-phone', v: 2, todo: [], mine: [], at: '2026-11-29T00:00:00Z' })).error, /isn't a Life file/);
});

test('hide and Nothing to add apply on top of the snapshot', () => {
  const v = applyOps(snap(), [makeOp({ op: 'hide', keys: ['study:handoff'], day: '2026-11-29' }), makeOp({ op: 'nospend', days: ['2026-11-28', '2026-11-29'] })]);
  assert.deepEqual(v.todo.map((r) => r.key), ['study|study:x:2026-11-29']);
  // Partly answered days keep the row; old custom to-do ops are ignored.
  assert.equal(applyOps(snap(), [makeOp({ op: 'nospend', days: ['2026-11-28'] }), makeOp({ op: 'del', item: 'm1' })]).todo.length, 3);
});

test('ops the Mac applied are dropped, the rest kept', () => {
  const a = makeOp({ op: 'hide', keys: ['a:1'] }), b = makeOp({ op: 'hide', keys: ['a:2'] });
  assert.notEqual(a.id, b.id);
  assert.deepEqual(pruneOps([a, b], [a.id]), [b]);
});

test('changes file has the agreed shape and name', () => {
  const now = new Date(2026, 10, 29, 15, 4, 5);
  const op = makeOp({ op: 'hide', keys: ['money:spend'] });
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
  assert.deepEqual(s.apps.library.tabs.map((t) => t.label), ['']); // array form
  const doc = JSON.parse(SAMPLE);
  doc.apps = { money: { tabs: [{ label: 'X', sections: [null, { rows: [{ sub: 'no title' }] }, { title: 'Kept', rows: [{ title: 'x', value: 5, bar: 140, tone: 'odd' }] }] }, { label: 'Empty', sections: [] }] } };
  const p = parseSnapshot(JSON.stringify(doc)).snapshot;
  assert.equal(p.apps.money.tabs.length, 1);
  assert.deepEqual(p.apps.money.tabs[0].sections[0].rows[0], { title: 'x', sub: '', value: '', tone: '', tab: '', bar: 100, mark: null, items: [] });
  doc.apps = { career: { tabs: [{ label: 'Overview', sections: [{ rows: [{ title: 'Accounting', tab: 'Accounting', items: [{ title: 'Next step' }] }] }] }] } };
  assert.equal(parseSnapshot(JSON.stringify(doc)).snapshot.apps.career.tabs[0].sections[0].rows[0].tab, 'Accounting', 'a row can open a tab');
  assert.deepEqual(p.apps.study, { sub: '', tabs: [] });
});

test('a snapshot saved by the first version (app pages as section lists) still loads', () => {
  const old = { at: '2026-11-29T21:05:00.000Z', applied: [], todo: [], mine: [{ id: 'm1', text: 'old' }], notes: {},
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

test('check marks on app page rows: parsed, applied from ops (latest tap wins), junk ignored', () => {
  const doc = JSON.parse(SAMPLE);
  doc.apps = { library: { tabs: [{ label: 'Studies', sections: [{ title: 'Plan', rows: [
    { title: 'Day 1', value: 'Done', tone: 'good', check: { app: 'library', key: 'study|p|s1', done: true } },
    { title: 'Day 2', value: 'Next', check: { app: 'library', key: 'study|p|s2', done: false } },
    { title: 'No check', check: { key: 'x' } },
  ] }] }] } };
  const s = parseSnapshot(JSON.stringify(doc)).snapshot;
  const rows = s.apps.library.tabs[0].sections[0].rows;
  assert.deepEqual(rows[1].check, { app: 'library', key: 'study|p|s2', done: false });
  assert.equal('check' in rows[2], false);
  const v = applyOps(s, [makeOp({ op: 'check', app: 'library', key: 'study|p|s2', done: true }), makeOp({ op: 'check', app: 'library', key: 'study|p|s1', done: true }),
    makeOp({ op: 'check', app: 'library', key: 'study|p|s1', done: false })]).apps.library.tabs[0].sections[0].rows;
  assert.deepEqual([v[0].check.done, v[0].value, v[1].check.done, v[1].value, v[1].tone], [false, '', true, 'Done', 'good']);
  assert.equal(applyOps(s, []).apps.library.tabs[0].sections[0].rows[1].value, 'Next');
});

test('the Career page comes through like the other apps', () => {
  const doc = JSON.parse(SAMPLE);
  doc.apps = { career: { sub: 'Updated', tabs: [{ label: 'People', sections: [{ title: 'Firm', rows: [{ title: 'A person', sub: 'Role', items: [{ title: 'a@b.c', sub: 'Email' }] }] }] }] } };
  const s = parseSnapshot(JSON.stringify(doc)).snapshot;
  assert.equal(s.apps.career.tabs[0].sections[0].rows[0].items[0].title, 'a@b.c');
  assert.deepEqual(s.apps.library.tabs, []);
});

test('calendar days start today, and a day lays out like a timeline', () => {
  const cal = snap().calendar;
  assert.deepEqual(calendarDays(cal, '2026-11-29').map((d) => d.date), ['2026-11-29', '2026-11-30', '2026-12-01']);
  // Past days stay (Home steps back into them); a day the copy lacks is added, empty, in date order.
  assert.deepEqual(calendarDays(cal, '2026-12-01').map((d) => d.date), ['2026-11-29', '2026-11-30', '2026-12-01']);
  assert.deepEqual(calendarDays(cal, '2026-12-05').map((d) => d.date), ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-05']);
  assert.deepEqual(calendarDays(cal, '2026-11-20')[0], { date: '2026-11-20', events: [] });
  assert.equal(calendarDays(null), null);
  assert.equal(normalizeStored({ todo: [], calendar: cal }).calendar.days.length, 3);
  const ev = (title, start, end) => ({ title, allDay: false, start, end });
  const L = dayLayout([ev('a', '09:00', '10:00'), ev('b', '09:30', '11:00'), ev('c', '10:00', '10:30'), ev('d', '13:00', '13:05'), { title: 'x', allDay: true }]);
  assert.deepEqual(L.timed.map((x) => [x.e.title, x.col, x.cols]), [['a', 0, 2], ['b', 1, 2], ['c', 0, 2], ['d', 0, 1]]);
  assert.equal(L.timed[3].f - L.timed[3].s, 15); // very short events get room for a line
  assert.deepEqual([L.allDay.length, L.from, L.to], [1, 420, 1320]);
  assert.deepEqual([dayLayout([ev('early', '05:30', '06:00'), ev('late', '22:00', '23:15')]).from, dayLayout([ev('late', '22:00', '23:15')]).to], [300, 1440]);
  assert.deepEqual(['00:15', '09:05', '12:00', '13:30', '24:00'].map(clock12), ['12:15 AM', '9:05 AM', '12:00 PM', '1:30 PM', '12:00 AM']);
  const today = snap().calendar.today;
  assert.equal(today.date, '2026-11-29');
  assert.deepEqual(today.todos, [{ tag: 'Health', app: 'health', title: 'Example timed to-do', at: '20:00', due: false }]); // untimed dropped
  const sc = snap().calendar;
  assert.deepEqual(sc.study, [{ date: '2026-11-29', at: '09:30', rows: [{ key: 'study|study:x:2026-11-29', label: 'Example 101 · 12 points left' }, { key: '', label: 'no key, planned' }] }]); // bad date dropped
  assert.deepEqual(sc.exams, [{ date: '2026-12-01', cls: 'Example 101', ready: 42 }]);
  assert.deepEqual(sc.sleep, [{ date: '2026-11-29', wake: '07:12', bed: '23:40', wakeUsual: false, bedUsual: true }, { date: '2026-11-30', wake: '', bed: '00:20', wakeUsual: false, bedUsual: false }]);
  assert.deepEqual(snap().calendar.range, { from: 450, to: 1410 });
  assert.equal(parseSnapshot(JSON.stringify({ ...JSON.parse(SAMPLE), calendar: { ...JSON.parse(SAMPLE).calendar, range: { from: 600, to: 650 } } })).snapshot.calendar.range, null); // too short
  const ev2 = (title, start, end) => ({ title, allDay: false, start, end });
  assert.deepEqual((({ from, to }) => [from, to])(dayLayout([ev2('a', '09:00', '10:00')], { from: 450, to: 1410 })), [450, 1410]);
  assert.deepEqual((({ from, to }) => [from, to])(dayLayout([ev2('early', '06:15', '07:00')], { from: 450, to: 1410 })), [360, 1410]);
  const c2 = snap().calendar;
  assert.deepEqual([...placedKeys(c2, '2026-11-29')], ['study|study:x:2026-11-29']);
  assert.equal(placedKeys(c2, '2026-11-30').size, 0); // a copy from another day places nothing
  assert.equal(placedKeys({ ...c2, study: [{ ...c2.study[0], at: '18:00' }] }, '2026-11-29').size, 0); // no Study block then
  assert.deepEqual([ink('#FFCC00'), ink('#376693'), ink('bad')], ['#141414', '#fff', '#fff']);
});

test("another person's calendar comes apart and joins the days only when asked", () => {
  const doc = JSON.parse(SAMPLE);
  doc.calendar.other = { label: 'Pat', color: '#4DC4FD', range: { from: 480, to: 1320 }, days: [{ date: '2026-11-29', events: [{ title: 'Class', calendar: 'Pat', color: '#4DC4FD', allDay: false, start: '08:00', end: '09:00' }] },
    { date: '2026-12-03', events: [{ title: 'Lab', calendar: 'Pat', start: '10:00', end: '11:00' }] }, { date: 'bad', events: [] }] };
  const cal = parseSnapshot(JSON.stringify(doc)).snapshot.calendar;
  assert.equal(cal.other.label, 'Pat');
  assert.equal(cal.other.days.length, 2);
  assert.ok(cal.other.days.every((d) => d.events.every((e) => e.other)));
  assert.deepEqual(cal.other.range, { from: 480, to: 1320 });
  const off = calendarDays(cal, '2026-11-29'), on = calendarDays(cal, '2026-11-29', true);
  assert.ok(off.every((d) => d.events.every((e) => !e.other)));
  assert.equal(on.find((d) => d.date === '2026-11-29').events.filter((e) => e.other).length, 1);
  assert.ok(on.some((d) => d.date === '2026-12-03'));
  assert.equal(cal.days.find((d) => d.date === '2026-11-29').events.some((e) => e.other), false); // the copy itself is untouched
  delete doc.calendar.other;
  assert.equal(parseSnapshot(JSON.stringify(doc)).snapshot.calendar.other, null);
});

test('Library reads old phone pages and stored snapshots while preferring the new app key', () => {
  const doc = JSON.parse(SAMPLE);
  const legacy = { tabs: [{ label: 'Studies', sections: [{ rows: [{ title: 'Session', check: { app: 'books', key: 'study|p|s', done: false } }] }] }] }; // old name kept: saved phone data fixture
  doc.apps = { books: legacy }; // old name kept: saved phone data fixture
  const parsed = parseSnapshot(JSON.stringify(doc)).snapshot;
  assert.equal(parsed.apps.library.tabs[0].sections[0].rows[0].check.app, 'library');
  assert.deepEqual(normalizeStored(doc).apps.library, parsed.apps.library);
  const checked = applyOps(parsed, [makeOp({ op: 'check', app: 'books', key: 'study|p|s', done: true })]); // old name kept: saved operations fixture
  assert.equal(checked.apps.library.tabs[0].sections[0].rows[0].check.done, true);
  doc.apps.library = { tabs: [{ label: 'Library', sections: [{ title: 'Current page' }] }] };
  assert.equal(parseSnapshot(JSON.stringify(doc)).snapshot.apps.library.tabs[0].label, 'Library');
  assert.equal(normalizeStored(doc).apps.library.tabs[0].label, 'Library');
});

test('every day shows the same hours: the waking day, widened only for events in the next two weeks', () => {
  const ev = (start, end) => ({ title: 'x', allDay: false, start, end });
  const wake = { from: 450, to: 1410 }; // 7:30 AM to 11:30 PM
  const days = [
    { date: '2026-11-28', events: [ev('05:00', '06:00')] }, // past: clipped, not widened
    { date: '2026-12-04', events: [ev('08:00', '21:00')] },
    { date: '2026-12-10', events: [ev('06:10', '07:00')] }, // next two weeks: widens to 6 AM
    { date: '2026-12-25', events: [ev('23:00', '23:59')] }, // beyond two weeks: clipped
  ];
  assert.deepEqual(stableHours(days, '2026-12-04', wake), { from: 360, to: 1410 });
  assert.deepEqual(stableHours([], '2026-12-04'), { from: 420, to: 1320 });
});
