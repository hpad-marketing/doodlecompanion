// Pad live mode: perform a take with a PS4 / PS5 controller while the timeline plays, like driving a
// game character. The D-pad picks what the sticks drive (camera, arms, legs / walk, torso); the
// shoulders pull faces; △ plays your motion, ○ ✕ drive the whiteboard, □ switches podcast mode;
// Create records; Options cycles your saved camera angles (hold it for the Pad menu).
// A stick moved on its own is swift; with the stick pressed in it is slow and eased, for fine moves.
// Body sticks are absolute: centred = Bunny's own animation, pushed = toward a range limit set per
// axis (and never past the rig's own limits). Everything recorded becomes ordinary keys, only over
// the recorded range and only for what the controller actually moved, so a webcam take of the rest of
// the body keeps working and any move can be fixed by hand. When not recording, nothing is keyed:
// faces, gaze, motions and moves only preview. The mapping lives per scene (scene.pad).
//
// ctx: { h, toast, scene(), project(), faces(), faceThumb(i), label(id), frame(), playing(), togglePlay(),
//        camNow(home), snapshot(), base(id, snap), baseAll(snap), limits(id), key(id, f, v, ease), dropKeys(ids, from, to),
//        pushUndo(label), refresh(), motions(), motionPicker(rows, opts), motionClip(id), picture(row), rig(), thumb(),
//        hud(show), chipHost(), whiteboard(a), podcast(a), liveLook(cam, f, over), resetPose(f, undo) }

// Standard Gamepad mapping (Chrome/Electron, DualSense or DualShock 4 over USB or Bluetooth).
import { gestures, connectTouch } from './pad-touch.js';
import { lean, Walker, Stepper, FollowThrough, FEEL_DEFAULT, FEEL_PARTS, approach } from './pad-motion.js';
import * as CP from './camera-presets.js';
import { CamDirector, CAM_DEFAULTS, CAM_MODES, WALK_CAMS, BEATS, BEAT_BUTTONS, LADDER } from './pad-camera.js';
import { openMenu, closeMenu, menuOpen, menuInput, menuRedraw, menuNote, menuAssign } from './pad-menu.js';

export const BTN = { cross: 0, circle: 1, square: 2, triangle: 3, L1: 4, R1: 5, L2: 6, R2: 7, create: 8, options: 9, L3: 10, R3: 11, up: 12, down: 13, left: 14, right: 15, ps: 16, touchpad: 17 };
// D-pad ↓ goes to Legs; pressed again it goes to Walk (and back)
export const MODES = [['camera', 'Camera', 'left', '←'], ['arms', 'Arms', 'up', '↑'], ['legs', 'Legs', 'down', '↓'], ['torso', 'Torso', 'right', '→'], ['walk', 'Walk', 'down', '↓↓']];
export const FACE_SLOTS = [['R1', 'R1'], ['R2', 'R2'], ['L1', 'L1'], ['L2', 'L2']];
export const PRESET_SLOTS = [['triangle', '△'], ['circle', '○'], ['cross', '✕'], ['square', '□']];
export const AXES = [['lx', 'Left stick ← →'], ['ly', 'Left stick ↑ ↓'], ['rx', 'Right stick ← →'], ['ry', 'Right stick ↑ ↓']];
// what each body axis drives, and how far: lo = stick fully left/down, hi = fully right/up;
// centred = his own animation. Elbows and knees follow on their own when "follow" is on.
// 'lean' (torso, right stick): he leans that way over the foot on that side, which stays planted.
// Twist past what the waist allows turns his whole body, with steps.
export const BODY_DEFAULT = {
  arms: { lx: { id: 'armL', lo: 120, hi: -10 }, ly: { id: 'armLForward', lo: -45, hi: 95 }, rx: { id: 'armR', lo: -10, hi: 120 }, ry: { id: 'armRForward', lo: -45, hi: 95 } },
  legs: { lx: { id: 'legLOut', lo: 30, hi: -5 }, ly: { id: 'legL', lo: -35, hi: 60 }, rx: { id: 'legROut', lo: -5, hi: 30 }, ry: { id: 'legR', lo: -35, hi: 60 } },
  torso: { lx: { id: 'torsoTwist', lo: -60, hi: 60 }, ly: { id: 'torsoBow', lo: -15, hi: 22 }, rx: { id: 'lean', lo: -1, hi: 1 }, ry: { id: 'lean', lo: -1, hi: 1 } },
};
export const BODY_CONTROLS = ['lean', 'armL', 'armLForward', 'elbowL', 'wristL', 'armR', 'armRForward', 'elbowR', 'wristR', 'legL', 'legLOut', 'kneeL', 'footL', 'legR', 'legROut', 'kneeR', 'footR', 'torsoTwist', 'torsoBow', 'bodyTilt', 'turn', 'breath', 'rot', 'earLFold', 'earRFold', 'earLForward', 'earRForward'];
const FOLLOW = { armLForward: ['elbowL', 0.45], armRForward: ['elbowR', 0.45], legL: ['kneeL', 0.7], legR: ['kneeR', 0.7] };
// △○✕□ are fixed: one motion button, two whiteboard buttons, one podcast button
export const SHAPES = {
  triangle: ['motion', 'Your motion', 'Plays the motion you picked for △ (pick it in the menu, Motions page)'],
  circle: ['boardPart', 'Whiteboard: next part', 'Draws the next part on the whiteboard'],
  cross: ['boardToggle', 'Whiteboard ⇄ presenter', 'Cuts to the board, press again to cut back to Bunny'],
  square: ['podcast', 'Podcast mode', 'Seats him in the podcast room, press again to stand him back up'],
};
export const DEFAULT_PAD = {
  v: 2,
  calm: '01 Happy',
  faces: { R1: '03 Laughing', R2: '06 Sad', L1: '04 Angry', L2: '09 Shock' },
  quickMotion: null,       // △
  body: BODY_DEFAULT, follow: true,
  camSpeed: 1, swift: 0.08, slow: 0.6,
  saveVideo: true,
  touchGaze: true, headGaze: 8,   // touchpad: a finger aims his eyes; near the pad's edges his head turns too, up to this many degrees
  gazeMode: 'webcam',   // 'webcam': the webcam tracks his eyes; 'center': his eyes stay on the camera (the touchpad can still aim them)
  followCam: false,     // head and eyes follow the camera wherever it goes
  recordBtn: 'create',  // which button starts and stops recording: 'create' (default), 'options', 'ps', or 'touchpad' (hold the click a second)
  angles: [],           // saved camera angles: { yaw, pitch, dist, tx, ty, tz, pic }
  angleMove: 'ease',    // Options goes to the next angle with an eased move ('ease') or a cut ('cut')
  walkLook: true,       // walk mode: his head and eyes stay on the camera while he walks
  walkSpeed: 1,
  recCam: true,         // a take keys the camera moves
  guide: true,          // the button guide along the bottom of the Canvas panel (hidden while recording)
  takeTo: 'stack',      // 'stack': each take lands in Pad takes (preview, edit, ✓ use / ✕ drop); 'direct': straight onto the main timeline
  recBody: true,        // a take keys his moves, faces and gaze
  crane: 'R',          // camera mode: this shoulder pair moves the camera straight up (1) and down (2) instead of pulling faces: 'R', 'L' or 'off'
  feel: FEEL_DEFAULT,   // follow-through
  ...CAM_DEFAULTS,      // camera modes, walk cameras, lock on, auto frame, handheld, heavy, beats, rail (pad-camera.js)
  mic: true,        // record the live mic with the take (lossless 48 kHz/24-bit WAV, kept as a voice layer and muxed into the MP4)
  micFx: 'profile', // voice chain for the MP4 and its WAV: 'profile' (tuned for the Sennheiser Profile) or 'raw'
};
const CAM = ['yaw', 'pitch', 'dist', 'tx', 'ty', 'tz', 'lens', 'roll'];
const DEAD = 0.12, KEY_EVERY = 3, TWIST_SOFT = 28;
const clone = o => JSON.parse(JSON.stringify(o));

