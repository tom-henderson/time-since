import { COLOURS, UI } from './palette.js';
import { ICONS, ICON_GROUPS } from './icons.js';
import * as db from './store.js';

const HOLD_MS = 450;
const MOVE_PX = 10;
const UNDO_MS = 8000;
const SLIDE_MS = 320;
const EDGE_PX = 30; // how close to the left edge a swipe to the Library must start

let state = db.load(localStorage);
let view = { page: 'grid', folderId: null };
let undo = null; // { state, label, timer }
let press = null; // the finger or mouse button currently down on a tile or folder
let swipe = null; // the Library sliding in or out, or a drag from the left edge that may become that
let swallowClick = false;
let closeMenu = null;

const bar = document.getElementById('bar');
const main = document.getElementById('main');
const overlay = document.getElementById('overlay');

// --- DOM helpers ---

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

function icon(path, size = 22) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true })) svg.setAttribute(k, v);
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
}

const round = (name, path, onclick, cls = '') =>
  h('button', { class: `round ${cls}`, 'aria-label': name, type: 'button', onclick }, icon(path, 23));

// Slides an element from one transform to another. Returns the timer that calls done.
function slide(el, from, to, done, ms = SLIDE_MS) {
  const time = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms;
  el.style.transition = 'none';
  if (from !== null) el.style.transform = from;
  void el.offsetWidth; // start from here, not from wherever it was
  el.style.transition = `transform ${time}ms cubic-bezier(.32, .72, 0, 1)`;
  el.style.transform = to;
  return setTimeout(done, time);
}

// --- State changes ---

function clearUndo() {
  clearTimeout(undo?.timer);
  undo = null;
}

// Pass undoLabel for anything that loses information, so it can be taken back.
function commit(next, undoLabel) {
  try {
    db.save(localStorage, next);
  } catch {
    alert('Couldn’t save: this device’s storage for the app is full or blocked.');
    return;
  }
  const previous = state;
  clearUndo();
  state = next;
  if (undoLabel) {
    undo = { state: previous, label: undoLabel, timer: setTimeout(() => { undo = null; renderBar(); }, UNDO_MS) };
  }
  render();
}

function show(page, folderId = null) {
  view = { page, folderId };
  render();
  scrollTo(0, 0);
}

// --- Screens ---

const tileFace = (t) => [
  icon(ICONS[t.icon], 28),
  h('span', {}, h('span', { class: 'name' }, t.title || 'New button'), h('span', { class: 'when' }, db.label(t.lastDone))),
];
const tileStyle = (t) => ({ background: COLOURS[t.colour].bg, color: COLOURS[t.colour].ink });

function barContent(page) {
  const actions = h('div', { class: 'actions', role: 'status' });
  if (undo) {
    actions.append(h('button', { class: 'undo', type: 'button', onclick: () => commit(undo.state) },
      icon(UI.undo, 20), h('span', {}, `Undo ${undo.label}`)));
  }
  if (page === 'library') actions.append(round('New folder', UI.fplus, () => folderSheet()));
  return page === 'grid' ? [round('Folders', UI.back, openLibrary), actions] : [actions];
}

const renderBar = () => bar.replaceChildren(...barContent(view.page));

