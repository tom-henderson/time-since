import test from 'node:test';
import assert from 'node:assert/strict';
import * as db from '../store.js';
import { ICONS, ICON_GROUPS } from '../icons.js';

const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min);
const item = (title, folderId = null) => ({ title, icon: 'Drop', colour: 'Green', folderId, lastDone: '2026-12-01' });
const build = (...titles) => titles.reduce((s, t) => db.addItem(s, item(t)), db.empty());
const titles = (s) => s.items.map((t) => t.title).join('');
const memory = (init = {}) => ({ data: { ...init }, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = v; } });

test('labels', () => {
  const now = at(2026, 12, 27);
  assert.equal(db.label('2026-12-27', now), 'Today');
  assert.equal(db.label('2026-12-26', now), 'Yesterday');
  assert.equal(db.label('2026-12-25', now), '2 days ago');
  assert.equal(db.label('2026-12-28', now), 'Today');
});

test('days change at local midnight', () => {
  assert.equal(db.label(db.isoDay(at(2026, 12, 26, 23, 59)), at(2026, 12, 27, 0, 0)), 'Yesterday');
  assert.equal(db.label(db.isoDay(at(2026, 12, 27, 0, 0)), at(2026, 12, 27, 23, 59)), 'Today');
});

test('counts across every day of a year, clock changes included', () => {
  const start = at(2026, 1, 1);
  for (let n = 0; n < 400; n++) assert.equal(db.daysSince('2026-01-01', new Date(2026, 0, 1 + n, 0, 30)), n);
  assert.equal(db.daysAgo(1, at(2026, 3, 1)), '2026-02-28');
  assert.equal(db.daysSince(db.isoDay(start), start), 0);
});

test('new and duplicated buttons go last', () => {
  const s = build('A', 'B');
  assert.equal(titles(db.duplicateItem(s, s.items[0].id)), 'ABA copy');
});

test('reorder, and reorder inside a folder', () => {
  let s = db.addFolder(build('A', 'B', 'C', 'D'), 'F');
  const [a, b, c, d] = s.items.map((t) => t.id);
  assert.equal(titles(db.reorder(s, [d, a, b, c])), 'DABC');
  assert.equal(titles(db.reorder(s, [d, b])), 'ADCB');
});

test('deleting a folder keeps its buttons', () => {
  let s = db.addFolder(build('A'), 'F');
  s = db.patchItem(s, s.items[0].id, { folderId: s.folders[0].id });
  s = db.removeFolder(s, s.folders[0].id);
  assert.equal(s.items[0].folderId, null);
});

test('export then import gives the same data', () => {
  let s = db.addFolder(build('A', 'B'), 'F');
  s = db.patchItem(s, s.items[0].id, { folderId: s.folders[0].id });
  assert.deepEqual(db.importText(db.exportText(s)), s);
});

test('bad imports are refused', () => {
  const file = (o) => JSON.stringify({ version: 1, items: [], folders: [], ...o });
  for (const text of ['nope', 'null', '[]', '{}', file({ version: 99 }), file({ items: [{}] }), file({ folders: [{}] }),
    file({ items: [{ ...item('A'), lastDone: '2026-02-31' }] })]) assert.throws(() => db.importText(text), Error, text);
});

test('imports repair repeated ids, unknown icons and missing folders', () => {
  const t = { ...item('A', 'gone'), id: 'x', icon: 'constructor', colour: 'Nope' };
  const s = db.importText(JSON.stringify({ version: 1, items: [t, t], folders: [] }));
  assert.notEqual(s.items[0].id, s.items[1].id);
  assert.deepEqual([s.items[0].icon, s.items[0].colour, s.items[0].folderId], ['Star', 'Blue', null]);
});

test('unreadable storage is set aside, not lost', () => {
  const m = memory({ [db.KEY]: '{broken' });
  assert.deepEqual(db.load(m), db.empty());
  assert.equal(m.data[`${db.KEY}:unreadable`], '{broken');
});

