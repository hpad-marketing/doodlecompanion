// DualSense live mode: perform a take with a PS5 controller while the timeline plays, like driving
// a game character. The D-pad picks what the sticks drive (camera, arms, legs, torso); the
// shoulders pull faces; the shape buttons fire this scene's motion presets; the touchpad records.
// A stick moved on its own is swift; with the stick pressed in it is slow and eased, for fine moves.
// Body sticks are absolute: centred = Bunny's own animation, pushed = toward a range limit set per
// axis (and never past the rig's own limits). Everything recorded becomes ordinary keys, only over
// the recorded range and only for what the controller actually moved, so a webcam take of the rest of
// the body keeps working and any move can be fixed by hand. The mapping lives per scene (scene.pad).
//
// ctx: { h, toast, scene(), project(), faces(), faceThumb(i), label(id), frame(), playing(), togglePlay(),
//        camNow(home), snapshot(), base(id, snap), limits(id), key(id, f, v, ease), dropKeys(ids, from, to), pushUndo(label),
//        refresh(), motions(), motionPicker(rows, opts), picture(row), useMotion(id), hud(show), chipHost() }

// Standard Gamepad mapping (Chrome/Electron, DualSense over USB or Bluetooth). Options (9) starts and stops recording by default (scene.pad.recordBtn: 'options' | 'ps' | 'touchpad'); PS is free by default because Steam grabs it.
import { gestures, connectTouch } from './pad-touch.js';

export const BTN = { cross: 0, circle: 1, square: 2, triangle: 3, L1: 4, R1: 5, L2: 6, R2: 7, create: 8, options: 9, L3: 10, R3: 11, up: 12, down: 13, left: 14, right: 15, ps: 16, touchpad: 17 };
export const MODES = [['camera', 'Camera', 'left', '←'], ['arms', 'Arms', 'up', '↑'], ['legs', 'Legs', 'down', '↓'], ['torso', 'Torso', 'right', '→']];
export const FACE_SLOTS = [['R1', 'R1'], ['R2', 'R2'], ['L1', 'L1'], ['L2', 'L2']];
export const PRESET_SLOTS = [['triangle', '△'], ['circle', '○'], ['cross', '✕'], ['square', '□']];
export const AXES = [['lx', 'Left stick ← →'], ['ly', 'Left stick ↑ ↓'], ['rx', 'Right stick ← →'], ['ry', 'Right stick ↑ ↓']];
// what each body axis drives, and how far: lo = stick fully left/down, hi = fully right/up;
// centred = his own animation. Elbows and knees follow on their own when "follow" is on.
export const BODY_DEFAULT = {
  arms: { lx: { id: 'armL', lo: 120, hi: -10 }, ly: { id: 'armLForward', lo: -45, hi: 95 }, rx: { id: 'armR', lo: -10, hi: 120 }, ry: { id: 'armRForward', lo: -45, hi: 95 } },
  legs: { lx: { id: 'legLOut', lo: 30, hi: -5 }, ly: { id: 'legL', lo: -35, hi: 60 }, rx: { id: 'legROut', lo: -5, hi: 30 }, ry: { id: 'legR', lo: -35, hi: 60 } },
  torso: { lx: { id: 'torsoTwist', lo: -30, hi: 30 }, ly: { id: 'torsoBow', lo: -15, hi: 22 }, rx: { id: 'bodyTilt', lo: -10, hi: 10 }, ry: { id: 'breath', lo: 0, hi: 60 } },
};
export const BODY_CONTROLS = ['armL', 'armLForward', 'elbowL', 'wristL', 'armR', 'armRForward', 'elbowR', 'wristR', 'legL', 'legLOut', 'kneeL', 'footL', 'legR', 'legROut', 'kneeR', 'footR', 'torsoTwist', 'torsoBow', 'bodyTilt', 'turn', 'breath', 'rot', 'earLFold', 'earRFold', 'earLForward', 'earRForward'];
const FOLLOW = { armLForward: ['elbowL', 0.45], armRForward: ['elbowR', 0.45], legL: ['kneeL', 0.7], legR: ['kneeR', 0.7] };
export const DEFAULT_PAD = {
  calm: '01 Happy',
  faces: { R1: '03 Laughing', R2: '06 Sad', L1: '04 Angry', L2: '09 Shock' },
  presets: { triangle: null, circle: null, cross: null, square: null },
  actions: { triangle: 'motion', circle: 'motion', cross: 'eyes', square: 'resetPose' },   // what each shape button does
  body: BODY_DEFAULT, follow: true,
  camSpeed: 1, swift: 0.08, slow: 0.6,
  saveVideo: true,
  touchGaze: true, headGaze: 8,
  gazeMode: 'webcam',   // 'webcam': the webcam tracks his eyes; 'center': his eyes stay on the camera (the touchpad can still aim them)
  followCam: false,     // head and eyes follow the camera wherever it goes   // touchpad: a finger aims the gaze, the head turns up to this many degrees with it
  recordBtn: 'options',   // which button starts and stops recording: 'options' (default; Steam grabs PS on Windows), 'ps', or 'touchpad' (hold the click a second)
  mic: true,        // record the live mic with the take (lossless 48 kHz/24-bit WAV, kept as a voice layer and muxed into the MP4)
  micFx: 'profile', // voice chain for the MP4 and its WAV: 'profile' (tuned for the Sennheiser Profile) or 'raw'
};
const CAM = ['yaw', 'pitch', 'dist', 'tx', 'ty', 'tz'];
const DEAD = 0.12, KEY_EVERY = 3;
const clone = o => JSON.parse(JSON.stringify(o));