function render() {
  endPress();
  endSwipe();
  closeMenu?.();
  const focused = document.activeElement?.dataset?.id;
  if (view.folderId && !state.folders.some((f) => f.id === view.folderId)) view = { page: 'library', folderId: null };
  renderBar();
  main.replaceChildren(...(view.page === 'grid' ? gridScreen() : libraryScreen()));
  if (focused) main.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

function tileGrid(items) {
  return h('div', { class: 'grid' }, items.map((t) => {
    const el = h('button', { class: 'tile', type: 'button', 'data-id': t.id, style: tileStyle(t),
      onclick: () => commit(db.markDone(state, t.id, db.isoDay()), t.title) }, tileFace(t));
    holdable(el, () => itemMenu(t), db.reorder);
    return el;
  }));
}

function gridScreen() {
  const folder = state.folders.find((f) => f.id === view.folderId);
  const inFolder = (id) => state.items.filter((t) => t.folderId === id);
  const top = inFolder(folder?.id ?? null);
  const groups = folder ? [] : state.folders;
  return [
    h('h1', {}, folder?.name ?? 'All'),
    top.length > 0 && tileGrid(top),
    !top.length && !groups.length && h('div', { class: 'empty' }, h('h2', {}, folder ? 'Nothing in this folder' : 'Nothing to track yet'),
      h('p', {}, 'Tap plus to add something, then tap its button each time you do it.')),
    ...groups.map((f) => h('section', { class: 'group', 'aria-label': f.name },
      h('div', { class: 'grouphead' }, icon(ICONS[f.icon], 25), h('h2', {}, f.name),
        h('button', { type: 'button', 'aria-label': `Add to ${f.name}`, onclick: () => editSheet(null, f.id) }, icon(UI.plus, 24))),
      tileGrid(inFolder(f.id)))),
    h('button', { class: 'add', type: 'button', 'aria-label': 'New button', onclick: () => editSheet() }, icon(UI.plus, 30)),
  ].filter(Boolean);
}

function libraryScreen() {
  const row = (path, name, count, onclick, id) => h('button', { class: 'row', type: 'button', onclick, 'data-id': id },
    icon(path, 25), h('span', { class: 'grow' }, name), count !== null && h('span', { class: 'count' }, count), count !== null && icon(UI.chev, 18));
  return [
    h('h1', {}, 'Library'),
    h('div', { class: 'list' }, row(UI.all, 'All', state.items.length, () => closeLibrary())),
    ...(state.folders.length ? [
      h('h2', { class: 'section' }, 'Folders'),
      h('div', { class: 'list' }, state.folders.map((f) => {
        const el = row(ICONS[f.icon], f.name, state.items.filter((t) => t.folderId === f.id).length, () => closeLibrary(f.id), f.id);
        holdable(el, () => folderMenu(f), db.reorderFolders);
        return el;
      })),
    ] : []),
    h('h2', { class: 'section' }, 'Backup'),
    h('div', { class: 'list' }, row(UI.export, 'Export data', null, exportData), row(UI.import, 'Import data', null, importData)),
    h('p', { class: 'hint' }, 'Your buttons are stored only on this device. Export a copy now and then to keep it safe.'),
  ];
}

// --- Hold for the menu, keep holding and move to reorder ---

// reorder(state, ids) gives the state with el and its siblings in a new order.
function holdable(el, items, reorder) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    endPress();
    press = { el, reorder, id: e.pointerId, x: e.clientX, y: e.clientY, held: false, drag: null };
    press.timer = setTimeout(() => { press.held = true; swallowClick = true; openMenu(el, items()); }, HOLD_MS);
  });
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (press?.held || closeMenu) return;
    const touching = press; // Android fires this for a long press, before the finger lifts
    if (touching) { clearTimeout(touching.timer); touching.held = true; swallowClick = true; }
    openMenu(el, items());
  });
  el.addEventListener('click', (e) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.stopImmediatePropagation();
  }, true);
}

function endPress() {
  clearTimeout(press?.timer);
  cancelAnimationFrame(press?.drag?.frame);
  press = null;
}