let baseSnap = null, ctx = null, mode = 'camera', live = null, body = {}, shown = {}, face = {}, touched = new Set(), rec = null, last = 0, prevButtons = [];
let vel = { yaw: 0, pitch: 0, dolly: 0, slide: 0, crane: 0 }, stick = { lx: 0, ly: 0, rx: 0, ry: 0 }, angleIx = -1, glide = null, liveFrame = -1, chip = null, recBtn = null;
let leanState = {}, twistSpill = 0, menuFamily = 'All', boardOn = false;
const director = new CamDirector(), walker = new Walker(), stepper = new Stepper(), feel = new FollowThrough();
let clip = null, stickTap = {};   // a motion playing live: { name, frames: [{id: v}], t, fps, ids }
const listeners = new Set();
export function initPad(c) {
  ctx = c;
  if (!navigator.hid) return;
  navigator.hid.getDevices().then(d => { if (d.some(x => x.vendorId === 0x054c)) connectTouchpad(); }).catch(() => {});
  // the finger position needs one user click to open the controller (a browser rule); the app's main
  // process picks the controller by itself, so any click or key with the controller plugged in is enough
  const kick = () => { if (hid) return off(); if (padConnected()) connectTouchpad().then(r => { if (r) { off(); listeners.forEach(f => f()); } }); };
  const off = () => { removeEventListener('pointerdown', kick, true); removeEventListener('keydown', kick, true); };
  addEventListener('pointerdown', kick, true); addEventListener('keydown', kick, true);
}
// pause: the picture stops and the mic stops listening; resume carries on in the same take, voice and picture still in step
export function togglePause() {
  if (!rec) return ctx.toast('Not recording', 1500);
  if (rec.mic === 'starting') return;
  rec.paused = !rec.paused;
  ctx.micHold?.(rec.paused);
  if (rec.paused) { if (ctx.playing()) ctx.togglePlay(); keyAll(ctx.frame()); }
  else { rec.lastF = ctx.frame(); if (!ctx.playing()) ctx.togglePlay(); }
  ctx.toast(rec.paused ? 'Recording paused' : 'Recording again', 1500); showChip(); recLabel(); menuRedraw();
}
export function toggleRecord() { if (saving) return ctx.toast('Still saving the last recording…', 2500); rec ? stopRecording() : startRecording(); }
let saving = false, lastSecs = -1, inspect = 'create', inspectCalm = false;
// ---------------------------------------------------------------- touchpad: gaze. A finger moves his eyes (the irises) to that part of the
// screen and the gaze holds when it lifts. Only near the pad's edges does his head turn too. A click brings him back to the camera.
const GAZE_GRID = [5, 3, 6, 1, 0, 2, 7, 4, 8];   // screen grid order: up-left, up, up-right / left, centre, right / down-left, down, down-right
const EYES_ONLY = 0.55;   // the middle 55% of the pad (each way from centre) moves only the eyes
let headAim = { yaw: 0, nod: 0 }, headOff = { yaw: 0, nod: 0 }, gazeCell = -1, clickAt = 0, optAt = 0, optLong = false, hid = null;
const edge = d => { const a = Math.min(1, Math.abs(d) * 2); return Math.sign(d) * Math.max(0, (a - EYES_ONLY) / (1 - EYES_ONLY)); };
function aimGaze(x, y) {
  const pad = padOf(ctx.scene());
  if (pad.touchGaze === false) return;
  const col = x < 1 / 3 ? 0 : x < 2 / 3 ? 1 : 2, row = y < 1 / 3 ? 0 : y < 2 / 3 ? 1 : 2, cell = row * 3 + col;
  const amt = pad.headGaze ?? 8;
  headAim = { yaw: +(edge(x - 0.5) * amt).toFixed(2), nod: +(edge(y - 0.5) * amt * 0.6).toFixed(2) };
  if (cell !== gazeCell) { gazeCell = cell; setGaze(GAZE_GRID[cell]); }
}
// the eyes: shown at once (over the webcam's own eye tracking and any leftover preview), keyed only while recording
function setGaze(g) {
  face.gaze = g; liveFrame = ctx.frame();
  if (rec && padOf(ctx.scene()).recBody !== false) ctx.key('gaze', ctx.frame(), g, 'hold');
  ctx.refresh();
}
function lookAtCamera() { headAim = { yaw: 0, nod: 0 }; gazeCell = 4; setGaze(0); }
// what the webcam performance should use instead of its own eye and head tracking (null = its own)
export function gazeOverride() {
  if (!ctx) return null;
  const pad = padOf(ctx.scene());
  if (face.gaze != null) return face.gaze;
  // with the controller in hand the touchpad owns his eyes: the webcam's eye tracking pauses (head, mouth, body carry on)
  if (padConnected() && pad.touchGaze !== false) return 0;
  return pad.gazeMode === 'center' || pad.followCam ? 0 : null;
}
// the same two switches from the webcam Performance panel: no argument reads, a boolean sets
export function gazeLock(on) { const sc = ctx.scene(), pad = padOf(sc); if (on === undefined) return pad.gazeMode === 'center'; pad.gazeMode = on ? 'center' : 'webcam'; sc.pad = clone(pad); ctx.refresh(); return on; }
export function followCam(on) { const sc = ctx.scene(), pad = padOf(sc); if (on === undefined) return !!pad.followCam; pad.followCam = !!on; sc.pad = clone(pad); ctx.refresh(); return on; }
const following = pad => !!pad.followCam || (mode === 'walk' && pad.walkLook !== false);
export function headOverride() {
  return ctx && following(padOf(ctx.scene())) && 'headYaw' in body ? { headYaw: body.headYaw, headNod: body.headNod } : null;
}
// every frame: the touchpad's head offset, and Follow camera (head and eyes on the live camera, neck
// first; past the neck's limit the body turns, eased, with steps). In walk mode the walk owns his turn,
// so only the head follows.
let followTurn = 0, followWas = false;
function liveHead(dt) {
  const pad = padOf(ctx.scene()), follow = following(pad);
  headOff = { yaw: approach(headOff.yaw, headAim.yaw, dt, 0.15), nod: approach(headOff.nod, headAim.nod, dt, 0.15) };
  const clampTo = (id, v) => { const [mn, mx] = ctx.limits(id); return Math.max(mn, Math.min(mx, v)); };
  if (follow) {
    const f = ctx.frame(), walking = mode === 'walk';
    const over = {}; for (const id of ['bodyX', 'bodyY', 'depth', 'turn']) if (id in shown) over[id] = shown[id];
    const L = ctx.liveLook(live || ctx.camNow(), f, over);
    if (walking) {
      followTurn = 0;
      body.headYaw = clampTo('headYaw', Math.max(-L.yawMax, Math.min(L.yawMax, L.rel)) + headOff.yaw);
    } else {
      let need = L.rel - followTurn;
      if (Math.abs(need) > L.yawMax) followTurn = approach(followTurn, L.rel - Math.sign(need) * L.yawMax * 0.5, dt, 0.3);   // re-plant
      else if (Math.abs(L.rel) < L.yawMax * 0.5) followTurn = approach(followTurn, 0, dt, 1.2);                           // drift back home when the neck can do it alone
      need = L.rel - followTurn;
      body.headYaw = clampTo('headYaw', Math.max(-L.yawMax, Math.min(L.yawMax, need)) + headOff.yaw);
      if (Math.abs(followTurn) > 0.05) body.turn = clampTo('turn', ctx.base('turn', baseSnap) + followTurn); else delete body.turn;
    }
    body.headNod = clampTo('headNod', L.nod + headOff.nod);
    if (!('gaze' in face) && pad.gazeMode !== 'webcam') face.gaze = 0;
    liveFrame = f; followWas = true;
    return;
  }
  if (followWas) { followWas = false; followTurn = 0; for (const id of ['headYaw', 'headNod', 'turn']) delete body[id]; ctx.refresh(); }
  if (!headAim.yaw && !headAim.nod && Math.abs(headOff.yaw) < 0.05 && Math.abs(headOff.nod) < 0.05) {
    headOff = { yaw: 0, nod: 0 };
    if ('headYaw' in body || 'headNod' in body) { if (rec) { body.headYaw = ctx.base('headYaw', baseSnap); body.headNod = ctx.base('headNod', baseSnap); keyAll(ctx.frame()); } delete body.headYaw; delete body.headNod; }
    return;
  }
  body.headYaw = clampTo('headYaw', ctx.base('headYaw', baseSnap) + headOff.yaw);
  body.headNod = clampTo('headNod', ctx.base('headNod', baseSnap) + headOff.nod);
  liveFrame = ctx.frame();
}
const touchGest = gestures(e => { if (!ctx) return; if (e.type === 'move') aimGaze(e.x, e.y); else if (e.type === 'click') lookAtCamera(); });
export const touchConnected = () => hid;
export function padInspect(key) { inspect = key; inspectCalm = false; listeners.forEach(f => f()); }
export const feedTouch = pts => touchGest.touch(pts);   // fingers from the HID reader (and tests)
// the finger position needs the controller's raw data (WebHID): connects by itself once allowed, or from the Pad tab's button
export async function connectTouchpad() {
  if (hid) return hid;
  try { hid = await connectTouch(feedTouch); } catch (e) { hid = null; console.warn('Controller touchpad:', e.message); }
  return hid;
}
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function recLabel() {
  if (!recBtn) return;
  const fps = ctx.project()?.fps || 30, secs = rec ? Math.max(0, (ctx.frame() - rec.from) / fps) : 0;
  recBtn.textContent = saving ? 'Saving…' : rec?.mic === 'starting' ? 'Starting mic…' : rec ? `■ Stop · ${mmss(secs)}${rec.paused ? ' · paused' : ''}` : '● Rec';
  recBtn.classList.toggle('on', !!rec); recBtn.disabled = saving;
  recBtn.title = rec ? 'Stop recording: the video saves to your recordings folder' : 'Record from the playhead: perform (controller, webcam or both), press again to stop, and the video saves itself';
  recBtn.setAttribute('aria-label', rec ? 'Stop recording' : 'Start recording');
}
export const padRecording = () => !!rec;
export const padMode = () => mode;
export function setPadMode(m) {
  if (!MODES.some(x => x[0] === m)) return;
  if (m === 'walk' && ctx?.seated?.()) { ctx.toast('Walk mode needs him standing: switch podcast mode off (□)', 3500); return; }
  if (mode === 'walk' && m !== 'walk') walker.reset();
  if (m === 'walk') walker.reset();
  mode = m; stick = { lx: 0, ly: 0, rx: 0, ry: 0 }; leanState = {};
  showChip(); listeners.forEach(f => f());
}
export function padOf(scene) {
  const p = scene.pad || {}, d = clone(DEFAULT_PAD);
  const old = !(p.v >= 2);   // scenes saved before the Pad rework: torso sticks, record button and shape buttons move to the new layout
  const out = { ...d, ...p, v: 2, faces: { ...d.faces, ...(p.faces || {}) }, feel: { ...d.feel, ...(p.feel || {}) }, beats: { ...d.beats, ...(p.beats || {}) }, angles: Array.isArray(p.angles) ? p.angles : [], body: d.body };
  if (old) { if (!p.recordBtn || p.recordBtn === 'options') out.recordBtn = 'create'; if (p.presets && !p.quickMotion) out.quickMotion = Object.values(p.presets).find(Boolean) || null; }
  delete out.presets; delete out.actions;
  for (const m of Object.keys(d.body)) for (const a of Object.keys(d.body[m])) out.body[m][a] = { ...d.body[m][a], ...(old && m === 'torso' ? {} : p.body?.[m]?.[a] || {}) };
  return out;
}
const craneOf = pad => (pad.crane === 'L' || pad.crane === 'R' ? pad.crane : null);
// which button records
export function recordButton(pad) { return ['create', 'options', 'ps', 'touchpad'].includes(pad?.recordBtn) ? pad.recordBtn : 'create'; }
// the button that cycles saved angles (tap) and opens the menu (hold): Options, or Create when Options records
const angleButton = pad => (recordButton(pad) === 'options' ? 'create' : 'options');
export function padConnected() {
  const pads = (navigator.getGamepads?.() || []).filter(Boolean);
  return pads.find(g => /dualsense|dualshock|wireless controller|054c/i.test(g.id)) || pads[0] || null;
}
// what the 3D view should show right now instead of the keyed values (null when the controller is idle)
export const liveCam = () => (live ? director.shown(live, padOf(ctx.scene())) : null);
export const liveBody = () => { const o = { ...shown, ...face }; return Object.keys(o).length ? o : null; };

const shape = v => { const a = Math.abs(v); return a < DEAD ? 0 : Math.sign(v) * ((a - DEAD) / (1 - DEAD)) ** 2; };
const faceIndex = name => ctx.faces().findIndex(f => f.toLowerCase() === String(name || '').toLowerCase());

// 'Raise' alone doesn't say which arm, so name the limb
const partLabel = id => { if (id === 'lean') return 'Lean, feet planted'; const m = /^(arm|elbow|leg|knee)([LR])/.exec(id); return (m ? `${m[2] === 'L' ? 'Left' : 'Right'} ${/arm|elbow/.test(m[1]) ? 'arm' : 'leg'}: ` : '') + ctx.label(id); };
// the mode chip sits in the Canvas panel header, outside the 9:16 frame, so neither a take nor a recording of the frame shows it
function showChip() {
  const host = ctx?.chipHost?.(); if (!host) return;
  // Rec works with or without the controller: one press to start, one to stop, and the video saves itself
  if (!recBtn) { recBtn = document.createElement('button'); recBtn.type = 'button'; recBtn.className = 'pad-recbtn'; recBtn.onclick = () => toggleRecord(); }
  if (recBtn.parentElement !== host) host.insertBefore(recBtn, host.querySelector('.dock-btns'));
  recLabel();
  if (!chip) { chip = document.createElement('div'); chip.className = 'pad-chip'; chip.setAttribute('role', 'status'); }
  if (chip.parentElement !== host) host.insertBefore(chip, host.querySelector('.dock-btns'));   // re-attach if the panel header was rebuilt
  chip.style.display = padConnected() ? '' : 'none';
  const m = MODES.find(x => x[0] === mode);
  chip.textContent = (rec ? (rec.paused ? '❚❚ PAUSED · ' : '● REC · ') : '') + `Pad · ${m[1]} ${m[3]}` + (clip ? ` · ▶ ${clip.name}` : '');
  chip.title = `Controller: ${m[1]} mode (${m[3]} on the D-pad). Hold ${angleButton(padOf(ctx.scene())) === 'options' ? 'Options' : 'Create'} for the menu.`;
  chip.classList.toggle('rec', !!rec);
}

