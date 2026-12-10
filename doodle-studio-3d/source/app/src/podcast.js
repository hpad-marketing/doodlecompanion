// Podcast mode: the lead sits in the podcast room's gaming chair, a boom mic at his chin, framed
// shoulders-in like a streamer's camera. One switch sets the room, sits him down and frames him.
// While he is seated (stage.seat), the body controls that would stand him up or push him through
// the chair are held to a small seated range everywhere they are set: sliders, the MCP, the
// DualSense Pad and the webcam all go through main.js range(), so nothing can lift him off the
// seat or drive his legs through it. The arms, head, face, torso and breath stay free.
import { setStage } from './library.js';
import { libraryRows } from './library.js';
import { stageOf, setKey } from './project.js';

export const ROOM = 'podcastroom';
const BODY_UNIT = 100 * 0.00205066345 * 490 * 0.4;   // rig.js / ds_map.py: one bodyY unit = S / BODY_UNIT metres
const SEAT_DROP = 0.0849;     // Bunny seated: his lowest point (legs out on the cushion) below the rig root, metres
const SEAT_AIR = 0.003;       // 3 mm above the cushion: resting on it, never in it

// The sitting pose (degrees): thighs out along the seat, knees nearly straight, feet resting on the cushion.
export const SEAT_POSE = { legL: 80, legR: 80, kneeL: 5, kneeR: 5, legLOut: 6, legROut: 6, footL: 0, footR: 0, bodyX: 0, depth: 0, turn: 0, bodyRot: 0, bodyTilt: 0 };
// How far each held control may move while seated (around SEAT_POSE). Measured against the chair:
// past these his legs reach the armrests or his big head touches the reclined backrest.
const SEAT_SPAN = { legL: [-8, 5], legR: [-8, 5], kneeL: [-5, 20], kneeR: [-5, 20], legLOut: [-6, 8], legROut: [-6, 8], footL: [-25, 25], footR: [-25, 25],
  bodyX: [-2, 2], depth: [0, 0], turn: [-15, 15], bodyRot: [0, 0], bodyTilt: [-8, 8], s: [0, 0] };
const TORSO_BOW = [-2, 22];   // leaning back more than a touch puts the back of his head into the backrest

// Framing presets for the podcast camera: shoulders-in medium shot, head and ears whole, eye level.
const FRAME = {
  tall: { yaw: 0, pitch: 2, dist: 2.1, lens: 50, roll: 0, tx: 0, ty: 0, tz: 0.95 },
  wide: { yaw: 8, pitch: 2, dist: 2.6, lens: 50, roll: 0, tx: 0, ty: 0, tz: 0.92 },
};

export const roomRow = () => libraryRows().find(r => r.category === 'set' && (r.data?.room === ROOM || r.id === 'set-' + ROOM));

// the seat a shot's stage asks for, with the bodyY that puts this character on its cushion
export function seatOf(scene, shot, speciesScale = 1) {
  const st = stageOf(scene, shot);
  if (!st.seat || st.set !== ROOM) return null;
  const z = Number(roomRow()?.data?.seat?.z ?? 0.4);
  const S = 0.125;
  const root = z - SEAT_DROP * (speciesScale || 1) + SEAT_AIR;
  return { piece: st.seat.piece || 'chair', z, bodyY: +(-root * BODY_UNIT / S).toFixed(2) };
}

export const seatedValue = (id, seat) => (id === 'bodyY' ? seat.bodyY : id in SEAT_POSE ? SEAT_POSE[id] : null);

// [lo, hi, step] for a control while seated
export function seatedRange(id, r, seat) {
  if (!seat) return r;
  const step = r[2] ?? 1;
  if (id === 'bodyY') return [seat.bodyY, seat.bodyY, step];
  if (id === 'torsoBow') return [Math.max(r[0], TORSO_BOW[0]), Math.min(r[1], TORSO_BOW[1]), step];
  const span = SEAT_SPAN[id];
  if (!span) return r;
  const c = id === 's' ? 1 : SEAT_POSE[id] ?? 0;   // size stays 1: a bigger Bunny would not fit the chair
  return [Math.max(r[0], c + span[0]), Math.min(r[1], c + span[1]), step];
}

export const SEAT_IDS = [...Object.keys(SEAT_POSE), 'bodyY'];
export const CLAMP_IDS = [...SEAT_IDS, 'torsoBow', 's'];