document.addEventListener('pointermove', (e) => {
  if (!press || e.pointerId !== press.id) return;
  const moved = Math.hypot(e.clientX - press.x, e.clientY - press.y) > MOVE_PX;
  if (!press.held) {
    if (moved) endPress(); // a scroll, not a hold
    return;
  }
  if (!press.drag && moved) startDrag();
  if (press.drag) { press.drag.x = e.clientX; press.drag.y = e.clientY; moveDrag(); }
});
document.addEventListener('pointerup', (e) => {
  if (!press || e.pointerId !== press.id) return;
  const { drag, el, reorder } = press;
  if (drag) {
    const ids = drag.ids.slice();
    ids.splice(drag.to, 0, ...ids.splice(drag.from, 1));
    if (drag.to !== drag.from) commit(reorder(state, ids));
    else render();
  } else if (press.held) el.blur();
  endPress();
  setTimeout(() => { swallowClick = false; }, 300);
});
// A new press is never the leftover click.
document.addEventListener('pointerdown', () => { swallowClick = false; }, true);
// Lifting the finger after a hold can count as a tap on whatever has appeared under it.
overlay.addEventListener('click', (e) => { if (swallowClick) { swallowClick = false; e.stopPropagation(); } }, true);
document.addEventListener('pointercancel', (e) => {
  if (!press || e.pointerId !== press.id) return;
  if (press.drag) render();
  endPress();
});
// Once a hold has started, the page must not scroll under the finger.
document.addEventListener('touchmove', (e) => { if ((press?.held || swipe?.panel) && e.cancelable) e.preventDefault(); }, { passive: false });

function startDrag() {
  closeMenu?.();
  const grid = press.el.parentElement;
  const tiles = [...grid.children];
  const slots = tiles.map((t) => ({ x: t.offsetLeft, y: t.offsetTop, w: t.offsetWidth, h: t.offsetHeight }));
  const from = tiles.indexOf(press.el);
  press.drag = { tiles, slots, from, to: from, ids: tiles.map((t) => t.dataset.id), x: press.x, y: press.y, startScroll: scrollY };
  grid.classList.add('sorting');
  press.el.classList.add('dragging');
  autoScroll();
}

function moveDrag() {
  const d = press.drag;
  const inList = press.el.classList.contains('row');
  const dx = inList ? 0 : d.x - press.x; // a list only goes up and down
  const dy = d.y - press.y + scrollY - d.startScroll;
  press.el.style.transform = `translate(${dx}px, ${dy}px) scale(${inList ? 1.02 : 1.04})`;
  const cx = d.slots[d.from].x + dx;
  const cy = d.slots[d.from].y + dy;
  let best = Infinity;
  d.slots.forEach((s, i) => {
    const gap = Math.hypot(s.x - cx, s.y - cy);
    if (gap < best) { best = gap; d.to = i; }
  });
  d.tiles.forEach((t, i) => {
    if (i === d.from) return;
    let slot = i;
    if (i > d.from && i <= d.to) slot = i - 1;
    if (i < d.from && i >= d.to) slot = i + 1;
    t.style.transform = slot === i ? '' : `translate(${d.slots[slot].x - d.slots[i].x}px, ${d.slots[slot].y - d.slots[i].y}px)`;
  });
}

function autoScroll() {
  const d = press?.drag;
  if (!d) return;
  const edge = 90;
  const speed = d.y < edge ? d.y - edge : d.y > innerHeight - edge ? d.y - (innerHeight - edge) : 0;
  if (speed) {
    const before = scrollY;
    scrollBy(0, speed / 8);
    if (scrollY !== before) moveDrag();
  }
  d.frame = requestAnimationFrame(autoScroll);
}

// --- The Library slides in from the left, by button or by swiping from the edge ---

function endSwipe() {
  clearTimeout(swipe?.timer);
  swipe?.panel?.remove();
  swipe = null;
}

// A picture of the Library to slide about; the real one is drawn when it arrives.
const libraryPanel = () => h('div', { class: 'peek', inert: true, 'aria-hidden': 'true' },
  h('div', { class: 'bar' }, barContent('library')), h('div', { class: 'main' }, libraryScreen()));

function openLibrary() {
  if (swipe?.panel) return;
  const panel = libraryPanel();
  document.body.append(panel);
  swipe = { panel, done: true, timer: slide(panel, 'translateX(-100%)', 'none', () => show('library')) };
}

function closeLibrary(folderId = null) {
  const panel = libraryPanel();
  const scrolled = scrollY;
  show('grid', folderId);
  document.body.append(panel);
  panel.scrollTop = scrolled;
  swipe = { panel, done: true, leaving: true, timer: slide(panel, 'none', 'translateX(-100%)', endSwipe) };
}

