// Whiteboard mode in the live 3D view (whiteboard.js): the board on its wall with the drawings
// painted onto it at the playhead, the wall and floor line, and the pointer prop in Bunny's hand
// with its laser dot. host/blender/lib/whiteboard.py builds the same things for the render.
import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { INK, MUSTARD } from './viewport.js';
import { INK_PX_1920 } from './drawings.js';
import * as WB from './whiteboard.js';
import { valueAt } from './project.js';

const PREVIEW_TEX_W = 1600;   // the live texture; the render paints at board.texW
export const CORNER = 0.035;  // board corner radius (m), as in whiteboard.py

// ---------------------------------------------------------------- the pointer props (shared numbers with whiteboard.py)
// along the hand: 0 at the fist (60% down the hand bone), + toward the fingertips. Metres.
export const PROPS = {
  stick: { back: 0.06, front: 0.56, r0: 0.022, r1: 0.015, tip: 0.02 },     // a thin wooden pointer, ink tip
  laser: { back: 0.05, front: 0.13, r0: 0.03, r1: 0.03, cap: 0.064, button: 0.012 },   // a chunky laser pointer (thicker than two strokes so its colour reads)
};
export const FIST_AT = 0.6;
export const DOT_R = 0.012, RING_R = 0.017;   // the laser dot: a mustard disc on an ink one