// Podcast mode on/off/status. ctx: { scene, project, pushUndo, changed, speciesScale, goto, setCam(values), shots() }
export function podcastAct(ctx, a = {}) {
  const scene = ctx.scene();
  const action = a.action || (a.on === false ? 'off' : a.on === true ? 'on' : 'status');
  const status = () => ({ on: scene.stage?.set === ROOM && !!scene.stage?.seat, set: scene.stage?.set || null, seat: seatOf(scene, ctx.project(), ctx.speciesScale()), installed: !!roomRow() });
  if (action === 'status') return status();
  if (action === 'off') {
    setStage(ctx.libCtx(), { seat: null, mode: null }, false);   // one undo step (setStage pushes it)
    // stand him back up where he sat: the seated keys come off every shot
    for (const shot of scene.shots) for (const id of SEAT_IDS) delete shot.tracks[id];
    ctx.changed();
    return { ...status(), note: 'He stands again; the podcast room stays. Pick another set in Stage › Set to leave it.' };
  }
  if (!roomRow()) throw Error('The podcast room is not in your Doodle Library yet. Click "Add the podcast room" (Stage › Set, Podcast mode) or call podcast_mode with action "install": Blender adds it in about a minute.');
  setStage(ctx.libCtx(), { set: ROOM, seat: { piece: 'chair' }, mode: 'podcast' }, false);   // one undo step (setStage pushes it)
  // a shot with a set of its own (a bedroom) would keep standing there, seatless: the podcast
  // room takes over those shots too (same undo step: setStage saved the scene before this)
  const moved = [], cuts = [];
  for (const shot of scene.shots) {
    const own = shot.stage;
    if (own && ((own.set && own.set !== ROOM) || 'seat' in own)) {
      if (own.set && own.set !== ROOM) moved.push(shot.code || shot.name || '');
      for (const k of ['set', 'setProps', 'pieces', 'seat']) delete own[k];
      if (own.mode === 'podcast' || own.mode === 'whiteboard') delete own.mode;
    }
    if ((shot.locations || []).some(l => l.set && l.set !== ROOM)) cuts.push(shot.code || shot.name || '');
  }
  const seat = seatOf(scene, ctx.project(), ctx.speciesScale());
  if (!seat) throw Error('Podcast mode could not seat him in this shot. Undo (Ctrl+Z) puts the scene back.');
  // every shot sits: one held key per seated control at the start (other keys on them come off)
  for (const shot of a.allShots === false ? [ctx.project()] : scene.shots) {
    for (const id of SEAT_IDS) { shot.tracks[id] = []; setKey(shot, id, 0, seatedValue(id, seat), 'hold'); }
    if (shot.tracks.torsoBow?.length) for (const k of shot.tracks.torsoBow) k.v = Math.max(TORSO_BOW[0], Math.min(TORSO_BOW[1], k.v));
  }
  // frame him shoulders-in (head and ears whole), on the active shot, unless asked not to
  if (a.frame !== false) {
    const tall = (scene.height || 1920) >= (scene.width || 1080);
    const cam = { ...(tall ? FRAME.tall : FRAME.wide), ...(a.cam || {}) };
    ctx.goto(0);
    ctx.setCam(cam);
  }
  ctx.changed();
  return { ...status(), ...(moved.length ? { movedShots: moved } : {}), ...(cuts.length ? { note: 'Location cuts to other sets stay; he is seated only in the podcast room, so check those parts or clear the cuts in the Location row.' } : {}), framing: a.frame !== false ? ((scene.height || 1920) >= (scene.width || 1080) ? 'tall shoulders-in' : 'wide shoulders-in') : 'unchanged' };
}