test('icons', () => {
  const ids = ICON_GROUPS.flatMap(([, icons]) => Object.keys(icons));
  assert.equal(new Set(ids).size, ids.length, 'an id is used twice');
  for (const [id, path] of Object.entries(ICONS)) assert.match(path, /^M[MmLlHhVvCcSsQqTtAaZz\d\s.,-]+$/, id);
  // Saved buttons use these, so they must always exist.
  for (const id of ['Drop', 'Bed', 'Cup', 'Oven', 'Scissors', 'Phone', 'Car', 'Bell', 'Laptop', 'Filter', 'Bin', 'Heart',
    'Bike', 'House', 'Leaf', 'Book', 'Dumbbell', 'Star']) assert.ok(ICONS[id], id);
});

test('folder icons', () => {
  let s = db.addFolder(db.empty(), 'Garden', 'Leaf');
  assert.equal(db.importText(db.exportText(s)).folders[0].icon, 'Leaf');
  s = db.patchFolder(s, s.folders[0].id, { name: 'Yard', icon: 'Car' });
  assert.deepEqual([s.folders[0].name, s.folders[0].icon], ['Yard', 'Car']);
  // Folders saved before they had icons, and icons we don't know.
  const old = db.normalise({ version: 1, items: [], folders: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', icon: 'nope' }] });
  assert.deepEqual(old.folders.map((f) => f.icon), ['folder', 'folder']);
});

test('never done', () => {
  assert.equal(db.label(null), 'Never');
  const s = db.addItem(db.empty(), { ...item('A'), lastDone: null });
  assert.deepEqual(db.importText(db.exportText(s)), s);
  assert.throws(() => db.importText('{"version":1,"folders":[],"items":[{"title":"A","lastDone":""}]}'));
});

test('history', () => {
  let s = db.addItem(db.empty(), { ...item('A'), lastDone: null });
  const id = s.items[0].id;
  const get = () => [s.items[0].history, s.items[0].lastDone];
  assert.deepEqual(get(), [[], null]);
  for (const d of ['2026-01-05', '2026-03-01', '2026-03-01']) s = db.markDone(s, id, d);
  assert.deepEqual(get(), [['2026-01-05', '2026-03-01'], '2026-03-01']);
  s = db.setLastDone(s, id, '2026-04-01'); // later: a new entry
  assert.deepEqual(get()[0], ['2026-01-05', '2026-03-01', '2026-04-01']);
  s = db.setLastDone(s, id, '2026-03-20'); // earlier: a correction
  assert.deepEqual(get(), [['2026-01-05', '2026-03-01', '2026-03-20'], '2026-03-20']);
  assert.deepEqual(db.importText(db.exportText(s)), s);
  s = db.setLastDone(s, id, null);
  assert.deepEqual(get(), [[], null]);
});

test('data from before history keeps its date as the first entry', () => {
  const s = db.normalise({ version: 1, folders: [], items: [item('A'), { ...item('B'), lastDone: null }, { ...item('C'), history: ['2025-02-02', 'junk', 5] }] });
  assert.deepEqual(s.items.map((t) => t.history), [['2026-12-01'], [], ['2025-02-02', '2026-12-01']]);
});

test('calendar', () => {
  assert.deepEqual(db.historyYears(['2024-05-01', '2025-01-01'], at(2026, 1, 1)), [2024, 2025, 2026]);
  assert.deepEqual(db.historyYears([], at(2026, 1, 1)), [2026]);
  assert.equal(db.historyYears(['0002-01-01'], at(2026, 1, 1)).length, 100);
  assert.deepEqual(db.monthShape(2026, 1), { blanks: 3, days: 31 }); // a Thursday
  assert.deepEqual(db.monthShape(2026, 2), { blanks: 6, days: 28 });
  assert.deepEqual(db.monthShape(2026, 6), { blanks: 0, days: 30 });
  assert.equal(db.monthShape(2024, 2).days, 29);
});

test('reorder folders', () => {
  let s = ['A', 'B', 'C'].reduce((x, n) => db.addFolder(x, n), build('X'));
  const [a, b, c] = s.folders.map((f) => f.id);
  const next = db.reorderFolders(s, [c, a, b]);
  assert.deepEqual(next.folders.map((f) => f.name), ['C', 'A', 'B']);
  assert.deepEqual(next.items, s.items);
});
