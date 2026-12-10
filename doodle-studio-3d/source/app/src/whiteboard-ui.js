// Whiteboard mode: the Stage › Set card, the MCP actions, and the Build / Noise rows of a board
// drawing in the Draw workspace (named and grouped like Blender's Grease Pencil modifiers).
// ctx: { h, scene(), project(), frame(), pushUndo(label), changed(), toast(msg, ms), rebuild(),
//        setStage(patch), stageNow(), wb (WhiteboardStage), bunnyBox(), aspect(), lens(),
//        setCam(values), cutTo(name, values, frame), pointArm(side, worldPoint, frame),
//        podcastOff(), openDraw(), drawings(action args) }
import * as WB from './whiteboard.js';
import { layout, framing, boardShot } from './whiteboard3d.js';
import { drawingsOf } from './drawings.js';

export const ANGLES = { presenter: 'Whiteboard · presenter', board: 'Whiteboard · board' };
const SIZE_STEPS = [['S', 0.8], ['M', 1], ['L', 1.2]];

export function status(ctx) {
  const st = ctx.stageNow(), b = WB.boardOf(ctx.project());
  return { on: WB.isOn(st), board: { at: b.at, w: b.w, h: b.h, colour: b.colour, backdrop: b.backdrop, pointer: b.pointer, hand: b.hand }, drawings: drawingsOf(ctx.project()).flatMap((d, i) => WB.onBoard(d) ? [{ index: i, name: d.name, frame: d.frame, build: d.build, mode: WB.buildOf(d).mode }] : []) };
}
// lay the board out beside him and frame both (and measure Bunny's line on the board)
function fit(ctx, { frame = true } = {}) {
  const p = ctx.project(), b = WB.boardOf(p), box = ctx.bunnyBox(), aspect = ctx.aspect();
  const L = layout(box, aspect, b.hand);
  p.board = { ...(p.board || {}), ...L };
  const nb = WB.boardOf(p);
  if (frame) ctx.setCam(framing(nb, box, aspect, ctx.lens()));
  ctx.changed();
  const line = ctx.wb.measureLine(nb);
  if (line) p.board.lineTex = line;
  return WB.boardOf(p);
}
export function act(ctx, a = {}) {
  const p = ctx.project(), action = a.action || 'status';
  const done = (r, message) => ({ ...status(ctx), ...r, message });
  switch (action) {
    case 'status': return status(ctx);
    case 'on': {
      ctx.podcastOff?.();
      ctx.setStage({ mode: 'whiteboard' });
      if (!p.board?.at || a.fit) fit(ctx, { frame: a.frame !== false });
      ctx.changed();
      return done({}, 'Whiteboard mode on: the board is on the wall beside him. Draw on it in the Draw workspace (layer Whiteboard).');
    }
    case 'off': ctx.setStage({ mode: null }); ctx.changed(); return done({}, 'Whiteboard mode off (the board and its drawings are kept on the shot)');
    case 'fit': ctx.pushUndo('Fit the whiteboard'); fit(ctx, { frame: a.frame !== false }); return done({}, 'Board beside him, framed');
    case 'set': {
      ctx.pushUndo('Whiteboard');
      const nb = { ...(p.board || {}) };
      if (a.at) nb.at = a.at.map(Number);
      for (const k of ['w', 'h']) if (a[k] != null) nb[k] = Number(a[k]);
      if (a.colour != null) { if (!WB.BOARD_COLOURS[a.colour]) throw Error('colour must be cream or mustard (brand colours, never white)'); nb.colour = a.colour; }
      if (a.backdrop != null) nb.backdrop = a.backdrop === 'set' ? 'set' : 'wall';
      if (a.pointer !== undefined) { if (a.pointer && !['stick', 'laser'].includes(a.pointer)) throw Error('pointer must be stick, laser or null'); nb.pointer = a.pointer || null; }
      if (a.hand != null) nb.hand = a.hand === 'L' ? 'L' : 'R';
      if (a.texW != null) nb.texW = Number(a.texW);
      p.board = nb;
      ctx.changed();
      return done({}, null);
    }
    // the camera of the board shot or the presenter framing (the Pad cuts its live camera to it)
    case 'angle': { const b = WB.boardOf(p); return { cam: a.which === 'board' ? boardShot(b, ctx.aspect(), a.lens ?? 50) : framing(b, ctx.bunnyBox(), ctx.aspect(), ctx.lens()) }; }
    case 'frame': ctx.pushUndo('Frame the whiteboard'); ctx.setCam(framing(WB.boardOf(p), ctx.bunnyBox(), ctx.aspect(), ctx.lens())); ctx.changed(); return done({}, 'Board and presenter framed at the playhead');
    // a hard cut (on a new thought) to the board filling the frame, or back to the presenter
    case 'cut_board': case 'cut_presenter': {
      const F = Math.round(a.frame ?? ctx.frame()), b = WB.boardOf(p);
      const values = action === 'cut_board' ? boardShot(b, ctx.aspect(), a.lens ?? 50) : framing(b, ctx.bunnyBox(), ctx.aspect(), ctx.lens());
      ctx.pushUndo(action === 'cut_board' ? 'Cut to the board' : 'Cut to the presenter');
      ctx.cutTo(action === 'cut_board' ? ANGLES.board : ANGLES.presenter, values, F);
      ctx.changed();
      return done({ frame: F }, action === 'cut_board' ? `Cut to the board at frame ${F}` : `Back to the presenter at frame ${F}`);
    }
    // the pointer hand reaches toward a spot on the board (u, v board fractions, v down), keyed at the frame
    case 'point': {
      const b = WB.boardOf(p), F = Math.round(a.frame ?? ctx.frame());
      const u = Math.max(0, Math.min(1, a.u ?? 0.3)), v = Math.max(0, Math.min(1, a.v ?? 0.45));
      const P = [b.at[0] - b.w / 2 + u * b.w, b.at[1], b.at[2] + b.h / 2 - v * b.h];
      ctx.pushUndo('Point at the board');
      const r = ctx.pointArm(b.hand === 'L' ? 'L' : 'R', P, F);
      ctx.changed();
      return done(r, `Pointing at the board (${Math.round(u * 100)}% across, ${Math.round(v * 100)}% down) at frame ${F}`);
    }
    // Additive: the next part of a board drawing draws on from the playhead (live: tap it while talking)
    case 'cue': {
      const list = drawingsOf(p), i = a.index ?? list.findLastIndex(d => WB.onBoard(d) && WB.buildOf(d).mode === 'additive' && WB.partsOf(d).length > (WB.buildOf(d).cues || []).length);
      const d = list[i];
      if (!d || !WB.onBoard(d)) throw Error('No board drawing with a part left to cue (Build mode Additive)');
      ctx.pushUndo('Cue the next part');
      const r = WB.cueNext(d, a.frame ?? ctx.frame());
      ctx.changed();
      return done(r || {}, r ? `Part ${r.part + 1} of ${r.of} draws on from frame ${r.frame}` : 'Every part already has its cue');
    }
    case 'modifiers': {
      const d = drawingsOf(p)[a.index];
      if (!d) throw Error('No drawing ' + a.index);
      ctx.pushUndo('Build and Noise');
      WB.setModifiers(d, normaliseModifierArgs(d, a));
      for (const k of ['build', 'noise', 'boil', 'frame']) if (a[k] != null) d[k] = k === 'noise' ? Math.max(0, Math.min(1, +a[k])) : Math.max(k === 'boil' ? 1 : 0, Math.round(+a[k]));
      ctx.changed();
      return done({ drawing: { index: a.index, build: d.build, frame: d.frame, noise: d.noise, boil: d.boil, buildOpts: WB.buildOf(d), noiseOpts: WB.noiseOf(d), parts: WB.partsOf(d).length } }, null);
    }
    default: throw Error('action must be status, on, off, fit, set, frame, angle, cut_board, cut_presenter, point, cue or modifiers');
  }
}

