// Whiteboard mode: a front-facing board on a wall, Bunny standing beside it as a presenter.
// The user draws on the board in the Draw workspace (layer "board"); each drawing reveals like
// Blender's Grease Pencil Build modifier and wobbles like its Noise modifier, with the same
// options. The board is one picture per frame painted by this file, in the live 3D view (as a
// texture on the board) and for the render (PNGs the Blender board shows), so the render is
// what the view shows.
//
//   stage.mode = 'whiteboard'                  the mode switch (scene or shot stage, like a set)
//   shot.board = { at: [x, y, z] board centre (m), w, h (m), colour: 'cream'|'mustard',
//                  backdrop: 'wall'|'set', pointer: null|'stick'|'laser', hand: 'R'|'L' (Doodle Studio sides: R = screen right),
//                  texW: texture width px, lineTex: Bunny's line in texture px (set by Fit) }
//   drawing.layer = 'board'                    x, y, size are board fractions (y down)
//   drawing.buildOpts = { mode, transition, time, delay, speed, maxGap, align, factorKeys,
//                         fade, fadeThick, fadeOpacity, restrict, cues, partLen }
//   drawing.noiseOpts = { thickness, opacity, scale, offset, seed, random, variants }
//   drawing.noise (Noise › Position, 0..1), drawing.boil (Noise › Step, frames), drawing.build
//   (Build › Frames), drawing.frame (when the drawing starts), drawing.parts (strokes per part,
//   for Additive), drawing.times ([[start s, length s]] per stroke as drawn, for Drawing speed).
import { COLOURS, INK_PX_1920, BOIL_PX_1920, WAVE_PX_1920, brushWidth, local, hash, modifierEnabled, drawingsOf } from './drawings.js';

export const BOARD_COLOURS = { cream: '#F5E6C4', mustard: COLOURS.mustard };   // cream = yellow-white mix, never white
export const BOARD_DEFAULT = { at: [1.15, 0.42, 1.02], w: 1.9, h: 1.12, colour: 'cream', backdrop: 'wall', pointer: 'stick', hand: 'R', texW: 2560, lineTex: null };
export const WALL_GAP = 0.012;   // the board stands this far off the wall (m)
export const isOn = st => st?.mode === 'whiteboard';
export function boardOf(shot) {
  const b = { ...BOARD_DEFAULT, ...(shot?.board || {}) };
  b.at = [...(shot?.board?.at || BOARD_DEFAULT.at)];
  b.w = Math.max(0.3, Math.min(8, +b.w || BOARD_DEFAULT.w)); b.h = Math.max(0.2, Math.min(6, +b.h || BOARD_DEFAULT.h));
  if (!BOARD_COLOURS[b.colour]) b.colour = 'cream';
  b.texW = Math.max(512, Math.min(4096, Math.round(+b.texW || 2560)));
  return b;
}
export const texSize = b => [b.texW, Math.max(64, Math.round(b.texW * b.h / b.w))];
// Bunny's line in board texture pixels: what Fit measured from the camera, else the default framing
// (the board 75% of a 1920 px long frame side)
export const lineTexPx = b => b.lineTex || INK_PX_1920 * b.texW / (0.75 * 1920);
export const onBoard = d => d.layer === 'board';
export const boardDrawings = shot => drawingsOf(shot).filter(d => onBoard(d) && !d.hidden);