let baseSnap = null, ctx = null, mode = 'camera', live = null, body = {}, touched = new Set(), rec = null, last = 0, prevButtons = [];
let vel = { yaw: 0, pitch: 0, dolly: 0, slide: 0 }, stick = { lx: 0, ly: 0, rx: 0, ry: 0 }, bookmarks = [], bmIndex = -1, glide = null, liveFrame = -1, chip = null, recBtn = null;
const listeners = new Set();
export function initPad(c) {
  ctx = c;
  if (!navigator.hid) return;
  navigator.hid.getDevices().then(d => { if (d.some(x => x.vendorId === 0x054c)) connectTouchpad(); }).catch(() => {});
  // the finger position needs one user click to open the controller (a browser rule); the app's main
  // process picks the DualSense by itself, so any click or key with the controller plugged in is enough
  const kick = () => { if (hid) return off(); if (padConnected()) connectTouchpad().then(r => { if (r) { off(); listeners.forEach(f => f()); } }); };
  const off = () => { removeEventListener('pointerdown', kick, true); removeEventListener('keydown', kick, true); };
  addEventListener('pointerdown', kick, true); addEventListener('keydown', kick, true);
}
export function toggleRecord() { if (saving) return ctx.toast('Still saving the last recording…', 2500); rec ? stopRecording() : startRecording(); }
let saving = false, lastSecs = -1, inspect = 'ps', inspectCalm = false;
// ---------------------------------------------------------------- touchpad: gaze. A finger aims his eyes (and a little of his head) at that
// part of the screen and the gaze holds when it lifts; a click brings him back to looking into the camera.
const GAZE_GRID = [5, 3, 6, 1, 0, 2, 7, 4, 8];   // screen grid order: up-left, up, up-right / left, centre, right / down-left, down, down-right
let headAim = { yaw: 0, nod: 0 }, headOff = { yaw: 0, nod: 0 }, gazeCell = -1, clickAt = 0, createAt = 0, createSaved = false, hid = null, touchAim = null;
function aimGaze(x, y) {
  const pad = padOf(ctx.scene());
  if (pad.touchGaze === false) return;
  const col = x < 1 / 3 ? 0 : x < 2 / 3 ? 1 : 2, row = y < 1 / 3 ? 0 : y < 2 / 3 ? 1 : 2, cell = row * 3 + col;
  const amt = pad.headGaze ?? 8;
  headAim = { yaw: +((x - 0.5) * 2 * amt).toFixed(2), nod: +((y - 0.5) * 2 * amt * 0.6).toFixed(2) };
  touchAim = GAZE_GRID[cell];
  if (cell !== gazeCell) { gazeCell = cell; ctx.key('gaze', ctx.frame(), GAZE_GRID[cell], 'hold'); ctx.refresh(); }
}
function lookAtCamera() {
  headAim = { yaw: 0, nod: 0 }; touchAim = null;
  gazeCell = 4; ctx.key('gaze', ctx.frame(), 0, 'hold'); ctx.refresh();
}
// what the webcam performance should use instead of its own eye and head tracking (null = its own)
export function gazeOverride() {
  if (!ctx) return null;
  const pad = padOf(ctx.scene());
  if (touchAim != null) return touchAim;
  // with the controller in hand the touchpad owns his eyes: the webcam's eye tracking pauses (head, mouth, body carry on)
  if (padConnected() && pad.touchGaze !== false) return 0;
  return pad.gazeMode === 'center' || pad.followCam ? 0 : null;
}
// the same two switches from the webcam Performance panel: no argument reads, a boolean sets
export function gazeLock(on) { const sc = ctx.scene(), pad = padOf(sc); if (on === undefined) return pad.gazeMode === 'center'; pad.gazeMode = on ? 'center' : 'webcam'; sc.pad = clone(pad); ctx.refresh(); return on; }
export function followCam(on) { const sc = ctx.scene(), pad = padOf(sc); if (on === undefined) return !!pad.followCam; pad.followCam = !!on; sc.pad = clone(pad); ctx.refresh(); return on; }
export function headOverride() {
  return ctx && padOf(ctx.scene()).followCam && 'headYaw' in body ? { headYaw: body.headYaw, headNod: body.headNod } : null;
}
// every frame: the touchpad's head offset, and Follow camera (head and eyes on the live camera, neck
// first; past the neck's limit the body turns, eased, like Look at camera's re-plant)
let followTurn = 0, followWas = false;
function liveHead(dt) {
  const pad = padOf(ctx.scene()), follow = !!pad.followCam;
  headOff = { yaw: approach(headOff.yaw, headAim.yaw, dt, 0.15), nod: approach(headOff.nod, headAim.nod, dt, 0.15) };
  const clampTo = (id, v) => { const [mn, mx] = ctx.limits(id); return Math.max(mn, Math.min(mx, v)); };
  if (follow) {
    const f = ctx.frame(), L = ctx.liveLook(live || ctx.camNow(), f);
    let need = L.rel - followTurn;
    if (Math.abs(need) > L.yawMax) followTurn = approach(followTurn, L.rel - Math.sign(need) * L.yawMax * 0.5, dt, 0.3);   // re-plant
    else if (Math.abs(L.rel) < L.yawMax * 0.5) followTurn = approach(followTurn, 0, dt, 1.2);                           // drift back home when the neck can do it alone
    need = L.rel - followTurn;
    body.headYaw = clampTo('headYaw', Math.max(-L.yawMax, Math.min(L.yawMax, need)) + headOff.yaw);
    body.headNod = clampTo('headNod', L.nod + headOff.nod);
    if (Math.abs(followTurn) > 0.05) body.turn = clampTo('turn', ctx.base('turn', baseSnap) + followTurn); else delete body.turn;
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
  try { hid = await connectTouch(feedTouch); } catch (e) { hid = null; console.warn('DualSense touchpad:', e.message); }
  return hid;
}
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function recLabel() {
  if (!recBtn) return;
  const fps = ctx.project()?.fps || 30, secs = rec ? Math.max(0, (ctx.frame() - rec.from) / fps) : 0;
  recBtn.textContent = saving ? 'Saving…' : rec?.mic === 'starting' ? 'Starting mic…' : rec ? `■ Stop · ${mmss(secs)}` : '● Rec';
  recBtn.classList.toggle('on', !!rec); recBtn.disabled = saving;
  recBtn.title = rec ? 'Stop recording: the video saves to your recordings folder' : 'Record from the playhead: perform (controller, webcam or both), press again to stop, and the video saves itself';
  recBtn.setAttribute('aria-label', rec ? 'Stop recording' : 'Start recording');
}
export const padRecording = () => !!rec;
export const padMode = () => mode;
export function setPadMode(m) { if (MODES.some(x => x[0] === m)) { mode = m; stick = { lx: 0, ly: 0, rx: 0, ry: 0 }; showChip(); listeners.forEach(f => f()); } }
export function padOf(scene) {
  const p = scene.pad || {}, d = clone(DEFAULT_PAD);
  const out = { ...d, ...p, faces: { ...d.faces, ...(p.faces || {}) }, presets: { ...d.presets, ...(p.presets || {}) }, actions: { ...d.actions, ...(p.actions || {}) }, body: d.body };
  for (const m of Object.keys(d.body)) for (const a of Object.keys(d.body[m])) out.body[m][a] = { ...d.body[m][a], ...(p.body?.[m]?.[a] || {}) };
  return out;
}
// which button records: older scenes saved psRecord (true = PS); every scene now defaults to Options
export function recordButton(pad) { return ['options', 'ps', 'touchpad'].includes(pad?.recordBtn) ? pad.recordBtn : 'options'; }
export function padConnected() {
  const pads = (navigator.getGamepads?.() || []).filter(Boolean);
  return pads.find(g => /dualsense|dualshock|wireless controller|054c/i.test(g.id)) || pads[0] || null;
}
// what the 3D view should show right now instead of the keyed values (null when the controller is idle)
export const liveCam = () => live;
export const liveBody = () => (Object.keys(body).length ? body : null);

const shape = v => { const a = Math.abs(v); return a < DEAD ? 0 : Math.sign(v) * ((a - DEAD) / (1 - DEAD)) ** 2; };
const approach = (cur, want, dt, tau) => cur + (want - cur) * (1 - Math.exp(-dt / Math.max(0.01, tau)));
const faceIndex = name => ctx.faces().findIndex(f => f.toLowerCase() === String(name || '').toLowerCase());

// 'Raise' alone doesn't say which arm, so name the limb
const partLabel = id => { const m = /^(arm|elbow|leg|knee)([LR])/.exec(id); return (m ? `${m[2] === 'L' ? 'Left' : 'Right'} ${/arm|elbow/.test(m[1]) ? 'arm' : 'leg'}: ` : '') + ctx.label(id); };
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
  chip.textContent = (rec ? '● REC · ' : '') + `Pad · ${m[1]} ${m[3]}`; chip.title = `DualSense: ${m[1]} mode (${m[3]} on the D-pad)`;
  chip.classList.toggle('rec', !!rec);
}

