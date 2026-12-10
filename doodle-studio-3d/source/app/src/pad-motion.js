// Body physics for the Pad (pad-live.js): a lean that keeps one foot planted, walk mode, re-plant
// steps when the body has to follow a head or torso move, and follow-through springs.
// Everything here returns plain control values; pad-live.js decides what gets shown and keyed.
//
// Rig space (rig.js): x = screen right when he faces the camera, y = away from the camera, z = up.
// Bunny's L side is screen left when he faces the camera. turn +90 points his front at +x.
import { Vector3 } from 'three';
import { STAGE_BODY_UNIT } from './rig.js';

const RAD = Math.PI / 180;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const approach = (cur, want, dt, tau) => cur + (want - cur) * (1 - Math.exp(-dt / Math.max(0.01, tau)));
const wrap = a => ((a + 540) % 360) - 180;

// ---------------------------------------------------------------- where a foot is (rig space)
export function footAt(rig, values, side) {
  rig.pose(values);
  const name = 'DEF-foot.' + side, b = rig.bones.get(name), A = rig.A.get(name);
  const p = b.headV.clone();
  if (A) p.applyMatrix4(A);
  return p;
}
// world offset (rig space) -> the body's own placement controls
export function moveBody(values, d, S) {
  return {
    bodyX: Number(values.bodyX || 0) + d.x / S * STAGE_BODY_UNIT,
    depth: Number(values.depth || 0) + d.y / S,
    bodyY: Number(values.bodyY || 0) - d.z / S * STAGE_BODY_UNIT,
  };
}
// damped least squares on one leg (lift, out, knee) so the ankle reaches a point, inside the rig's limits
export function solveLeg(rig, values, side, target, range, iters = 10) {
  const ids = ['leg' + side, 'leg' + side + 'Out', 'knee' + side];
  const v = { ...values };
  for (const id of ids) v[id] = Number(v[id] || 0);
  let p = footAt(rig, v, side), err = target.clone().sub(p);
  for (let it = 0; it < iters && err.length() > 0.0015; it++) {
    const J = ids.map(id => footAt(rig, { ...v, [id]: v[id] + 1 }, side).sub(p).multiplyScalar(100));
    const e = err.clone().multiplyScalar(100);
    const lam = 0.03 * J.reduce((n, c) => n + c.lengthSq(), 0) / 3 + 1e-9;
    const A = [0, 1, 2].map(i => [0, 1, 2].map(j => J[i].dot(J[j]) + (i === j ? lam : 0)));
    const dx = solve3(A, J.map(c => c.dot(e)));
    let step = 1, better = false;
    for (let k = 0; k < 5 && !better; k++, step /= 2) {
      const t = { ...v };
      ids.forEach((id, i) => { const [lo, hi] = range(id); t[id] = clamp(v[id] + step * clamp(dx[i], -20, 20), lo, hi); });
      const q = footAt(rig, t, side), e2 = target.clone().sub(q);
      if (e2.length() < err.length() - 1e-6) { Object.assign(v, t); p = q; err = e2; better = true; }
    }
    if (!better) break;
  }
  return { values: Object.fromEntries(ids.map(id => [id, +v[id].toFixed(2)])), miss: err.length() };
}
function solve3(A, b) {
  const det = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(A);
  if (!(Math.abs(D) > 1e-30)) return [0, 0, 0];
  return [0, 1, 2].map(k => det(A.map((row, i) => row.map((x, j) => (j === k ? b[i] : x)))) / D);
}