// ---------------------------------------------------------------- Build (Blender's GP Build modifier)
export const BUILD_MODES = [['sequential', 'Sequential', 'Strokes draw one after another (step by step)'], ['concurrent', 'Concurrent', 'Every stroke draws at the same time (all at once)'], ['additive', 'Additive', 'Part by part: each part draws at its cue, the earlier parts stay (incremental)']];
export const TRANSITIONS = [['grow', 'Grow', 'Lines draw on'], ['shrink', 'Shrink', 'Lines pull back to their start'], ['vanish', 'Vanish', 'Lines erase from their start']];
export const TIME_MODES = [['frames', 'Frames', 'Over a set number of frames'], ['percentage', 'Percentage factor', 'Key how much is drawn (0–100%) on the timeline'], ['speed', 'Drawing speed', 'As fast as it was drawn, times a speed factor']];
export const BUILD_DEFAULT = { mode: 'sequential', transition: 'grow', time: 'frames', delay: 0, speed: 1, maxGap: 0.5, align: 'start', factorKeys: null, fade: 0, fadeThick: 0.5, fadeOpacity: 1, restrict: null, cues: null, partLen: null };
export const NOISE_DEFAULT = { thickness: 0, opacity: 0, scale: 1, offset: 0, seed: 1, random: true, variants: 3 };
export const buildOf = d => ({ ...BUILD_DEFAULT, ...(d.buildOpts || {}) });
export const noiseOf = d => ({ ...NOISE_DEFAULT, ...(d.noiseOpts || {}) });
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pathLen = s => { let L = 0; for (let i = 1; i < s.length; i++) L += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]); return L; };
// stroke lengths in the drawing's own units (height 1), cached per drawing shape
const lensMemo = new WeakMap();
export function lensOf(d) {
  const key = `${d.aspect}|${d.rot || 0}`, m = lensMemo.get(d.strokes);
  if (m?.key === key) return m.lens;
  const lens = local(d).map(pathLen);
  lensMemo.set(d.strokes, { key, lens });
  return lens;
}

// stroke groups for Additive: d.parts = [n strokes, ...]; by default every stroke is its own part
export function partsOf(d, n = d.strokes.length) {
  const out = []; let i = 0;
  for (const k of d.parts || []) { if (i >= n) break; const c = Math.max(1, Math.round(k)); out.push([i, Math.min(n, i + c)]); i += c; }
  for (; i < n; i++) out.push([i, i + 1]);
  return out;
}
// the factor keys (Percentage mode): [[frame, 0..1], ...] linear in between
export function factorAt(keys, t) {
  if (!keys?.length) return 1;
  const k = [...keys].sort((a, b) => a[0] - b[0]);
  if (t <= k[0][0]) return clamp(k[0][1], 0, 1);
  for (let i = 1; i < k.length; i++) if (t <= k[i][0]) { const [f0, v0] = k[i - 1], [f1, v1] = k[i]; return clamp(v0 + (v1 - v0) * (t - f0) / Math.max(1e-9, f1 - f0), 0, 1); }
  return clamp(k[k.length - 1][1], 0, 1);
}
// when each stroke draws: [[from, to], ...] in frames (or 0..1 in Percentage mode)
export function schedule(d, lens, fps = 30) {
  const o = buildOf(d), n = lens.length;
  const unit = o.time === 'percentage';
  const S = unit ? 0 : d.frame + Math.max(0, +o.delay || 0), T = unit ? 1 : Math.max(1, d.build || 1);
  const total = lens.reduce((a, b) => a + b, 0) || 1, Lmax = Math.max(1e-9, ...lens);
  const seq = (from, length, idx) => {
    const sub = idx.reduce((a, i) => a + lens[i], 0) || 1;
    let done = 0; const out = {};
    for (const i of idx) { out[i] = [from + length * done / sub, from + length * (done + lens[i]) / sub]; done += lens[i]; }
    return out;
  };
  const all = [...Array(n).keys()];
  if (o.time === 'speed') {
    // Drawing speed: the strokes' own drawing times (or a hand's pace for imported lines), pauses capped at Max gap
    const sp = Math.max(0.05, +o.speed || 1), gap = Math.max(0, +o.maxGap || 0);
    const times = d.times?.length === n ? d.times : (() => { let at = 0; return lens.map(L => { const r = [at, Math.max(0.08, L * 1.6)]; at += r[1] + 0.15; return r; }); })();
    const out = []; let clock = 0, prevEnd = null;
    for (let i = 0; i < n; i++) {
      const [s, len] = times[i];
      if (prevEnd != null) clock += Math.min(gap, Math.max(0, s - prevEnd));
      const a = S + clock * fps / sp; clock += len; out.push([a, S + clock * fps / sp]); prevEnd = s + len;
    }
    return out;
  }
  if (o.mode === 'concurrent') return lens.map(L => { const dur = T * L / Lmax; return o.align === 'end' ? [S + T - dur, S + T] : [S, S + dur]; });
  if (o.mode === 'additive') {
    const parts = partsOf(d, n), cues = o.cues || [], out = [];
    const pl = o.partLen != null ? Math.max(1, +o.partLen) : T / parts.length;
    parts.forEach(([a, b], k) => {
      const cue = unit ? k / parts.length : (cues[k] != null ? +cues[k] : S + T * k / parts.length);
      const m = seq(cue, unit ? 1 / parts.length : pl, [...Array(b - a).keys()].map(j => a + j));
      for (const i in m) out[i] = m[i];
    });
    return out;
  }
  const m = seq(S, T, all);
  return all.map(i => m[i]);
}
// the drawn part of every stroke at frame t: [{ a, b, tip }] as fractions of its length (tip: the end
// that is moving, for Fade), or null when the drawing is not on the board at t
export function buildAt(d, t, lens, fps = 30) {
  if (d.hidden || t < d.frame || (d.until != null && t >= d.until)) return null;
  if (!modifierEnabled(d, 'build') || !(d.build > 0 || buildOf(d).time !== 'frames')) return lens.map(() => ({ a: 0, b: 1 }));
  const o = buildOf(d);
  if (o.restrict && (t < o.restrict[0] || t > o.restrict[1])) return lens.map(() => ({ a: 0, b: 1 }));
  const now = o.time === 'percentage' ? factorAt(o.factorKeys, t) : t;
  return schedule(d, lens, fps).map(([s0, s1]) => {
    const raw = s1 > s0 ? clamp((now - s0) / (s1 - s0), 0, 1) : now >= s0 ? 1 : 0;
    if (o.transition === 'shrink') return { a: 0, b: 1 - raw, tip: raw > 0 && raw < 1 ? 'b' : null };
    if (o.transition === 'vanish') return { a: raw, b: 1, tip: raw > 0 && raw < 1 ? 'a' : null };
    return { a: 0, b: raw, tip: raw > 0 && raw < 1 ? 'b' : null };
  });
}
// the frames over which the drawing changes (so frames outside it share one picture)
export function buildSpan(d, lens, fps = 30) {
  const o = buildOf(d);
  if (!modifierEnabled(d, 'build') || o.time === 'percentage') return null;
  const s = schedule(d, lens, fps);
  if (!s.length) return [d.frame, d.frame];
  return [Math.min(...s.map(x => x[0])), Math.max(...s.map(x => x[1]))];
}

