// Production polish: undo history, Claude's change log with per-change undo and a token
// meter, editable render presets with a time estimate, the export preflight, an overnight
// batch, the health check with one-click fixes, pack project and cache cleanup.
import * as THREE from 'three';
import { safeCaptionY } from './post.js';
import { snapshot, shotOf, sameShot } from './undo.js';

export const modal = (ctx, title, body) => {
  const { h } = ctx;
  const close = () => box.remove();
  const box = h('div', { class: 'ds-modal', role: 'dialog', 'aria-label': title }, h('div', { class: 'ds-modal-card' }, h('h3', {}, title), ...body(close)));
  box.addEventListener('pointerdown', e => { if (e.target === box) close(); });
  document.body.append(box);
  return { box, close };
};
const when = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

// ---------------------------------------------------------------- undo history panel
export function historyDialog(ctx) {
  const { h } = ctx, list = ctx.history();
  const m = modal(ctx, 'Undo history', close => [
    h('p', { class: 'hint' }, 'Every change since the scene opened, newest first. Click one to go back to just before it; Redo brings the later changes back.'),
    list.length ? h('div', { class: 'ds-list' }, h('button', { disabled: true }, h('span', {}, 'Now'), h('small', {}, 'current state')),
      ...list.map((e, i) => ({ e, i })).reverse().map(({ e, i }) => h('button', { onclick: () => { ctx.jumpTo(i); close(); ctx.toast(`Back to before "${e.label}"`); } }, h('span', {}, e.label), h('small', {}, when(e.at)))))
      : h('p', { class: 'hint' }, 'Nothing to undo yet.'),
    h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { onclick: close }, 'Close'))]);
  return m;
}

// ---------------------------------------------------------------- Claude's change log + token meter
// Every MCP call that changes the scene is logged with what it changed: the paths it touched and
// their values before and after, never whole copies of the scene (a 10 MB scene used to cost two
// full copies per call, kept forever). Undoing one change puts back only what that change touched,
// and only where nothing changed it since. The log keeps the newest LOG_MAX calls and LOG_BYTES.
const LOG_MAX = 400, LOG_BYTES = 48 * 1024 * 1024;
const changes = [];
let dropped = 0, pending = null, lastSnap = null;
const strip = s => { const { meter, ...rest } = s; return rest; };
const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
const isUidArr = a => Array.isArray(a) && a.length > 0 && a.every(x => isObj(x) && x.uid);
function deepEq(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (!deepEq(a[i], b[i])) return false; return true; }
  const ka = Object.keys(a).filter(k => a[k] !== undefined), kb = Object.keys(b).filter(k => b[k] !== undefined);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!deepEq(a[k], b[k])) return false;
  return true;
}
function diffPaths(a, b, path = [], out = []) {
  if (deepEq(a, b)) return out;
  if (isObj(a) && isObj(b)) { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diffPaths(a[k], b[k], [...path, k], out); return out; }
  if ((isUidArr(a) || isUidArr(b)) && (Array.isArray(a) || a == null) && (Array.isArray(b) || b == null)) {
    const m = x => new Map((x || []).map(e => [e.uid, e])), A = m(a), B = m(b);
    for (const u of new Set([...A.keys(), ...B.keys()])) diffPaths(A.get(u), B.get(u), [...path, '#' + u], out);
    if ((a || []).map(e => e.uid).join('\n') !== (b || []).map(e => e.uid).join('\n')) out.push([...path, '@order']);
    return out;
  }
  out.push(path);
  return out;
}
function getAt(root, path) {
  let x = root;
  for (const k of path) {
    if (x == null) return undefined;
    if (k === '@order') return Array.isArray(x) ? x.map(e => e.uid) : undefined;
    x = k[0] === '#' && Array.isArray(x) ? x.find(e => e.uid === k.slice(1)) : x[k];
  }
  return x;
}
function setAt(root, path, v) {
  const parent = getAt(root, path.slice(0, -1)), k = path[path.length - 1];
  if (parent == null || typeof parent !== 'object') return false;
  if (k === '@order') { parent.sort((p, q) => v.indexOf(p.uid) - v.indexOf(q.uid)); return true; }
  if (k[0] === '#' && Array.isArray(parent)) {
    const i = parent.findIndex(e => e.uid === k.slice(1));
    if (v === undefined) { if (i >= 0) parent.splice(i, 1); } else if (i >= 0) parent[i] = v; else parent.push(v);
    return true;
  }
  if (v === undefined) delete parent[k]; else parent[k] = v;
  return true;
}
// the paths one call changed, looking only inside shots whose text changed
function changedPaths(before, after) {
  const out = diffPaths(JSON.parse(before.top), JSON.parse(after.top));
  const B = new Map(before.shots.map(s => [s.uid, s])), A = new Map(after.shots.map(s => [s.uid, s]));
  for (const u of new Set([...B.keys(), ...A.keys()])) {
    const b = B.get(u), a = A.get(u);
    if (sameShot(b, a)) continue;
    if (b != null && a != null) diffPaths(shotOf(b), shotOf(a), ['shots', '#' + u], out);
    else out.push(['shots', '#' + u]);
  }
  if (before.shots.map(s => s.uid).join('\n') !== after.shots.map(s => s.uid).join('\n')) out.push(['shots', '@order']);
  return out;
}
// a value inside a snapshot, parsing only the part it lives in (one shot, or the scene's top)
const parsed = new WeakMap();
function part(snap, key, src) { let m = parsed.get(snap); if (!m) parsed.set(snap, (m = new Map())); if (!m.has(key)) m.set(key, typeof src === 'string' ? JSON.parse(src) : shotOf(src)); return m.get(key); }
function snapAt(snap, path) {
  if (path[0] !== 'shots') return getAt(part(snap, '', snap.top), path);
  if (path[1] === '@order') return snap.shots.map(s => s.uid);
  const sh = snap.shots.find(s => '#' + s.uid === path[1]);
  return sh ? getAt(part(snap, sh.uid, sh), path.slice(2)) : undefined;
}
const enc = v => (v === undefined ? null : JSON.stringify(v));
const dec = s => (s == null ? undefined : JSON.parse(s));
const logBytes = () => changes.reduce((n, c) => n + (c ? c.bytes : 0), 0);

