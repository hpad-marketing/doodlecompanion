import { Matrix4, Quaternion, Vector3 } from 'three';

// The same bounded tail-mass model as Blender's ear springs. Rotations are
// applied to deform bones, leaving the animator's controls and keys untouched.
export function earParameters(weight = 50) {
  const w = Math.max(0, Math.min(100, Number(weight) || 0)), heavy = Math.max(0, (w - 50) / 50);
  return { mass: w <= 50 ? .35 + .65 * w / 50 : 1 + 1.4 * heavy, damping: 1 - .15 * heavy, gain: Math.min(1, w / 50) };
}
const CHAINS = [
  [['DEF-ear.L', 170, 15, 7], ['DEF-ear.R', 170, 15, 7]],
  [['DEF-ear_tip.L', 55, 5.5, 28], ['DEF-ear_tip.R', 55, 5.5, 28]],
];
export class EarDynamics {
  constructor(rig) { this.rig = rig; this.state = new Map(); this.active = false; }
  pose(values, weight, time, epoch) {
    const rig = this.rig, { mass, damping, gain } = earParameters(weight);
    const reset = epoch !== this.epoch || time < this.time;
    if (reset) this.state.clear();
    const elapsed = this.time == null || reset ? 0 : Math.max(0, Math.min(1 / 15, time - this.time));
    this.time = time; this.epoch = epoch; this.active = false;
    for (const chain of CHAINS.flat()) rig.extra.delete(chain[0]);
    rig.pose(values);
    if (!gain || rig.data.ear_width_lock || rig.data.species === 'frog') { this.state.clear(); return; }
    const steps = Math.max(1, Math.ceil(elapsed * 180)), dt = elapsed / steps;
    for (const group of CHAINS) {
      for (const [name, stiffness, drag, degrees] of group) {
        const b = rig.bones.get(name), A = rig.A.get(name);
        if (!b || !A) continue;
        const head = b.headV.clone().applyMatrix4(A), tail = b.tailV.clone().applyMatrix4(A), length = head.distanceTo(tail);
        let state = this.state.get(name);
        if (!state) { state = { p: tail.clone(), v: new Vector3() }; this.state.set(name, state); }
        const { p, v } = state, k = stiffness / mass, c = drag / Math.sqrt(mass) * damping;
        for (let i = 0; i < steps; i++) {
          v.addScaledVector(tail.clone().sub(p).multiplyScalar(k).addScaledVector(v, -c), dt);
          p.addScaledVector(v, dt);
          const delta = p.clone().sub(head);
          if (delta.lengthSq() > 1e-18) p.copy(head).add(delta.setLength(length));
        }
        const want = tail.clone().sub(head).normalize(), got = p.clone().sub(head).normalize();
        const q = new Quaternion().setFromUnitVectors(want, got), angle = 2 * Math.acos(Math.min(1, Math.abs(q.w)));
        if (angle > 1e-8) q.identity().slerp(new Quaternion().setFromUnitVectors(want, got), Math.min(1, degrees * Math.PI / 180 / angle) * gain);
        if (angle > .0005 || v.length() > .0001) this.active = true;
        const basis = new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(A));
        const local = basis.clone().invert().multiply(q).multiply(basis);
        rig.extra.set(name, new Matrix4().makeRotationFromQuaternion(local));
      }
      rig.pose(values); // tips inherit the roots' motion
    }
    if (!this.active) {
      for (const [name] of CHAINS.flat()) rig.extra.delete(name);
      for (const state of this.state.values()) state.v.set(0, 0, 0);
      rig.pose(values);
    }
  }
}