// ---------------------------------------------------------------- Noise (Blender's GP Noise modifier)
// smooth value noise along the line: u in noise cells, seed picks the field
function vnoise(u, seed) {
  const i = Math.floor(u), f = u - i, s = f * f * (3 - 2 * f);
  const r = k => { const x = Math.sin((k * 127.1 + seed * 311.7) * 0.0137 + seed * 17.13) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };
  return r(i) * (1 - s) + r(i + 1) * s;
}
export function variantAt(d, t) {
  const n = noiseOf(d);
  if (!modifierEnabled(d, 'noise') || !n.random) return 0;
  const v = Math.floor((t - d.frame) / Math.max(1, d.boil || 2));
  return n.variants > 0 ? ((v % n.variants) + n.variants) % n.variants : v;
}
// per point: [dx, dy] (px), width factor, alpha factor
export function noiseFor(d, pts, t, pxPerUnit) {
  const n = noiseOf(d), on = modifierEnabled(d, 'noise');
  const amp = on ? (d.noise || 0) * BOIL_PX_1920 * pxPerUnit : 0, thick = on ? +n.thickness || 0 : 0, op = on ? +n.opacity || 0 : 0;
  if (!(amp > 0 || thick > 0 || op > 0)) return null;
  const wave = WAVE_PX_1920 * pxPerUnit / Math.max(0.05, +n.scale || 1), seed = (+n.seed || 0) * 13 + hash(d.id) + variantAt(d, t) * 101;
  let acc = 0;
  return pts.map((p, j) => {
    if (j) acc += Math.hypot(p[0] - pts[j - 1][0], p[1] - pts[j - 1][1]);
    const u = acc / Math.max(1e-9, wave) + (+n.offset || 0);
    return [amp * vnoise(u, seed), amp * vnoise(u + 37.2, seed + 7), 1 + thick * vnoise(u * 1.7 + 11, seed + 3), 1 - op * Math.abs(vnoise(u * 1.3 + 23, seed + 5))];
  });
}