export const claude = {
  begin(ctx, tool, inChars = 0) {
    pending = { tool, at: Date.now(), before: (lastSnap = snapshot(strip(ctx.scene()), lastSnap)), inChars };
    ctx.setLabel('Claude: ' + tool.replace(/_/g, ' '));
  },
  end(ctx, outChars = 0, failed = false) {
    if (!pending) return;
    const sc = ctx.scene(), p = pending;
    pending = null;
    ctx.setLabel(null);
    sc.meter ||= { calls: 0, inChars: 0, outChars: 0, since: new Date().toISOString() };
    sc.meter.calls++; sc.meter.inChars += p.inChars; sc.meter.outChars += outChars;
    const after = (lastSnap = snapshot(strip(sc), p.before));
    if (failed || (after.top === p.before.top && after.shots.length === p.before.shots.length && after.shots.every((s, i) => sameShot(s, p.before.shots[i])))) return;
    const paths = changedPaths(p.before, after);
    if (!paths.length) return;
    const was = paths.map(q => enc(snapAt(p.before, q))), now = paths.map(q => enc(snapAt(after, q)));
    const bytes = [...was, ...now].reduce((n, s) => n + (s ? s.length : 0), 0);
    changes.push({ tool: p.tool, at: p.at, paths, was, now, bytes, undone: false });
    // keep the log small: forget the oldest calls (their index numbers stay the same)
    while (changes.length - dropped > 1 && (changes.length - dropped > LOG_MAX || logBytes() > LOG_BYTES)) changes[dropped++] = null;
  },
  list: () => changes.map((c, i) => c && ({ index: i, tool: c.tool, at: new Date(c.at).toISOString(), changed: c.paths.length, undone: c.undone })).filter(Boolean),
  revert(ctx, i) {
    const c = changes[i];
    if (!c) throw Error(i < dropped ? `Change ${i} is too old: the log keeps the newest ${LOG_MAX} changes. Use undo_to from history instead.` : 'No change ' + i);
    if (c.undone) throw Error('That change is already undone');
    const now = JSON.parse(JSON.stringify(ctx.scene()));
    const order = c.paths.map((p, k) => k).sort((a, b) => (c.paths[a].at(-1) === '@order') - (c.paths[b].at(-1) === '@order'));
    let put = 0, kept = 0;
    for (const k of order) {
      const p = c.paths[k];
      if (!deepEq(getAt(now, p), dec(c.now[k]))) { kept++; continue; }   // changed again since: leave it
      if (setAt(now, p, dec(c.was[k]))) put++;
    }
    now.active = Math.max(0, Math.min(now.shots.length - 1, now.active | 0));
    ctx.pushUndo('Undo Claude: ' + c.tool.replace(/_/g, ' '));
    ctx.replaceScene(now);
    c.undone = true;
    return { tool: c.tool, restored: put, keptBecauseChangedSince: kept };
  },
  meter(sc) {
    const m = sc.meter || { calls: 0, inChars: 0, outChars: 0 };
    return { calls: m.calls, tokensIn: Math.round(m.inChars / 4), tokensOut: Math.round(m.outChars / 4), tokens: Math.round((m.inChars + m.outChars) / 4), since: m.since || null,
      note: 'Estimate from the MCP traffic of this scene (about 4 characters per token). The chat itself uses more; the full count is in Claude Code\'s usage stats.' };
  },
};
export function changeLogDialog(ctx) {
  const { h } = ctx, m = claude.meter(ctx.scene());
  return modal(ctx, 'Claude change log', close => [
    h('p', {}, h('b', {}, `Token meter: about ${m.tokens.toLocaleString()} tokens`), ` over ${m.calls} Claude call${m.calls === 1 ? '' : 's'} on this scene.`),
    h('p', { class: 'hint' }, m.note),
    changes.length ? h('div', { class: 'ds-list' }, ...claude.list().reverse().map(c => h('div', { class: 'row' },
      h('span', { style: 'flex:1' }, h('b', {}, c.tool.replace(/_/g, ' ')), ` · ${when(c.at)} · ${c.changed} change${c.changed === 1 ? '' : 's'}`),
      h('button', { disabled: c.undone, title: 'Put back what this change touched. Anything changed again since is left alone.', onclick: () => { const r = claude.revert(ctx, c.index); ctx.toast(`Undid ${r.tool}: ${r.restored} restored${r.keptBecauseChangedSince ? `, ${r.keptBecauseChangedSince} left as they are (changed since)` : ''}`, 5000); close(); changeLogDialog(ctx); } }, c.undone ? 'Undone' : 'Undo this'))))
      : h('p', { class: 'hint' }, 'Claude has not changed this scene since the app opened.'),
    h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { onclick: close }, 'Close'))]);
}

