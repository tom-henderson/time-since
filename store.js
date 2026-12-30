// Data model and storage. No DOM in here, so it can be tested in Node and
// later pointed at a backend.
import { COLOURS } from './palette.js';
import { ICONS } from './icons.js';

export const KEY = 'time-since';
export const VERSION = 1;
export const FOLDER_ICON = 'folder';
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const newId = () =>
  globalThis.crypto?.randomUUID?.() ??
  Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);

// Dates are local calendar days ("2026-12-27"), so counts roll over at midnight.
export function isoDay(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const dayNumber = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 864e5;
};

export const daysSince = (iso, now = new Date()) =>
  Math.max(0, dayNumber(isoDay(now)) - dayNumber(iso));

export function daysAgo(n, now = new Date()) {
  return isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
}

// A button that has never been done has a lastDone of null.
export function label(iso, now = new Date()) {
  if (iso === null) return 'Never';
  const n = daysSince(iso, now);
  if (n === 0) return 'Today';
  if (n === 1) return 'Yesterday';
  return `${n.toLocaleString()} days ago`;
}

export const empty = () => ({ version: VERSION, items: [], folders: [] });

const validDay = (s) => {
  if (typeof s !== 'string' || !DATE.test(s)) return false;
  const t = new Date(s + 'T00:00:00Z');
  return !isNaN(t) && t.toISOString().slice(0, 10) === s;
};

// Every day a button was done, oldest first, each day once. lastDone is always the newest.
const withHistory = (t, days) => {
  const history = [...new Set(days)].sort();
  return { ...t, history, lastDone: history.at(-1) ?? null };
};

// Checks and tidies data from storage or an imported file. Throws if it isn't ours.
export function normalise(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items) || !Array.isArray(raw.folders)) {
    throw new Error('This isn’t a Time Since backup.');
  }
  if (!Number.isInteger(raw.version) || raw.version < 1) throw new Error('This isn’t a Time Since backup.');
  if (raw.version > VERSION) throw new Error('This backup is from a newer version of Time Since.');
  const seen = new Set();
  const id = (v) => {
    const out = typeof v === 'string' && v && !seen.has(v) ? v : newId();
    seen.add(out);
    return out;
  };
  const folders = raw.folders.map((f) => {
    if (typeof f?.name !== 'string' || !f.name.trim()) throw new Error('A folder in this backup has no name.');
    return { id: id(f.id), name: f.name.trim(), icon: Object.hasOwn(ICONS, f.icon) ? f.icon : FOLDER_ICON };
  });
  const folderIds = new Set(folders.map((f) => f.id));
  const items = raw.items.map((t) => {
    if (typeof t?.title !== 'string' || !t.title.trim()) throw new Error('A button in this backup has no title.');
    if (t.lastDone !== null && !validDay(t.lastDone)) throw new Error(`“${t.title}” has no valid date in this backup.`);
    // Data from before there was a history has only lastDone, which becomes the first entry.
    const days = Array.isArray(t.history) ? t.history.filter(validDay) : [];
    if (t.lastDone !== null) days.push(t.lastDone);
    return withHistory({
      id: id(t.id),
      title: t.title.trim(),
      icon: Object.hasOwn(ICONS, t.icon) ? t.icon : 'Star',
      colour: Object.hasOwn(COLOURS, t.colour) ? t.colour : 'Blue',
      folderId: folderIds.has(t.folderId) ? t.folderId : null,
      updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : new Date().toISOString(),
    }, days);
  });
  return { version: VERSION, items, folders };
}

export function load(storage) {
  const text = storage.getItem(KEY);
  if (!text) return empty();
  try {
    return normalise(JSON.parse(text));
  } catch {
    // Never overwrite data we can't read: set it aside first.
    storage.setItem(`${KEY}:unreadable`, text);
    return empty();
  }
}

export const save = (storage, state) => storage.setItem(KEY, JSON.stringify(state));

export const exportText = (state) =>
  JSON.stringify({ app: 'time-since', exportedAt: new Date().toISOString(), ...state }, null, 2);

export function importText(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This isn’t a Time Since backup.');
  }
  return normalise(raw);
}

// Everything below returns a new state and leaves the old one alone, which is what makes undo simple.
const stamp = (t) => ({ ...t, updatedAt: new Date().toISOString() });

export const patchItem = (s, id, change) => ({
  ...s,
  items: s.items.map((t) => (t.id === id ? stamp({ ...t, ...change }) : t)),
});

// Adds a day without touching the others.
export const markDone = (s, id, day) => ({
  ...s,
  items: s.items.map((t) => (t.id === id ? stamp(withHistory(t, [...t.history, day])) : t)),
});

// Makes this the latest day. A later day than before is a new entry; an earlier
// one is a correction, so whatever came after it goes. null means never done.
export const setLastDone = (s, id, day) => ({
  ...s,
  items: s.items.map((t) => (t.id === id
    ? stamp(withHistory(t, day === null ? [] : [...t.history.filter((d) => d < day), day])) : t)),
});

export const addItem = (s, item) => ({
  ...s,
  items: [...s.items, stamp(withHistory({ ...item, id: newId() }, item.history ?? (item.lastDone ? [item.lastDone] : [])))],
});

export const removeItem = (s, id) => ({ ...s, items: s.items.filter((t) => t.id !== id) });

export function duplicateItem(s, id) {
  const t = s.items.find((x) => x.id === id);
  return t ? addItem(s, { ...t, title: `${t.title} copy` }) : s;
}

// Reorders the listed items among the places they already hold, so sorting
// inside a folder leaves everything outside it where it was.
export function reorder(s, ids) {
  const wanted = new Set(ids);
  const byId = new Map(s.items.map((t) => [t.id, t]));
  const queue = ids.filter((id) => byId.has(id));
  return { ...s, items: s.items.map((t) => (wanted.has(t.id) ? byId.get(queue.shift()) : t)) };
}

export function reorderFolders(s, ids) {
  const at = (f) => ids.indexOf(f.id);
  return { ...s, folders: [...s.folders].sort((a, b) => at(a) - at(b)) };
}

export const addFolder = (s, name, icon = FOLDER_ICON) => ({ ...s, folders: [...s.folders, { id: newId(), name, icon }] });

export const patchFolder = (s, id, change) => ({
  ...s,
  folders: s.folders.map((f) => (f.id === id ? { ...f, ...change } : f)),
});

// Deleting a folder keeps its buttons; they just stop being in a folder.
export const removeFolder = (s, id) => ({
  ...s,
  folders: s.folders.filter((f) => f.id !== id),
  items: s.items.map((t) => (t.folderId === id ? stamp({ ...t, folderId: null }) : t)),
});

// The years to show in a history: from the first entry to now. At most a century,
// in case of a mistyped year.
export function historyYears(history, now = new Date()) {
  const last = Math.max(now.getFullYear(), Number(history.at(-1)?.slice(0, 4) ?? 0));
  const first = Math.max(Number(history[0]?.slice(0, 4) ?? last), last - 99);
  return Array.from({ length: Math.min(last - first, 99) + 1 }, (_, i) => first + i);
}

// How a month sits on a calendar that starts on Monday. month is 1 to 12.
export const monthShape = (year, month) => ({
  blanks: (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7,
  days: new Date(Date.UTC(year, month, 0)).getUTCDate(),
});