// ---------------------------------------------------------------- painting one board picture
// part of a polyline between fractions a..b of its length
export function slicePath(s, a, b) {
  if (a <= 0 && b >= 1) return s;
  const L = pathLen(s), A = a * L, B = b * L, out = [];
  if (!(B > A)) return [];
  let acc = 0;
  for (let j = 1; j < s.length; j++) {
    const p = s[j - 1], q = s[j], l = Math.hypot(q[0] - p[0], q[1] - p[1]), e = acc + l;
    const lerp = x => { const f = l ? (x - acc) / l : 0; return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]; };
    if (e >= A && acc <= B) {
      if (!out.length) out.push(acc >= A ? p : lerp(A));
      out.push(e <= B ? q : lerp(B));
    }
    acc = e;
    if (acc > B) break;
  }
  return out.length > 1 ? out : [];
}
// one drawing on a board picture of W x H px; line = Bunny's line in px on this picture
export function paintDrawing(g, d, t, W, H, line, fps = 30) {
  const base = local(d), S = d.size * H, cx = d.x * W, cy = d.y * H;
  const px = base.map(s => s.map(([x, y]) => [cx + x * S, cy - y * S]));
  const lens = px.map(pathLen);
  const st = buildAt(d, t, lensOf(d), fps);
  if (!st) return 0;
  const o = buildOf(d), width = line * brushWidth(d.brushWidth) / INK_PX_1920, colour = COLOURS[d.colour] || COLOURS.ink;
  const pxPerUnit = Math.max(W, H) / 1920;
  g.save(); g.strokeStyle = g.fillStyle = colour; g.lineCap = g.lineJoin = 'round';
  let drawn = 0;
  px.forEach((s, i) => {
    const { a, b, tip } = st[i];
    if (!(b > a)) return;
    if (d.fill) {   // a filled shape shows when its outline is complete
      if (a > 0 || b < 1) return;
      const nz = noiseFor(d, s, t, pxPerUnit), q = nz ? s.map((p, j) => [p[0] + nz[j][0], p[1] + nz[j][1]]) : s;
      g.beginPath(); g.moveTo(...q[0]); for (const p of q.slice(1)) g.lineTo(...p); g.closePath(); g.fill('evenodd'); drawn++; return;
    }
    const part = slicePath(s, a, b);
    if (part.length < 2) return;
    const nz = noiseFor(d, part, t, pxPerUnit);
    const q = nz ? part.map((p, j) => [p[0] + nz[j][0], p[1] + nz[j][1]]) : part;
    const fadeLen = tip && o.fade > 0 ? o.fade * lens[i] : 0;
    if (!fadeLen && !(nz && (noiseOf(d).thickness > 0 || noiseOf(d).opacity > 0))) {
      g.lineWidth = width; g.beginPath(); g.moveTo(...q[0]); for (const p of q.slice(1)) g.lineTo(...p); g.stroke(); drawn++; return;
    }
    // per segment: Fade at the moving end, Noise thickness and opacity
    const along = [0]; for (let j = 1; j < q.length; j++) along.push(along[j - 1] + Math.hypot(part[j][0] - part[j - 1][0], part[j][1] - part[j - 1][1]));
    const total = along[along.length - 1];
    for (let j = 1; j < q.length; j++) {
      const m = (along[j] + along[j - 1]) / 2, fromTip = tip === 'a' ? m : total - m;
      const k = fadeLen ? clamp(fromTip / fadeLen, 0, 1) : 1;
      const wk = (nz ? (nz[j][2] + nz[j - 1][2]) / 2 : 1) * (1 - o.fadeThick * (1 - k)), ak = (nz ? (nz[j][3] + nz[j - 1][3]) / 2 : 1) * (1 - o.fadeOpacity * (1 - k));
      if (ak <= 0.01 || wk <= 0.01) continue;
      g.globalAlpha = clamp(ak, 0, 1); g.lineWidth = Math.max(0.5, width * wk);
      g.beginPath(); g.moveTo(...q[j - 1]); g.lineTo(...q[j]); g.stroke();
    }
    g.globalAlpha = 1; drawn++;
  });
  g.restore();
  return drawn;
}
// the whole board at frame t: its colour, then every board drawing in order
export function paintBoard(g, W, H, shot, t, fps = 30) {
  const b = boardOf(shot), line = lineTexPx(b) * W / b.texW;
  g.save(); g.globalAlpha = 1; g.fillStyle = BOARD_COLOURS[b.colour]; g.fillRect(0, 0, W, H); g.restore();
  let n = 0;
  for (const d of boardDrawings(shot)) n += paintDrawing(g, d, t, W, H, line, fps) ? 1 : 0;
  return n;
}
// what the board looks like at t, as a key: equal keys are equal pictures
export function boardSig(shot, t, fps = 30) {
  const b = boardOf(shot), parts = [b.colour, b.texW, b.w, b.h, lineTexPx(b).toFixed(3)];
  for (const d of boardDrawings(shot)) {
    if (t < d.frame || (d.until != null && t >= d.until)) continue;
    const o = buildOf(d);
    let phase;
    if (!modifierEnabled(d, 'build')) phase = 'all';
    else if (o.time === 'percentage') phase = 'p' + factorAt(o.factorKeys, t).toFixed(4);
    else {
      const span = buildSpan(d, lensOf(d), fps);
      phase = span ? (t <= span[0] ? 'pre' : t >= span[1] ? 'post' : 't' + t) : 'all';
      if (o.restrict && (t < o.restrict[0] || t > o.restrict[1])) phase = 'all';
    }
    parts.push(`${d.id}:${phase}:${variantAt(d, t)}`);
  }
  return parts.join('|');
}
// the board as runs of equal frames: [{ sig, start, length, t }]
export function boardRuns(shot, length, fps = 30) {
  const runs = [];
  for (let t = 0; t < length; t++) {
    const sig = boardSig(shot, t, fps), last = runs[runs.length - 1];
    if (last && last.sig === sig && last.start + last.length === t) last.length++;
    else runs.push({ sig, start: t, length: 1, t });
  }
  return runs;
}