// ---------------------------------------------------------------- render presets + time estimate
const PRESETS_DEFAULT = [
  { name: 'Reel', width: 1080, height: 1920, fps: 30 },
  { name: 'Short', width: 1080, height: 1920, fps: 30 },
  { name: 'YouTube 16:9', width: 1920, height: 1080, fps: 30 },
  { name: 'Square 1:1', width: 1080, height: 1080, fps: 30 },
  { name: 'Draft', width: 540, height: 960, fps: 24 },
];
export function presets() {
  try { const p = JSON.parse(localStorage.getItem('ds3d.presets') || 'null'); if (Array.isArray(p) && p.length) return p; } catch {}
  return PRESETS_DEFAULT.map(p => ({ ...p }));
}
export function savePresets(list) {
  const clean = list.filter(p => p.name).map(p => ({ name: String(p.name).slice(0, 30), width: clamp(p.width, 64, 3840), height: clamp(p.height, 64, 3840), fps: clamp(p.fps, 12, 60) }));
  try { localStorage.setItem('ds3d.presets', JSON.stringify(clean)); } catch {}
  return clean;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, Math.round(Number(v) || a)));
export function applyPreset(ctx, name) {
  const p = presets().find(x => x.name.toLowerCase() === String(name).toLowerCase());
  if (!p) throw Error('No preset ' + name + '. Presets: ' + presets().map(x => x.name).join(', '));
  ctx.pushUndo('Preset: ' + p.name);
  const sc = ctx.scene();
  sc.width = p.width; sc.height = p.height; sc.fps = p.fps;
  ctx.changed(true);
  return p;
}
export function presetsDialog(ctx) {
  const { h } = ctx;
  let list = presets();
  const m = modal(ctx, 'Render presets', close => {
    const rows = h('div', { class: 'ds-list' });
    const draw = () => rows.replaceChildren(...list.map((p, i) => h('div', { class: 'row' },
      ...['name', 'width', 'height', 'fps'].map(k => { const inp = h('input', { type: k === 'name' ? 'text' : 'number', value: p[k], 'aria-label': `${p.name || 'preset'} ${k}`, style: k === 'name' ? 'width:9em' : 'width:5.5em', title: { name: 'Name', width: 'Width (px)', height: 'Height (px)', fps: 'Frames per second' }[k] }); inp.addEventListener('change', () => { p[k] = k === 'name' ? inp.value : Number(inp.value); }); return inp; }),
      h('button', { title: 'Remove this preset', onclick: () => { list.splice(i, 1); draw(); } }, '×'))));
    draw();
    return [h('p', { class: 'hint' }, 'Name, width, height and frame rate. Click a preset on the Render tab to use it for the scene.'), rows,
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('button', { onclick: () => { list.push({ name: 'New preset', width: 1080, height: 1920, fps: 30 }); draw(); } }, 'Add preset'),
        h('button', { onclick: () => { list = PRESETS_DEFAULT.map(p => ({ ...p })); draw(); } }, 'Back to defaults'),
        h('span', { class: 'spacer', style: 'flex:1' }),
        h('button', { class: 'primary', onclick: () => { savePresets(list); close(); ctx.rebuild(); ctx.toast('Presets saved'); } }, 'Save'), h('button', { onclick: close }, 'Cancel'))];
  });
  return m;
}
// minutes for a render at this PC's measured speed (seconds per frame, learned from past renders)
export async function estimate(ctx, frames, preview = false) {
  let rate = null;
  try { rate = (await ctx.api('render-estimate', {}))[preview ? 'preview' : 'full']; } catch {}
  if (!rate) return { minutes: null, text: 'No estimate yet: the first render measures this PC\'s speed.' };
  const min = frames * rate / 60;
  return { minutes: +min.toFixed(1), secPerFrame: +rate.toFixed(2), text: `About ${min < 1 ? 'under a minute' : Math.ceil(min) + ' min'} (${rate.toFixed(1)} s per frame on this PC).` };
}

