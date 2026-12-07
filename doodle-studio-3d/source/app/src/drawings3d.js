// Scene drawings in the live 3D view: the same lines Blender draws (host/blender/lib/drawings.py),
// standing in the world, drawing on and boiling at the playhead.
import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { COLOURS, INK_PX_1920, brushWidth, BOIL_PX_1920, WAVE_PX_1920, stateAt, local, partial, boil, hash } from './drawings.js';

export class DrawingStage {
  constructor(view) {
    this.view = view;
    this.root = new THREE.Group(); this.root.name = 'drawings';
    view.scene.add(this.root);
    this.mats = Object.fromEntries(Object.entries(COLOURS).map(([k, c]) => {
      const m = new LineMaterial({ color: new THREE.Color(c).getHex(), linewidth: 4, worldUnits: false });
      m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2;
      return [k, m];
    }));
    this.recs = new Map();
    const U = view.outlineUniforms;
    this.inkSync = (material, width) => {
      material.resolution.copy(U.res.value);
      material.linewidth = U.inkPx.value * width / INK_PX_1920;
      material.uniformsNeedUpdate = true;
    };
  }
  // drawings: the shot's drawings; t: frame
  sync(drawings = [], t = 0) {
    const live = new Set();
    for (const d of drawings) {
      if (d.layer !== 'scene' || !d.world) continue;
      live.add(d.id);
      let rec = this.recs.get(d.id);
      const key = JSON.stringify([d.world, d.rot, d.aspect, d.colour, d.fill]);
      if (!rec || rec.key !== key || rec.strokes !== d.strokes) {
        if (rec) this.dispose(rec);
        const obj = d.fill
          ? new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: COLOURS[d.colour] || COLOURS.ink, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }))
          : new LineSegments2(new LineSegmentsGeometry(), (this.mats[d.colour] || this.mats.ink).clone());
        if (!d.fill) obj.onBeforeRender = () => this.inkSync(obj.material, rec.width);
        obj.raycast = () => {};
        obj.frustumCulled = false;
        rec = { key, strokes: d.strokes, obj, sig: null, base: local(d) };
        this.root.add(obj); this.recs.set(d.id, rec);
      }
      rec.width = brushWidth(d.brushWidth);
      const st = stateAt(d, t);
      if (!st) { rec.obj.visible = false; rec.sig = null; continue; }
      const sig = `${st.p.toFixed(4)}:${st.v}:${st.noise}:${d.size}`;
      if (sig === rec.sig) continue;
      rec.sig = sig;
      // local units are drawing heights; the boil is in px on a 1920 frame, so per drawing height
      const per = 1 / Math.max(0.02, d.size || 0.3) / 1920;
      const pts = boil(partial(rec.base, st.p, d.fill), st.v, st.noise * BOIL_PX_1920 * per, hash(d.id), WAVE_PX_1920 * per);
      const { at, r, u, h } = d.world, arr = [];
      const W = ([x, y]) => [at[0] + (r[0] * x + u[0] * y) * h, at[1] + (r[1] * x + u[1] * y) * h, at[2] + (r[2] * x + u[2] * y) * h];
      for (const path of pts) {
        if (d.fill) {
          const contour = path.map(([x, y]) => new THREE.Vector2(x, y));
          for (const triangle of THREE.ShapeUtils.triangulateShape(contour, [])) {
            for (const index of triangle) arr.push(...W(path[index]));
          }
        } else {
          for (let j = 1; j < path.length; j++) arr.push(...W(path[j - 1]), ...W(path[j]));
        }
      }
      if (!arr.length) { rec.obj.visible = false; continue; }
      if (d.fill) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
        rec.obj.geometry.dispose();
        rec.obj.geometry = geometry;
      } else {
        rec.obj.geometry.setPositions(arr);
      }
      rec.obj.visible = true;
    }
    for (const [id, rec] of this.recs) if (!live.has(id)) { this.dispose(rec); this.recs.delete(id); }
  }
  dispose(rec) {
    this.root.remove(rec.obj);
    rec.obj.geometry.dispose();
    rec.obj.material.dispose();
  }
}
