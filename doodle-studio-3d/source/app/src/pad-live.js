// DualSense live mode: perform a take with a PS5 controller while the timeline plays.
// The sticks fly the camera (always eased, never a jump), the shoulder and face buttons pull faces,
// the D-pad fires this scene's four animation presets, and the touchpad starts and stops recording.
// Everything recorded lands as ordinary keys (camera keys replace the old ones only over the
// recorded range), so a take can be fixed by hand afterwards and exported fast (Export take).
// The mapping is stored per scene (scene.pad) and every slot can be changed in the dialog.
//
// ctx: { h, toast, scene(), project(), faces(), frame(), playing(), togglePlay(), camNow(),
//        key(id, f, v, ease), dropCamKeys(from, to), pushUndo(label), refresh(), motions(), useMotion(id) }

// Standard Gamepad mapping (Chrome/Electron, DualSense over USB or Bluetooth)
export const BTN = { cross: 0, circle: 1, square: 2, triangle: 3, L1: 4, R1: 5, L2: 6, R2: 7, create: 8, options: 9, L3: 10, R3: 11, up: 12, down: 13, left: 14, right: 15, ps: 16, touchpad: 17 };
export const FACE_SLOTS = [['R1', 'R1'], ['R2', 'R2'], ['L1', 'L1'], ['L2', 'L2'], ['triangle', '△'], ['circle', '○'], ['cross', '✕'], ['square', '□']];
export const DPAD_SLOTS = [['up', '↑'], ['right', '→'], ['down', '↓'], ['left', '←']];
export const DEFAULT_PAD = {
  calm: '01 Happy',
  faces: { R1: '03 Laughing', R2: '06 Sad', L1: '04 Angry', L2: '09 Shock', triangle: 'Mouth-to-side thinking', circle: 'WINK L 4/4', cross: '18 Sleepy', square: 'Side-eye smirk' },
  dpad: { up: null, right: null, down: null, left: null },
  speed: 1,
};
const CAM = ['yaw', 'pitch', 'dist', 'tx', 'ty', 'tz'];
const DEAD = 0.12, EASE_S = 0.28, KEY_EVERY = 3;

let ctx = null, live = null, rec = null, last = 0, prevButtons = [], vel = { yaw: 0, pitch: 0, dolly: 0, slide: 0 }, bookmarks = [], bmIndex = -1, glide = null, liveFrame = -1;
export function initPad(c) { ctx = c; }
export const padRecording = () => !!rec;
export function padOf(scene) {
  const p = scene.pad || {};
  return { ...DEFAULT_PAD, ...p, faces: { ...DEFAULT_PAD.faces, ...(p.faces || {}) }, dpad: { ...DEFAULT_PAD.dpad, ...(p.dpad || {}) } };
}
export function padConnected() {
  const pads = (navigator.getGamepads?.() || []).filter(Boolean);
  return pads.find(g => /dualsense|wireless controller|054c/i.test(g.id)) || pads[0] || null;
}
// the camera the 3D view should show instead of the keyed one, or null
export const liveCam = () => live;

const shape = v => { const a = Math.abs(v); return a < DEAD ? 0 : Math.sign(v) * ((a - DEAD) / (1 - DEAD)) ** 2; };
const approach = (cur, want, dt) => cur + (want - cur) * (1 - Math.exp(-dt / EASE_S));
const faceIndex = name => { const i = ctx.faces().findIndex(f => f.toLowerCase() === String(name || '').toLowerCase()); return i; };

function startRecording() {
  if (rec) return;
  ctx.pushUndo('DualSense take');
  const f = ctx.frame();
  rec = { from: f, lastF: f, lastKey: -1e9 };
  live = live || ctx.camNow();
  keyCam(f);
  if (!ctx.playing()) ctx.togglePlay();
  ctx.toast('Recording: touchpad again to stop', 2500);
}
function stopRecording(f = ctx.frame()) {
  if (!rec) return;
  keyCam(f);
  const r = rec; rec = null;
  if (ctx.playing()) ctx.togglePlay();
  live = null;
  ctx.refresh();
  ctx.toast(`Take recorded: frames ${r.from}–${f}. Export take turns it into an MP4.`, 5000);
}
function keyCam(f) {
  if (!live) return;
  for (const k of CAM) ctx.key('cam.' + k, f, +live[k].toFixed(4), 'linear');
  if (rec) rec.lastKey = f;
}
function pressFace(slot) {
  const pad = padOf(ctx.scene()), i = faceIndex(pad.faces[slot]);
  if (i < 0) return ctx.toast(`No face called "${pad.faces[slot]}" for ${slot}`, 3000);
  if (!rec) ctx.pushUndo('Face from the controller');
  ctx.key('expression', ctx.frame(), i, 'hold');
  if (!rec) ctx.refresh();
}
function releaseFace() {
  if (!rec) return;   // stopped: the pressed face stays keyed at the playhead
  const i = faceIndex(padOf(ctx.scene()).calm);
  if (i >= 0) ctx.key('expression', ctx.frame(), i, 'hold');
}