// ---------------------------------------------------------------- lean with one foot planted
// s: -1 (screen left) .. 1 (screen right), q: -1 (lean back) .. 1 (lean toward the camera).
// The foot on the side he leans to stays exactly where it stood; the other foot trails a little back
// and out, lifted off the floor only on a big lean; the opposite arm rises and bends to balance him.
// Limits: the body tilts at most 12°, bows at most 22°, every control stays inside the rig's range.
export const LEAN = { tilt: 12, bow: 22, back: 12 };
export function lean(rig, base, s, q, state, range) {
  s = Math.round(s * 100) / 100; q = Math.round(q * 100) / 100;   // a held stick reuses the last answer
  const a = Math.abs(s), f = Math.max(0, q), b = Math.max(0, -q), amt = Math.max(a, f, b);
  if (amt < 0.004) { state.cache = null; return null; }
  const sig = s + '|' + q + '|' + JSON.stringify(base);
  if (state.cache?.sig === sig) return { ...state.cache.out };
  if (a > 0.15) state.plant = s < 0 ? 'L' : 'R'; else state.plant ||= 'L';
  const P = state.plant, O = P === 'L' ? 'R' : 'L', sideSign = P === 'L' ? -1 : 1;
  const r = id => range(id), lim = (id, v) => { const [lo, hi] = r(id); return clamp(v, lo, hi); };
  const val = id => Number(base[id] ?? 0);
  const out = {
    // negative tilt leans his top toward screen left once the left foot is pinned (the rig's root pivots high)
    bodyTilt: lim('bodyTilt', val('bodyTilt') + s * LEAN.tilt),
    torsoBow: lim('torsoBow', val('torsoBow') + f * LEAN.bow - b * LEAN.back),
  };
  // the counter-balancing arm: up and bent on a side lean, both arms back on a forward lean, forward on a lean back
  out['arm' + O] = lim('arm' + O, val('arm' + O) + 48 * a);
  out['elbow' + O] = lim('elbow' + O, val('elbow' + O) + 38 * a);
  out['arm' + P] = lim('arm' + P, val('arm' + P) + 8 * a);
  for (const S of ['L', 'R']) out[`arm${S}Forward`] = lim(`arm${S}Forward`, val(`arm${S}Forward`) - 22 * f + 26 * b);
  // pin the planted foot: move the whole body so that ankle is back where it stood
  const anchorP = footAt(rig, base, P), anchorO = footAt(rig, base, O);
  const posed = { ...base, ...out };
  const d = anchorP.clone().sub(footAt(rig, posed, P));
  Object.assign(out, moveBody(base, d, rig.S));
  Object.assign(posed, out);
  // the trailing foot: a little back and out from where it stood, lifted only on a big lean
  const turn = Number(base.turn || 0) * RAD, back = new Vector3(-Math.sin(turn), Math.cos(turn), 0);   // away from his front
  const outward = new Vector3(Math.cos(turn), Math.sin(turn), 0).multiplyScalar(-sideSign);
  const target = anchorO.clone()
    .addScaledVector(back, 0.035 * a + 0.05 * f)
    .addScaledVector(outward, 0.012 * a)
    .add(new Vector3(0, 0, 0.004 + 0.03 * Math.max(0, a - 0.6) + 0.035 * Math.max(0, f - 0.4)));
  // warm start from the last frame's answer: a moving stick needs only a few steps
  const warm = state.leg?.side === O ? state.leg.values : null;
  const leg = solveLeg(rig, warm ? { ...posed, ...warm } : posed, O, target, range, warm ? 4 : 10);
  state.leg = { side: O, values: leg.values };
  Object.assign(out, leg.values);
  for (const k of Object.keys(out)) out[k] = +Number(out[k]).toFixed(3);
  state.cache = { sig, out: { ...out } };
  return out;
}

// ---------------------------------------------------------------- re-plant steps
// When the body has to turn to follow the head or the torso, the feet step: one leg, then the other,
// each a quick lift-and-place, so he never spins on the spot.
export class Stepper {
  constructor() { this.planted = null; this.t = -1; }
  reset() { this.planted = null; this.t = -1; }
  // turn: the body's turn now; returns leg offsets to add (empty when not stepping)
  tick(turn, dt, threshold = 9) {
    if (this.planted == null) this.planted = turn;
    if (this.t < 0 && Math.abs(wrap(turn - this.planted)) > threshold) this.t = 0;
    if (this.t < 0) return {};
    this.t += dt;
    const T = 0.2, lift = 20;
    const o = {};
    if (this.t < T) { const k = Math.sin(Math.PI * this.t / T); o.legL = lift * k; o.kneeL = lift * 1.3 * k; }
    else if (this.t < 2 * T) { const k = Math.sin(Math.PI * (this.t - T) / T); o.legR = lift * k; o.kneeR = lift * 1.3 * k; }
    else { this.t = -1; this.planted = turn; }
    return o;
  }
}