// ---------------------------------------------------------------- export preflight
// Blocks a final export that breaks the rules: audio imported, lip sync sampled across the
// video, captions short and inside the Instagram safe zone below the face.
export const contentHash = sc => { const s = JSON.stringify(strip({ ...sc, moderator: undefined, overrides: undefined, active: undefined })); let x = 5381; for (let i = 0; i < s.length; i++) x = ((x << 5) + x + s.charCodeAt(i)) | 0; return (x >>> 0).toString(36); };
export function preflight(ctx, sc = ctx.scene(), { envelope = null, project2d = null } = {}) {
  const checks = [];
  const add = (id, label, ok, detail, block = true) => checks.push({ id, label, ok: !!ok, detail, block });
  // the voice is the scene audio or an audio layer on the timeline (scene.soundtracks)
  const voicePath = sc.audio?.path || (sc.soundtracks || []).find(l => l?.path && !l.muted)?.path || null;
  add('audio', 'Voice or music imported', !!voicePath, voicePath ? voicePath.split(/[\\/]/).pop() : 'File › Import audio for the scene…');
  // lip sync: where the audio is loud, the mouth must be moving
  if (voicePath) {
    let loud = 0, open = 0, t0 = 0, values = new Set();
    for (const s of sc.shots) {
      for (let f = 0; f < s.length; f += 3) {
        const m = ctx.valueAt(s, 'mouth', f);
        values.add(Math.round(m));
        if (envelope ? (envelope[t0 + f] || 0) > 0.25 : true) { loud++; if (Math.round(m) > 0) open++; }
      }
      t0 += s.length;
    }
    const share = loud ? open / loud : 0;
    add('lipsync', 'Lip sync sampled across the video', values.size >= 3 && share >= 0.5, `${Math.round(share * 100)}% of loud frames have a speech mouth, ${values.size} different mouths used`);
  } else add('lipsync', 'Lip sync sampled across the video', false, 'Needs the voice imported first');
  // captions
  const caps = [];
  sc.shots.forEach(s => (s.items || []).filter(it => it.text != null).forEach(it => caps.push({ s, it })));
  const bad = [];
  for (const { s, it } of caps) {
    const words = it.text.trim().split(/\s+/).filter(Boolean), lines = it.text.split('\n').length;
    if (words.length <= 3 && lines > 1) bad.push(`${s.code} "${it.text}": 1–3 words stay on one line`);
    else if (lines > 2) bad.push(`${s.code} "${it.text}": two lines at most`);
    if (project2d) {
      const p = project2d(s, it);
      if (p && (p.x < 0.06 || p.x > 0.94 || p.y < 0.14 || p.y > 0.8)) bad.push(`${s.code} "${it.text}": outside the Instagram safe zone`);
      else if (p && p.headY != null && p.y < p.headY + 0.05) bad.push(`${s.code} "${it.text}": over the face (captions go below his mouth and eyes)`);
    }
  }
  // the caption tracks (Post › Captions, English and Hindi): drawn centred at captions.y,
  // 4.5% of the frame tall per line, 1-3 words on one line, longer ones on two
  const C = sc.captions, aspect = (sc.height || 1920) / (sc.width || 1080);
  let lines = 0;
  for (const [lang, track] of Object.entries(C?.tracks || {})) for (const l of track || []) {
    const s = sc.shots.find(x => x.uid === l.shot);
    if (!s) continue;
    lines++;
    const tag = `${s.code} [${lang}] "${l.text}"`, words = String(l.text).trim().split(/\s+/).filter(Boolean);
    const rows = words.length <= 3 ? [words] : [words.slice(0, Math.ceil(words.length / 2)), words.slice(Math.ceil(words.length / 2))];
    // with snapping on (the default) the caption is placed in the zone below the face and shrunk
    // to fit when drawn, so it lands right by construction; the same placement is measured here
    const snap = C.snap !== false;
    let headY = null;
    if (snap && project2d) try { headY = project2d(s, { frame: l.f })?.headY ?? null; } catch {}
    const half = rows.length * 0.045 * 1.15 / 2, wide = Math.max(...rows.map(r => r.join(' ').length)) * 0.55 * 0.045 * aspect;
    const y = snap ? safeCaptionY(l.text, C.y ?? 0.7, headY) : (C.y ?? 0.7);
    if (wide > 0.88 && !snap) bad.push(`${tag}: too wide for the safe zone (${Math.round(wide * 100)}% of the width), make it shorter`);
    if (y - half < 0.14 || y + half > 0.8) bad.push(`${tag}: outside the Instagram safe zone (caption height ${Math.round(y * 100)}%)`);
    else if (project2d) {
      const p = project2d(s, { frame: l.f });
      if (p && p.headY != null && y - half < p.headY + 0.05) bad.push(`${tag}: over the face (captions go below his mouth and eyes)`);
    }
  }
  const total = caps.length + lines;
  add('captions', 'Captions short, in the safe zone, below the face', !bad.length, total ? (bad.length ? bad.join('; ') : `${total} caption${total > 1 ? 's' : ''} OK`) : 'No captions in this scene');
  // one horizon height across shots (each shot's first frame, as the camera sees it)
  if (project2d && sc.shots.length > 1) {
    const hz = sc.shots.map(s => ({ s, y: project2d(s, { frame: 0 })?.horizonY })).filter(x => x.y != null && x.y > -1 && x.y < 2);
    if (hz.length > 1) {
      const ys = hz.map(x => x.y), lo = Math.min(...ys), hi = Math.max(...ys);
      add('horizon', 'One horizon height across shots', hi - lo <= 0.04, `${hz.map(x => `${x.s.code} ${Math.round(x.y * 100)}%`).join(', ')}${hi - lo > 0.04 ? ` (spread ${Math.round((hi - lo) * 100)}% of the height; keep it within 4%)` : ''}`);
    }
  }
  // hard cuts (shot changes without a transition) only for emphasis: a warning, not a block
  if (sc.shots.length > 1) {
    const fps = sc.fps || 30, secs = sc.shots.reduce((n, s) => n + s.length, 0) / fps;
    const soft = sc.shots.filter((s, i) => i && s.transition?.kind).length, cuts = sc.shots.length - 1 - soft;
    const avg = secs / (cuts + 1);
    add('cuts', 'Hard cuts only for emphasis', !cuts || avg >= 2.5, `${cuts} hard cut${cuts === 1 ? '' : 's'} in ${secs.toFixed(1)} s (one every ${avg.toFixed(1)} s${avg < 2.5 ? '; fewer cuts reads calmer, aim for 2.5 s or more' : ''})`, false);
  }
  const h = contentHash(sc);
  // the moderator gate and Blender rule checks are retired (user, 2026-10-30): they no longer block exports
  return { ok: checks.every(c => c.ok || !c.block), checks, hash: h };
}
export function recordModeratorPass(sc, note = '') {
  sc.moderator = { hash: contentHash(sc), at: new Date().toISOString(), note: String(note).slice(0, 200) };
  return sc.moderator;
}
// screen position (0..1) of a caption at its frame, and where the head is, from the live camera
export function projector(ctx) {
  return (s, it) => {
    const view = ctx.view(), keep = { shot: ctx.scene().active, frame: ctx.frame() };
    try {
      ctx.showFrame(s, it.frame || 0);
      view.camera.updateMatrixWorld();
      const at = it.at || [0, 0.8, 1.25];
      const p = new THREE.Vector3(...at).project(view.camera);
      const hp = view.headPoint().project(view.camera);
      // the horizon: a far point straight ahead at the camera's own height (the viewport is z-up, Blender axes)
      const fwd = new THREE.Vector3(); view.camera.getWorldDirection(fwd); fwd.z = 0;
      const hz = fwd.length() > 0.05 ? view.camera.position.clone().addScaledVector(fwd.normalize(), 1e4).project(view.camera) : null;
      return { x: (p.x + 1) / 2, y: (1 - p.y) / 2, headY: (1 - hp.y) / 2, horizonY: hz ? (1 - hz.y) / 2 : null };
    } finally { ctx.showFrame(ctx.scene().shots[keep.shot], keep.frame); }
  };
}
export function preflightDialog(ctx, r, onGo) {
  const { h } = ctx;
  return modal(ctx, r.ok ? 'Ready to export' : 'Export blocked', close => [
    h('div', { class: 'ds-list' }, ...r.checks.map(c => h('div', { class: 'row preflight ' + (c.ok ? 'ok' : 'bad') }, h('b', {}, c.ok ? '✓' : '✗'), h('span', { style: 'flex:1' }, h('b', {}, c.label), h('br'), h('small', {}, c.detail || ''))))),
    r.estimate ? h('p', { class: 'hint' }, r.estimate) : null,
    h('div', { class: 'row', style: 'margin-top:10px' },
      ...(r.checks.some(c => c.id === 'moderator' && !c.ok) ? [h('button', { title: 'Use only once the moderator thread gave this version an overall PASS', onclick: () => { ctx.pushUndo('Moderator PASS'); recordModeratorPass(ctx.scene(), 'marked in the app'); close(); ctx.toast('Moderator PASS recorded for this version'); } }, 'Moderator gave PASS')] : []),
      h('span', { style: 'flex:1' }),
      r.ok ? h('button', { class: 'primary', onclick: () => { close(); onGo(); } }, 'Render') : h('button', { title: 'Your call: renders anyway and notes the override in the scene', onclick: () => { const sc = ctx.scene(); (sc.overrides ||= []).push({ at: new Date().toISOString(), failed: r.checks.filter(c => !c.ok).map(c => c.id) }); close(); onGo(); } }, 'Override and render'),
      h('button', { onclick: close }, 'Cancel'))]);
}