// called every animation frame from the editor's loop
export function padTick(now) {
  if (!ctx) return;
  const g = padConnected();
  const dt = Math.min(0.1, last ? (now - last) / 1000 : 0); last = now;
  if (!g) { prevButtons = []; return; }
  const prev = prevButtons, b = g.buttons.map(x => x.pressed || x.value > 0.5), down = i => b[i] && !prev[i], up = i => !b[i] && prev[i];
  prevButtons = b;
  const pad = padOf(ctx.scene()), k = pad.speed || 1;
  // the playhead moved without us (scrub, click): the keyed camera takes over again
  if (!rec && !ctx.playing() && live && liveFrame !== ctx.frame()) { live = null; glide = null; }
  // sticks: target speeds, eased in and out
  const lx = shape(g.axes[0] || 0), ly = shape(g.axes[1] || 0), rx = shape(g.axes[2] || 0), ry = shape(g.axes[3] || 0);
  vel.yaw = approach(vel.yaw, lx * 60 * k, dt);
  vel.pitch = approach(vel.pitch, -ly * 30 * k, dt);
  vel.dolly = approach(vel.dolly, ry * 0.7 * k, dt);
  vel.slide = approach(vel.slide, rx * 0.6 * k, dt);
  const moving = Math.abs(vel.yaw) + Math.abs(vel.pitch) * 2 + Math.abs(vel.dolly) * 60 + Math.abs(vel.slide) * 60 > 0.05;
  if ((moving || glide) && !live) live = ctx.camNow();
  if (live) {
    if (glide) {   // easing to a bookmark or the home shot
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
  // buttons
  if (down(BTN.touchpad)) rec ? stopRecording() : startRecording();
  if (rec && (!ctx.playing() || ctx.frame() < rec.lastF)) stopRecording(rec.lastF);   // the playhead reached the end (or looped)
  for (const [slot] of FACE_SLOTS) { if (down(BTN[slot])) pressFace(slot); else if (up(BTN[slot])) releaseFace(); }
  for (const [slot, label] of DPAD_SLOTS) if (down(BTN[slot])) {
    const id = pad.dpad[slot];
    if (!id) ctx.toast(`D-pad ${label} has no preset yet: set it in Animate › DualSense live…`, 3500);
    else Promise.resolve(ctx.useMotion(id)).catch(e => ctx.toast(e.message, 4000));
  }
  if (down(BTN.L3)) { const home = ctx.camNow(true); live = live || ctx.camNow(); glide = { from: { ...live }, to: home, t: 0, dur: 0.8 }; }
  if (down(BTN.R3)) { bookmarks.push({ ...(live || ctx.camNow()) }); bmIndex = bookmarks.length - 1; ctx.toast(`Camera angle ${bookmarks.length} saved (Create button cycles them)`, 2500); }
  if (down(BTN.create) && bookmarks.length) { bmIndex = (bmIndex + 1) % bookmarks.length; live = live || ctx.camNow(); glide = { from: { ...live }, to: bookmarks[bmIndex], t: 0, dur: 0.8 }; }
  // while recording: the camera is keyed every few frames, replacing old camera keys as it goes
  if (rec) {
    const f = ctx.frame();
    if (f > rec.lastF) { ctx.dropCamKeys(rec.lastF + 1, f); rec.lastF = f; }
    if (f - rec.lastKey >= KEY_EVERY) keyCam(f);
  }
}

export function padDialog() {
  const { h } = ctx, sc = ctx.scene(), pad = padOf(sc), faces = ctx.faces(), motions = ctx.motions();
  const save = () => { sc.pad = pad; ctx.refresh(); };
  const faceSel = (slot, label) => h('label', { class: 'row', style: 'gap:6px' }, h('b', { style: 'min-width:2.2em' }, label),
    h('select', { onchange: e => { pad.faces[slot] = e.target.value; save(); } }, ...faces.map(f => h('option', { value: f, selected: f === pad.faces[slot] }, f))));
  const dpadSel = (slot, label) => h('label', { class: 'row', style: 'gap:6px' }, h('b', { style: 'min-width:2.2em' }, label),
    h('select', { onchange: e => { pad.dpad[slot] = e.target.value || null; save(); } }, h('option', { value: '' }, '(none)'),
      ...motions.map(([id, name]) => h('option', { value: id, selected: id === pad.dpad[slot] }, name))));
  const status = h('p', { class: 'hint' });
  const tick = () => { const g = padConnected(); status.textContent = g ? 'Controller connected: ' + g.id.replace(/\s*\(.*$/, '') : 'No controller yet: plug in the DualSense (or pair it) and press any button.'; };
  tick(); const timer = setInterval(tick, 1000);
  const dlg = h('dialog', { style: 'max-width:760px' },
    h('h2', {}, 'DualSense live'), status,
    h('p', {}, 'Left stick orbits the camera, right stick pushes in and out (up/down) and slides sideways. L3 eases back to the home shot, R3 saves the angle, Create cycles saved angles. Touchpad click starts or stops recording from the playhead; the timeline plays with the voice and your moves become keys. Hold a face button for the face, let go for the calm face.'),
    h('h3', {}, 'Faces (this scene)'),
    h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:6px 18px' }, ...FACE_SLOTS.map(([s, l]) => faceSel(s, l))),
    h('label', { class: 'row', style: 'gap:6px;margin-top:6px' }, h('b', {}, 'Calm face on release'),
      h('select', { onchange: e => { pad.calm = e.target.value; save(); } }, ...faces.map(f => h('option', { value: f, selected: f === pad.calm }, f)))),
    h('h3', {}, 'D-pad animation presets (this scene)'),
    h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:6px 18px' }, ...DPAD_SLOTS.map(([s, l]) => dpadSel(s, l))),
    h('label', { class: 'row', style: 'gap:6px;margin-top:10px' }, h('b', {}, 'Camera speed'),
      h('input', { type: 'range', min: 0.3, max: 2, step: 0.1, value: pad.speed, oninput: e => { pad.speed = Number(e.target.value); save(); } })),
    h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'primary', onclick: () => dlg.close() }, 'Done')));
  dlg.addEventListener('close', () => { clearInterval(timer); dlg.remove(); });
  document.body.append(dlg); dlg.showModal();
}