function startRecording() {
  if (rec) return;
  ctx.pushUndo('DualSense take');
  const f = ctx.frame();
  rec = { from: f, lastF: f, lastKey: -1e9 };
  baseSnap = ctx.snapshot();   // "centred" means the animation as it was before this take, not the keys it is writing
  touched = new Set(Object.keys(body));
  keyAll(f);
  { const pad = padOf(ctx.scene()); if (touchAim == null && (pad.gazeMode === 'center' || pad.followCam)) ctx.key('gaze', f, 0, 'hold'); }   // eyes on the camera for this take
  ctx.hud(false);
  showChip();
  const pad = padOf(ctx.scene());
  if (pad.mic === false || !ctx.micStart) { if (!ctx.playing()) ctx.togglePlay(); return; }
  // the mic starts first and the timeline plays the moment it is listening, so voice and picture line up
  const r = rec; r.mic = 'starting'; recLabel();
  Promise.resolve().then(() => ctx.micStart(f)).then(() => { if (rec !== r) { ctx.micCancel?.(); return; } r.mic = true; }, e => { r.mic = false; ctx.toast('Recording without the mic: ' + e.message, 6000); })
    .finally(() => { recLabel(); if (rec === r && !ctx.playing()) ctx.togglePlay(); });
}
function stopRecording(f = ctx.frame()) {
  if (!rec) return;
  keyAll(f);
  const r = rec; rec = null; baseSnap = null;
  if (ctx.playing()) ctx.togglePlay();
  live = null; body = {}; touched = new Set();
  ctx.hud(true);
  showChip();
  ctx.refresh();
  const pad = padOf(ctx.scene());
  saving = true; recLabel();
  // the mic stops with the picture; its WAV becomes a voice layer and the take's sound
  const micTake = r.mic ? Promise.resolve(r.mic === 'starting' ? null : ctx.micStop()).catch(e => { ctx.toast('The mic take did not save: ' + e.message, 7000); return null; }) : Promise.resolve(null);
  if (pad.saveVideo === false || f - r.from < 2) {
    micTake.finally(() => { saving = false; recLabel(); });
    return ctx.toast(`Recorded frames ${r.from}–${f} as keys${r.mic ? ', and your voice as a layer' : ''}. Export take turns them into an MP4.`, 5000);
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
// △○✕□: each runs one action, chosen in the Pad tab: a motion preset, reset the pose, or eyes back to the camera
export const SHAPE_ACTIONS = [['motion', 'Motion preset'], ['resetPose', 'Reset pose'], ['eyes', 'Eyes to camera'], ['boardPart', 'Whiteboard: next part'], ['boardCut', 'Whiteboard: cut to board'], ['boardBack', 'Whiteboard: back to presenter'], ['none', 'Nothing']];
function runShape(slot, label) {
  const pad = padOf(ctx.scene()), act = pad.actions?.[slot] || 'motion';
  if (act === 'resetPose') return resetPose();
  if (act === 'eyes') return lookAtCamera();
  if (act === 'boardPart') { try { const r = ctx.whiteboard?.({ action: 'cue', frame: ctx.frame() }); if (r?.message) ctx.toast(r.message, 2000); } catch (e) { ctx.toast(e.message, 3000); } return; }
  if (act === 'boardCut' || act === 'boardBack') {
    // a hard cut: while flying or recording the live camera jumps there (and keeps flying from it)
    try {
      const to = ctx.whiteboard?.({ action: 'angle', which: act === 'boardCut' ? 'board' : 'presenter' })?.cam;
      if (!to) return;
      if (live || rec) {
        const was = { ...(live || ctx.camNow()) }, f = ctx.frame();
        live = { ...was, ...to }; glide = null;
        if (rec) { if (f > 0) for (const k of CAM) ctx.key('cam.' + k, f - 1, +was[k].toFixed(4), 'hold'); keyAll(f); }
      }
      else ctx.whiteboard({ action: act === 'boardCut' ? 'cut_board' : 'cut_presenter', frame: ctx.frame() });
    } catch (e) { ctx.toast(e.message, 3000); }
    return;
  }
  if (act !== 'motion') return;
  const id = pad.presets[slot];
  if (!id) return ctx.toast(`${label} has no motion preset yet: pick one in the Pad tab`, 3500);
  Promise.resolve(ctx.useMotion(id)).catch(e => ctx.toast(e.message, 4000));
}
// the whole body back to rest (keyed at the playhead, and inside the take while recording); eyes to the camera too
function resetPose() {
  if (rec) clearAhead(ctx.frame());   // so the take's own clean-up never drops the reset keys
  body = {}; stick = { lx: 0, ly: 0, rx: 0, ry: 0 }; headAim = { yaw: 0, nod: 0 }; headOff = { yaw: 0, nod: 0 }; followTurn = 0;
  ctx.resetPose(ctx.frame(), !rec);
  lookAtCamera();
}
function keyAll(f) {
  if (live) { for (const k of CAM) ctx.key('cam.' + k, f, +live[k].toFixed(4), 'linear'); touched.add('cam'); }
  for (const [id, v] of Object.entries(body)) { ctx.key(id, f, +v.toFixed(2), 'linear'); touched.add(id); }
  if (rec) rec.lastKey = f;
}
function pressFace(slot) {
  const name = padOf(ctx.scene()).faces[slot];
  if (!name) return ctx.toast(`${slot} has no face yet: pick one in Animate › DualSense live…`, 3000);
  const i = faceIndex(name);
  if (i < 0) return ctx.toast(`No face called "${name}" for ${slot}`, 3000);
  if (!rec) ctx.pushUndo('Face from the controller');
  ctx.key('expression', ctx.frame(), i, 'hold');
  if (!rec) ctx.refresh();
}
function releaseFace() {
  if (!rec) return;   // stopped: the pressed face stays keyed at the playhead
  const i = faceIndex(padOf(ctx.scene()).calm);
  if (i >= 0) ctx.key('expression', ctx.frame(), i, 'hold');
}
// a body axis: centred = his own value, pushed = toward lo/hi, never past the rig's limits
function axisValue(map, s, id) {
  const base = ctx.base(id, baseSnap), [mn, mx] = ctx.limits(id);
  const v = s >= 0 ? base + s * (map.hi - base) : base + (-s) * (map.lo - base);
  return Math.max(mn, Math.min(mx, v));
}

// called every animation frame from the editor's loop
export function padTick(now) {
  if (!ctx) return;
  const g = padConnected();
  const dt = Math.min(0.1, last ? (now - last) / 1000 : 0); last = now;
  if (!recBtn || !recBtn.isConnected) showChip();
  if (rec && rec.mic !== 'starting' && (!ctx.playing() || ctx.frame() < rec.lastF)) { stopRecording(rec.lastF); return; }   // the playhead reached the end (or looped)
  if (rec) { const s = Math.floor((ctx.frame() - rec.from) / (ctx.project()?.fps || 30)); if (s !== lastSecs) { lastSecs = s; recLabel(); } }
  liveHead(dt);   // touchpad gaze and Follow camera work with the webcam alone too
  if (!g) { prevButtons = []; if (chip) chip.style.display = 'none'; return; }
  if (!chip || chip.style.display === 'none' || !chip.isConnected) showChip();
  const prev = prevButtons, b = g.buttons.map(x => x.pressed || x.value > 0.5), down = i => b[i] && !prev[i], up = i => !b[i] && prev[i];
  prevButtons = b;
  const pad = padOf(ctx.scene()), k = pad.camSpeed || 1;
  // stick pressed in = slow and eased; on its own = swift
  const slowL = b[BTN.L3], slowR = b[BTN.R3];
  const tauL = slowL ? pad.slow : pad.swift, tauR = slowR ? pad.slow : pad.swift, kL = slowL ? 0.35 : 1, kR = slowR ? 0.35 : 1;
  // the playhead moved without us (scrub, click): the keyed values take over again
  if (!rec && !ctx.playing() && (live || liveBody()) && liveFrame !== ctx.frame()) { live = null; body = {}; glide = null; }
  // D-pad: what the sticks drive
  for (const [m, , btn] of MODES) if (down(BTN[btn])) setPadMode(m);
  if (!rec && listeners.size) for (const [btn, key] of [['L1', 'L1'], ['L2', 'L2'], ['R1', 'R1'], ['R2', 'R2'], ['triangle', 'triangle'], ['circle', 'circle'], ['cross', 'cross'], ['square', 'square'], ['options', 'options'], ['create', 'create'], ['touchpad', 'touchpad'], ['L3', 'lstick'], ['R3', 'rstick'], ['up', 'dpad'], ['down', 'dpad'], ['left', 'dpad'], ['right', 'dpad']])
    if (down(BTN[btn]) && inspect !== key) { padInspect(key); break; }   // the Pad tab follows the button you press
  const ax = { lx: shape(g.axes[0] || 0), ly: -shape(g.axes[1] || 0), rx: shape(g.axes[2] || 0), ry: -shape(g.axes[3] || 0) };   // up = +
  if (mode === 'camera') {
    vel.yaw = approach(vel.yaw, ax.lx * 60 * k * kL, dt, tauL * 3);
    vel.pitch = approach(vel.pitch, ax.ly * 30 * k * kL, dt, tauL * 3);
    vel.dolly = approach(vel.dolly, -ax.ry * 0.7 * k * kR, dt, tauR * 3);
    vel.slide = approach(vel.slide, ax.rx * 0.6 * k * kR, dt, tauR * 3);
  } else {
    for (const key of Object.keys(vel)) vel[key] = approach(vel[key], 0, dt, 0.1);
    const maps = pad.body[mode] || {};
    for (const [a] of AXES) {
      const tau = a[0] === 'l' ? tauL : tauR, gain = a[0] === 'l' ? kL : kR;
      stick[a] = approach(stick[a], ax[a] * gain, dt, tau);
      const map = maps[a];
      if (!map?.id) continue;
      if (Math.abs(stick[a]) > 0.004 || map.id in body) {
        body[map.id] = axisValue(map, stick[a], map.id);
        if (pad.follow && FOLLOW[map.id]) {   // elbows and knees bend as the limb swings forward
          const [jid, f] = FOLLOW[map.id], [mn, mx] = ctx.limits(jid);
          body[jid] = Math.max(mn, Math.min(mx, ctx.base(jid, baseSnap) + Math.max(0, body[map.id] - ctx.base(map.id, baseSnap)) * f));
        }
        liveFrame = ctx.frame();
      }
    }
  }
  const moving = Math.abs(vel.yaw) + Math.abs(vel.pitch) * 2 + Math.abs(vel.dolly) * 60 + Math.abs(vel.slide) * 60 > 0.05;
  if ((moving || glide) && !live) live = ctx.camNow();
  if (live) {
    if (glide) {   // easing to a saved angle
      glide.t = Math.min(1, glide.t + dt / glide.dur);
      const e = glide.t < 0.5 ? 4 * glide.t ** 3 : 1 - (-2 * glide.t + 2) ** 3 / 2;
      for (const c of CAM) live[c] = glide.from[c] + (glide.to[c] - glide.from[c]) * e;
      if (glide.t >= 1) glide = null;
    }
    live.yaw += vel.yaw * dt;
    live.pitch = Math.max(-30, Math.min(70, live.pitch + vel.pitch * dt));
    live.dist = Math.max(0.6, Math.min(9, live.dist * Math.exp(vel.dolly * dt)));
    const r = live.yaw * Math.PI / 180, s = vel.slide * dt * live.dist / 3;
    live.tx += Math.cos(r) * s; live.ty += Math.sin(r) * s;
    liveFrame = ctx.frame();
  }
  // the record button (Options by default; PS or a long touchpad click if chosen). The touchpad click goes to the gesture reader: back to the camera
  const rb = recordButton(pad);
  if (rb === 'ps' && down(BTN.ps)) toggleRecord();
  if (rb === 'options' && down(BTN.options)) toggleRecord();
  if (down(BTN.touchpad)) { touchGest.press(true); clickAt = now; }
  if (up(BTN.touchpad)) { if (rb === 'touchpad' && now - clickAt > 600) toggleRecord(); else touchGest.press(false); }
  for (const [slot] of FACE_SLOTS) { if (down(BTN[slot])) pressFace(slot); else if (up(BTN[slot])) releaseFace(); }
  for (const [slot, label] of PRESET_SLOTS) if (down(BTN[slot])) runShape(slot, label);
  // saving an angle: Options when it isn't the record button, otherwise holding Create for half a second
  const saveAngle = () => {
    if (!bookmarks.length) bookmarks.push(ctx.camNow(true));   // angle 1 is always the home shot
    bookmarks.push({ ...(live || ctx.camNow()) }); bmIndex = bookmarks.length - 1;
    ctx.toast(`Camera angle ${bookmarks.length} saved. Tap Create to ease through the saved angles.`, 2500);
  };
  if (rb !== 'options' && down(BTN.options)) saveAngle();
  if (down(BTN.create)) { createAt = now; createSaved = false; }
  if (b[BTN.create] && !createSaved && createAt && now - createAt > 500) { createSaved = true; saveAngle(); }
  if (up(BTN.create) && !createSaved) {
    if (!bookmarks.length) bookmarks.push(ctx.camNow(true));
    bmIndex = (bmIndex + 1) % bookmarks.length; live = live || ctx.camNow();
    glide = { from: { ...live }, to: bookmarks[bmIndex], t: 0, dur: 0.8 };
  }
  // while recording: key every few frames, replacing the old keys of what the controller moved
  if (rec) {
    const f = ctx.frame();
    for (const id of Object.keys(body)) touched.add(id);
    if (live) touched.add('cam');
    clearAhead(f);
    if (f - rec.lastKey >= KEY_EVERY) keyAll(f);
  }
}

// ---------------------------------------------------------------- the panel: everything in rows, every slot a picture
// Animate › DualSense live… and older callers: open the Pad workspace
export function padDialog() { return ctx.openPadTab?.(); }
// the Pad workspace: a picture of the controller; click a button and its settings show beside it (no pop-ups)
export function padPanel() {
  const { h } = ctx, sc = ctx.scene(), pad = padOf(sc), faces = ctx.faces();
  let shown = mode === 'camera' ? 'arms' : mode;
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
  const faceStrip = (cur, set, allowNone) => h('div', { class: 'pad-strip', role: 'listbox', 'aria-label': 'Faces' },
    ...(allowNone ? [h('button', { role: 'option', 'aria-pressed': String(!cur), title: 'No face on this button', onclick: () => set(null) }, h('span', { class: 'pad-none' }, '—'), h('span', {}, 'None'))] : []),
    ...faces.map((n, i) => h('button', { role: 'option', 'aria-pressed': String(n === cur), title: n, onclick: () => set(n) }, h('img', { src: ctx.faceThumb(i), alt: '' }), h('span', {}, n))));
  // one row per stick direction for a body mode: what it moves and how far (clamped to the rig)
  const axisRow = (m, a, label) => {
    const map = pad.body[m][a], [mn, mx] = map.id ? ctx.limits(map.id) : [-180, 180], x = a.endsWith('x');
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
    h('button', { role: 'tab', 'aria-pressed': String(shown === m), 'aria-selected': String(shown === m), onclick: () => { shown = m; draw(); } }, `${arrow} ${n}`)));
  // what each button does, and its settings when clicked
  const KEYS = {
    L2: ['L2', 'Face while held'], L1: ['L1', 'Face while held'], R2: ['R2', 'Face while held'], R1: ['R1', 'Face while held'],
    dpad: ['D-pad', 'Mode: ← camera · ↑ arms · ↓ legs · → torso'], lstick: ['Left stick', 'Orbit · left limb'], rstick: ['Right stick', 'Push in, slide · right limb'],
    triangle: ['△', ''], circle: ['○', ''], cross: ['✕', ''], square: ['□', ''],
    touchpad: ['Touchpad', 'Finger aims his eyes · click: back to the camera'], ps: ['PS', 'Not used (Steam grabs it)'], mic: ['Mic', 'Your voice, recorded with every take'], create: ['Create', 'Tap: next saved angle · hold: save this angle'], options: ['Options', 'Record / stop'],
  };
  const sub = k => {
    if (FACE_SLOTS.some(f => f[0] === k)) return pad.faces[k] || 'No face';
    if (PRESET_SLOTS.some(f => f[0] === k)) { const a = pad.actions[k] || 'motion'; return a === 'motion' ? motions.find(r => r.id === pad.presets[k])?.name || 'No preset' : SHAPE_ACTIONS.find(x => x[0] === a)[1]; }
    if (k === 'ps') return recordButton(pad) === 'ps' ? '● Record' : 'Not used';
    if (k === 'options') return recordButton(pad) === 'options' ? '● Record' : 'Save angle';
    if (k === 'create') return recordButton(pad) === 'options' ? 'Angles' : 'Next angle';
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
    if (PRESET_SLOTS.some(f => f[0] === k)) {
      const act = pad.actions[k] || 'motion';
      const acts = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': name + ' does' }, ...SHAPE_ACTIONS.map(([v, n]) =>
        h('button', { role: 'radio', 'aria-checked': String(act === v), 'aria-pressed': String(act === v), onclick: () => { pad.actions[k] = v; save(); draw(); } }, n)));
      const top = h('div', { class: 'pad-insp-head' }, h('b', {}, name), acts);
      if (act === 'resetPose') return [top, h('p', { class: 'hint' }, `${name} puts his whole body back to rest and his eyes on the camera, keyed at the playhead (inside the take while recording).`)];
      if (act === 'eyes') return [top, h('p', { class: 'hint' }, `${name} brings his eyes back to the camera, like a touchpad click.`)];
      if (act === 'none') return [top];
      const picker = ctx.motionPicker(motions, { page: 12, value: pad.presets[k], onPick: r => { pad.presets[k] = r.id; save(); draw(); } });
      return [top, h('div', { class: 'pad-row' }, h('span', { class: 'hint' }, 'Tap ' + name + ' to play this motion from the playhead.'),
        pad.presets[k] ? h('button', { class: 'pad-mini', onclick: () => { pad.presets[k] = null; save(); draw(); } }, 'Clear') : null), h('div', { class: 'pad-motions' }, picker.el)];
    }
    if (k === 'dpad') return [h('div', { class: 'pad-insp-head', title: 'Centred sticks leave his own animation and your webcam take alone. Pushed, they move him toward these values, never past what the rig allows. ← gives the sticks back to the camera.' }, h('b', {}, name), modeChips(), check('Elbows and knees bend', pad.follow, v => { pad.follow = v; })),
      ...AXES.map(([a, l]) => axisRow(shown, a, l)),
    ];
    if (k === 'lstick' || k === 'rstick') {
      const L = k === 'lstick';
      return [head, h('div', { class: 'pad-row' }, modeChips(), rng('Camera speed', 'camSpeed', 0.3, 2, 0.1, 'How fast the camera orbits and pushes in', '×')),
        ...AXES.filter(([a]) => a[0] === (L ? 'l' : 'r')).map(([a, l]) => axisRow(shown, a, l)),
        h('div', { class: 'pad-row' }, rng('Swift (stick alone)', 'swift', 0.02, 0.3, 0.01, 'Seconds to catch up with the stick when it is not pressed in', ' s'),
          rng('Slow (stick pressed in)', 'slow', 0.2, 1.5, 0.05, 'Seconds to catch up with the stick while it is pressed in', ' s')),
        h('p', { class: 'hint' }, L ? 'Camera mode: orbit around him. Body modes: the left arm or leg, or the torso.' : 'Camera mode: up/down pushes in, left/right slides. Body modes: the right arm or leg.')];
    }
    if (k === 'touchpad') return [head,
      h('div', { class: 'pad-row' }, check('A finger aims his gaze', pad.touchGaze !== false, v => { pad.touchGaze = v; }),
        rng('Head turns with it', 'headGaze', 0, 20, 1, 'How far his head follows the gaze, in degrees (0 = eyes only)', '°'),
        h('span', { class: 'hint' }, hid ? '● Finger tracking on' : 'Finger tracking switches on by itself at your next click in the app')),
      h('p', { class: 'hint' }, 'Move a finger to where he should look; the gaze holds when you lift it. Click to bring his eyes back to the camera.')];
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
      h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Record button' }, ...[['options', 'Options', 'Press Options to start, again to stop'], ['ps', 'PS', 'Steam and the Xbox Game Bar can grab PS on Windows'], ['touchpad', 'Hold touchpad', 'Hold the touchpad click for a second']].map(([v, n, t]) =>
        h('button', { role: 'radio', 'aria-checked': String(recordButton(pad) === v), 'aria-pressed': String(recordButton(pad) === v), title: t, onclick: () => { pad.recordBtn = v; save(); draw(); } }, n))),
      check('Save a video when I stop', pad.saveVideo !== false, v => { pad.saveVideo = v; }));
    const recPanel = () => [head, recBtnRow(),
      h('div', { class: 'pad-row' }, h('span', { class: 'hint' }, 'Saves to'), folder,
        h('button', { class: 'pad-mini', onclick: async () => { try { const r = await ctx.api('pick-record-folder', {}); showFolder(r.folder); } catch (e) { ctx.toast(e.message, 5000); } } }, 'Change…'),
        h('button', { class: 'pad-mini', title: 'Back to the scene\'s own takes folder', onclick: async () => { const r = await ctx.api('pick-record-folder', { clear: true }); showFolder(r.folder); } }, 'Default')),
      h('p', { class: 'hint' }, `Press ${{ options: 'Options', ps: 'PS', touchpad: 'and hold the touchpad click' }[recordButton(pad)]} (or ● Rec in the Canvas header), perform, press it again: the MP4 with your voice saves itself as Scene_take_001, 002… Your moves also stay on the timeline as keys.`), steamNote];
    if (k === 'ps' || (k === 'options' && recordButton(pad) === 'options')) return recPanel();
    if (k === 'options' || k === 'create') return [head, h('div', { class: 'pad-row' },
      h('span', { class: 'hint' }, `${bookmarks.length || 1} angle${bookmarks.length > 1 ? 's' : ''} saved (the first is the home shot).`),
      h('button', { class: 'pad-mini', onclick: () => { bookmarks = []; bmIndex = -1; draw(); } }, 'Forget saved angles')),
      h('p', { class: 'hint' }, (recordButton(pad) === 'options' ? 'Hold Create for half a second to save where the camera is now' : 'Options saves where the camera is now') + '. Tap Create to ease to the next saved angle. Sticks pressed in make any move slow and eased.'), recBtnRow()];
    return [head];
  };
  const small = new Set(['triangle', 'circle', 'cross', 'square', 'create', 'options', 'L1', 'L2', 'R1', 'R2']);
  const pb = (k, cls) => h('button', { class: 'pad-b ' + cls, 'data-key': k, 'aria-pressed': String(inspect === k), title: `${KEYS[k][0]}: ${sub(k)}`, 'aria-label': `${KEYS[k][0]}: ${sub(k)}`, onclick: () => { inspect = k; inspectCalm = false; draw(); } },
    FACE_SLOTS.some(f => f[0] === k) && faceImg(pad.faces[k]) ? faceImg(pad.faces[k]) : null, h('b', {}, KEYS[k][0]),
    small.has(k) ? (PRESET_SLOTS.some(f => f[0] === k) ? h('span', { class: 'pad-tiny' }, { resetPose: 'Reset', eyes: 'Eyes', boardPart: 'Part', boardCut: 'Board', boardBack: 'Back', none: '' }[pad.actions[k]] ?? (pad.presets[k] ? 'Motion' : 'Empty')) : null) : h('span', {}, sub(k)));
  // a plain outline of the DualSense behind the buttons (drawn, not a photo: one ink line, brand colours)
  const outline = () => { const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('class', 'pad-outline'); svg.setAttribute('aria-hidden', 'true');
    for (const d of ['M14 20 Q16 9 30 9 L70 9 Q84 9 86 20 L97 72 Q100 97 85 98 Q75 99 68 84 L32 84 Q25 99 15 98 Q0 97 3 72 Z',   // body and grips
      'M8 13 Q9 3 20 3 L27 3 Q30 3 30 7', 'M92 13 Q91 3 80 3 L73 3 Q70 3 70 7']) {   // shoulder bumps
      const pth = document.createElementNS(ns, 'path'); pth.setAttribute('d', d); pth.setAttribute('vector-effect', 'non-scaling-stroke'); svg.append(pth); }
    return svg; };
  const controller = () => h('div', { class: 'pad-ctl', role: 'group', 'aria-label': 'DualSense: click a button to set it up' }, outline(),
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
  const onMode = () => { if (!wrap.isConnected) return listeners.delete(onMode); if (mode !== 'camera') shown = mode; if (!wrap.querySelector('input[type=number]:focus, select:focus')) draw(); };
  listeners.add(onMode);
  const stop = setInterval(() => { if (!wrap.isConnected) { clearInterval(timer); clearInterval(stop); listeners.delete(onMode); } }, 2000);
  return wrap;
}