function startRecording() {
  if (rec) return;
  if (menuOpen()) closeMenu();
  ctx.pushUndo('Controller take');
  const f = ctx.frame();
  rec = { from: f, lastF: f, lastKey: -1e9 };
  baseSnap = ctx.snapshot();
  if (padOf(ctx.scene()).takeTo !== 'direct' && ctx.padTakeBegin) rec.layer = ctx.padTakeBegin(f);   // the take goes to its own layer in the Pad takes section   // "centred" means the animation as it was before this take, not the keys it is writing
  touched = new Set(Object.keys(shown));
  keyAll(f);
  { const pad = padOf(ctx.scene()); if (face.gaze == null && (pad.gazeMode === 'center' || following(pad))) ctx.key('gaze', f, 0, 'hold'); }   // eyes on the camera for this take
  for (const [id, v] of Object.entries(face)) ctx.key(id, f, v, 'hold');   // a face or gaze picked before pressing record starts the take
  ctx.hud(false);
  showChip();
  const pad = padOf(ctx.scene());
  if (pad.mic === false || !ctx.micStart) { if (!ctx.playing()) ctx.togglePlay(); return; }
  // the mic starts first and the timeline plays the moment it is listening, so voice and picture line up
  const r = rec; r.mic = 'starting'; recLabel();
  Promise.resolve().then(() => ctx.micStart(f)).then(() => { if (rec !== r) { ctx.micCancel?.(); return; } r.mic = true; }, e => { r.mic = false; ctx.toast('Recording without the mic: ' + e.message, 6000); })
    .finally(() => { recLabel(); if (rec === r && !ctx.playing()) ctx.togglePlay(); });
}
function clearLive() { director.reset(); live = null; body = {}; shown = {}; face = {}; clip = null; glide = null; walker.reset(); feel.reset(); stepper.reset(); leanState = {}; twistSpill = 0; }
function stopRecording(f = ctx.frame()) {
  if (!rec) return;
  keyAll(f);
  const r = rec; rec = null; baseSnap = null;
  const takeName = r.layer != null ? ctx.padTakeEnd?.(f) : null;
  if (r.paused) ctx.micHold?.(false);
  if (ctx.playing()) ctx.togglePlay();
  clearLive(); touched = new Set();
  ctx.hud(true);
  showChip();
  ctx.refresh();
  const pad = padOf(ctx.scene());
  saving = true; recLabel();
  // the mic stops with the picture; its WAV becomes a voice layer and the take's sound
  const micTake = r.mic ? Promise.resolve(r.mic === 'starting' ? null : ctx.micStop()).catch(e => { ctx.toast('The mic take did not save: ' + e.message, 7000); return null; }) : Promise.resolve(null);
  if (pad.saveVideo === false || f - r.from < 2) {
    micTake.finally(() => { saving = false; recLabel(); });
    return ctx.toast(takeName ? `${takeName} (frames ${r.from}–${f}) is in Pad takes. ✓ uses it, ✕ drops it.` : `Recorded frames ${r.from}–${f} as keys${r.mic ? ', and your voice as a layer' : ''}. Export take turns them into an MP4.`, 5000);
  }
  micTake.then(m => ctx.saveTake({ in: r.from, out: f }, m ? { path: m.path, fx: pad.micFx || 'profile' } : null))
    .catch(e => ctx.toast('The recording kept its keys, but the video did not save: ' + e.message, 8000))
    .finally(() => { saving = false; recLabel(); });
}
// the take replaces the old keys of whatever it moved, up to the playhead
function clearAhead(f) {
  if (!rec || f <= rec.lastF) return;
  const ids = [...touched].flatMap(id => (id === 'cam' ? CAM.map(c => 'cam.' + c) : [id]));
  ctx.dropKeys(ids, rec.lastF + 1, f); rec.lastF = f;
}
// ---------------------------------------------------------------- △○✕□
function runShape(slot) {
  const act = SHAPES[slot][0];
  if (act === 'motion') { const pad = padOf(ctx.scene()); if (!pad.quickMotion) { ctx.toast('△ has no motion yet: opening the Motions page. Press △ on a motion to put it on △.', 3500); return openPadMenu('motions'); } return playMotion(pad.quickMotion); }
  if (act === 'boardPart') { if (!boardReady()) return; try { const r = ctx.whiteboard?.({ action: 'cue', frame: ctx.frame() }); if (r?.message) ctx.toast(r.message, 2000); } catch (e) { ctx.toast(e.message, 3000); } return; }
  if (act === 'boardToggle') { if (!boardReady()) return; boardOn = !boardOn; return boardCut(boardOn ? 'board' : 'presenter'); }
  if (act === 'podcast') return togglePodcast();
}
function boardReady() {
  try { const st = ctx.whiteboard?.({ action: 'status' }); if (st && st.on === false) { ctx.toast('Whiteboard mode is off: turn it on in Stage › Set (or the Pad menu, Stage page)', 3500); return false; } } catch {}
  return true;
}
// a hard cut: while flying or recording the live camera jumps there (and keeps flying from it)
function boardCut(which) {
  try {
    const to = ctx.whiteboard?.({ action: 'angle', which })?.cam;
    if (!to) return;
    if (live || rec) {
      const was = { ...(live || ctx.camNow()) }, f = ctx.frame();
      live = { ...was, ...to }; glide = null;
      if (rec) { if (f > 0) for (const k of CAM) if (was[k] != null) ctx.key('cam.' + k, f - 1, +Number(was[k]).toFixed(4), 'hold'); keyAll(f); }
    } else ctx.whiteboard({ action: which === 'board' ? 'cut_board' : 'cut_presenter', frame: ctx.frame() });
    ctx.toast(which === 'board' ? 'Cut to the board (✕ again cuts back)' : 'Back to Bunny', 1600);
  } catch (e) { ctx.toast(e.message, 3000); }
}
function togglePodcast() {
  try {
    const on = ctx.podcast?.({ action: 'status' })?.on;
    if (rec) return ctx.toast('Podcast mode switches between takes, not during one (it re-seats him)', 3000);
    const r = ctx.podcast?.({ action: on ? 'off' : 'on' });
    Promise.resolve(r).then(x => ctx.toast(x?.message || (on ? 'Podcast mode off: standing again' : 'Podcast mode on: seated in the podcast room'), 3000), e => ctx.toast(e.message, 5000));
    if (!on && mode === 'walk') setPadMode('camera');
  } catch (e) { ctx.toast(e.message, 5000); }
}
// the whole body back to rest (keyed at the playhead only while recording); eyes to the camera too
function resetPose() {
  if (rec) { clearAhead(ctx.frame()); ctx.resetPose(ctx.frame(), false); }
  body = {}; shown = {}; clip = null; stick = { lx: 0, ly: 0, rx: 0, ry: 0 }; headAim = { yaw: 0, nod: 0 }; headOff = { yaw: 0, nod: 0 }; followTurn = 0; walker.reset(); leanState = {}; twistSpill = 0;
  if (!rec) { const rest = ctx.restValues?.() || {}; shown = { ...rest }; liveFrame = ctx.frame(); setTimeout(() => { if (!rec) { shown = {}; ctx.refresh(); } }, 1200); }
  lookAtCamera();
  ctx.toast('Pose reset', 1200);
}
function keyAll(f) {
  const pad = padOf(ctx.scene());
  if (live && pad.recCam !== false) { const c = director.shown(live, pad); for (const k of CAM) if (c[k] != null) ctx.key('cam.' + k, f, +Number(c[k]).toFixed(4), 'linear'); touched.add('cam'); }
  if (pad.recBody !== false) for (const [id, v] of Object.entries(shown)) { ctx.key(id, f, +Number(v).toFixed(id === 'depth' ? 4 : 2), 'linear'); touched.add(id); }
  if (rec) rec.lastKey = f;
}
// ---------------------------------------------------------------- faces: shown while held, and keyed only while recording
function pressFace(slot) {
  const name = padOf(ctx.scene()).faces[slot];
  if (!name) return ctx.toast(`${slot} has no face yet: pick one in the Pad menu (Faces page)`, 3000);
  const i = faceIndex(name);
  if (i < 0) return ctx.toast(`No face called "${name}" for ${slot}`, 3000);
  showFace(i);
}
export function showFace(i) {
  face.expression = i; liveFrame = ctx.frame();
  if (rec && padOf(ctx.scene()).recBody !== false) ctx.key('expression', ctx.frame(), i, 'hold');
  ctx.refresh();
}
function releaseFace() {
  const i = faceIndex(padOf(ctx.scene()).calm);
  if (rec) { if (i >= 0) { if (padOf(ctx.scene()).recBody !== false) ctx.key('expression', ctx.frame(), i, 'hold'); face.expression = i; } return; }
  delete face.expression; ctx.refresh();
}
// ---------------------------------------------------------------- motions: play live (keyed only while recording)
export async function playMotion(id) {
  const row = ctx.motions().find(r => r.id === id);
  try {
    const m = await ctx.motionClip(id);
    if (!m?.poses?.length) return ctx.toast('That motion has no poses', 3000);
    const known = new Set(ctx.motionIds?.() || []);
    const series = {}, rel = new Set(['bodyX', 'bodyY', 'depth', 'turn']);
    for (const [f, vals] of m.poses) for (const [k, v] of Object.entries(vals)) if (!known.size || known.has(k)) (series[k] ||= []).push([f, v]);
    const n = Math.max(1, m.frames || m.poses.at(-1)[0] + 1), base = ctx.baseAll(baseSnap);
    const DISC = new Set(['expression', 'gaze', 'mouth', 'blink', 'mouthTeeth', 'mouthAct']);
    const at = (ks, f, disc) => { let a = ks[0]; for (const k of ks) { if (k[0] <= f) a = k; else { if (disc) return a[1]; const t = (f - a[0]) / Math.max(1, k[0] - a[0]); return a[1] + (k[1] - a[1]) * t; } } return a[1]; };
    const frames = [];
    for (let f = 0; f < n; f++) {
      const o = {};
      for (const [k, ks] of Object.entries(series)) { let v = at(ks, f, DISC.has(k)); if (rel.has(k)) v = Number(base[k] || 0) + v - ks[0][1]; o[k] = v; }
      frames.push(o);
    }
    clip = { name: row?.name || id, frames, t: 0, fps: m.fps || ctx.project()?.fps || 30, base };
    walker.reset(); showChip();
  } catch (e) { ctx.toast('Motion: ' + e.message, 4000); }
}

// a body axis: centred = his own value, pushed = toward lo/hi, never past the rig's limits
function axisValue(map, s, id) {
  const base = ctx.base(id, baseSnap), [mn, mx] = ctx.limits(id);
  const v = s >= 0 ? base + s * (map.hi - base) : base + (-s) * (map.lo - base);
  return Math.max(mn, Math.min(mx, v));
}
// ---------------------------------------------------------------- camera angles (saved per scene, cycled with Options)
function saveAngle() {
  const sc = ctx.scene(), pad = padOf(sc), cam = { ...(live || ctx.camNow()) };
  for (const k of CAM) cam[k] = +Number(cam[k]).toFixed(4);
  pad.angles = [...pad.angles, { ...cam, pic: ctx.thumb?.() || null }].slice(-24);
  sc.pad = clone(pad); angleIx = pad.angles.length - 1;
  ctx.toast(`Camera angle ${pad.angles.length} saved. Tap ${angleButton(pad) === 'options' ? 'Options' : 'Create'} to go through your angles.`, 2500);
  menuRedraw(); listeners.forEach(f => f());
}
export function goAngle(i, how) {
  const pad = padOf(ctx.scene()), a = pad.angles[i]; if (!a) return;
  angleIx = i; live = live || ctx.camNow();
  const to = Object.fromEntries(CAM.map(k => [k, a[k] ?? live[k]]));
  if ((how || pad.angleMove) === 'cut') {
    const was = { ...live }, f = ctx.frame();
    live = { ...live, ...to }; glide = null;
    if (rec) { if (f > 0) for (const k of CAM) if (was[k] != null) ctx.key('cam.' + k, f - 1, +Number(was[k]).toFixed(4), 'hold'); keyAll(f); }
  } else glide = { from: { ...live }, to, t: 0, dur: (how || pad.angleMove) === 'whip' ? 0.24 : 0.8, whip: (how || pad.angleMove) === 'whip' };
  director.reset();
  liveFrame = ctx.frame();
}
// a hard cut to a camera (punch in and its cut back): hold the old framing on the frame before
const camHere = () => { const c = { ...(live || ctx.camNow()) }; for (const k of CAM) if (c[k] != null) c[k] = +Number(c[k]).toFixed(4); return c; };
function cutCam(cam) {
  const was = { ...(live || ctx.camNow()) }, f = ctx.frame();
  live = { ...was, ...cam }; glide = null; liveFrame = f;
  if (rec) { if (f > 0) for (const k of CAM) if (was[k] != null) ctx.key('cam.' + k, f - 1, +Number(was[k]).toFixed(4), 'hold'); keyAll(f); }
}
function nextAngle() {
  const pad = padOf(ctx.scene());
  if (!pad.angles.length) return ctx.toast(`No saved angles yet: hold ${angleButton(pad) === 'options' ? 'Options' : 'Create'} for the menu, Angles page, and save this view`, 3500);
  goAngle((angleIx + 1) % pad.angles.length);
  ctx.toast(`Angle ${angleIx + 1} of ${pad.angles.length}`, 1000);
}
export function deleteAngle(i) { const sc = ctx.scene(), pad = padOf(sc); pad.angles.splice(i, 1); sc.pad = clone(pad); angleIx = Math.min(angleIx, pad.angles.length - 1); menuRedraw(); listeners.forEach(f => f()); }

