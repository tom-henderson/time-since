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
    return {
      id: id(t.id),
      title: t.title.trim(),
      icon: Object.hasOwn(ICONS, t.icon) ? t.icon : 'Star',
      colour: Object.hasOwn(COLOURS, t.colour) ? t.colour : 'Blue',
      folderId: folderIds.has(t.folderId) ? t.folderId : null,
      lastDone: t.lastDone,
      updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : new Date().toISOString(),
    };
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

export const addItem = (s, item) => ({ ...s, items: [...s.items, stamp({ ...item, id: newId() })] });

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