// ---------------------------------------------------------------- overnight batch
export function batchDialog(ctx) {
  const { h } = ctx;
  const jobs = [{ name: ctx.scene().name, scene: ctx.scene(), path: ctx.file() }];
  let sleep = true, preview = false;
  return modal(ctx, 'Overnight batch', close => {
    const list = h('div', { class: 'ds-list' });
    const draw = () => list.replaceChildren(...jobs.map((j, i) => h('div', { class: 'row' }, h('span', { style: 'flex:1' }, j.name, h('small', {}, ` · ${j.scene.shots.length} shots`)), h('button', { onclick: () => { jobs.splice(i, 1); draw(); } }, '×'))));
    draw();
    const cb = (label, get, set, tip) => { const c = h('input', { type: 'checkbox' }); c.checked = get(); c.addEventListener('change', () => set(c.checked)); return h('label', { class: 'row', title: tip }, c, label); };
    return [h('p', { class: 'hint' }, 'Queue several scenes and leave them rendering. Each scene goes to its own DeepInDoodles folder; scenes that fail the preflight are skipped and listed.'), list,
      h('div', { class: 'row' }, h('button', { onclick: async () => { const r = await ctx.api('pick-scenes', {}); for (const s of r.scenes || []) if (!jobs.some(j => j.path === s.path)) jobs.push({ name: s.project.name, scene: s.project, path: s.path }); draw(); } }, 'Add scenes…')),
      cb('Put the PC to sleep when all renders are done', () => sleep, v => { sleep = v; }, 'Two minutes after the last render the PC sleeps. Cancel from the notification or Tools › Cancel sleep.'),
      cb('Quick preview quality (half size, no cloth)', () => preview, v => { preview = v; }),
      h('div', { class: 'row', style: 'margin-top:10px' }, h('span', { style: 'flex:1' }),
        h('button', { class: 'primary', onclick: async () => { close(); const r = await runBatch(ctx, jobs, { preview, sleep }); ctx.toast(`${r.queued.length} scene${r.queued.length === 1 ? '' : 's'} queued${r.skipped.length ? `; skipped (preflight): ${r.skipped.map(s => s.name).join(', ')}` : ''}${sleep ? '. The PC sleeps when they are done.' : ''}`, 8000); } }, 'Start batch'),
        h('button', { onclick: close }, 'Cancel'))];
  });
}
export async function runBatch(ctx, jobs, { preview = false, sleep = false } = {}) {
  const queued = [], skipped = [];
  for (const j of jobs) {
    const sc = j.scene;
    if (!preview) {
      const pf = preflight(ctx, sc, sc === ctx.scene() ? { envelope: ctx.envelope(), project2d: projector(ctx) } : {});
      if (!pf.ok) { skipped.push({ name: sc.name, failed: pf.checks.filter(c => !c.ok).map(c => c.id) }); continue; }
    }
    await ctx.api('render-scene', { name: sc.name, fps: sc.fps, width: sc.width, height: sc.height, audio: sc.audio?.path || null, preview, shots: sc.shots.flatMap(s => (ctx.partsFor ? ctx.partsFor(sc, s, { code: s.code, audio: s.audio?.path || null, shot: ctx.bridgeFor(sc, s) }) : [{ code: s.code, audio: s.audio?.path || null, shot: ctx.bridgeFor(sc, s) }])) });
    queued.push(sc.name);
  }
  if (queued.length && sleep) await ctx.api('sleep-when-done', { on: true });
  return { queued, skipped, sleep: !!(queued.length && sleep) };
}