// ---------------------------------------------------------------- walk mode
// The left stick walks him like a game character: up = away from the camera, right = screen right.
// He turns to face where he walks (eased, never snapping), the stride follows the distance covered
// (so the feet don't skate), arms swing against the legs, the body dips at each footfall and the
// ears and belly trail behind through the follow-through springs.
export const WALK = { speed: 0.26, stride: 0.085, turnRate: 300 };
export class Walker {
  constructor() { this.reset(); }
  reset(at) { this.vx = 0; this.vy = 0; this.phase = 0; this.amp = 0; this.pos = at ? { ...at } : null; }
  // ax: { lx, ly } shaped stick (-1..1); camYaw in degrees; base: values without the walk; speedK: 1 normal, 0.4 slow
  tick(dt, ax, camYaw, base, range, speedK = 1) {
    if (!this.pos) this.pos = { bodyX: Number(base.bodyX || 0), depth: Number(base.depth || 0), turn: Number(base.turn || 0) };
    const y = camYaw * RAD, S = 0.125;
    const want = { x: (ax.lx * Math.cos(y) - ax.ly * Math.sin(y)), y: (ax.lx * Math.sin(y) + ax.ly * Math.cos(y)) };
    const mag = Math.min(1, Math.hypot(want.x, want.y)), top = WALK.speed * speedK;
    // heavy: eases into a walk and out of it (about a quarter second each way)
    this.vx = approach(this.vx, want.x * top, dt, 0.22);
    this.vy = approach(this.vy, want.y * top, dt, 0.22);
    const speed = Math.hypot(this.vx, this.vy);
    const [xlo, xhi] = range('bodyX'), [dlo, dhi] = range('depth');
    this.pos.bodyX = clamp(this.pos.bodyX + this.vx * dt / S * STAGE_BODY_UNIT, xlo, xhi);
    this.pos.depth = clamp(this.pos.depth + this.vy * dt / S, dlo, dhi);
    if (speed > 0.012 && mag > 0.05) {
      const head = Math.atan2(this.vx, -this.vy) / RAD, diff = wrap(head - this.pos.turn);
      const stepMax = WALK.turnRate * dt;
      this.pos.turn += clamp(diff * (1 - Math.exp(-dt / 0.12)), -stepMax, stepMax);
    }
    this.pos.turn = wrap(this.pos.turn);
    // one stride per WALK.stride of ground covered: the phase follows the feet, not the clock
    this.phase += speed * dt / WALK.stride * Math.PI;
    this.amp = approach(this.amp, Math.min(1, speed / Math.max(0.05, WALK.speed * 0.8)), dt, 0.12);
    const A = this.amp, sn = Math.sin(this.phase), cs = Math.cos(this.phase);
    const v = id => Number(base[id] ?? 0), lim = (id, x) => { const [lo, hi] = range(id); return +clamp(x, lo, hi).toFixed(2); };
    const out = { bodyX: +this.pos.bodyX.toFixed(2), depth: +this.pos.depth.toFixed(4), turn: +this.pos.turn.toFixed(2) };
    if (A > 0.003) {
      // legs swing from the hip; the swinging leg bends at the knee and lifts its foot, heel first on landing
      out.legL = lim('legL', v('legL') + 26 * A * sn);
      out.legR = lim('legR', v('legR') - 26 * A * sn);
      out.kneeL = lim('kneeL', v('kneeL') + 42 * A * Math.max(0, cs));
      out.kneeR = lim('kneeR', v('kneeR') + 42 * A * Math.max(0, -cs));
      out.footL = lim('footL', v('footL') - 12 * A * Math.max(0, sn) + 10 * A * Math.max(0, -sn));
      out.footR = lim('footR', v('footR') - 12 * A * Math.max(0, -sn) + 10 * A * Math.max(0, sn));
      // arms against the legs, elbows a little bent
      out.armLForward = lim('armLForward', v('armLForward') - 24 * A * sn);
      out.armRForward = lim('armRForward', v('armRForward') + 24 * A * sn);
      out.elbowL = lim('elbowL', v('elbowL') + 16 * A);
      out.elbowR = lim('elbowR', v('elbowR') + 16 * A);
      // the body dips where both feet are down, shoulders counter-twist, a slight forward lean while moving
      out.bodyY = lim('bodyY', v('bodyY') + 3.2 * A * Math.abs(sn));
      out.torsoTwist = lim('torsoTwist', v('torsoTwist') + 5 * A * sn);
      out.torsoBow = lim('torsoBow', v('torsoBow') + 4 * A);
    }
    return { values: out, speed, moving: speed > 0.01 };
  }
}