// The Stage › Set card for podcast mode
export function podcastCard(ctx) {
  const { h } = ctx;
  const s = podcastAct(ctx, { action: 'status' });
  const busy = { on: false };
  const run = (args, msg) => { try { podcastAct(ctx, args); ctx.toast(msg, 3500); } catch (e) { ctx.toast(e.message, 7000); } ctx.rebuild(); };
  const install = () => {
    if (busy.on) return;
    busy.on = true;
    ctx.toast('Adding the podcast room to your Doodle Library in Blender…', 4000);
    ctx.api('podcast-install', {}).then(r => { ctx.toast(r.message || 'Podcast room added', 5000); return ctx.reloadLibrary(); })
      .catch(e => ctx.toast(e.message, 8000)).finally(() => { busy.on = false; ctx.rebuild(); });
  };
  return h('div', { class: 'podcast-card' },
    h('h3', {}, 'Podcast mode'),
    h('p', { class: 'hint' }, s.on
      ? 'He sits in the gaming chair with the boom mic at his chin. Legs and seat height stay put (Pad, webcam and sliders included); arms, head, face and torso are free. Click any piece to move it, or add props from the Library.'
      : 'Sit him in a gaming chair in a lived-in room, boom mic at his chin, framed shoulders-in like a streamer camera.'),
    h('div', { class: 'row' },
      s.installed
        ? h('button', { 'aria-pressed': String(s.on), title: s.on ? 'Stand him up (the room stays)' : 'Podcast room, seated pose and shoulders-in framing for every shot', onclick: () => run({ action: s.on ? 'off' : 'on' }, s.on ? 'Podcast mode off' : 'Podcast mode on: seated in the chair') }, s.on ? 'Podcast mode: on' : 'Podcast mode')
        : h('button', { title: 'Blender builds the podcast room into your Doodle Library (about a minute)', onclick: install }, 'Add the podcast room'),
      s.on ? h('button', { title: 'Shoulders-in framing again on this shot', onclick: () => run({ action: 'on', allShots: false }, 'Framed shoulders-in') }, 'Frame him again') : null,
      h('button', { title: 'Bring in an .obj model (it is drawn in the doodle look)', onclick: () => ctx.importAsset() }, 'Import OBJ…')),
    roomShapeRow(ctx),
    myAssets(ctx));
}

// Room shape + background zoom: push the room back, spread it, and change the lens while he stays
// the same size (a dolly zoom), so the background reads as far or near as you like. Works on any set.
function roomShapeRow(ctx) {
  const { h } = ctx;
  const st = () => ctx.scene().stage || {};
  let undone = false;
  const slider = (label, title, min, max, step, get, set, fmt) => {
    const out = h('output', {}, fmt(get()));
    const inp = h('input', { type: 'range', min, max, step, value: get(), 'aria-label': label, title });
    inp.addEventListener('pointerdown', () => { undone = false; });
    inp.addEventListener('input', () => { if (!undone) { ctx.pushUndo(); undone = true; } set(+inp.value); out.value = fmt(+inp.value); });
    inp.addEventListener('change', () => { undone = false; });
    inp.addEventListener('dblclick', () => { ctx.pushUndo(); set(null); inp.value = get(); out.value = fmt(get()); });
    return h('label', { class: 'room-slider', title: title + ' Double-click to reset.' }, h('span', {}, label), inp, out);
  };
  const room = (k, v) => {
    const s = ctx.scene().stage ||= {};
    const r = { ...(s.room || {}) };
    if (v == null || v === 1) delete r[k]; else r[k] = v;
    if (Object.keys(r).length) s.room = r; else delete s.room;
    ctx.changed();
  };
  const x = v => '×' + v.toFixed(2);
  return h('div', { class: 'room-shape' },
    h('h4', {}, 'Room shape'),
    h('div', { class: 'row' },
      slider('Depth', 'Push the back of the room further away (or pull it closer). The chair, the mic and anything in front of him stay put.', 0.6, 3, 0.05, () => Number(st().room?.depth) || 1, v => room('depth', v), x),
      slider('Width', 'Spread the room wider (or narrower).', 0.6, 2.5, 0.05, () => Number(st().room?.width) || 1, v => room('width', v), x),
      slider('Lens', 'Background zoom: a long lens flattens the room and brings it close; a wide lens pushes it away. He stays the same size (the camera moves with the lens). Keyed at the playhead like any camera change.', 18, 135, 1,
        () => Math.round(ctx.cam().lens || 50), v => ctx.dollyZoom(v ?? 50), v => Math.round(v) + ' mm')));
}

// My assets: every model imported or sent from Blender, as pictures; click one to add it again
function myAssets(ctx) {
  const { h } = ctx;
  const list = h('div', { class: 'lib-list', role: 'list', 'aria-label': 'My assets' });
  const head = h('h4', {}, 'My assets');
  const box = h('div', { class: 'my-assets' }, head, list);
  ctx.api('assets-list', {}).then(r => {
    const all = r.assets || [];
    if (!all.length) { list.append(h('p', { class: 'hint' }, 'Models you import, or send from Blender with “Send to Doodle Studio”, show up here.')); return; }
    list.replaceChildren(...all.map(a => h('button', { class: 'lib-item', role: 'listitem', title: 'Click to add at the playhead',
      onclick: () => ctx.importAsset({ path: r.dir + (r.dir.includes('\\') ? '\\' : '/') + a.file }) },
      a.preview ? h('img', { src: '/assets/' + encodeURIComponent(a.preview), alt: '', loading: 'lazy' }) : h('span', { class: 'hint' }, 'Picture on its way'),
      h('span', {}, a.name))));
  }).catch(() => box.remove());
  return box;
}