// ---------------------------------------------------------------- the Pad menu (controller only)
const MENU_PAGES = ['record', 'modes', 'faces', 'motions', 'angles', 'stage', 'feel'];
export function openPadMenu(at = 'modes') {
  const { h } = ctx;
  const pad0 = () => padOf(ctx.scene()), save = p => { ctx.scene().pad = clone(p); listeners.forEach(f => f()); };
  const glyph = t => h('span', {}, t);
  const onOff = (k, label, sub) => { const p = pad0(), on = p[k] !== false; return { label: `${label}: ${on ? 'on' : 'off'}`, glyph: on ? '●' : '○', sub, on, run: () => { const q = pad0(); q[k] = q[k] === false; save(q); } }; };
  const pages = [
    { id: 'record', name: 'Record', hint: '✕ do it · ○ close', tiles: () => [
      { label: rec ? 'Stop recording' : 'Start recording', glyph: rec ? '■' : '●', sub: `also ${{ create: 'Create', options: 'Options', ps: 'PS', touchpad: 'hold touchpad' }[recordButton(pad0())]}`, on: !!rec, run: () => { toggleRecord(); return 'close'; } },
      { label: rec?.paused ? 'Resume' : 'Pause', glyph: rec?.paused ? '▶' : '❚❚', sub: rec ? 'picture and mic stop together' : 'while recording', on: !!rec?.paused, run: () => { togglePause(); } },
      onOff('mic', 'Mic', 'your voice with the take'),
      onOff('recCam', 'Camera moves', 'key where you fly the camera'),
      onOff('recBody', 'His moves', 'key limbs, walk, faces, gaze'),
      onOff('saveVideo', 'Save a video', 'an MP4 when you stop'),
      { label: pad0().takeTo === 'direct' ? 'Takes go: main timeline' : 'Takes go: Pad takes', glyph: '☰', sub: '✕ changes it · Pad takes wait for your ✓', run: () => { const q = pad0(); q.takeTo = q.takeTo === 'direct' ? 'stack' : 'direct'; save(q); } },
      ...(ctx.padTakeList?.() || []).slice(-6).reverse().flatMap(t => [
        { label: `▶ ${t.name}`, glyph: t.on ? '▶' : '▷', sub: `${t.on ? 'previewing' : 'off'} · frames ${t.start}–${t.end - 1}`, on: t.on, run: () => { ctx.padTakePreview(t.name); } },
        { label: `✓ Use ${t.name}`, glyph: '✓', sub: 'into the main timeline', run: () => { ctx.padTakeUse(t.name); menuNote(`${t.name} is in the main timeline`); } },
        { label: `✕ Drop ${t.name}`, glyph: '✕', sub: 'throw it away', run: () => { ctx.padTakeDrop(t.name); menuNote(`${t.name} dropped`); } }]),
      { label: `Record with ${{ create: 'Create', options: 'Options', ps: 'PS', touchpad: 'touchpad hold' }[recordButton(pad0())]}`, glyph: '⏺', sub: '✕ changes it', run: () => { const q = pad0(), l = ['create', 'options', 'ps', 'touchpad']; q.recordBtn = l[(l.indexOf(recordButton(q)) + 1) % l.length]; save(q); } },
    ] },
    { id: 'modes', name: 'Modes', hint: '✕ use this mode · ○ close', tiles: () => MODES.map(([m, n, , arrow]) => ({ label: n, sub: `D-pad ${arrow}`, glyph: { camera: '🎥', arms: '💪', legs: '🦵', torso: '↻', walk: '🚶' }[m], on: mode === m,
      title: { camera: 'Sticks fly the camera', arms: 'Sticks raise and swing his arms', legs: 'Sticks lift and spread his legs', torso: 'Left stick twists and bows; right stick leans him with one foot planted', walk: 'Left stick walks him like a game character; his eyes stay on the camera' }[m],
      run: () => { setPadMode(m); return 'close'; } })) },
    { id: 'faces', name: 'Faces', big: true, hint: '✕ show this face now · △ put it on a shoulder button (then press L1, L2, R1 or R2) · ○ close',
      tiles: () => ctx.faces().map((n, i) => { const p = pad0(), on = Object.entries(p.faces).filter(([, v]) => v === n).map(([k]) => k);
        return { label: n, sub: on.length ? 'on ' + on.join(' ') : '', pic: h('img', { src: ctx.faceThumb(i), alt: '' }), on: face.expression === i,
          run: btn => { if (btn === 'triangle') { menuAssign({ label: n, set: k => { const q = pad0(); q.faces[k] = n; save(q); menuNote(`${n} is on ${k}`); } }); return; } showFace(i); menuNote(rec ? `${n} keyed` : `${n} (preview: not keyed)`); } }; }) },
    { id: 'motions', name: 'Motions', big: true, hint: '✕ play it now · △ put it on △ · L2 / R2 change the group · ○ close',
      chips: { list: [['All', 'All'], ...[...new Set(ctx.motions().map(r => r.family || r.sub || 'Other'))].slice(0, 8).map(f => [f, f])], value: () => menuFamily, set: v => { menuFamily = v; } },
      tiles: () => ctx.motions().filter(r => menuFamily === 'All' || (r.family || r.sub || 'Other') === menuFamily).map(r => ({ label: r.name, sub: pad0().quickMotion === r.id ? 'on △' : '', pic: ctx.picture(r), on: clip?.name === r.name,
        run: btn => { if (btn === 'triangle') { const q = pad0(); q.quickMotion = r.id; save(q); menuNote(`${r.name} is on △`); return; } playMotion(r.id); return 'close'; } })) },
    { id: 'angles', name: 'Camera', big: true, hint: `✕ go there / change · □ delete an angle · tap ${angleButton(pad0()) === 'options' ? 'Options' : 'Create'} outside the menu to cycle angles · ○ close`,
      tiles: () => [
        { label: 'Save this view', glyph: '＋', sub: 'where the camera is now', run: () => { saveAngle(); } },
        ...pad0().angles.map((a, i) => ({ label: `Angle ${i + 1}`, sub: `${Math.round(a.yaw)}° · ${(+a.dist).toFixed(1)} m`, pic: a.pic ? h('img', { src: a.pic, alt: '' }) : null, glyph: a.pic ? null : String(i + 1), on: i === angleIx,
          run: btn => { if (btn === 'square') { deleteAngle(i); menuNote(`Angle ${i + 1} deleted`); return; } goAngle(i); return 'close'; } })),
        { label: `Moves: ${{ cut: 'cut', whip: 'whip', ease: 'eased' }[pad0().angleMove] || 'eased'}`, glyph: '⇄', sub: 'how Options goes to the next angle', run: () => { const q = pad0(), l = ['ease', 'cut', 'whip']; q.angleMove = l[(l.indexOf(q.angleMove) + 1) % 3]; save(q); } },
        ...CAM_MODES.map(([id, name, sub]) => ({ label: name, glyph: { orbit: '◎', fly: '✈', jib: '⤴', rail: '═' }[id], sub, on: pad0().camMode === id, run: () => { const q = pad0(); q.camMode = id; save(q); director.reset(); if (id === 'rail' && !(q.rail?.a && q.rail?.b)) menuNote('Set the rail: put the camera at the start, ✕ "Rail start", then the end, ✕ "Rail end"'); } })),
        { label: 'Rail start', glyph: 'A', sub: pad0().rail?.a ? 'set · ✕ to set it here again' : 'the camera as it is now', run: () => { const q = pad0(); q.rail = { ...(q.rail || {}), a: camHere() }; save(q); menuNote('Rail start set'); } },
        { label: 'Rail end', glyph: 'B', sub: pad0().rail?.b ? 'set · ✕ to set it here again' : 'the camera as it is now', run: () => { const q = pad0(); q.rail = { ...(q.rail || {}), b: camHere() }; save(q); director.railU = 1; menuNote('Rail end set. Left stick rides it.'); } },
        ...WALK_CAMS.map(([id, name]) => ({ label: `Walk: ${name}`, glyph: { still: '■', chase: '↟', track: '⇉' }[id], sub: id === 'chase' ? 'right stick swings around him' : id === 'track' ? 'right stick flips the side' : 'the camera doesn’t follow him', on: (pad0().walkCam || 'still') === id, run: () => { const q = pad0(); q.walkCam = id; save(q); } })),
        { label: `Lock on: ${pad0().lockOn ? 'on' : 'off'}`, glyph: '⌖', sub: 'the aim stays on his face', on: !!pad0().lockOn, run: () => { const q = pad0(); q.lockOn = !q.lockOn; if (q.lockOn) q.autoFrame = false; save(q); } },
        { label: `Auto frame: ${pad0().autoFrame ? 'on' : 'off'}`, glyph: '▣', sub: 'keeps him where he is in frame', on: !!pad0().autoFrame, run: () => { const q = pad0(); q.autoFrame = !q.autoFrame; if (q.autoFrame) q.lockOn = false; save(q); director.autoOff = null; } },
        { label: `Handheld: ${['off', 'light', 'medium', 'strong'][[0, 0.3, 0.6, 1].indexOf(pad0().handheld || 0)] || 'on'}`, glyph: '〰', sub: '✕ for more sway', on: (pad0().handheld || 0) > 0, run: () => { const q = pad0(), l = [0, 0.3, 0.6, 1]; q.handheld = l[(l.indexOf(q.handheld || 0) + 1) % 4]; save(q); } },
        { label: `Heavy camera: ${pad0().heavy ? 'on' : 'off'}`, glyph: '⚓', sub: 'slow to start, slow to stop', on: !!pad0().heavy, run: () => { const q = pad0(); q.heavy = !q.heavy; save(q); } },
        ...BEATS.map(([id, name]) => ({ label: `${name}: ${(BEAT_BUTTONS.find(x => x[0] === (pad0().beats?.[id] || 'off')) || BEAT_BUTTONS[0])[1]}`, glyph: { push: '⇲', punch: '⊡', vertigo: '⇿' }[id], sub: 'hold in camera mode · ✕ changes the button', run: () => { const q = pad0(), l = BEAT_BUTTONS.map(x => x[0]); q.beats = { ...q.beats, [id]: l[(l.indexOf(q.beats?.[id] || 'off') + 1) % l.length] }; save(q); } })),
        { label: `Speed ${pad0().camSpeed || 1}×`, glyph: (pad0().camSpeed || 1) < 1 ? '🐢' : (pad0().camSpeed || 1) > 1 ? '🐇' : '•', sub: '✕ next speed: how fast the sticks fly it', run: () => { cycleCamSpeed(); } },
        { label: `Crane: ${{ R: 'R1 up · R2 down', L: 'L1 up · L2 down', off: 'off' }[pad0().crane || 'R']}`, glyph: '⇅', sub: 'camera straight up / down', run: () => { const q = pad0(), l = ['R', 'L', 'off']; q.crane = l[(l.indexOf(q.crane || 'R') + 1) % 3]; save(q); } }] },
    { id: 'stage', name: 'Stage', hint: '✕ do it · ○ close', tiles: () => {
      let wb = null, pc = null; try { wb = ctx.whiteboard?.({ action: 'status' }); } catch {} try { pc = ctx.podcast?.({ action: 'status' }); } catch {}
      return [
        { label: 'Whiteboard: next part', glyph: '○', sub: 'also ○ on the pad', run: () => { runShape('circle'); } },
        { label: 'Board ⇄ presenter', glyph: '✕', sub: 'also ✕ on the pad', run: () => { runShape('cross'); } },
        { label: pc?.on ? 'Podcast mode: on' : 'Podcast mode: off', glyph: '□', sub: 'also □ on the pad', on: !!pc?.on, run: () => { togglePodcast(); } },
        { label: wb?.on ? 'Whiteboard mode: on' : 'Whiteboard mode: off', glyph: '▭', on: !!wb?.on, run: () => { try { ctx.whiteboard?.({ action: wb?.on ? 'off' : 'on' }); } catch (e) { ctx.toast(e.message, 4000); } } },
        { label: pad0().followCam ? 'Follow camera: on' : 'Follow camera: off', glyph: '👀', sub: 'head and eyes stay on the camera', on: !!pad0().followCam, run: () => { followCam(!pad0().followCam); } },
        { label: 'Eyes to camera', glyph: '◉', sub: 'also a touchpad click', run: () => { lookAtCamera(); } },
        { label: `Button guide: ${pad0().guide === false ? 'off' : 'on'}`, glyph: '?', sub: 'the bar along the bottom (hides while recording)', on: pad0().guide !== false, run: () => { const q = pad0(); q.guide = q.guide === false; save(q); } },
        { label: 'Reset pose', glyph: '⟲', sub: 'also L3 + R3 together', run: () => { resetPose(); return 'close'; } },
      ]; } },
    { id: 'feel', name: 'Follow-through', hint: '✕ switch on or off · ○ close', tiles: () => {
      const p = pad0();
      return [...FEEL_PARTS.map(([k, n]) => ({ label: n, glyph: p.feel[k] !== false ? '●' : '○', on: p.feel[k] !== false, run: () => { const q = pad0(); q.feel[k] = q.feel[k] === false; save(q); } })),
        { label: `Amount ${p.feel.amount ?? 60}%`, glyph: '≈', sub: '✕ steps 30 · 60 · 90 · 120', run: () => { const q = pad0(), s = [30, 60, 90, 120], i = s.indexOf(q.feel.amount ?? 60); q.feel.amount = s[(i + 1) % s.length]; save(q); } }];
    } },
  ];
  openMenu(h, pages, { at: Math.max(0, MENU_PAGES.indexOf(at)), close: () => { navHeld = 1; listeners.forEach(f => f()); } });
}
let navHeld = 0, navAt = 0;