const canSwipe = (e) => view.page === 'grid' && e.pointerType !== 'mouse' && e.isPrimary && e.clientX <= EDGE_PX
  && !closeMenu && !document.querySelector('dialog[open]');

document.addEventListener('pointerdown', (e) => {
  if (swipe?.leaving) endSwipe(); // on its way out, so don't make anyone wait
  if (swipe?.panel) return;
  swipe = canSwipe(e) ? { id: e.pointerId, x: e.clientX, y: e.clientY, panel: null } : null;
}, true);

document.addEventListener('pointermove', (e) => {
  if (!swipe || swipe.done || e.pointerId !== swipe.id) return;
  const dx = e.clientX - swipe.x;
  const dy = e.clientY - swipe.y;
  if (!swipe.panel) {
    if (press?.held || Math.abs(dy) > MOVE_PX) { swipe = null; return; } // a hold or a scroll
    if (dx < MOVE_PX) return;
    endPress();
    swallowClick = true;
    swipe.panel = libraryPanel();
    document.body.append(swipe.panel);
  }
  // Speed over the last few moves, so a quick flick counts even if it is short.
  const speed = (e.clientX - (swipe.lastX ?? swipe.x)) / Math.max(1, e.timeStamp - (swipe.lastT ?? e.timeStamp - 16));
  Object.assign(swipe, { speed: ((swipe.speed ?? speed) + speed) / 2, lastX: e.clientX, lastT: e.timeStamp });
  swipe.panel.style.transform = `translateX(${Math.min(0, dx - innerWidth)}px)`;
});

function finishSwipe(e) {
  if (!swipe || swipe.done || e.pointerId !== swipe.id) return;
  if (!swipe.panel) { swipe = null; return; }
  const dx = swipe.lastX - swipe.x;
  const speed = e.timeStamp - swipe.lastT > 100 ? 0 : swipe.speed;
  const open = e.type === 'pointerup' && speed > -0.2 && (dx > innerWidth * 0.35 || (speed > 0.4 && dx > 30));
  swipe.done = true;
  swipe.timer = open
    ? slide(swipe.panel, null, 'none', () => show('library'), 220)
    : slide(swipe.panel, null, 'translateX(-100%)', endSwipe, 220);
}
document.addEventListener('pointerup', finishSwipe);
document.addEventListener('pointercancel', finishSwipe);

// --- Menus ---