// ---------------------------------------------------------------- drawings on the board
// hand lines drawn on the board ([[x, y], ...] board fractions, y down) kept where they were drawn
export function boardArt(strokes, aspect) {
  let x0 = 9, y0 = 9, x1 = -9, y1 = -9;
  for (const s of strokes) for (const [x, y] of s) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const w = Math.max(1e-4, (x1 - x0) * aspect), h = Math.max(1e-4, y1 - y0), k = Math.max(w, h);
  // the drawing's own 0..1 box (as drawings.js normalise), every stroke kept in order (Additive parts count strokes)
  const sx = k / w, sy = k / h;
  const art = strokes.map(s => s.map(([x, y]) => [+(((x - x0) * aspect / k) * sx).toFixed(5), +(((y - y0) / k) * sy).toFixed(5)]));
  return { art: { strokes: art, aspect: +(w / h).toFixed(4) }, x: (x0 + x1) / 2, y: (y0 + y1) / 2, size: y1 - y0 };
}
// Additive: a cue for the next part that has none yet (live recording: "next part" at the playhead)
export function cueNext(d, f) {
  const o = buildOf(d), parts = partsOf(d), cues = [...(o.cues || [])];
  const k = cues.length;
  if (k >= parts.length) return null;
  cues.push(Math.max(d.frame, Math.round(f)));
  d.buildOpts = { ...(d.buildOpts || {}), mode: 'additive', cues };
  return { part: k, of: parts.length, frame: cues[k] };
}
// change the Build and Noise options, checked; returns the drawing
export function setModifiers(d, o = {}) {
  const B = { ...(d.buildOpts || {}) }, N = { ...(d.noiseOpts || {}) };
  const pick = (v, list, name) => { if (!list.some(x => x[0] === v)) throw Error(`${name} must be ${list.map(x => x[0]).join(', ')}`); return v; };
  if (o.mode != null) B.mode = pick(o.mode, BUILD_MODES, 'mode');
  if (o.transition != null) B.transition = pick(o.transition, TRANSITIONS, 'transition');
  if (o.time != null) B.time = pick(o.time, TIME_MODES, 'time');
  if (o.align != null) B.align = o.align === 'end' ? 'end' : 'start';
  for (const [k, lo, hi] of [['delay', 0, 100000], ['speed', 0.05, 100], ['maxGap', 0, 60], ['fade', 0, 1], ['fadeThick', 0, 1], ['fadeOpacity', 0, 1]]) if (o[k] != null && Number.isFinite(+o[k])) B[k] = clamp(+o[k], lo, hi);
  if (o.partLen !== undefined) B.partLen = o.partLen == null || o.partLen === '' ? null : Math.max(1, Math.round(+o.partLen));
  if (o.restrict !== undefined) B.restrict = Array.isArray(o.restrict) && o.restrict.length === 2 ? [Math.round(+o.restrict[0]), Math.round(+o.restrict[1])] : null;
  if (o.cues !== undefined) B.cues = Array.isArray(o.cues) && o.cues.length ? o.cues.map(x => Math.max(0, Math.round(+x))) : null;
  if (o.factorKeys !== undefined) B.factorKeys = Array.isArray(o.factorKeys) && o.factorKeys.length ? o.factorKeys.map(([f, v]) => [Math.round(+f), clamp(+v, 0, 1)]).sort((a, b) => a[0] - b[0]) : null;
  if (o.factorAt) { const [f, v] = o.factorAt; B.factorKeys = [...(B.factorKeys || []).filter(k => k[0] !== Math.round(f)), [Math.round(f), clamp(+v, 0, 1)]].sort((a, b) => a[0] - b[0]); }
  if (o.parts !== undefined) d.parts = Array.isArray(o.parts) && o.parts.length ? o.parts.map(x => Math.max(1, Math.round(+x))) : undefined;
  for (const [k, lo, hi] of [['thickness', 0, 1], ['opacity', 0, 1], ['scale', 0.05, 20], ['offset', -1000, 1000], ['seed', 0, 9999], ['variants', 0, 24]]) if (o[k] != null && Number.isFinite(+o[k])) N[k] = clamp(+o[k], lo, hi);
  if (o.random != null) N.random = !!o.random;
  if (N.variants != null) N.variants = Math.round(N.variants);
  d.buildOpts = B; d.noiseOpts = N;
  return d;
}