// called every animation frame from the editor's loop
export function padTick(now) {
  if (!ctx) return;
  drawLegend();
  const g = padConnected();
  const dt = Math.min(0.1, last ? (now - last) / 1000 : 0); last = now;
  if (!recBtn || !recBtn.isConnected) showChip();
  if (rec && !rec.paused && rec.mic !== 'starting' && (!ctx.playing() || ctx.frame() < rec.lastF)) { stopRecording(rec.lastF); return; }   // the playhead reached the end (or looped)
  if (rec) { const s = Math.floor((ctx.frame() - rec.from) / (ctx.project()?.fps || 30)); if (s !== lastSecs) { lastSecs = s; recLabel(); } }
  // the playhead moved without us (scrub, click): the keyed values take over again
  if (!rec && !ctx.playing() && (live || liveBody()) && liveFrame !== ctx.frame()) clearLive();
  liveHead(dt);   // touchpad gaze and Follow camera work with the webcam alone too
  if (!g) { prevButtons = []; if (chip) chip.style.display = 'none'; compose(dt); return; }
  if (!chip || chip.style.display === 'none' || !chip.isConnected) showChip();
  const prev = prevButtons, b = g.buttons.map(x => x.pressed || x.value > 0.5), down = i => b[i] && !prev[i], up = i => !b[i] && prev[i];
  prevButtons = b;
  const pad = padOf(ctx.scene()), k = pad.camSpeed || 1;
  const ax = { lx: shape(g.axes[0] || 0), ly: -shape(g.axes[1] || 0), rx: shape(g.axes[2] || 0), ry: -shape(g.axes[3] || 0) };   // up = +
  const rb = recordButton(pad), ab = angleButton(pad);
  // the menu: hold the angle button half a second to open it; while open it takes every button and the left stick
  if (down(BTN[ab])) { optAt = now; optLong = false; }
  if (b[BTN[ab]] && optAt && !optLong && now - optAt > 500 && !menuOpen()) { optLong = true; openPadMenu(); }
  if (up(BTN[ab])) { if (!optLong && !menuOpen()) nextAngle(); optAt = 0; }
  if (menuOpen()) {
    // D-pad moves one tile per press (repeating when held); the left stick moves too
    const dir = b[BTN.left] ? [-1, 0] : b[BTN.right] ? [1, 0] : b[BTN.up] ? [0, -1] : b[BTN.down] ? [0, 1]
      : Math.abs(ax.lx) > 0.5 ? [Math.sign(ax.lx), 0] : Math.abs(ax.ly) > 0.5 ? [0, -Math.sign(ax.ly)] : null;
    let nav = null;
    if (dir) { if (!navHeld) { nav = dir; navAt = now + 380; } else if (now > navAt) { nav = dir; navAt = now + 120; } navHeld = 1; } else navHeld = 0;
    menuInput(down, b, BTN, nav);
    for (const key of Object.keys(vel)) vel[key] = approach(vel[key], 0, dt, 0.1);
    stick = { lx: 0, ly: 0, rx: 0, ry: 0 };
    if (down(BTN[rb]) && rb !== ab) toggleRecord();
    compose(dt, null);
    return;
  }
  if (navHeld) { if (!b.some(Boolean)) navHeld = 0; else { prevButtons = b; compose(dt, null); return; } }   // the press that closed the menu doesn't also act
  // stick pressed in = slow and eased; on its own = swift. Both pressed together: reset the pose.
  const slowL = b[BTN.L3], slowR = b[BTN.R3];
  if (b[BTN.L3] && b[BTN.R3] && (down(BTN.L3) || down(BTN.R3))) resetPose();
  let tauL = slowL ? pad.slow : pad.swift, tauR = slowR ? pad.slow : pad.swift, kL = slowL ? 0.35 : 1, kR = slowR ? 0.35 : 1;
  // D-pad: what the sticks drive (↓ twice: walk)
  if (down(BTN.left)) { if (mode === 'camera') cycleCamSpeed(); else setPadMode('camera'); }
  if (down(BTN.up)) setPadMode('arms');
  if (down(BTN.right)) setPadMode('torso');
  if (down(BTN.down)) setPadMode(mode === 'legs' ? 'walk' : 'legs');
  if (!rec && listeners.size) for (const [btn, key] of [['L1', 'L1'], ['L2', 'L2'], ['R1', 'R1'], ['R2', 'R2'], ['triangle', 'triangle'], ['circle', 'circle'], ['cross', 'cross'], ['square', 'square'], ['options', 'options'], ['create', 'create'], ['touchpad', 'touchpad'], ['L3', 'lstick'], ['R3', 'rstick'], ['up', 'dpad'], ['down', 'dpad'], ['left', 'dpad'], ['right', 'dpad']])
    if (down(BTN[btn]) && inspect !== key) { padInspect(key); break; }   // the Pad tab follows the button you press
  let walkIn = null, leanIn = null;
  const heavy = pad.heavy ? 2.6 : 1;
  const cp = mode === 'camera' ? craneOf(pad) : null, craneV = cp ? (g.buttons[BTN[cp + '1']]?.value || (b[BTN[cp + '1']] ? 1 : 0)) - (g.buttons[BTN[cp + '2']]?.value || (b[BTN[cp + '2']] ? 1 : 0)) : 0;
  if (mode === 'camera' && pad.camMode !== 'orbit' && !(pad.camMode === 'rail' && !(pad.rail?.a && pad.rail?.b))) {
    // fly, jib and rail: pad-camera.js drives the camera; the crane pair still lifts it straight up / down (fly) or in orbit terms
    for (const key of Object.keys(vel)) vel[key] = approach(vel[key], 0, dt, 0.1);
    if (pad.camMode !== 'fly') vel.crane = approach(vel.crane, craneV * 0.5 * k, dt, 0.25 * heavy);
  } else if (mode === 'camera') {
    tauL *= heavy; tauR *= heavy;
    vel.yaw = approach(vel.yaw, ax.lx * 60 * k * kL, dt, tauL * 3);
    vel.pitch = approach(vel.pitch, ax.ly * 30 * k * kL, dt, tauL * 3);
    vel.dolly = approach(vel.dolly, -ax.ry * 0.7 * k * kR, dt, tauR * 3);
    vel.slide = approach(vel.slide, ax.rx * 0.6 * k * kR, dt, tauR * 3);
    // crane: straight up / down (the camera and its aim rise together), on the shoulder pair picked in the Pad tab
    vel.crane = approach(vel.crane, craneV * 0.5 * k * (slowL || slowR ? 0.35 : 1), dt, 0.25 * heavy);
  } else if (mode === 'walk') {
    for (const key of Object.keys(vel)) vel[key] = approach(vel[key], 0, dt, 0.1);
    walkIn = { lx: ax.lx, ly: ax.ly, slow: slowL ? 0.4 : 1 };
  } else {
    for (const key of Object.keys(vel)) vel[key] = approach(vel[key], 0, dt, 0.1);
    const maps = pad.body[mode] || {};
    for (const [a] of AXES) {
      const tau = a[0] === 'l' ? tauL : tauR, gain = a[0] === 'l' ? kL : kR;
      stick[a] = approach(stick[a], ax[a] * gain, dt, tau);
      const map = maps[a];
      if (!map?.id) continue;
      if (map.id === 'lean') { leanIn ||= { s: 0, q: 0 }; leanIn[a.endsWith('x') ? 's' : 'q'] = Math.max(-1, Math.min(1, stick[a])); continue; }
      if (Math.abs(stick[a]) > 0.004 || map.id in body) {
        if (map.id === 'torsoTwist') twist(map, stick[a], dt);
        else body[map.id] = axisValue(map, stick[a], map.id);
        if (pad.follow && FOLLOW[map.id]) {   // elbows and knees bend as the limb swings forward
          const [jid, f] = FOLLOW[map.id], [mn, mx] = ctx.limits(jid);
          body[jid] = Math.max(mn, Math.min(mx, ctx.base(jid, baseSnap) + Math.max(0, body[map.id] - ctx.base(map.id, baseSnap)) * f));
        }
        liveFrame = ctx.frame();
      }
    }
  }
  const moving = Math.abs(vel.yaw) + Math.abs(vel.pitch) * 2 + Math.abs(vel.dolly) * 60 + Math.abs(vel.slide) * 60 + Math.abs(vel.crane) * 60 > 0.05;
  // camera beats (held shape buttons in camera mode) and the shot ladder (tap R3 tighter, L3 wider)
  if (mode === 'camera') {
    for (const [kind] of BEATS) {
      const btn = pad.beats?.[kind]; if (!btn || btn === 'off' || BTN[btn] == null) continue;
      if (down(BTN[btn])) { live = live || ctx.camNow(); glide = null; const cut = director.beatDown(kind, live, (sz, from) => CP.shotFor?.(sz, from)); if (cut) cutCam(cut); liveFrame = ctx.frame(); }
      if (up(BTN[btn])) { const back = live && director.beatUp(kind, live); if (back) cutCam(back); }
    }
    for (const [btn, dir] of [['R3', 1], ['L3', -1]]) {
      if (down(BTN[btn])) stickTap[btn] = now;
      if (up(BTN[btn]) && stickTap[btn] && now - stickTap[btn] < 260 && !b[BTN[btn === 'R3' ? 'L3' : 'R3']]) {
        live = live || ctx.camNow();
        const r = director.ladderStep(live, dir, (sz, from) => CP.shotFor?.(sz, from));
        if (r.cam) { glide = { from: { ...live }, to: Object.fromEntries(CAM.map(c => [c, r.cam[c] ?? live[c]])), t: 0, dur: 0.7 }; ctx.toast(r.name, 900); }
        stickTap[btn] = 0;
      }
    }
  }
  const directed = (mode === 'camera' && pad.camMode !== 'orbit') || (mode === 'walk' && pad.walkCam && pad.walkCam !== 'still') || pad.lockOn || pad.autoFrame || director.beat || pad.handheld > 0;
  if ((moving || glide || (directed && (ctx.playing() || rec || Math.abs(ax.lx) + Math.abs(ax.ly) + Math.abs(ax.rx) + Math.abs(ax.ry) + Math.abs(craneV) > 0 || director.beat))) && !live) live = ctx.camNow();
  if (live) {
    if (glide) {   // easing to a saved angle
      glide.t = Math.min(1, glide.t + dt / glide.dur);
      const e = glide.whip ? 1 - (1 - glide.t) ** 4 : glide.t < 0.5 ? 4 * glide.t ** 3 : 1 - (-2 * glide.t + 2) ** 3 / 2;
      for (const c of CAM) if (glide.from[c] != null && glide.to[c] != null) live[c] = c === 'yaw' ? glide.from.yaw + (((glide.to.yaw - glide.from.yaw + 180) % 360 + 360) % 360 - 180) * e : glide.from[c] + (glide.to[c] - glide.from[c]) * e;
      if (glide.t >= 1) glide = null;
    }
    live.yaw += vel.yaw * dt;
    live.pitch = Math.max(-30, Math.min(70, live.pitch + vel.pitch * dt));
    live.dist = Math.max(0.6, Math.min(9, live.dist * Math.exp(vel.dolly * dt)));
    const r = live.yaw * Math.PI / 180, s = vel.slide * dt * live.dist / 3;
    live.tx += Math.cos(r) * s; live.ty += Math.sin(r) * s;
    live.tz = Math.max(-0.5, Math.min(10, live.tz + vel.crane * dt));
    if (!glide) {
      const him = (pad.lockOn || pad.autoFrame || (mode === 'walk' && pad.walkCam !== 'still')) ? CP.bunnyEye?.() : null;
      director.tick(live, dt, { ax, crane: craneV * 0.6 * k, slow: slowL || slowR ? 0.35 : 1, k, mode }, him, pad);
    }
    liveFrame = ctx.frame();
  }
  // record: Create by default (Options, PS or a long touchpad click if chosen). The touchpad click goes to the gesture reader: back to the camera
  if (rb === 'ps' && down(BTN.ps)) toggleRecord();
  if (rb === 'create' && down(BTN.create)) toggleRecord();
  if (rb === 'options' && down(BTN.options)) toggleRecord();
  if (down(BTN.touchpad)) { touchGest.press(true); clickAt = now; }
  if (up(BTN.touchpad)) { if (rb === 'touchpad' && now - clickAt > 600) toggleRecord(); else touchGest.press(false); }
  const crane = mode === 'camera' ? craneOf(pad) : null;   // in camera mode the crane pair moves the camera, not his face
  for (const [slot] of FACE_SLOTS) { if (crane && slot[0] === crane) continue; if (down(BTN[slot])) pressFace(slot); else if (up(BTN[slot])) releaseFace(); }
  const beatBtns = mode === 'camera' ? new Set(Object.values(pad.beats || {})) : new Set();
  for (const [slot] of PRESET_SLOTS) if (down(BTN[slot]) && !beatBtns.has(slot)) runShape(slot);
  compose(dt, { walkIn, leanIn });
  // while recording: key every few frames, replacing the old keys of what the controller moved
  if (rec) {
    const f = ctx.frame();
    if (pad.recBody !== false) for (const id of Object.keys(shown)) touched.add(id);
    if (live && pad.recCam !== false) touched.add('cam');
    clearAhead(f);
    if (f - rec.lastKey >= KEY_EVERY) keyAll(f);
  }
}
const CAM_SPEEDS = [0.3, 0.5, 0.75, 1, 1.5, 2];
function cycleCamSpeed(to) {
  const sc = ctx.scene(), pad = padOf(sc), i = CAM_SPEEDS.findIndex(v => v >= (pad.camSpeed || 1) - 1e-6);
  pad.camSpeed = to ?? CAM_SPEEDS[(i + 1) % CAM_SPEEDS.length]; sc.pad = clone(pad);
  ctx.toast(`Camera speed ${pad.camSpeed}×`, 1200); menuRedraw(); listeners.forEach(f => f());
}
// torso twist: the waist takes up to TWIST_SOFT degrees, past that his whole body turns (and the feet step)
function twist(map, s, dt) {
  const base = ctx.base('torsoTwist', baseSnap), [mn, mx] = ctx.limits('torsoTwist');
  const want = s >= 0 ? base + s * (map.hi - base) : base + (-s) * (map.lo - base);
  const soft = Math.min(TWIST_SOFT, mx * 0.75), over = Math.abs(want) > soft ? want - Math.sign(want) * soft : 0;
  twistSpill = approach(twistSpill, over, dt, 0.35);
  body.torsoTwist = Math.max(mn, Math.min(mx, want - twistSpill));
  if (Math.abs(twistSpill) > 0.05) body.turn = ctx.base('turn', baseSnap) + followTurn + twistSpill;
  else if (!following(padOf(ctx.scene()))) delete body.turn;
}
// what the view shows: the driven values, then the lean / walk / motion on top, the re-plant steps, and the follow-through
function compose(dt, inp = {}) {
  const pad = padOf(ctx.scene()), walking = mode === 'walk' && inp?.walkIn;
  const needsBase = walking || inp?.leanIn || clip || Object.keys(body).length || feel.busy();
  if (!needsBase) { if (Object.keys(shown).length) { shown = {}; } feel.reset(); stepper.reset(); return; }
  const base = ctx.baseAll(baseSnap), out = { ...body };
  if (clip) {
    clip.t += dt * clip.fps;
    const i = Math.floor(clip.t);
    if (i >= clip.frames.length) { clip = null; showChip(); }
    else {
      // eased in and out over a few frames, so it starts from his pose and lands back in it
      const n = clip.frames.length, w = Math.min(1, i / 5, (n - 1 - i) / 5);
      for (const [id, v] of Object.entries(clip.frames[i])) {
        const from = out[id] ?? base[id] ?? 0;
        out[id] = typeof v === 'number' && !['expression', 'gaze', 'mouth', 'blink', 'mouthAct', 'mouthTeeth'].includes(id) ? from + (v - from) * w : v;
      }
      liveFrame = ctx.frame();
    }
  }
  if (mode === 'walk') {
    const w = walker.tick(dt, walking ? inp.walkIn : { lx: 0, ly: 0 }, (live || ctx.camNow()).yaw, { ...base, ...out }, ctx.limits, (pad.walkSpeed || 1) * (walking ? inp.walkIn.slow : 1));
    if (w.moving || walker.amp > 0.003 || 'bodyX' in shown) { Object.assign(out, w.values); liveFrame = ctx.frame(); }
  }
  if (inp?.leanIn) {
    const r = lean(ctx.rig(), { ...base, ...out }, inp.leanIn.s, inp.leanIn.q, leanState, ctx.limits);
    if (r) { Object.assign(out, r); liveFrame = ctx.frame(); }
  }
  // re-plant: when his whole body turns (following the camera or a big twist), the feet step
  if (mode !== 'walk' && 'turn' in out) {
    const st = stepper.tick(Number(out.turn), dt);
    for (const [id, d] of Object.entries(st)) { const [mn, mx] = ctx.limits(id); out[id] = Math.max(mn, Math.min(mx, Number(out[id] ?? base[id] ?? 0) + d)); }
  }
  // follow-through: small springs on the head, forearms, ears and belly
  const ft = feel.tick({ ...base, ...out }, dt, pad.feel);
  for (const [id, d] of Object.entries(ft)) { const [mn, mx] = ctx.limits(id); out[id] = Math.max(mn, Math.min(mx, Number(out[id] ?? base[id] ?? 0) + d)); }
  shown = out;
}