// ---------------------------------------------------------------- Stage › Set card
export function card(ctx) {
  const { h } = ctx, s = status(ctx), b = WB.boardOf(ctx.project());
  const run = (args, msg) => { try { const r = act(ctx, args); const m = msg ?? r.message; if (m) ctx.toast(m, 3500); } catch (e) { ctx.toast(e.message, 6000); } ctx.rebuild(); };
  const chip = (on, label, title, onclick) => h('button', { 'aria-pressed': String(!!on), title, onclick }, label);
  const rows = s.on ? [
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
      h('b', { class: 'dr-grp' }, 'Pointer'),
      chip(!b.pointer, 'None', 'Empty hands', () => run({ action: 'set', pointer: null })),
      chip(b.pointer === 'stick', 'Stick', 'A small pointing stick in a fist grip', () => run({ action: 'set', pointer: 'stick' })),
      chip(b.pointer === 'laser', 'Laser', 'A laser pointer: its dot lands where it aims on the board', () => run({ action: 'set', pointer: 'laser' })),
      h('b', { class: 'dr-grp' }, 'Hand'),
      chip(b.hand === 'L', 'Left', 'The hand on the screen-left side (press Fit board to move the board to that side)', () => run({ action: 'set', hand: 'L' })),
      chip(b.hand !== 'L', 'Right', 'The hand on the screen-right side (press Fit board to move the board to that side)', () => run({ action: 'set', hand: 'R' }))),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
      h('b', { class: 'dr-grp' }, 'Board'),
      chip(b.colour === 'cream', 'Cream', 'Cream board, ink and mustard lines', () => run({ action: 'set', colour: 'cream' })),
      chip(b.colour === 'mustard', 'Mustard', 'Mustard board (ink lines read best)', () => run({ action: 'set', colour: 'mustard' })),
      ...SIZE_STEPS.map(([n, k]) => h('button', { title: `Board size ${n}`, onclick: () => run({ action: 'set', w: +(1.9 * k).toFixed(2), h: +(1.12 * k).toFixed(2) }) }, n)),
      h('b', { class: 'dr-grp' }, 'Behind'),
      chip(b.backdrop !== 'set', 'Wall', 'A plain mustard wall and floor line', () => run({ action: 'set', backdrop: 'wall' })),
      chip(b.backdrop === 'set', 'This set', 'The board hangs in the set picked below', () => run({ action: 'set', backdrop: 'set' }))),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
      h('button', { class: 'primary', title: 'Open the Draw workspace on the board layer', onclick: () => ctx.openDraw() }, 'Draw on the board'),
      h('button', { title: 'Board beside him again, framed at the playhead', onclick: () => run({ action: 'fit' }) }, 'Fit board'),
      h('button', { title: 'Hard cut at the playhead to the board filling the frame', onclick: () => run({ action: 'cut_board' }) }, 'Cut to board'),
      h('button', { title: 'Hard cut at the playhead back to him and the board', onclick: () => run({ action: 'cut_presenter' }) }, 'Back to presenter'),
      h('button', { title: 'His pointer hand reaches toward the board, keyed at the playhead (the Pad arms take over live)', onclick: () => run({ action: 'point' }) }, 'Point at board'),
      s.drawings.some(d => d.mode === 'additive') ? h('button', { title: 'Additive drawings: the next part draws on from the playhead (Pad: a shape button set to Next part)', onclick: () => run({ action: 'cue' }) }, 'Next part here') : null),
  ] : [];
  return h('div', { class: 'podcast-card whiteboard-card' },
    h('h3', {}, 'Whiteboard mode'),
    h('p', { class: 'hint' }, s.on
      ? 'He presents beside a board on the wall. Drawings on the board build and wobble like Blender\'s Build and Noise modifiers, in the view, in Pad takes and in the render.'
      : 'A front-facing board on the wall, about three quarters of the frame, with him standing beside it as a presenter. Draw on it while you talk.'),
    h('div', { class: 'row' }, h('button', { 'aria-pressed': String(s.on), title: s.on ? 'Hide the board (its drawings stay on the shot)' : 'Board on the wall beside him, framed', onclick: () => run({ action: s.on ? 'off' : 'on' }) }, s.on ? 'Whiteboard mode: on' : 'Whiteboard mode')),
    ...rows);
}