function openMenu(el, items) {
  closeMenu?.();
  const r = el.getBoundingClientRect();
  const lifted = el.cloneNode(true);
  lifted.removeAttribute('data-id');
  lifted.setAttribute('aria-hidden', 'true');
  lifted.tabIndex = -1;
  lifted.classList.add('lifted');
  Object.assign(lifted.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  const height = items.length * 49;
  const below = r.bottom + 10 + height < innerHeight - 8;
  const menu = h('div', { class: 'menu', role: 'menu', style: {
    left: `${Math.max(8, r.left + r.width / 2 < innerWidth / 2 ? r.left : r.right - 250)}px`,
    top: `${below ? r.bottom + 10 : Math.max(8, r.top - 10 - height)}px`,
  } }, items.map(([name, path, action, danger]) => h('button', { type: 'button', role: 'menuitem', class: danger && 'danger',
    onclick: () => { closeMenu(); action(); } }, icon(path, 21), name)));
  const keys = (e) => {
    const all = [...menu.children];
    const at = all.indexOf(document.activeElement);
    if (e.key === 'Escape') { closeMenu(); el.focus(); }
    else if (e.key === 'ArrowDown') all[(at + 1) % all.length].focus();
    else if (e.key === 'ArrowUp') all[at <= 0 ? all.length - 1 : at - 1].focus();
    else if (e.key === 'Tab') closeMenu();
    else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', keys);
  closeMenu = () => {
    overlay.replaceChildren();
    document.removeEventListener('keydown', keys);
    closeMenu = null;
  };
  overlay.replaceChildren(h('div', { class: 'scrim', onclick: () => closeMenu?.(), oncontextmenu: (e) => e.preventDefault() }), lifted, menu);
}

const itemMenu = (t) => [
  ['Edit', UI.pencil, () => editSheet(t)],
  ['Set last done', UI.cal, () => dateSheet(t)],
  ['History', UI.history, () => historyPage(t)],
  ['Move', UI.folder, () => moveSheet(t)],
  ['Duplicate', UI.copy, () => commit(db.duplicateItem(state, t.id))],
  ['Delete', UI.bin, () => commit(db.removeItem(state, t.id), 'delete'), true],
];
const folderMenu = (f) => [
  ['Edit', UI.pencil, () => folderSheet(f)],
  ['Delete folder', UI.bin, () => commit(db.removeFolder(state, f.id), 'delete'), true],
];

// --- Sheets ---

// Lets a finger drag a dialog down ('y') or to the right ('x'). Far or fast enough closes it; otherwise it springs back.
function dragToClose(dialog, axis, canStart, close) {
  let drag = null;
  const move = axis === 'y' ? 'translateY' : 'translateX';
  const along = (t) => (axis === 'y' ? t.clientY : t.clientX);
  const across = (t) => (axis === 'y' ? t.clientX : t.clientY);
  dialog.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    drag = e.touches.length === 1
      ? { from: along(t), side: across(t), can: canStart(e), on: false, by: 0, speed: 0, last: along(t), lastT: e.timeStamp } : null;
  }, { passive: true });
  dialog.addEventListener('touchmove', (e) => {
    if (!drag) return;
    const t = e.touches[0];
    const by = along(t) - drag.from;
    const off = Math.abs(across(t) - drag.side);
    if (!drag.on) {
      if (by === 0 && off === 0) return;
      if (!e.cancelable || by <= off || !drag.can) { drag = null; return; } // a scroll, or the wrong way
      drag.on = true;
      dialog.style.transition = 'none';
      if (dialog.contains(document.activeElement)) document.activeElement.blur(); // put the keyboard away
    }
    e.preventDefault();
    drag.speed = (drag.speed + (along(t) - drag.last) / Math.max(1, e.timeStamp - drag.lastT)) / 2;
    drag.last = along(t);
    drag.lastT = e.timeStamp;
    drag.by = Math.max(0, by);
    dialog.style.transform = `${move}(${drag.by}px)`;
  }, { passive: false });
  const release = (e) => {
    const d = drag;
    drag = null;
    if (!d?.on) return;
    const speed = e.timeStamp - d.lastT > 100 ? 0 : d.speed;
    const size = axis === 'y' ? dialog.offsetHeight : dialog.offsetWidth;
    if (e.type === 'touchend' && speed > -0.2 && (d.by > Math.min(200, size * 0.3) || (speed > 0.5 && d.by > 30))) close();
    else slide(dialog, null, 'none', () => {}, 220);
  };
  dialog.addEventListener('touchend', release);
  dialog.addEventListener('touchcancel', release);
}

// Slides up from the bottom. Closes by its buttons, Escape, a tap outside or a swipe down.
function sheet(title, content, { full = false, right } = {}) {
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    dialog.inert = true; // no second tap on Save on its way out
    dialog.classList.add('closing');
    const dragged = new DOMMatrix(getComputedStyle(dialog).transform).m42;
    const distance = innerHeight - dialog.getBoundingClientRect().top + dragged;
    slide(dialog, null, `translateY(${distance}px)`, () => dialog.close());
  };
  const x = round('Close', UI.x, close);
  const dialog = h('dialog', { class: full && 'full', 'aria-label': title, onclose: () => dialog.remove(),
    oncancel: (e) => { if (e.target === dialog) { e.preventDefault(); close(); } },
    onclick: (e) => {
      if (e.target !== dialog || full) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) close();
    } },
    h('div', { class: 'head' }, full ? [x, h('h2', {}, title), right(close)] : [h('h2', {}, title), x]),
    content(close));

  dragToClose(dialog, 'y', (e) => !!e.target.closest('.head') || dialog.scrollTop <= 0, close);
  document.body.append(dialog);
  dialog.showModal();
  slide(dialog, `translateY(${innerHeight - dialog.getBoundingClientRect().top}px)`, 'none', () => {});
  return { dialog, close };
}