// ---------------------------------------------------------------- the button guide along the bottom of the Canvas panel
// What every button does right now, for the mode or the menu page you are in. Outside the 9:16 frame,
// so a take never shows it.
let legendEl = null, legendSig = '';
export function legendRows() {
  const pad = padOf(ctx.scene()), ab = angleButton(pad) === 'options' ? 'Options' : 'Create', rb = { create: 'Create', options: 'Options', ps: 'PS', touchpad: 'Hold touchpad' }[recordButton(pad)];
  if (menuOpen()) return [['D-pad / L-stick', 'move'], ['✕', 'choose'], ['△', 'pin (faces: shoulder, motions: △)'], ['□', 'delete (angles)'], ['L1 R1', 'page'], ['L2 R2', 'group'], ['○', 'close']];
  const faces = FACE_SLOTS.filter(([k]) => !(mode === 'camera' && craneOf(pad) === k[0])).map(([k]) => `${k} ${(pad.faces[k] || '—').replace(/^\d+\s*/, '')}`).join(' · ');
  const modeRows = {
    camera: [['← again', `speed ${pad.camSpeed || 1}×`], ...({ fly: [['L-stick', 'fly'], ['R-stick', 'aim']], jib: [['R-stick', 'lift / swing the jib'], ['L-stick', 'roll the base']], rail: pad.rail?.a && pad.rail?.b ? [['L-stick', 'ride the rail']] : [['Rail', 'set start and end in the menu']] }[pad.camMode] || [['L-stick', 'orbit'], ['R-stick', '↑↓ push in · ←→ slide']]),
      ...BEATS.filter(([id]) => pad.beats?.[id] && pad.beats[id] !== 'off').map(([id, name]) => [{ triangle: '△', square: '□', circle: '○', cross: '✕' }[pad.beats[id]] + ' held', name.toLowerCase()]), ['R3 / L3 tap', 'tighter / wider'], ...(craneOf(pad) ? [[`${craneOf(pad)}1 / ${craneOf(pad)}2`, 'camera straight up / down']] : []), ['L3 / R3 held', 'slow, eased']],
    arms: [['L-stick', 'left arm'], ['R-stick', 'right arm'], ['L3 / R3 held', 'slow']],
    legs: [['L-stick', 'left leg'], ['R-stick', 'right leg'], ['↓ again', 'walk mode']],
    torso: [['L-stick', '←→ twist (body turns past the waist) · ↑↓ bow'], ['R-stick', 'lean, foot planted']],
    walk: [['L-stick', 'walk (↑ away from camera)'], ...(pad.walkCam === 'chase' ? [['R-stick', 'swing the camera round him']] : pad.walkCam === 'track' ? [['R-stick', 'flip the camera side']] : []), ['L3 held', 'walk slowly'], ['↓', 'back to legs']],
  }[mode];
  const beatOn = mode === 'camera' ? new Set(Object.values(pad.beats || {})) : new Set();
  return [['D-pad', '← camera ↑ arms ↓ legs/walk → torso'], ...modeRows, ['Faces', faces], ...[['triangle', '△', clipName(pad) || 'pick a motion'], ['circle', '○', 'board: next part'], ['cross', '✕', 'board ⇄ Bunny'], ['square', '□', 'podcast on/off']].filter(([k]) => !beatOn.has(k)).map(([, g, t]) => [g, t]),
    ['Touchpad', 'eyes · click: to camera'], [ab, `next angle · hold: menu`], [rb, rec ? 'stop' : 'record'], ...(rec ? [['Menu › Record', rec.paused ? 'resume' : 'pause']] : []), ['L3+R3', 'reset pose']];
}
const clipName = pad => ctx.motions().find(r => r.id === pad.quickMotion)?.name;
function drawLegend() {
  const host = ctx?.legendHost?.(); if (!host) return;
  const pad = padOf(ctx.scene()), on = !!padConnected() && pad.guide !== false && (!rec || menuOpen());   // out of the way while a take records
  const rows = on ? legendRows() : [];
  const sig = JSON.stringify([on, rows, mode]);
  if (sig === legendSig && legendEl?.isConnected) return;
  legendSig = sig;
  if (!legendEl) { legendEl = document.createElement('div'); legendEl.className = 'pad-legend'; legendEl.setAttribute('role', 'note'); legendEl.setAttribute('aria-label', 'What each controller button does now'); }
  if (legendEl.parentElement !== host) host.append(legendEl);
  legendEl.style.display = on ? '' : 'none';
  legendEl.replaceChildren(...rows.map(([k, v]) => { const s = document.createElement('span'); const b = document.createElement('b'); b.textContent = k; s.append(b, ' ' + v); return s; }));
}