function roundedRect(w, h, r, n = 6) {
  const pts = [], c = [[w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, 90], [-w / 2 + r, -h / 2 + r, 180], [w / 2 - r, -h / 2 + r, 270]];
  for (const [cx, cy, a0] of c) for (let i = 0; i <= n; i++) { const a = (a0 + 90 * i / n) * Math.PI / 180; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  pts.push(pts[0]);
  return pts;
}

export class WhiteboardStage {
  constructor(view, stage) {
    this.view = view; this.stage = stage;
    this.root = new THREE.Group(); this.root.name = 'whiteboard'; this.root.visible = false;
    view.scene.add(this.root);
    this.canvas = document.createElement('canvas');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 8;
    this.boardMat = new THREE.MeshBasicMaterial({ map: this.tex, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    this.board = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.boardMat);
    this.board.rotation.x = Math.PI / 2;   // the plane faces -y, the camera's side; its top is +z
    this.board.userData.whiteboard = true;
    this.root.add(this.board);
    this.wall = new THREE.Mesh(new THREE.PlaneGeometry(60, 20), new THREE.MeshBasicMaterial({ color: MUSTARD.clone(), polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }));
    this.wall.rotation.x = Math.PI / 2;
    this.wall.raycast = () => {};
    this.root.add(this.wall);
    const U = view.outlineUniforms;
    this.lineMat = new LineMaterial({ color: INK.getHex(), linewidth: 4, worldUnits: false });
    this.lineMat.polygonOffset = true; this.lineMat.polygonOffsetFactor = -1; this.lineMat.polygonOffsetUnits = -2;
    const sync = () => { this.lineMat.resolution.copy(U.res.value); this.lineMat.linewidth = U.inkPx.value; };
    this.edge = new LineSegments2(new LineSegmentsGeometry(), this.lineMat); this.edge.onBeforeRender = sync; this.edge.raycast = () => {};
    this.floorLine = new LineSegments2(new LineSegmentsGeometry(), this.lineMat); this.floorLine.onBeforeRender = sync; this.floorLine.raycast = () => {};
    this.root.add(this.edge, this.floorLine);
    this.dot = new THREE.Group();
    for (const [r, c, lift] of [[DOT_R, MUSTARD, -4], [RING_R, INK, -2]]) {
      const m = new THREE.Mesh(new THREE.CircleGeometry(r, 24), new THREE.MeshBasicMaterial({ color: c.clone(), polygonOffset: true, polygonOffsetFactor: lift, polygonOffsetUnits: lift * 2 }));
      m.rotation.x = Math.PI / 2; m.raycast = () => {};
      this.dot.add(m);
    }
    this.dot.visible = false;
    this.root.add(this.dot);
    this.prop = null; this.propKind = null;
    this.sig = ''; this.geoSig = '';
  }

  // the board's line in texture px at this camera: Bunny's ink on screen, measured across the board
  measureLine(b) {
    const cam = this.view.camera, size = this.view.size || [1080, 1920];
    cam.updateMatrixWorld();
    const [a, c] = [[b.at[0] - b.w / 2, b.at[1], b.at[2]], [b.at[0] + b.w / 2, b.at[1], b.at[2]]].map(p => new THREE.Vector3(...p).project(cam));
    const widthPx = Math.abs(c.x - a.x) / 2 * size[0], long = Math.max(size[0], size[1]);
    if (!(widthPx > 4)) return null;
    // Bunny's line on a 1920 px long side, in screen px of this view, into board texture px
    return +(INK_PX_1920 * long / 1920 * b.texW / widthPx).toFixed(3);
  }

  // shot: the active shot; st: its stage; t: frame; hidden: isolate/solo hides it
  sync(shot, st, t, fps, { hidden = false } = {}) {
    const on = WB.isOn(st) && !hidden;
    this.root.visible = on;
    if (!on) { if (this.prop) this.prop.visible = false; return; }
    const b = WB.boardOf(shot);
    const geoSig = JSON.stringify([b.at, b.w, b.h, b.backdrop]);
    if (geoSig !== this.geoSig) {
      this.geoSig = geoSig;
      this.board.scale.set(b.w, b.h, 1);
      this.board.position.set(b.at[0], b.at[1], b.at[2]);
      this.edge.geometry.setPositions(roundedRect(b.w, b.h, CORNER).flatMap((p, i, a) => i ? [a[i - 1][0] + b.at[0], b.at[1] - 0.001, a[i - 1][1] + b.at[2], p[0] + b.at[0], b.at[1] - 0.001, p[1] + b.at[2]] : []));
      const wallY = b.at[1] + WB.WALL_GAP;
      this.wall.position.set(0, wallY, 10 - 0.0005);
      this.wall.visible = this.floorLine.visible = b.backdrop !== 'set';
      this.floorLine.geometry.setPositions([-30, wallY - 0.001, 0.0005, 30, wallY - 0.001, 0.0005]);
    }
    // the picture: aspect from the board, redrawn when what it shows changes
    const [W, H] = [PREVIEW_TEX_W, Math.max(32, Math.round(PREVIEW_TEX_W * b.h / b.w))];
    const sig = W + 'x' + H + '|' + WB.boardSig(shot, t, fps);
    if (sig !== this.sig) {
      this.sig = sig;
      if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; this.tex.dispose(); this.tex = new THREE.CanvasTexture(this.canvas); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 8; this.boardMat.map = this.tex; this.boardMat.needsUpdate = true; }
      WB.paintBoard(this.canvas.getContext('2d'), W, H, shot, t, fps);
      this.tex.needsUpdate = true;
    }
    this.syncProp(b, tiltAt(shot, t));
  }

  // the pointer in the hand: a fist grip, the handle running through the closed mitten
  buildProp(kind) {
    const P = PROPS[kind], g = new THREE.Group(), mustard = new THREE.MeshBasicMaterial({ color: MUSTARD }), ink = new THREE.MeshBasicMaterial({ color: INK });
    ink.name = 'ink'; ink.userData.ds_ink = true;
    const len = P.back + P.front;
    // cylinders run along +y (the hand's axis); 0 is the fist
    const body = new THREE.Mesh(new THREE.CylinderGeometry(P.r1, P.r0, len, 20, 1), mustard);
    body.position.y = (P.front - P.back) / 2;
    g.add(body);
    if (kind === 'stick') {
      const tip = new THREE.Mesh(new THREE.SphereGeometry(P.tip, 16, 10), ink); tip.position.y = P.front; g.add(tip);
    } else {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(P.cap / 2 + 0.002, P.cap / 2 + 0.002, 0.03, 20), ink);   // the ink nose the beam leaves from cap.position.y = P.front - 0.015; g.add(cap);
      const btn = new THREE.Mesh(new THREE.SphereGeometry(P.button, 12, 8), ink); btn.position.set(0, P.front - 0.06, P.r0 * 0.9); g.add(btn);
    }
    const wrap = new THREE.Group(); wrap.add(g);
    const out = this.stage?.doodle ? this.stage.doodle(wrap) : wrap;
    out.traverse(o => { o.raycast = () => {}; });
    return out;
  }
  // rest-space frame of the hold: origin at the fist, y along the hand (wrist to fingertips)
  holdFrame(side) {
    const b = this.view.rig.bones.get('DEF-hand.' + side);
    if (!b) return null;
    const head = b.headV.clone().lerp(b.tailV, FIST_AT), y = b.tailV.clone().sub(b.headV).normalize();
    let x = new THREE.Vector3().crossVectors(y, new THREE.Vector3(0, 0, 1));
    if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
    x.normalize();
    const z = new THREE.Vector3().crossVectors(x, y).normalize();
    return new THREE.Matrix4().makeBasis(x, y, z).setPosition(head);
  }
  syncProp(b, tilt = [0, 0]) {
    const kind = ['stick', 'laser'].includes(b.pointer) ? b.pointer : null;
    if (kind !== this.propKind) {
      if (this.prop) this.view.scene.remove(this.prop);
      this.prop = kind ? this.buildProp(kind) : null; this.propKind = kind;
      if (this.prop) this.view.scene.add(this.prop);
    }
    this.dot.visible = false;
    if (!this.prop) return;
    const side = b.hand === 'L' ? 'L' : 'R', rest = this.holdFrame(side);
    if (!rest) { this.prop.visible = false; return; }
    this.prop.visible = this.view.group.visible;
    const A = this.view.rig.A.get('DEF-hand.' + side) || new THREE.Matrix4();
    this.view.group.updateMatrixWorld();
    const M = this.view.group.matrixWorld.clone().multiply(A).multiply(rest).multiply(tiltMatrix(tilt));
    this.prop.matrixAutoUpdate = true;
    M.decompose(this.prop.position, this.prop.quaternion, this.prop.scale);
    if (kind === 'laser' && this.prop.visible) {
      // the dot: where the beam from the tip meets the board (nothing drawn when it misses)
      const tip = new THREE.Vector3(0, PROPS.laser.front, 0).applyMatrix4(M), dir = new THREE.Vector3(0, 1, 0).transformDirection(M);
      const hit = WB.hitBoard(b, tip.toArray(), dir.toArray());
      if (hit) { this.dot.position.set(hit.p[0], b.at[1] - 0.003, hit.p[2]); this.dot.visible = true; }
    }
  }
  // the in-fist tilt [pitch, yaw] (degrees) that points the pointer from the fist at a world spot:
  // the round mitten closes on the handle at any angle, so the tilt stands in for the wrist's bend
  aimTilt(b, P) {
    const m = this.beam(b);
    if (!m) return null;
    const side = b.hand === 'L' ? 'L' : 'R', rest = this.holdFrame(side);
    const M = this.view.group.matrixWorld.clone().multiply(this.view.rig.A.get('DEF-hand.' + side) || new THREE.Matrix4()).multiply(rest);
    const d = new THREE.Vector3(...P).sub(m.from).transformDirection(M.clone().invert()).normalize();
    const want = [Math.asin(Math.max(-1, Math.min(1, d.z))) * 180 / Math.PI, Math.atan2(-d.x, d.y) * 180 / Math.PI];
    return { tilt: want.map(a => Math.max(-TILT_MAX, Math.min(TILT_MAX, +a.toFixed(2)))), want };
  }
  // the pointer's beam for the pose the rig shows now: from the fist along the hand, in the world
  beam(b, tilt = [0, 0]) {
    const side = b.hand === 'L' ? 'L' : 'R', rest = this.holdFrame(side);
    if (!rest) return null;
    this.view.group.updateMatrixWorld();
    const M = this.view.group.matrixWorld.clone().multiply(this.view.rig.A.get('DEF-hand.' + side) || new THREE.Matrix4()).multiply(rest).multiply(tiltMatrix(tilt));
    return { from: new THREE.Vector3().setFromMatrixPosition(M), dir: new THREE.Vector3(0, 1, 0).transformDirection(M).normalize() };
  }
  // the tip of the pointer in the world (stick: its end; laser: the dot on the board) for the UI
  pointing() {
    if (!this.prop?.visible) return null;
    if (this.propKind === 'laser') return this.dot.visible ? this.dot.position.clone() : null;
    return new THREE.Vector3(0, PROPS.stick.front, 0).applyMatrix4(this.prop.matrixWorld);
  }
  // a point on the frame (0..1, y down) -> board fractions, or null when it misses the board
  frameToBoard(b, nx, ny) {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(nx * 2 - 1, 1 - ny * 2), this.view.camera);
    return WB.hitBoard(b, ray.ray.origin.toArray(), ray.ray.direction.toArray());
  }
  // board fractions -> frame (0..1, y down)
  boardToFrame(b, u, v) {
    const p = new THREE.Vector3(b.at[0] - b.w / 2 + u * b.w, b.at[1], b.at[2] + b.h / 2 - v * b.h).project(this.view.camera);
    return [(p.x + 1) / 2, (1 - p.y) / 2];
  }
}