// ---------------------------------------------------------------- follow-through
// A small, well-damped spring per part: it lags behind fast moves and settles with one soft overshoot,
// never a shake. What drives each part: head = how fast the body turns and bows; arms = how fast they
// swing (the forearm trails); ears = the body's acceleration; belly = up/down acceleration.
export const FEEL_DEFAULT = { head: true, arms: true, ears: true, belly: true, amount: 60 };
export const FEEL_PARTS = [['head', 'Head settles after turns'], ['arms', 'Forearms trail the swing'], ['ears', 'Ears flop with speed changes'], ['belly', 'Belly jiggles on steps and stops']];
class Spring {
  constructor(w = 14, z = 0.55) { this.w = w; this.z = z; this.y = 0; this.v = 0; }
  step(target, dt) {
    const n = Math.max(1, Math.ceil(dt / (1 / 240))), h = dt / n;
    for (let i = 0; i < n; i++) { const a = this.w * this.w * (target - this.y) - 2 * this.z * this.w * this.v; this.v += a * h; this.y += this.v * h; }
    return this.y;
  }
}
export class FollowThrough {
  constructor() { this.reset(); }
  reset() { this.prev = null; this.s = {}; this.vel = {}; }
  spring(k, w, z) { return (this.s[k] ||= new Spring(w, z)); }
  // values: what the pad shows this frame (merged with the base); returns offsets to add
  tick(values, dt, feel = FEEL_DEFAULT) {
    if (!(dt > 0)) return {};
    const k = Math.max(0, Math.min(150, Number(feel.amount ?? 60))) / 100;
    const cur = { turn: +values.turn || 0, twist: +values.torsoTwist || 0, bow: +values.torsoBow || 0, tilt: +values.bodyTilt || 0,
      armL: +values.armL || 0, armR: +values.armR || 0, aLF: +values.armLForward || 0, aRF: +values.armRForward || 0,
      x: +values.bodyX || 0, y: (+values.depth || 0) * STAGE_BODY_UNIT, z: +values.bodyY || 0 };
    const p = this.prev || cur; this.prev = cur;
    const d = key => (key === 'turn' ? wrap(cur[key] - p[key]) : cur[key] - p[key]) / dt;
    const vel = {}; for (const key of Object.keys(cur)) vel[key] = approach(this.vel[key] ?? 0, d(key), dt, 0.05);
    const acc = key => (vel[key] - (this.vel[key] ?? 0)) / dt;
    const ax = acc('x'), ay = acc('y'), az = acc('z');
    this.vel = vel;
    const o = {};
    if (feel.head !== false) {
      o.headYaw = this.spring('hy', 11, 0.5).step(clamp(-(vel.turn + vel.twist) * 0.035 * k, -9, 9), dt);
      o.headNod = this.spring('hn', 11, 0.5).step(clamp(-(vel.bow) * 0.05 * k, -6, 6), dt);
      o.rot = this.spring('hr', 10, 0.5).step(clamp(-(vel.tilt) * 0.05 * k, -5, 5), dt);
    }
    if (feel.arms !== false) {
      o.elbowL = Math.max(0, this.spring('el', 12, 0.55).step(clamp(Math.abs(vel.armL) * 0.05 * k + Math.abs(vel.aLF) * 0.04 * k, 0, 22), dt));
      o.elbowR = Math.max(0, this.spring('er', 12, 0.55).step(clamp(Math.abs(vel.armR) * 0.05 * k + Math.abs(vel.aRF) * 0.04 * k, 0, 22), dt));
    }
    if (feel.ears !== false) {
      // ears lean against the acceleration: speeding up throws them back, stopping throws them forward
      const t = (+values.turn || 0) * RAD, fwdAcc = -(ax * Math.sin(t) - ay * Math.cos(t)) / STAGE_BODY_UNIT * 0.125;
      const e = this.spring('ef', 9, 0.45).step(clamp(-fwdAcc * 14 * k - vel.turn * 0.02 * k, -16, 16), dt);
      o.earLForward = e; o.earRForward = e;
      const side = this.spring('es', 9, 0.45).step(clamp(vel.tilt * 0.08 * k + vel.twist * 0.03 * k, -10, 10), dt);
      o.earLFold = side; o.earRFold = -side;
    }
    if (feel.belly !== false) o.squashBody = this.spring('bj', 16, 0.35).step(clamp(az * 0.0015 * k, -6, 6), dt);
    for (const key of Object.keys(o)) { o[key] = +o[key].toFixed(2); if (Math.abs(o[key]) < 0.02) delete o[key]; }
    return o;
  }
  // still settling? (the pad keeps the springs' values on screen until they come to rest)
  busy() { return Object.values(this.s).some(sp => Math.abs(sp.y) > 0.02 || Math.abs(sp.v) > 0.05); }
}