// ---------------------------------------------------------------- framing
// board corners in the world (x right, y away from the camera, z up), the board facing -y
export function corners(b) {
  const [x, y, z] = b.at, w = b.w / 2, h = b.h / 2;
  return [[x - w, y, z + h], [x + w, y, z + h], [x + w, y, z - h], [x - w, y, z - h]];
}
// where on the board a ray hits (o origin, v direction): board fractions { u, v (down), p (world) } or null
export function hitBoard(b, o, v) {
  if (Math.abs(v[1]) < 1e-6) return null;
  const s = (b.at[1] - o[1]) / v[1];
  if (s <= 0) return null;
  const p = [o[0] + v[0] * s, b.at[1], o[2] + v[2] * s];
  const u = (p[0] - (b.at[0] - b.w / 2)) / b.w, w = ((b.at[2] + b.h / 2) - p[2]) / b.h;
  if (u < 0 || u > 1 || w < 0 || w > 1) return null;
  return { u, v: w, p, dist: s };
}
// what Blender gets: the board and its pictures (paths written by the editor), the pointer prop
export function forBridge(shot, st, images) {
  if (!isOn(st)) return null;
  const b = boardOf(shot);
  const out = { at: b.at, w: b.w, h: b.h, colour: BOARD_COLOURS[b.colour], backdrop: b.backdrop, pointer: b.pointer || null, hand: b.hand === 'L' ? 'L' : 'R', gap: WALL_GAP };
  if (images?.length) out.images = images;
  return out;
}