// ---------------------------------------------------------------- layout: board beside Bunny, framed for the shot's aspect
// bunny: { minX, maxX, top } of the posed lead in the world; aspect = width / height of the frame.
// The board fills about 75% of a landscape frame's width (80% of a portrait one) and stands on the
// wall behind him, on the side of the hand that holds the pointer (Doodle Studio's sides: R = screen right).
// the pointer's tilt in the fist (keyed as pointer.pitch / pointer.yaw): pitch about the fist's
// across axis, then yaw about its up axis (Blender: Euler XYZ on the pivot, whiteboard.py)
export const TILT_MAX = 65;
export const tiltAt = (shot, t) => [valueAt(shot, 'pointer.pitch', t) || 0, valueAt(shot, 'pointer.yaw', t) || 0];
export function tiltMatrix([p, y]) {
  return new THREE.Matrix4().makeRotationZ(y * Math.PI / 180).multiply(new THREE.Matrix4().makeRotationX(p * Math.PI / 180));
}
export function layout(bunny, aspect, side = 'R') {
  const portrait = aspect < 1;
  const h = portrait ? 1.05 : 1.12, w = portrait ? Math.min(1.6, h * 1.35) : 1.9;
  const s = side === 'L' ? -1 : 1;
  const edge = s > 0 ? bunny.maxX : bunny.minX;
  const gap = portrait ? -0.1 : -0.1;   // he stands a little in front of its near edge, so the board can fill most of the frame
  const x = edge + s * (gap + w / 2);
  const z = Math.max(h / 2 + 0.42, Math.min(bunny.top - 0.05, 1.3) - h / 2 + 0.55 * h);
  return { at: [+x.toFixed(3), 0.42, +z.toFixed(3)], w: +w.toFixed(3), h: +h.toFixed(3) };
}
// a camera (Doodle Studio's yaw/pitch/dist/lens/target model) that shows board + presenter, front on
// and level (eye level, no tilt), the board about 76% of the frame's width (80% portrait). The target
// sits on his plane (y = 0); the board is farther away, so every point is checked at its own depth and
// the camera backs off until he and the whole board fit, then the shot is centred on them.
const fovs = (aspect, lens) => {
  const r = Math.PI / 180, vfov = aspect < 1 ? 2 * Math.atan(18 / lens) : 2 * Math.atan(Math.tan(Math.atan(18 / lens)) / aspect);
  return { tanV: Math.tan(vfov / 2), tanH: Math.tan(vfov / 2) * aspect, r };
};
export function framing(b, bunny, aspect, lens = 35) {
  const { tanV, tanH } = fovs(aspect, lens), yb = b.at[1], k = 0.95;
  const xs = [[b.at[0] - b.w / 2, yb], [b.at[0] + b.w / 2, yb], [bunny.minX - 0.04, 0], [bunny.maxX + 0.04, 0]];
  const zs = [[b.at[2] + b.h / 2 + 0.04, yb], [b.at[2] - b.h / 2 - 0.04, yb], [bunny.top + 0.06, 0], [-0.04, 0]];
  let D = Math.max(0.5, b.w / ((aspect < 1 ? 0.8 : 0.76) * 2 * tanH) - yb);
  const span = (pts, tan) => { let lo = -1e9, hi = 1e9; for (const [v, y] of pts) { const h = k * (D + y) * tan; lo = Math.max(lo, v - h); hi = Math.min(hi, v + h); } return [lo, hi]; };
  for (let i = 0; i < 80; i++) { const [a, c] = span(xs, tanH), [e, f] = span(zs, tanV); if (a <= c && e <= f) break; D *= 1.04; }
  const [a, c] = span(xs, tanH), [e, f] = span(zs, tanV);
  return { yaw: 0, pitch: 0, roll: 0, lens, dist: +D.toFixed(3), tx: +((a + c) / 2).toFixed(3), ty: 0, tz: +((e + f) / 2).toFixed(3) };
}
// the board alone, filling the frame (the cut-to-board angle)
export function boardShot(b, aspect, lens = 50) {
  const { tanV, tanH } = fovs(aspect, lens);
  // the camera's target stays on his plane (y = 0): the board is b.at[1] farther
  const dist = Math.max(b.w * 1.06 / 2 / tanH, b.h * 1.06 / 2 / tanV) - b.at[1];
  return { yaw: 0, pitch: 0, roll: 0, lens, dist: +dist.toFixed(3), tx: b.at[0], ty: 0, tz: b.at[2] };
}