// ---------------------------------------------------------------- Build and Noise rows for a board drawing
export function modifierRows(ctx, d, index) {
  const { h } = ctx, B = WB.buildOf(d), N = WB.noiseOf(d);
  const set = o => { try { act(ctx, { action: 'modifiers', index, ...o }); } catch (e) { ctx.toast(e.message, 5000); } ctx.rebuild(); };
  const grp = (name, ...kids) => h('div', { class: 'row dr-row' }, h('b', { class: 'dr-grp' }, name), ...kids.filter(Boolean));
  const sel = (label, value, opts, key) => { const s = h('select', { 'aria-label': label }, ...opts.map(([v, n, tip]) => h('option', { value: v, selected: v === value, title: tip || '' }, n))); s.addEventListener('change', () => set({ [key]: s.value })); return h('label', { class: 'dr-f' }, label, s); };
  const num = (label, value, key, min, max, step, tip, scale = 1) => { const i = h('input', { type: 'number', min, max, step, value: value == null ? '' : +(value * scale).toFixed(2), style: 'width:64px', 'aria-label': label, title: tip }); i.addEventListener('change', () => set({ [key]: i.value === '' ? null : Number(i.value) / scale })); return h('label', { class: 'dr-f', title: tip }, label, i); };
  const chk = (label, value, key, tip) => h('label', { class: 'dr-f', title: tip }, h('input', { type: 'checkbox', checked: !!value, onchange: e => set({ [key]: e.target.checked }) }), label);
  const parts = WB.partsOf(d).length, cues = (B.cues || []).length;
  // Percentage factor: how much is drawn, keyed on the timeline (no pop-ups)
  const factorKey = () => {
    const now = Math.round(WB.factorAt(B.factorKeys, ctx.frame()) * 100);
    const i = h('input', { type: 'number', min: 0, max: 100, step: 1, value: now, style: 'width:56px', 'aria-label': 'Factor %' });
    return h('span', { class: 'dr-f' }, 'Factor %', i, h('button', { title: 'Key this factor at the playhead', onclick: () => set({ factorAt: [ctx.frame(), Number(i.value) / 100] }) }, `Key (${(B.factorKeys || []).length})`),
      B.factorKeys?.length ? h('button', { title: 'Remove every factor key', onclick: () => set({ factorKeys: null }) }, 'Clear keys') : null);
  };
  return h('div', { class: 'wb-mods' },
    grp('Build',
      sel('Mode', B.mode, WB.BUILD_MODES, 'mode'),
      sel('Transition', B.transition, WB.TRANSITIONS, 'transition'),
      sel('Timing', B.time, WB.TIME_MODES, 'time'),
      B.mode === 'concurrent' ? sel('Time alignment', B.align, [['start', 'Start'], ['end', 'End']], 'align') : null),
    grp('',
      num('Start delay', B.delay, 'delay', 0, 100000, 1, 'Frames after the drawing starts before it builds'),
      B.time === 'frames' ? num('Frames', d.build, 'build', 1, 6000, 1, 'Frames to build the whole drawing') : null,
      B.time === 'speed' ? num('Speed factor', B.speed, 'speed', 0.05, 100, 0.05, 'Times the speed it was drawn at') : null,
      B.time === 'speed' ? num('Max gap s', B.maxGap, 'maxGap', 0, 60, 0.1, 'Longest pause kept between strokes') : null,
      B.time === 'percentage' ? factorKey() : null,
      B.mode === 'additive' ? h('span', { class: 'hint' }, `${parts} part${parts === 1 ? '' : 's'}, ${cues} cued`) : null,
      B.mode === 'additive' ? num('Part frames', B.partLen, 'partLen', 1, 6000, 1, 'Frames each part takes to draw (empty: Frames shared by the parts)') : null,
      B.mode === 'additive' ? h('button', { title: 'The next uncued part draws on from the playhead', onclick: () => { try { act(ctx, { action: 'cue', index }); } catch (e) { ctx.toast(e.message, 5000); } ctx.rebuild(); } }, 'Cue next part here') : null,
      B.mode === 'additive' && cues ? h('button', { title: 'Clear the cues (parts share Frames evenly again)', onclick: () => set({ cues: null }) }, 'Clear cues') : null),
    grp('',
      chk('Restrict frame range', !!B.restrict, 'restrictOn', 'Only build between two frames'),
      B.restrict ? num('Start', B.restrict[0], 'restrictStart', 0, 100000, 1, 'Build from this frame') : null,
      B.restrict ? num('End', B.restrict[1], 'restrictEnd', 0, 100000, 1, 'Build until this frame') : null,
      num('Fade', B.fade, 'fade', 0, 100, 1, 'How much of the line fades in at its moving end (%)', 100),
      B.fade > 0 ? num('Thickness', B.fadeThick, 'fadeThick', 0, 100, 1, 'Fade: thickness strength (%)', 100) : null,
      B.fade > 0 ? num('Opacity', B.fadeOpacity, 'fadeOpacity', 0, 100, 1, 'Fade: opacity strength (%)', 100) : null),
    grp('Noise',
      num('Position', d.noise, 'noise', 0, 100, 1, 'How far the line wobbles (%)', 100),
      num('Thickness', N.thickness, 'thickness', 0, 100, 1, 'Line width noise (%)', 100),
      num('Strength', N.opacity, 'opacity', 0, 100, 1, 'Opacity noise (%)', 100),
      num('Noise scale', N.scale, 'scale', 0.05, 20, 0.05, 'Higher: tighter wobbles along the line'),
      num('Offset', N.offset, 'offset', -1000, 1000, 0.1, 'Slides the wobble along the line'),
      num('Seed', N.seed, 'seed', 0, 9999, 1, 'Another wobble pattern')),
    grp('',
      chk('Random', N.random, 'random', 'A new wobble every Step frames (off: the wobble holds still)'),
      num('Step', d.boil, 'boil', 1, 12, 1, 'Frames per wobble (2 = on twos)'),
      num('Variants', N.variants, 'variants', 0, 24, 1, 'Wobbles before it repeats (0 = never; more pictures to render)')));
}
// the restrict checkbox and its two numbers arrive as separate fields
export function normaliseModifierArgs(d, o) {
  const B = WB.buildOf(d), out = { ...o };
  if ('restrictOn' in o) { out.restrict = o.restrictOn ? [d.frame, d.frame + Math.max(1, d.build || 24)] : null; delete out.restrictOn; }
  if ('restrictStart' in o) { out.restrict = [Math.round(o.restrictStart), (B.restrict || [0, d.frame + d.build])[1]]; delete out.restrictStart; }
  if ('restrictEnd' in o) { out.restrict = [(B.restrict || [d.frame, 0])[0], Math.round(o.restrictEnd)]; delete out.restrictEnd; }
  return out;
}