// On a touch screen the keyboard would fight the sheet sliding up, so wait to be tapped.
const focusField = (input) => { if (!matchMedia('(pointer: coarse)').matches) input.focus(); };
const saveButton = (form) => h('button', { class: 'round primary', type: 'submit', form, 'aria-label': 'Save' }, icon(UI.check, 23));

const dateInput = (value, onchange) => h('input', { type: 'date', value, max: db.isoDay(), onchange });

// A date that can be left empty, which reads as "Never". iOS shows nothing at all in an empty one.
function optionalDate(value, onpick) {
  const input = dateInput(value, () => {
    const day = input.value ? clampDay(input.value) : null;
    if (day) input.value = day;
    input.classList.toggle('unset', !day);
    onpick(day);
  });
  input.classList.toggle('unset', !value);
  return h('span', { class: 'date' }, input, h('span', { class: 'never', 'aria-hidden': 'true' }, 'Never'));
}
const clampDay = (v) => (v > db.isoDay() ? db.isoDay() : v);

function editSheet(item, folderId = view.folderId) {
  let d = item ?? { title: '', icon: 'Star', colour: 'Blue', folderId, lastDone: null };
  const preview = h('div', { class: 'tile preview' });
  const title = h('input', { type: 'text', value: d.title, placeholder: 'Water plants', maxlength: 80, enterkeyhint: 'done', autocomplete: 'off' });
  const pickers = [];
  const set = (change) => {
    d = { ...d, ...change };
    Object.assign(preview.style, tileStyle(d));
    preview.replaceChildren(...tileFace(d));
    pickers.forEach(([el, key, name]) => el.setAttribute('aria-pressed', d[key] === name));
  };
  const picker = (key, value, child, name = value) => {
    const el = h('button', { type: 'button', 'aria-label': name, onclick: () => set({ [key]: value }) }, child);
    pickers.push([el, key, value]);
    return el;
  };
  const submit = (e) => {
    e.preventDefault();
    const name = d.title.trim();
    if (!name) { title.focus(); return; }
    const values = { title: name, icon: d.icon, colour: d.colour, folderId: d.folderId };
    close();
    if (item) {
      const moved = d.lastDone !== item.lastDone;
      const next = db.patchItem(state, item.id, values);
      commit(moved ? db.setLastDone(next, item.id, d.lastDone) : next, moved && name); // a new date can remove history
    } else commit(db.addItem(state, { ...values, lastDone: d.lastDone }));
    if (!item) main.querySelector(`[data-id="${CSS.escape(state.items.at(-1).id)}"]`)?.scrollIntoView({ block: 'center' });
  };
  title.addEventListener('input', () => set({ title: title.value }));
  const folder = h('select', { onchange: (e) => set({ folderId: e.target.value || null }) },
    h('option', { value: '' }, 'None'), state.folders.map((f) => h('option', { value: f.id }, f.name)));
  folder.value = d.folderId ?? '';
  const { close } = sheet(item ? 'Edit' : 'New button', () => h('form', { class: 'stack', id: 'edit', novalidate: true, onsubmit: submit },
    preview,
    h('div', { class: 'fields' },
      h('label', {}, 'Title', title),
      h('label', {}, 'Last done', optionalDate(d.lastDone, (lastDone) => set({ lastDone }))),
      h('label', {}, 'Folder', folder)),
    h('div', { class: 'swatches', role: 'group', 'aria-label': 'Colour' }, Object.keys(COLOURS).map((c) => picker('colour', c, h('span', { style: { background: COLOURS[c].bg } })))),
    iconPicker((id, name, path) => picker('icon', id, icon(path, 26), name)),
  ), { full: true, right: () => saveButton('edit') });
  set({});
  if (!item) focusField(title);
}

