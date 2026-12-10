// The Pad menu: a full-screen grid you drive with the controller alone (no mouse).
// Hold Options to open it. D-pad or left stick moves, ✕ picks, ○ closes, L1 / R1 change page.
// Every page is a grid of picture tiles with as many columns as the window allows, so nothing
// scrolls sideways and most pages fit without scrolling at all. The mouse works on it too.
//
// pages: [{ id, name, tiles: () => [{ id, label, sub, pic (Node|null), on (bool), run(btn) }], hint, chips?: { list, value, set } }]

let el = null, pages = [], page = 0, sel = 0, note = '', h = null, onClose = null, assign = null;
const clampI = (i, n) => Math.max(0, Math.min(n - 1, i));

export const menuOpen = () => !!el;
export function openMenu(hh, list, { at = 0, close } = {}) {
  h = hh; pages = list; page = clampI(at, list.length); sel = 0; onClose = close; assign = null; note = '';
  if (!el) { el = h('div', { class: 'padm', role: 'dialog', 'aria-label': 'Pad menu', 'aria-modal': 'true' }); document.body.append(el); }
  draw();
}
export function closeMenu() { if (!el) return; el.remove(); el = null; assign = null; onClose?.(); }
export function menuNote(text) { note = text; if (el) { const n = el.querySelector('.padm-note'); if (n) n.textContent = text; } }
export function menuRedraw() { if (el) draw(); }
// shoulder buttons in "assign" state (Faces page, △ on a face): the next shoulder press puts it there
export function menuAssigning() { return assign; }
export function menuAssign(v) { assign = v; draw(); }

const tilesNow = () => { try { return pages[page].tiles() || []; } catch (e) { console.warn('pad menu', e); return []; } };
function cols() {
  const t = el?.querySelectorAll('.padm-tile');
  if (!t?.length) return 1;
  const top = t[0].offsetTop; let n = 0;
  for (const x of t) { if (x.offsetTop !== top) break; n++; }
  return Math.max(1, n);
}
export function menuMove(dx, dy) {
  if (!el) return;
  const n = el.querySelectorAll('.padm-tile').length, c = cols();
  let i = sel + dx + dy * c;
  if (dy && (i < 0 || i >= n)) i = clampI(i, n);
  sel = clampI(i, n); focus();
}
export function menuPage(d) { if (!el) return; page = (page + d + pages.length) % pages.length; sel = 0; assign = null; draw(); }
export function menuChip(d) {
  const ch = pages[page]?.chips; if (!el || !ch) return;
  const i = ch.list.findIndex(c => c[0] === ch.value()); ch.set(ch.list[(i + d + ch.list.length) % ch.list.length][0]); sel = 0; draw();
}
// btn: 'cross' | 'square' | 'triangle'
export function menuPress(btn = 'cross') {
  if (!el) return;
  const t = tilesNow()[sel]; if (!t) return;
  const r = t.run?.(btn);
  if (r === 'close') return closeMenu();
  draw();
}
function focus() {
  const t = el.querySelectorAll('.padm-tile');
  t.forEach((x, i) => x.classList.toggle('sel', i === sel));
  t[sel]?.scrollIntoView({ block: 'nearest' });
}
function draw() {
  const P = pages[page], tiles = tilesNow();
  sel = clampI(sel, tiles.length || 1);
  const tabs = h('div', { class: 'padm-tabs', role: 'tablist' }, h('span', { class: 'padm-key' }, 'L1'),
    ...pages.map((p, i) => h('button', { role: 'tab', 'aria-selected': String(i === page), 'aria-pressed': String(i === page), onclick: () => { page = i; sel = 0; assign = null; draw(); } }, p.name)),
    h('span', { class: 'padm-key' }, 'R1'), h('button', { class: 'padm-x', title: 'Close (○)', 'aria-label': 'Close the Pad menu', onclick: () => closeMenu() }, '○ Close'));
  const ch = P.chips;
  const chips = ch ? h('div', { class: 'padm-chips' }, h('span', { class: 'padm-key' }, 'L2'),
    ...ch.list.map(([v, n]) => h('button', { 'aria-pressed': String(ch.value() === v), onclick: () => { ch.set(v); sel = 0; draw(); } }, n)), h('span', { class: 'padm-key' }, 'R2')) : null;
  const grid = h('div', { class: 'padm-grid' + (P.big ? ' big' : ''), role: 'listbox', 'aria-label': P.name },
    ...tiles.map((t, i) => h('button', { class: 'padm-tile' + (i === sel ? ' sel' : '') + (t.on ? ' on' : ''), role: 'option', 'aria-selected': String(i === sel), title: t.title || t.label,
      onclick: () => { sel = i; menuPress('cross'); }, onmouseenter: () => { sel = i; focus(); } },
    t.pic ? h('span', { class: 'padm-pic' }, t.pic) : t.glyph ? h('span', { class: 'padm-glyph' }, t.glyph) : null,
    h('b', {}, t.label), t.sub ? h('span', { class: 'padm-sub' }, t.sub) : null)));
  const hint = assign ? `Press L1, L2, R1 or R2 to put "${assign.label}" on that button (○ cancels)` : (P.hint || '✕ choose · ○ close');
  el.replaceChildren(h('div', { class: 'padm-card' }, tabs, chips, grid, h('div', { class: 'padm-foot' }, h('span', { class: 'padm-hint' }, hint), h('span', { class: 'padm-note', role: 'status' }, note))));
  focus();
}
// the controller's buttons while the menu is open; returns true when the menu used the press
export function menuInput(down, b, BTN, nav) {
  if (!el) return false;
  if (assign) {
    for (const k of ['L1', 'L2', 'R1', 'R2']) if (down(BTN[k])) { assign.set(k); assign = null; draw(); return true; }
    if (down(BTN.circle)) { assign = null; draw(); }
    return true;
  }
  if (down(BTN.circle)) { closeMenu(); return true; }
  if (down(BTN.L1)) menuPage(-1);
  if (down(BTN.R1)) menuPage(1);
  if (down(BTN.L2)) menuChip(-1);
  if (down(BTN.R2)) menuChip(1);
  if (down(BTN.cross)) menuPress('cross');
  if (down(BTN.square)) menuPress('square');
  if (down(BTN.triangle)) menuPress('triangle');
  if (nav) menuMove(nav[0], nav[1]);
  return true;
}
