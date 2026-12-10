// Camera modes for the Pad (DualShock / DualSense). pad-live.js keeps `live`, the camera being flown
// ({ yaw, pitch, dist, lens, roll, tx, ty, tz }: an orbit around the target, the same model as the Blender
// bridge), and calls into here once a frame. Nothing here keys anything: the Pad keys what it shows.
//
//   rig modes (what the sticks do in camera mode): orbit (default), fly, jib, rail
//   walk cameras (walk mode): still, chase (follow behind), track (alongside)
//   helpers, on or off: lock on (aim stays on his face), auto frame (keeps him where he was in frame),
//     handheld (a small breathing sway), heavy (slow to start and stop)
//   beats, held: push in (eased to a shoulders-in close-up, ears whole), punch in (cut tighter, ears may crop), dolly zoom
//   shot ladder: R3 tap = tighter, L3 tap = wider (wide, full, medium, medium close-up)
const RAD = Math.PI / 180;
export const CAM_MODES = [['orbit', 'Orbit', 'left stick circles him, right stick pushes in and slides'], ['fly', 'Free fly', 'left stick moves, right stick aims'],
  ['jib', 'Jib arm', 'right stick lifts and swings the arm, left stick rolls the base'], ['rail', 'Dolly rail', 'left stick rides the rail you set']];
export const WALK_CAMS = [['still', 'Camera stays'], ['chase', 'Follow behind'], ['track', 'Track alongside']];
export const LADDER = [['ws', 'Wide'], ['fs', 'Full'], ['ms', 'Medium'], ['mcuw', 'Medium close-up']];
export const BEATS = [['push', 'Push in'], ['punch', 'Punch in'], ['vertigo', 'Dolly zoom']];
export const BEAT_BUTTONS = [['off', 'Off'], ['triangle', '△'], ['square', '□'], ['circle', '○'], ['cross', '✕']];
export const CAM_DEFAULTS = { camMode: 'orbit', walkCam: 'still', lockOn: false, autoFrame: false, handheld: 0, heavy: false,
  beats: { push: 'triangle', punch: 'square', vertigo: 'off' }, rail: null };

const approach = (v, to, dt, tau) => v + (to - v) * (1 - Math.exp(-dt / Math.max(1e-3, tau)));
const wrap = y => ((y + 180) % 360 + 360) % 360 - 180;
export const camPos = c => {
  const y = c.yaw * RAD, p = c.pitch * RAD;
  return { x: c.tx + c.dist * Math.sin(y) * Math.cos(p), y: c.ty - c.dist * Math.cos(y) * Math.cos(p), z: c.tz + c.dist * Math.sin(p) };
};
// aim a camera at T from P (keeps lens and roll)
export function aimFrom(c, P, T) {
  const dx = P.x - T.x, dy = P.y - T.y, dz = P.z - T.z, d = Math.max(0.05, Math.hypot(dx, dy, dz));
  return { ...c, tx: T.x, ty: T.y, tz: T.z, dist: d, pitch: Math.asin(Math.max(-1, Math.min(1, dz / d))) / RAD, yaw: Math.atan2(dx, -dy) / RAD };
}
// smooth value noise for the handheld sway
function smooth(seed) { const r = i => { const s = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453; return s - Math.floor(s) - 0.5; }; return t => { const i = Math.floor(t), f = t - i, e = f * f * (3 - 2 * f); return r(i) * (1 - e) + r(i + 1) * e; }; }
const NOISE = [smooth(1), smooth(2), smooth(3), smooth(4), smooth(5)];