// Every word typed must start a word in the icon's name, search words or group.
function iconPicker(makeButton) {
  const none = h('p', { class: 'hint', hidden: true }, 'No icons match.');
  const groups = ICON_GROUPS.map(([group, icons]) => {
    const buttons = Object.entries(icons).map(([id, [name, words, path]]) =>
      ({ el: makeButton(id, name, path), text: ` ${name} ${words} ${group}`.toLowerCase().replaceAll('-', ' ') }));
    return { buttons, el: h('section', { 'aria-label': group }, h('h3', {}, group), h('div', { class: 'icons' }, buttons.map((b) => b.el))) };
  });
  const search = h('input', { type: 'search', placeholder: 'Search icons', 'aria-label': 'Search icons', enterkeyhint: 'search', autocomplete: 'off',
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); search.blur(); } },
    oninput: () => {
      const words = search.value.toLowerCase().replaceAll('-', ' ').split(/\s+/).filter(Boolean);
      let any = false;
      for (const g of groups) {
        let shown = false;
        for (const b of g.buttons) {
          b.el.hidden = !words.every((w) => b.text.includes(` ${w}`));
          shown ||= !b.el.hidden;
        }
        g.el.hidden = !shown;
        any ||= shown;
      }
      none.hidden = any;
    } });
  return h('div', { class: 'iconpicker', role: 'group', 'aria-label': 'Icon' },
    h('label', { class: 'search' }, icon(UI.search, 20), search), groups.map((g) => g.el), none);
}

function dateSheet(t) {
  const choose = (close, day) => { close(); commit(db.setLastDone(state, t.id, day), t.title); };
  let day = t.lastDone ?? db.isoDay();
  sheet('When did you last do it?', (close) => h('div', { class: 'stack' },
    h('button', { class: 'choice', type: 'button', onclick: () => choose(close, db.isoDay()) }, 'Today'),
    h('button', { class: 'choice', type: 'button', onclick: () => choose(close, db.daysAgo(1)) }, 'Yesterday'),
    h('label', { class: 'choice' }, 'Another day', dateInput(day, (e) => { if (e.target.value) day = clampDay(e.target.value); })),
    h('button', { class: 'choice primary', type: 'button', onclick: () => choose(close, day) }, 'Set date'),
    h('button', { class: 'choice', type: 'button', onclick: () => choose(close, null) }, 'Never')));
}

function moveSheet(t) {
  const to = (close, folderId) => { close(); commit(db.patchItem(state, t.id, { folderId }), 'move'); };
  sheet('Move to folder', (close) => h('div', { class: 'stack' },
    [{ id: null, name: 'No folder' }, ...state.folders].map((f) => h('button', { class: 'choice', type: 'button', onclick: () => to(close, f.id) },
      f.name, t.folderId === f.id && h('small', {}, 'Current'))),
    h('button', { class: 'choice', type: 'button', onclick: () => { close(); folderSheet(null, t); } }, 'New folder…')));
}

function folderSheet(folder, moveItem) {
  let chosen = folder?.icon ?? db.FOLDER_ICON;
  const buttons = new Map();
  const preview = h('div', { class: 'foldericon' });
  const choose = (id) => {
    chosen = id;
    preview.replaceChildren(icon(ICONS[id], 64));
    buttons.forEach((el, key) => el.setAttribute('aria-pressed', key === id));
  };
  const name = h('input', { type: 'text', value: folder?.name ?? '', placeholder: 'Garden', maxlength: 60, enterkeyhint: 'done', autocomplete: 'off' });
  const submit = (e) => {
    e.preventDefault();
    const value = name.value.trim();
    if (!value) { name.focus(); return; }
    close();
    let next = folder ? db.patchFolder(state, folder.id, { name: value, icon: chosen }) : db.addFolder(state, value, chosen);
    if (moveItem) next = db.patchItem(next, moveItem.id, { folderId: next.folders.at(-1).id });
    commit(next);
  };
  const { close } = sheet(folder ? 'Edit folder' : 'New folder', () => h('form', { class: 'stack', id: 'folder', novalidate: true, onsubmit: submit },
    preview,
    h('div', { class: 'fields' }, h('label', {}, 'Name', name)),
    iconPicker((id, label, path) => {
      const el = h('button', { type: 'button', 'aria-label': label, onclick: () => choose(id) }, icon(path, 26));
      buttons.set(id, el);
      return el;
    })), { full: true, right: () => saveButton('folder') });
  choose(chosen);
  if (!folder) focusField(name);
}