// ---------------------------------------------------------------- health check with one-click fixes
export async function health(ctx) {
  const sc = ctx.scene(), host = await ctx.api('health', { audio: [sc.audio?.path, ...sc.shots.map(s => s.audio?.path)].filter(Boolean) });
  const items = [];
  const add = (id, label, ok, detail, fix) => items.push({ id, label, ok: !!ok, detail, fix: ok ? null : fix || null });
  add('blender', 'Blender found', host.blender, host.blender || 'Not found', 'pick-blender');
  add('library', 'Doodle Library found', host.library.found, host.library.dir, 'pick-library');
  add('renders', 'DeepInDoodles folder writable', host.renders.writable, host.renders.root);
  add('disk', 'Disk space for renders', host.disk.freeGB >= 10, `${host.disk.freeGB} GB free`, 'cache');
  add('mcp', 'Doodle Studio 3D MCP is serving', host.mcp.ok, `port ${host.mcp.port}`);
  add('autosave', 'Autosave on', ctx.autosaveMinutes() > 0, ctx.autosaveMinutes() ? `every ${ctx.autosaveMinutes()} min` : 'off', 'autosave');
  const missing = (host.audioMissing || []);
  add('audio', 'Scene audio file is there', !missing.length, missing.length ? 'Missing: ' + missing.join(', ') : sc.audio?.path ? 'OK' : 'No audio imported', 'relink-audio');
  const past = [];
  for (const s of sc.shots) for (const [id, ks] of Object.entries(s.tracks)) if (ks.some(k => k.f >= s.length)) past.push(`${s.code} ${id}`);
  add('keys', 'No keys past the end of a shot', !past.length, past.length ? past.slice(0, 6).join(', ') + (past.length > 6 ? '…' : '') : 'OK', 'trim-keys');
  const codes = sc.shots.map(s => s.code), dup = codes.filter((c, i) => codes.indexOf(c) !== i);
  add('codes', 'Shot codes are unique', !dup.length, dup.length ? 'Repeated: ' + [...new Set(dup)].join(', ') : `${codes.length} shots`, 'renumber');
  return { ok: items.every(i => i.ok), items, cacheGB: host.cacheGB };
}
export async function fix(ctx, id) {
  const sc = ctx.scene();
  switch (id) {
    case 'pick-blender': return ctx.api('pick-blender', {});
    case 'pick-library': return ctx.api('pick-library', {});
    case 'autosave': return ctx.setAutosave({ minutes: 3 });
    case 'relink-audio': return ctx.importAudio();
    case 'cache': return cacheDialog(ctx);
    case 'trim-keys': {
      ctx.pushUndo('Trim keys past shot ends');
      let n = 0;
      for (const s of sc.shots) for (const id of Object.keys(s.tracks)) { const k = s.tracks[id].length; s.tracks[id] = s.tracks[id].filter(x => x.f < s.length); n += k - s.tracks[id].length; if (!s.tracks[id].length) delete s.tracks[id]; }
      ctx.changed(true);
      return { removed: n };
    }
    case 'renumber': {
      ctx.pushUndo('Renumber shots');
      sc.shots.forEach((s, i) => { s.code = 'sh' + String((i + 1) * 10).padStart(3, '0'); });
      ctx.changed(true);
      return { codes: sc.shots.map(s => s.code) };
    }
  }
  throw Error('No fix ' + id);
}
export async function healthDialog(ctx) {
  const { h } = ctx, r = await health(ctx);
  return modal(ctx, 'Health check', close => [
    h('div', { class: 'ds-list' }, ...r.items.map(i => h('div', { class: 'row preflight ' + (i.ok ? 'ok' : 'bad') }, h('b', {}, i.ok ? '✓' : '✗'), h('span', { style: 'flex:1' }, h('b', {}, i.label), h('br'), h('small', {}, i.detail || '')),
      i.fix ? h('button', { onclick: async () => { try { await fix(ctx, i.fix); } catch (e) { ctx.toast(e.message, 4000); } close(); if (i.fix !== 'cache') healthDialog(ctx); } }, 'Fix') : null))),
    h('p', { class: 'hint' }, `Render cache: ${r.cacheGB} GB (Tools › Clean up cache…).`),
    h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { onclick: close }, 'Close'))]);
}

// ---------------------------------------------------------------- pack project, cache cleanup
export async function pack(ctx) {
  const r = await ctx.api('pack-project', { project: ctx.scene() });
  ctx.toast(`Packed into ${r.dir} (${r.files.length} files)`, 6000);
  return r;
}
export async function cacheDialog(ctx) {
  const { h } = ctx;
  let days = 14;
  const info = await ctx.api('cache-info', { days });
  return modal(ctx, 'Clean up cache', close => [
    h('p', {}, `Render check folders (logs, shot data, frame checks) older than ${days} days: ${info.old.count} folders, ${info.old.gb} GB. Blender test frames: ${info.tests.gb} GB.`),
    h('p', { class: 'hint' }, 'Your renders, finals, versions, autosaves and scene files are never touched. Rule reports from the last two weeks stay for the moderator.'),
    h('div', { class: 'row', style: 'margin-top:10px' }, h('span', { style: 'flex:1' }),
      h('button', { class: 'primary', disabled: !info.old.count && !info.tests.gb, onclick: async () => { const r = await ctx.api('cache-clean', { days }); close(); ctx.toast(`Freed ${r.gb} GB`, 4000); } }, 'Clean up'),
      h('button', { onclick: close }, 'Cancel'))]);
}