export class CamDirector {
  constructor() { this.reset(); }
  reset() { this.jib = null; this.railU = 0; this.beat = null; this.ladder = -1; this.autoOff = null; this.time = 0; this.chaseSwing = 0; this.trackSide = 1; this.flyVel = { f: 0, s: 0 }; }
  // the shot ladder: step tighter (+1) or wider (-1) from the nearest size; returns the target camera
  ladderStep(live, dir, shotFor) {
    if (this.ladder < 0) {   // start from the size closest to the current distance
      const d = LADDER.map(([s]) => Math.abs((shotFor(s, live)?.dist ?? 99) - live.dist));
      this.ladder = d.indexOf(Math.min(...d));
    }
    this.ladder = Math.max(0, Math.min(LADDER.length - 1, this.ladder + dir));
    return { cam: shotFor(LADDER[this.ladder][0], live), name: LADDER[this.ladder][1] };
  }
  // a held beat: push (eased in, eased back), punch (cut in, cut back), vertigo (pull back while the lens zooms)
  beatDown(kind, live, shotFor) {
    if (this.beat) return null;
    const from = { ...live };
    if (kind === 'vertigo') { this.beat = { kind, from, t: 0 }; return null; }
    const to = shotFor(kind === 'punch' ? 'mcu' : 'mcuw', live);
    if (!to) return null;
    this.beat = { kind, from, to, t: kind === 'punch' ? 1 : 0, back: false };
    return kind === 'punch' ? to : null;
  }
  beatUp(kind, live) {
    const b = this.beat; if (!b || b.kind !== kind) return null;
    if (kind === 'punch') { this.beat = null; return { ...live, ...b.from }; }
    b.back = true; b.t0 = { ...live }; b.t = 0;
    return null;
  }
  // one frame. inp: { ax, crane, slow, k, mode, walking }, him: bunnyEye(), pad: settings. Returns true if the camera moved.
  tick(live, dt, inp, him, pad) {
    this.time += dt;
    let moved = false;
    const heavy = pad.heavy ? 2.6 : 1, b = this.beat;
    // beats own the camera while they run
    if (b) {
      if (b.kind === 'vertigo') {
        if (!b.back) {   // pull back, lens zooms in to keep him the same size
          b.t += dt;
          const k = Math.min(2.2, 1 + b.t * 0.45);
          live.dist = b.from.dist * k; live.lens = Math.max(10, Math.min(300, b.from.lens * k));
        } else {
          b.t = Math.min(1, b.t + dt / 0.6); const e = b.t * b.t * (3 - 2 * b.t);
          live.dist = b.t0.dist + (b.from.dist - b.t0.dist) * e; live.lens = b.t0.lens + (b.from.lens - b.t0.lens) * e;
          if (b.t >= 1) this.beat = null;
        }
        moved = true;
      } else if (b.kind === 'push') {
        b.t = Math.min(1, b.t + dt / (b.back ? 0.7 : 0.9));
        const e = b.t < 0.5 ? 4 * b.t ** 3 : 1 - (-2 * b.t + 2) ** 3 / 2, A = b.back ? b.t0 : b.from, B = b.back ? b.from : b.to;
        for (const k of ['dist', 'tx', 'ty', 'tz', 'pitch', 'lens']) if (k in A && k in B) live[k] = A[k] + (B[k] - A[k]) * e;
        if (b.back && b.t >= 1) this.beat = null;
        moved = true;
      }
    }
    const { ax } = inp;
    if (inp.mode === 'camera' && !(b && b.kind !== 'punch')) {
      if (pad.camMode === 'fly') {
        // left stick: walk the camera on the floor plane (forward = where it looks); right stick: aim
        const y = live.yaw * RAD, fwd = { x: -Math.sin(y), y: Math.cos(y) }, side = { x: Math.cos(y), y: Math.sin(y) };
        this.flyVel.f = approach(this.flyVel.f, ax.ly * 1.2 * inp.k * inp.slow, dt, 0.25 * heavy);
        this.flyVel.s = approach(this.flyVel.s, ax.lx * 1.0 * inp.k * inp.slow, dt, 0.25 * heavy);
        const P = camPos(live);
        P.x += (fwd.x * this.flyVel.f + side.x * this.flyVel.s) * dt; P.y += (fwd.y * this.flyVel.f + side.y * this.flyVel.s) * dt;
        P.z = Math.max((him?.floorZ ?? 0) + 0.05, P.z + inp.crane * dt);
        const yaw = live.yaw + ax.rx * 70 * inp.k * inp.slow * dt, pitch = Math.max(-60, Math.min(70, live.pitch - ax.ry * 40 * inp.k * inp.slow * dt));
        // keep the camera at P and turn the aim around it
        const nc = { ...live, yaw, pitch };
        const d = camPos({ ...nc, tx: 0, ty: 0, tz: 0 });
        Object.assign(live, nc, { tx: P.x - d.x, ty: P.y - d.y, tz: P.z - d.z });
        moved ||= Math.hypot(this.flyVel.f, this.flyVel.s) > 0.01 || Math.abs(ax.rx) + Math.abs(ax.ry) > 0 || inp.crane !== 0;
      } else if (pad.camMode === 'jib') {
        // a jib arm: base on the floor behind the camera, arm length L, lift (elevation) and swing (heading)
        if (!this.jib) {
          const P = camPos(live), L = Math.max(0.8, live.dist * 0.6), y = live.yaw * RAD;
          const base = { x: P.x - Math.sin(y) * L * 0.7, y: P.y + Math.cos(y) * L * 0.7, z: him?.floorZ ?? 0 };
          const v = { x: P.x - base.x, y: P.y - base.y, z: P.z - base.z }, l = Math.hypot(v.x, v.y, v.z);
          this.jib = { base, L: l, lift: Math.asin(v.z / l), swing: Math.atan2(v.x, v.y) };
        }
        const J = this.jib;
        J.lift = Math.max(-0.1, Math.min(1.3, J.lift + ax.ry * 0.7 * inp.k * inp.slow * dt / heavy));
        J.swing += ax.rx * 0.9 * inp.k * inp.slow * dt / heavy;
        const y = live.yaw * RAD;   // the left stick rolls the base along the floor
        J.base.x += (Math.cos(y) * ax.lx - Math.sin(y) * ax.ly) * 0.8 * inp.k * inp.slow * dt;
        J.base.y += (Math.sin(y) * ax.lx + Math.cos(y) * ax.ly) * 0.8 * inp.k * inp.slow * dt;
        const P = { x: J.base.x + J.L * Math.cos(J.lift) * Math.sin(J.swing), y: J.base.y + J.L * Math.cos(J.lift) * Math.cos(J.swing), z: J.base.z + 0.3 + J.L * Math.sin(J.lift) };
        const T = { x: live.tx, y: live.ty, z: live.tz };
        Object.assign(live, aimFrom(live, P, T));
        moved = true;
      } else if (pad.camMode === 'rail' && pad.rail?.a && pad.rail?.b) {
        this.railU = Math.max(0, Math.min(1, this.railU + ax.lx * 0.35 * inp.k * inp.slow * dt / heavy));
        const { a, b: B } = pad.rail, e = this.railU;
        for (const k of ['yaw', 'pitch', 'dist', 'lens', 'tx', 'ty', 'tz']) if (k in a && k in B) live[k] = k === 'yaw' ? a.yaw + wrap(B.yaw - a.yaw) * e : a[k] + (B[k] - a[k]) * e;
        live.yaw += ax.rx * 20 * inp.slow;   // a little look left / right off the rail
        moved = true;
      } else if (pad.camMode !== 'orbit') this.jib = null;
      if (pad.camMode !== 'jib') this.jib = null;
    }
    // walk cameras: follow behind or track alongside, on top of whatever the sticks did
    if (inp.mode === 'walk' && him && pad.walkCam && pad.walkCam !== 'still') {
      this.chaseSwing = approach(this.chaseSwing, ax.rx * 70, dt, 0.3);
      if (Math.abs(ax.rx) > 0.7 && pad.walkCam === 'track' && !this.flip) { this.trackSide = -Math.sign(ax.rx); this.flip = true; }
      if (Math.abs(ax.rx) < 0.3) this.flip = false;
      const want = pad.walkCam === 'chase' ? him.turn + 180 + this.chaseSwing : him.turn + this.trackSide * 62;
      live.yaw += wrap(want - live.yaw) * (1 - Math.exp(-dt / (0.55 * heavy)));
      live.pitch = approach(live.pitch, pad.walkCam === 'chase' ? 10 - ax.ry * 20 : 2, dt, 0.4);
      live.tx = approach(live.tx, him.x, dt, 0.25 * heavy); live.ty = approach(live.ty, him.y, dt, 0.25 * heavy); live.tz = approach(live.tz, him.z - 0.08, dt, 0.35 * heavy);
      moved = true;
    }
    // lock on: the aim stays on his face (the camera stays where it is)
    if (pad.lockOn && him && pad.camMode !== 'jib') {
      const P = camPos(live), a = aimFrom(live, P, { x: approach(live.tx, him.x, dt, 0.08 * heavy), y: approach(live.ty, him.y, dt, 0.08 * heavy), z: approach(live.tz, him.z, dt, 0.08 * heavy) });
      Object.assign(live, a); moved = true;
    } else if (pad.autoFrame && him) {   // auto frame: keep him where he sat in frame when it was turned on
      if (!this.autoOff) this.autoOff = { x: live.tx - him.x, y: live.ty - him.y, z: live.tz - him.z };
      live.tx = approach(live.tx, him.x + this.autoOff.x, dt, 0.5 * heavy); live.ty = approach(live.ty, him.y + this.autoOff.y, dt, 0.5 * heavy); live.tz = approach(live.tz, him.z + this.autoOff.z, dt, 0.6 * heavy);
      moved = true;
    } else this.autoOff = null;
    if (pad.camMode === 'jib' && this.jib && pad.lockOn && him) { const P = camPos(live); Object.assign(live, aimFrom(live, P, him)); }
    return moved;
  }
  // what the viewport shows: the flown camera plus the handheld sway (keyed too, so the take matches)
  shown(live, pad) {
    const a = Math.max(0, Math.min(1, pad.handheld || 0));
    if (!a) return live;
    const t = this.time * 0.9;
    return { ...live, yaw: live.yaw + NOISE[0](t) * 1.6 * a, pitch: live.pitch + NOISE[1](t * 1.1) * 1.1 * a, roll: (live.roll || 0) + NOISE[2](t * 0.7) * 1.2 * a,
      tx: live.tx + NOISE[3](t * 0.8) * 0.012 * a, tz: live.tz + NOISE[4](t * 0.9) * 0.01 * a };
  }
}