// ---------------------------------------------------------------- the panel: everything in rows, every slot a picture
// Animate › DualSense live… and older callers: open the Pad workspace
export function padDialog() { return ctx.openPadTab?.(); }
// the Pad workspace: a picture of the controller; click a button and its settings show beside it (no pop-ups)
export function padPanel() {
  const { h } = ctx, sc = ctx.scene(), pad = padOf(sc), faces = ctx.faces();
  let tabMode = mode === 'camera' ? 'arms' : mode;
  const save = () => { sc.pad = clone(pad); ctx.refresh(); };
  const status = h('span', { class: 'pad-status' });
  const tick = () => { const g = padConnected(); status.title = g ? g.id : ''; status.textContent = g ? (/09cc|05c4|0ba0|dualshock/i.test(g.id) ? '● PS4 controller connected' : '● PS5 controller connected') : 'Not connected: plug in the PS4/PS5 controller (or pair it) and press any button.'; status.classList.toggle('on', !!g); };
  const timer = setInterval(tick, 1000);
  // where recordings go: one folder for every scene, picked once and remembered (an app setting)
  const faceImg = n => (n && faceIndex(n) >= 0 ? h('img', { src: ctx.faceThumb(faceIndex(n)), alt: '' }) : null);
  const check = (label, on, set, title) => h('label', { class: 'pad-check', title: title || '' }, h('input', { type: 'checkbox', checked: !!on, onchange: e => { set(e.target.checked); save(); draw(); } }), label);
  const rng = (label, key, min, max, step, title, unit) => {
    const out = h('output', {}, pad[key] + unit);
    return h('label', { class: 'pad-range', title }, label,
      h('input', { type: 'range', min, max, step, value: pad[key], 'aria-label': label, oninput: e => { pad[key] = Number(e.target.value); out.textContent = pad[key] + unit; save(); } }), out);
  };
  // the recordings folder: one for every scene, picked once and remembered (an app setting)
  const folder = h('code', { class: 'pad-folder', title: 'Where recordings are saved' }, '…');
  const showFolder = f => { folder.textContent = f || `DeepInDoodles\\${sc.name || 'Scene'}\\work\\takes`; };
  ctx.api('record-folder', {}).then(r => showFolder(r.folder)).catch(() => showFolder(null));
  const steamNote = h('p', { class: 'hint' }, 'PS is left free because Steam and the Xbox Game Bar grab it on Windows.');
  ctx.api('steam-running', {}).then(r => { if (r.running) { if (recordButton(padOf(ctx.scene())) === 'ps') { steamNote.textContent = 'Steam is running, so the PS button may open it too. Record with Options instead, or close Steam.'; steamNote.classList.add('warn'); } } }).catch(() => {});
  // a strip of face pictures, inline (no pop-up): click to set
  const faceStrip = (cur, set, allowNone) => h('div', { class: 'pad-grid', role: 'listbox', 'aria-label': 'Faces' },
    ...(allowNone ? [h('button', { role: 'option', 'aria-pressed': String(!cur), title: 'No face on this button', onclick: () => set(null) }, h('span', { class: 'pad-none' }, '—'), h('span', {}, 'None'))] : []),
    ...faces.map((n, i) => h('button', { role: 'option', 'aria-pressed': String(n === cur), title: n, onclick: () => set(n) }, h('img', { src: ctx.faceThumb(i), alt: '' }), h('span', {}, n))));
  // one row per stick direction for a body mode: what it moves and how far (clamped to the rig)
  const axisRow = (m, a, label) => {
    const map = pad.body[m][a], x = a.endsWith('x');
    if (map.id === 'lean') return h('div', { class: 'pad-axis' }, h('b', {}, label), h('span', {}, 'Lean that way: the foot on that side stays planted, the other trails, the opposite arm balances'),
      h('button', { class: 'pad-mini', title: 'Drive something else with this direction', onclick: () => { map.id = x ? 'bodyTilt' : 'torsoBow'; map.lo = x ? -10 : -15; map.hi = x ? 10 : 22; save(); draw(); } }, 'Change'));
    const [mn, mx] = map.id ? ctx.limits(map.id) : [-180, 180];
    const num = (key, dir) => h('input', { type: 'number', step: 1, min: mn, max: mx, value: map[key], 'aria-label': `${label}: pushed ${dir}`, title: `Value when pushed ${dir} (the rig allows ${mn} to ${mx})`,
      onchange: e => { map[key] = Math.max(mn, Math.min(mx, Number(e.target.value) || 0)); e.target.value = map[key]; save(); } });
    return h('div', { class: 'pad-axis' }, h('b', {}, label),
      h('select', { 'aria-label': label + ' moves', onchange: e => { map.id = e.target.value || null; if (map.id) { const [a0, b0] = ctx.limits(map.id); map.lo = Math.max(a0, Math.min(b0, map.lo)); map.hi = Math.max(a0, Math.min(b0, map.hi)); } save(); draw(); } },
        h('option', { value: '' }, 'Nothing'), ...BODY_CONTROLS.map(id => h('option', { value: id, selected: id === map.id }, partLabel(id)))),
      h('span', { class: 'pad-dir' }, x ? '←' : '↓'), num('lo', x ? 'left' : 'down'), h('span', { class: 'pad-dir' }, x ? '→' : '↑'), num('hi', x ? 'right' : 'up'),
      h('span', { class: 'hint' }, map.id ? `rig ${mn}…${mx}°` : ''),
      h('button', { class: 'pad-mini', title: 'Swap the two directions', 'aria-label': 'Swap ' + label, onclick: () => { [map.lo, map.hi] = [map.hi, map.lo]; save(); draw(); } }, '⇄'));
  };
  const modeChips = () => h('div', { class: 'chips', role: 'tablist', 'aria-label': 'Body mode' }, ...MODES.filter(m => m[0] !== 'camera').map(([m, n, , arrow]) =>
    h('button', { role: 'tab', 'aria-pressed': String(tabMode === m), 'aria-selected': String(tabMode === m), onclick: () => { tabMode = m; draw(); } }, `${arrow} ${n}`)));
  // what each button does, and its settings when clicked
  const KEYS = {
    L2: ['L2', 'Face while held'], L1: ['L1', 'Face while held'], R2: ['R2', 'Face while held'], R1: ['R1', 'Face while held'],
    dpad: ['D-pad', 'Mode: ← camera · ↑ arms · ↓ legs · → torso'], lstick: ['Left stick', 'Orbit · left limb'], rstick: ['Right stick', 'Push in, slide · right limb'],
    triangle: ['△', SHAPES.triangle[2]], circle: ['○', SHAPES.circle[2]], cross: ['✕', SHAPES.cross[2]], square: ['□', SHAPES.square[2]],
    touchpad: ['Touchpad', 'Finger moves his eyes; near the edges his head turns too · click: back to the camera'], ps: ['PS', 'Not used (Steam grabs it)'], mic: ['Mic', 'Your voice, recorded with every take'],
    create: ['Create', ''], options: ['Options', ''], feel: ['Follow-through', 'Small natural movements that trail his moves'],
  };
  const ab = angleButton(pad);
  KEYS[ab][1] = 'Tap: next camera angle · hold: the Pad menu';
  if (recordButton(pad) === 'create' || recordButton(pad) === 'options') KEYS[recordButton(pad)][1] = 'Record / stop';
  else KEYS[ab === 'options' ? 'create' : 'options'][1] = 'Not used';
  const sub = k => {
    if (FACE_SLOTS.some(f => f[0] === k)) return pad.faces[k] || 'No face';
    if (k === 'triangle') return motions.find(r => r.id === pad.quickMotion)?.name || 'Pick a motion';
    if (PRESET_SLOTS.some(f => f[0] === k)) return SHAPES[k][1];
    if (k === 'ps') return recordButton(pad) === 'ps' ? '● Record' : 'Not used';
    if (k === 'options' || k === 'create') return recordButton(pad) === k ? '● Record' : ab === k ? `Angles (${pad.angles.length}) · hold: menu` : 'Not used';
    if (k === 'dpad') return MODES.find(x => x[0] === mode)[1] + ' now';
    if (k === 'touchpad') return pad.touchGaze !== false ? 'Gaze' : 'Click: centre';
    return KEYS[k][1];
  };
  const motions = ctx.motions();
  const inspector = () => {
    const k = inspect, [name, what] = KEYS[k];
    const head = h('div', { class: 'pad-insp-head' }, h('b', {}, name), h('span', { class: 'hint' }, what));
    if (FACE_SLOTS.some(f => f[0] === k)) {
      const calm = inspectCalm;
      return [head, h('div', { class: 'chips' },
        h('button', { 'aria-pressed': String(!calm), onclick: () => { inspectCalm = false; draw(); } }, `While ${name} is held`),
        h('button', { 'aria-pressed': String(calm), title: 'The face he goes back to when you let go of a shoulder button while recording', onclick: () => { inspectCalm = true; draw(); } }, 'When you let go')),
        calm ? faceStrip(pad.calm, n => { pad.calm = n || DEFAULT_PAD.calm; save(); draw(); }, false)
          : faceStrip(pad.faces[k], n => { pad.faces[k] = n; save(); draw(); }, true)];
    }
    if (k === 'triangle') {
      const picker = ctx.motionPicker(motions, { page: 60, value: pad.quickMotion, onPick: r => { pad.quickMotion = r.id; save(); draw(); }, onUse: r => playMotion(r.id) });
      return [head, h('div', { class: 'pad-row' }, h('span', { class: 'hint' }, 'Click a motion to put it on △; double-click plays it now. Press △ to play it (a live preview; keyed only while recording). Every motion is also in the Pad menu, Motions page, where ✕ plays one and △ pins it.'),
        pad.quickMotion ? h('button', { class: 'pad-mini', onclick: () => playMotion(pad.quickMotion) }, '▶ Play') : null), h('div', { class: 'pad-motions' }, picker.el)];
    }
    if (k === 'circle' || k === 'cross') return [head, h('p', { class: 'hint' }, 'Whiteboard mode only (Stage › Set, or the Pad menu, Stage page). ○ draws the next part on the board. ✕ cuts to the board; press ✕ again to cut back to Bunny. While recording, the cuts land in the take.')];
    if (k === 'square') return [head, h('p', { class: 'hint' }, '□ seats him in the podcast room (webcam podcast mode), and stands him back up on the next press. It switches between takes, not during one. Walk mode needs him standing.')];
    if (k === 'feel') return [head, h('div', { class: 'pad-grid wide' }, ...FEEL_PARTS.map(([f, n]) => h('button', { 'aria-pressed': String(pad.feel[f] !== false), onclick: () => { pad.feel[f] = pad.feel[f] === false; save(); draw(); } }, h('b', {}, pad.feel[f] !== false ? 'On' : 'Off'), h('span', {}, n)))),
      h('div', { class: 'pad-row' }, h('label', { class: 'pad-range', title: 'How much of each follow-through' }, 'Amount', h('input', { type: 'range', min: 0, max: 150, step: 5, value: pad.feel.amount ?? 60, 'aria-label': 'Follow-through amount', oninput: e => { pad.feel.amount = Number(e.target.value); e.target.nextSibling.textContent = pad.feel.amount + '%'; save(); } }), h('output', {}, (pad.feel.amount ?? 60) + '%'))),
      h('p', { class: 'hint' }, 'Soft springs: they lag behind fast moves and settle with one gentle overshoot, never a shake. They only run while the controller moves him, and they are keyed with the take.')];
    if (k === 'dpad') return [h('div', { class: 'pad-insp-head', title: 'Centred sticks leave his own animation and your webcam take alone. Pushed, they move him toward these values, never past what the rig allows. ← gives the sticks back to the camera.' }, h('b', {}, name), modeChips(), check('Elbows and knees bend', pad.follow, v => { pad.follow = v; })),
      ...(tabMode === 'walk' ? [h('div', { class: 'pad-row' }, check('His eyes stay on the camera while he walks', pad.walkLook !== false, v => { pad.walkLook = v; }),
        rng('Walk speed', 'walkSpeed', 0.4, 2, 0.1, 'How fast he walks with the stick fully pushed', '×')),
        h('p', { class: 'hint' }, 'D-pad ↓ twice: walk mode. Left stick walks him like a game character: up = away from the camera, left/right = across the screen. He turns to where he walks, his feet follow the ground he covers, arms swing against the legs. Pressing the left stick in walks slowly. Faces (L1 L2 R1 R2) work while walking.')]
        : AXES.map(([a, l]) => axisRow(tabMode, a, l))),
    ];
    if (k === 'lstick' || k === 'rstick') {
      const L = k === 'lstick';
      return [head, h('div', { class: 'pad-row' }, modeChips(), rng('Camera speed', 'camSpeed', 0.3, 2, 0.1, 'How fast the camera orbits and pushes in', '×')),
        h('div', { class: 'pad-row' }, h('b', {}, 'Camera up / down (crane)'), h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Crane buttons' }, ...[['R', 'R1 up · R2 down'], ['L', 'L1 up · L2 down'], ['off', 'Off']].map(([v, n]) =>
          h('button', { role: 'radio', 'aria-checked': String((pad.crane || 'R') === v), 'aria-pressed': String((pad.crane || 'R') === v), title: v === 'off' ? 'Shoulders always pull faces' : 'In camera mode these two move the camera straight up and down; in the body modes and walk they still pull faces', onclick: () => { pad.crane = v; save(); draw(); } }, n)))),
        ...(tabMode === 'walk' ? [] : AXES.filter(([a]) => a[0] === (L ? 'l' : 'r')).map(([a, l]) => axisRow(tabMode, a, l))),
        h('div', { class: 'pad-row' }, rng('Swift (stick alone)', 'swift', 0.02, 0.3, 0.01, 'Seconds to catch up with the stick when it is not pressed in', ' s'),
          rng('Slow (stick pressed in)', 'slow', 0.2, 1.5, 0.05, 'Seconds to catch up with the stick while it is pressed in', ' s')),
        h('p', { class: 'hint' }, L ? 'Camera mode: orbit around him. Body modes: the left arm or leg, or the torso.' : 'Camera mode: up/down pushes in, left/right slides. Body modes: the right arm or leg.')];
    }
    if (k === 'touchpad') return [head,
      h('div', { class: 'pad-row' }, check('A finger aims his gaze', pad.touchGaze !== false, v => { pad.touchGaze = v; }),
        rng('Head turns at the edges', 'headGaze', 0, 20, 1, 'The middle of the pad moves only his eyes. Near the edges his head turns too, up to this many degrees (0 = eyes only)', '°'),
        h('span', { class: 'hint' }, hid ? '● Finger tracking on' : 'Finger tracking switches on by itself at your next click in the app')),
      h('p', { class: 'hint' }, 'Move a finger to where he should look: his eyes move first, and his head only turns when your finger nears the edge. The gaze holds when you lift it. Click to bring his eyes back to the camera. Not recording, it only previews.')];
    if (k === 'mic') {
      const m = ctx.mic?.(), sel = h('select', { 'aria-label': 'Microphone', onchange: e => { m.markChosen(); m.useInput(e.target.value).then(draw, err => ctx.toast(err.message, 5000)); } }, h('option', {}, m?.label() || 'Microphone'));
      m?.inputs().then(list => { if (list.length) sel.replaceChildren(...list.map(d => h('option', { value: d.id, selected: d.id === m.deviceId() }, d.label))); }).catch(() => {});
      const gainOut = h('output', {}, (m?.gainDb() ?? 0) + ' dB');
      return [head,
        h('div', { class: 'pad-row' }, check('Record my mic with the take', pad.mic !== false, v => { pad.mic = v; if (v) warmMic(); })),
        h('div', { class: 'pad-row' }, sel, h('span', { class: 'pad-meter big', title: 'Input level' }, h('i')), h('output', { class: 'pad-db' }, '')),
        h('div', { class: 'pad-row' }, h('label', { class: 'pad-range', title: 'Digital gain after the mic. Set the Profile\'s own gain knob first so loud lines peak around -6 dBFS.' }, 'Gain',
          h('input', { type: 'range', min: -12, max: 24, step: 1, value: m?.gainDb() ?? 0, 'aria-label': 'Mic gain', oninput: e => { m?.setGain(+e.target.value); gainOut.textContent = e.target.value + ' dB'; } }), gainOut),
          h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Voice sound' }, ...[['profile', 'Sennheiser Profile voice', 'Rumble cut at 80 Hz, light hiss reduction, gentle de-ess and compression, peaks held under -1 dB'], ['raw', 'Raw', 'Exactly what the mic heard']].map(([v, n, t]) =>
            h('button', { role: 'radio', 'aria-checked': String((pad.micFx || 'profile') === v), 'aria-pressed': String((pad.micFx || 'profile') === v), title: t, onclick: () => { pad.micFx = v; save(); draw(); } }, n)))),
        h('p', { class: 'hint' }, 'Recorded lossless (48 kHz, 24-bit) the moment you press record, kept as a voice layer on the timeline. The MP4 gets 320 kbps sound with the voice setting above, and a 24-bit WAV saves beside it for Premiere.')];
    }
    const recBtnRow = () => h('div', { class: 'pad-row' }, h('b', {}, 'Record with'),
      h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Record button' }, ...[['create', 'Create', 'Press Create to start, again to stop (Options then cycles your camera angles)'], ['options', 'Options', 'Press Options to start, again to stop (Create then cycles your camera angles)'], ['ps', 'PS', 'Steam and the Xbox Game Bar can grab PS on Windows'], ['touchpad', 'Hold touchpad', 'Hold the touchpad click for a second']].map(([v, n, t]) =>
        h('button', { role: 'radio', 'aria-checked': String(recordButton(pad) === v), 'aria-pressed': String(recordButton(pad) === v), title: t, onclick: () => { pad.recordBtn = v; save(); draw(); } }, n))),
      check('Save a video when I stop', pad.saveVideo !== false, v => { pad.saveVideo = v; }));
    const recPanel = () => [head, recBtnRow(),
      h('div', { class: 'pad-row' }, h('span', { class: 'hint' }, 'Saves to'), folder,
        h('button', { class: 'pad-mini', onclick: async () => { try { const r = await ctx.api('pick-record-folder', {}); showFolder(r.folder); } catch (e) { ctx.toast(e.message, 5000); } } }, 'Change…'),
        h('button', { class: 'pad-mini', title: 'Back to the scene\'s own takes folder', onclick: async () => { const r = await ctx.api('pick-record-folder', { clear: true }); showFolder(r.folder); } }, 'Default')),
      h('p', { class: 'hint' }, `Press ${{ create: 'Create', options: 'Options', ps: 'PS', touchpad: 'and hold the touchpad click' }[recordButton(pad)]} (or ● Rec in the Canvas header), perform, press it again: the MP4 with your voice saves itself as Scene_take_001, 002… Your moves also stay on the timeline as keys.`), steamNote];
    if (k === 'ps' || k === recordButton(pad)) return recPanel();
    if (k === 'options' || k === 'create') return [head,
      h('div', { class: 'pad-grid big', role: 'listbox', 'aria-label': 'Saved camera angles' },
        h('button', { title: 'Save where the camera is now', onclick: () => { saveAngle(); draw(); } }, h('span', { class: 'pad-none' }, '＋'), h('span', {}, 'Save this view')),
        ...pad.angles.map((a, i) => h('button', { title: `Angle ${i + 1}: click to go there`, 'aria-pressed': String(i === angleIx), onclick: () => { goAngle(i); draw(); } },
          a.pic ? h('img', { src: a.pic, alt: '' }) : h('span', { class: 'pad-none' }, String(i + 1)), h('span', {}, `Angle ${i + 1}`),
          h('span', { class: 'pad-del', role: 'button', title: 'Delete this angle', onclick: e => { e.stopPropagation(); deleteAngle(i); draw(); } }, '✕')))),
      h('div', { class: 'pad-row' }, h('b', {}, 'Going to the next angle'), h('div', { class: 'chips', role: 'radiogroup' }, ...[['ease', 'Eased move'], ['cut', 'Cut']].map(([v, n]) =>
        h('button', { role: 'radio', 'aria-checked': String((pad.angleMove || 'ease') === v), 'aria-pressed': String((pad.angleMove || 'ease') === v), onclick: () => { pad.angleMove = v; save(); draw(); } }, n)))),
      h('p', { class: 'hint' }, `Tap ${ab === 'options' ? 'Options' : 'Create'} to go through these angles in order (while recording too). Hold it for the Pad menu, which works with the controller alone: D-pad or left stick moves, ✕ picks, ○ closes, L1 / R1 change page. Angles are saved with this scene.`), recBtnRow()];
    return [head];
  };
  const small = new Set(['triangle', 'circle', 'cross', 'square', 'create', 'options', 'L1', 'L2', 'R1', 'R2']);
  const pb = (k, cls) => h('button', { class: 'pad-b ' + cls, 'data-key': k, 'aria-pressed': String(inspect === k), title: `${KEYS[k][0]}: ${sub(k)}`, 'aria-label': `${KEYS[k][0]}: ${sub(k)}`, onclick: () => { inspect = k; inspectCalm = false; draw(); } },
    FACE_SLOTS.some(f => f[0] === k) && faceImg(pad.faces[k]) ? faceImg(pad.faces[k]) : null, h('b', {}, KEYS[k][0]),
    small.has(k) ? (PRESET_SLOTS.some(f => f[0] === k) ? h('span', { class: 'pad-tiny' }, { triangle: 'Motion', circle: 'Part', cross: 'Board', square: 'Podcast' }[k]) : null) : h('span', {}, sub(k)));
  // a plain outline of the DualSense behind the buttons (drawn, not a photo: one ink line, brand colours)
  const outline = () => { const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('class', 'pad-outline'); svg.setAttribute('aria-hidden', 'true');
    for (const d of ['M14 20 Q16 9 30 9 L70 9 Q84 9 86 20 L97 72 Q100 97 85 98 Q75 99 68 84 L32 84 Q25 99 15 98 Q0 97 3 72 Z',   // body and grips
      'M8 13 Q9 3 20 3 L27 3 Q30 3 30 7', 'M92 13 Q91 3 80 3 L73 3 Q70 3 70 7']) {   // shoulder bumps
      const pth = document.createElementNS(ns, 'path'); pth.setAttribute('d', d); pth.setAttribute('vector-effect', 'non-scaling-stroke'); svg.append(pth); }
    return svg; };
  const controller = () => h('div', { class: 'pad-ctl', role: 'group', 'aria-label': 'Controller: click a button to set it up' }, outline(),
    pb('L2', 'l2'), pb('L1', 'l1'), pb('R2', 'r2'), pb('R1', 'r1'),
    pb('create', 'create'), pb('touchpad', 'touch'), pb('options', 'options'),
    pb('dpad', 'dpad'), pb('triangle', 'tri'), pb('circle', 'cir'), pb('cross', 'crs'), pb('square', 'sqr'),
    pb('lstick', 'ls'), pb('ps', 'ps'), pb('rstick', 'rs'));
  const rows = () => [
    h('div', { class: 'pad-bar' }, status,
      h('span', { class: 'pad-bar-item' }, h('b', {}, 'Eyes'), h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Eyes' }, ...[['webcam', 'Webcam tracks them'], ['center', 'Centred']].map(([v, n]) =>
        h('button', { role: 'radio', 'aria-checked': String((pad.gazeMode || 'webcam') === v), 'aria-pressed': String((pad.gazeMode || 'webcam') === v), title: v === 'center' ? 'Always into the camera; the webcam\'s eye tracking is ignored (your head, mouth and body still drive him). The touchpad can still aim them.' : 'The webcam reads your eyes', onclick: () => { pad.gazeMode = v; save(); draw(); } }, n)))),
      check('Follow camera', pad.followCam, v => { pad.followCam = v; }, 'His head and eyes turn to the camera wherever it moves; past the neck\'s limit his body turns too, eased'),
      h('button', { class: 'pad-mic', 'data-key': 'mic', 'aria-pressed': String(inspect === 'mic'), title: 'Microphone: pick it, check the level, set the voice sound', onclick: () => { inspect = 'mic'; draw(); } },
        pad.mic === false ? null : h('span', { class: 'pad-meter' }, h('i')), h('span', { class: 'pad-mic-name' }, pad.mic === false ? 'Mic off' : (ctx.mic?.()?.label()?.replace(/^.*\((.*)\).*$/, '$1') || 'Mic'))),
      h('button', { class: 'pad-mini', 'aria-pressed': String(inspect === 'feel'), title: 'Follow-through: small natural movements that trail his moves', onclick: () => { inspect = 'feel'; draw(); } }, 'Follow-through'),
      h('button', { class: 'pad-mini', title: `The menu you drive with the controller alone (hold ${ab === 'options' ? 'Options' : 'Create'})`, onclick: () => openPadMenu() }, 'Pad menu'),
      h('button', { class: 'pad-mini', title: 'Put every button and range back to the defaults for this scene', onclick: () => { Object.assign(pad, clone(DEFAULT_PAD)); save(); draw(); } }, 'Reset')),
    h('div', { class: 'pad-main' }, controller(), h('div', { class: 'pad-insp' }, ...inspector())),
  ];
  // the mic gets ready as soon as the tab opens, so pressing record starts the voice at once
  const warmMic = () => { const m = ctx.mic?.(); if (!m || padOf(ctx.scene()).mic === false) return; ctx.micPrepare?.().then(() => m.prefer(/sennheiser/i)).then(changed => { if (changed || inspect === 'mic' || wrap.isConnected) draw(); }, () => {}); };
  const meter = () => { if (!wrap.isConnected && meterOn) return; meterOn = true; const p = ctx.mic?.()?.peak() || 0, db = p > 1e-4 ? 20 * Math.log10(p) : -90;
    for (const i of wrap.querySelectorAll('.pad-meter i')) { i.style.width = Math.max(0, Math.min(100, (db + 60) / 60 * 100)) + '%'; i.classList.toggle('hot', p >= 0.98); }
    const o = wrap.querySelector('.pad-db'); if (o) o.textContent = p >= 0.98 ? 'Clipping: turn the gain down' : db > -90 ? db.toFixed(0) + ' dBFS' : 'Quiet';
    requestAnimationFrame(meter); };
  let meterOn = false;
  const wrap = h('div', { class: 'pad-panel' });
  const draw = () => { const y = wrap.querySelector('.pad-insp')?.scrollTop || 0; wrap.replaceChildren(...rows()); tick(); const i = wrap.querySelector('.pad-insp'); if (i) i.scrollTop = y; };
  draw();
  if (padOf(sc).mic !== false) warmMic();
  requestAnimationFrame(meter);
  const onMode = () => { if (!wrap.isConnected) return listeners.delete(onMode); if (mode !== 'camera') tabMode = mode; if (!wrap.querySelector('input[type=number]:focus, select:focus')) draw(); };
  listeners.add(onMode);
  const stop = setInterval(() => { if (!wrap.isConnected) { clearInterval(timer); clearInterval(stop); listeners.delete(onMode); } }, 2000);
  return wrap;
}