// --- History: a year calendar with a circle on each day it was done ---

function historyPage(t) {
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    page.inert = true;
    page.classList.add('closing');
    slide(page, null, `translateX(${innerWidth}px)`, () => page.close());
  };
  const done = new Set(t.history);
  const today = db.isoDay();
  const name = (year, month, style) => new Date(year, month - 1, 1).toLocaleDateString(undefined, { month: style });
  const month = (year, m) => {
    const prefix = `${year}-${String(m).padStart(2, '0')}-`;
    const { blanks, days } = db.monthShape(year, m);
    const hits = [];
    const cells = Array.from({ length: days }, (_, i) => {
      const day = prefix + String(i + 1).padStart(2, '0');
      const hit = done.has(day);
      if (hit) hits.push(i + 1);
      return h('span', { class: [hit && 'done', day === today && 'today'].filter(Boolean).join(' ') || null }, i + 1);
    });
    if (blanks) cells[0].style.gridColumnStart = blanks + 1;
    return h('section', { class: `month${today.startsWith(prefix) ? ' now' : ''}` },
      h('h3', { 'aria-label': `${name(year, m, 'long')}: ${hits.length ? `done on ${hits.join(', ')}` : 'not done'}` }, name(year, m, 'short')),
      h('div', { class: 'days', 'aria-hidden': 'true' }, cells));
  };
  const page = h('dialog', { class: 'page', 'aria-label': `History of ${t.title}`, onclose: () => page.remove(),
    oncancel: (e) => { e.preventDefault(); close(); } },
    h('div', { class: 'pagebar' }, round('Back', UI.back, close),
      h('span', { class: 'badge', style: tileStyle(t), 'aria-hidden': 'true' }, icon(ICONS[t.icon], 25))),
    db.historyYears(t.history).map((year) => h('section', { class: 'year' }, h('h2', {}, year),
      h('div', { class: 'months' }, Array.from({ length: 12 }, (_, i) => month(year, i + 1))))));
  page.style.setProperty('--done', COLOURS[t.colour].bg);
  page.style.setProperty('--done-ink', COLOURS[t.colour].ink);
  dragToClose(page, 'x', () => true, close);
  document.body.append(page);
  page.showModal();
  slide(page, `translateX(${innerWidth}px)`, 'none', () => {});
}

// --- Backup ---

async function exportData() {
  const file = new File([db.exportText(state)], `time-since-${db.isoDay()}.json`, { type: 'application/json' });
  // The share sheet is how an installed iOS app saves to Files or iCloud Drive.
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function importData() {
  const input = h('input', { type: 'file', accept: '.json,application/json', onchange: async () => {
    const file = input.files[0];
    if (!file) return;
    let next;
    try {
      next = db.importText(await file.text());
    } catch (e) {
      sheet('Couldn’t import', () => h('p', {}, e.message));
      return;
    }
    const count = (n) => `${n} ${n === 1 ? 'button' : 'buttons'}`;
    sheet('Replace everything?', (close) => h('div', { class: 'stack' },
      h('p', {}, `The ${count(state.items.length)} on this device will be replaced by ${count(next.items.length)} from the backup.`),
      h('button', { class: 'choice primary', type: 'button', onclick: () => { close(); commit(next, 'import'); } }, 'Replace')));
  } });
  input.click();
}

// --- Keeping up to date ---

let shownDay = db.isoDay();
function checkDay() {
  if (db.isoDay() === shownDay || press) return;
  shownDay = db.isoDay();
  render();
}
setInterval(checkDay, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDay(); });
addEventListener('storage', (e) => { // changed in another tab
  if (e.key !== db.KEY && e.key !== null) return;
  clearUndo();
  state = db.load(localStorage);
  render();
});

render();
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
