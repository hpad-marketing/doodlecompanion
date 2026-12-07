import { Matrix4, Vector3, Triangle } from 'three';
import { BunnyRig } from './rig.js';

const IDS = side => ['arm' + side, 'arm' + side + 'Forward', 'elbow' + side];
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const ORIGIN = new Vector3();

// A separate rig keeps candidate searches out of the rendered pose. Head volumes
// follow the posed head and ears. Arms use their actual smooth mesh,
// including triangle interiors, with a small extra clearance for the ink outline.
export class HandHeadLimit {
  constructor(view) {
    this.rig = new BunnyRig(view.data);
    this.head = view.meshes.find(m => /_head$/.test(m.name));
    this.parts = Object.fromEntries(['L','R'].map(side => [side, view.meshes.filter(m => new RegExp('_(hand|cuff|sleeve_fore)\\.' + side + '$').test(m.name)).map(mesh => ({ mesh, buffer: new Float32Array(mesh.count * 3), local: new Float64Array(mesh.count * 3) }))]));
    this.margin = Math.max(0.004, view.data.S * 0.055);
    const top = this.rig.bones.get('head')?.tailV.z || 0.74;
    this.regions = [[], [], []];
    if (this.head) for (let i = 0; i < this.head.cageCount; i++) {
      const x = this.head.cage[3*i], z = this.head.cage[3*i+2];
      if (z <= top + this.margin) this.regions[0].push(i);
      if (z >= top - 2*this.margin) this.regions[x < 0 ? 1 : 2].push(i);
    }
    this.headBuffer = this.head && new Float32Array(this.head.cage.length);
    this.inv = new Matrix4(); this.a = new Vector3(); this.b = new Vector3(); this.c = new Vector3(); this.q = new Vector3(); this.triangle = new Triangle();
    this.hints = {}; this.cacheKey = ''; this.cache = null;
  }
  prepare(values) {
    this.rig.pose(values); this.inv.copy(this.rig.A.get('head') || new Matrix4()).invert();
    this.rig.deformCage(this.head, this.headBuffer);
    this.volumes = this.regions.filter(ids => ids.length > 3).map(ids => {
      const points = ids.map(i => new Vector3().fromArray(this.headBuffer, 3*i).applyMatrix4(this.inv));
      const min = new Vector3(Infinity,Infinity,Infinity), max = new Vector3(-Infinity,-Infinity,-Infinity);
      for (const p of points) { min.min(p); max.max(p); }
      const boundsMin=min.clone().addScalar(-this.margin), boundsMax=max.clone().addScalar(this.margin);
      const center = min.add(max).multiplyScalar(.5), radius = max.sub(center).max(new Vector3(.002,.002,.002));
      radius.addScalar(this.margin);
      return { center, radius, min: boundsMin, max: boundsMax };
    });
  }
  hits(values, side) {
    this.rig.pose(values);
    for (const part of this.parts[side]) {
      this.rig.deform(part.mesh, part.buffer);
      const min = new Vector3(Infinity,Infinity,Infinity), max = new Vector3(-Infinity,-Infinity,-Infinity);
      for (let i=0;i<part.buffer.length;i+=3) { this.q.fromArray(part.buffer,i).applyMatrix4(this.inv); this.q.toArray(part.local,i); min.min(this.q); max.max(this.q); }
      for (const v of this.volumes) {
        if (max.x<v.min.x || min.x>v.max.x || max.y<v.min.y || min.y>v.max.y || max.z<v.min.z || min.z>v.max.z) continue;
        const read = (out, id) => out.fromArray(part.local,3*id).sub(v.center).divide(v.radius);
        for (let i=0;i<part.mesh.count;i++) {this.q.fromArray(part.local,3*i);if(this.q.x<v.min.x||this.q.x>v.max.x||this.q.y<v.min.y||this.q.y>v.max.y||this.q.z<v.min.z||this.q.z>v.max.z)continue;if(read(this.q,i).lengthSq()<1)return true;}
        const index=part.mesh.index;
        for(let i=0;i<index.length;i+=3) {
          this.a.fromArray(part.local,3*index[i]);this.b.fromArray(part.local,3*index[i+1]);this.c.fromArray(part.local,3*index[i+2]);
          if(Math.max(this.a.x,this.b.x,this.c.x)<v.min.x||Math.min(this.a.x,this.b.x,this.c.x)>v.max.x||Math.max(this.a.y,this.b.y,this.c.y)<v.min.y||Math.min(this.a.y,this.b.y,this.c.y)>v.max.y||Math.max(this.a.z,this.b.z,this.c.z)<v.min.z||Math.min(this.a.z,this.b.z,this.c.z)>v.max.z)continue;
          read(this.a,index[i]);read(this.b,index[i+1]);read(this.c,index[i+2]);
          if (Math.min(this.a.x,this.b.x,this.c.x)>1 || Math.max(this.a.x,this.b.x,this.c.x)<-1 || Math.min(this.a.y,this.b.y,this.c.y)>1 || Math.max(this.a.y,this.b.y,this.c.y)<-1 || Math.min(this.a.z,this.b.z,this.c.z)>1 || Math.max(this.a.z,this.b.z,this.c.z)<-1) continue;
          this.triangle.set(this.a,this.b,this.c).closestPointToPoint(ORIGIN,this.q);
          if(this.q.lengthSq()<1) {
            this.q.multiply(v.radius).add(v.center);
            if(this.q.x>=v.min.x&&this.q.x<=v.max.x&&this.q.y>=v.min.y&&this.q.y<=v.max.y&&this.q.z>=v.min.z&&this.q.z<=v.max.z) return true;
          }
        }
      }
    }
    return false;
  }
  limit(input, headFallback = true) {
    const key=JSON.stringify(Object.fromEntries(Object.entries(input).filter(([id])=>!['expression','gaze','mouth','blink','mouthOpen','mouthWidth','browL','browR','speechMode'].includes(id)&&!id.startsWith('cam.'))));
    if(key===this.cacheKey) return { ...this.cache, values:{...input,...this.cache.changed}, changed:{...this.cache.changed} };
    const values={...input}, changed={}, limited=[], unresolved=[];
    if(!this.head) return {values,changed,limited,unresolved};
    this.prepare(values);
    const directions=[[-1,0,0],[0,1,0],[-.707,.707,0],[1,0,0],[.707,.707,0],[0,-1,0],[0,0,-1],[0,.707,-.707],[0,0,1]];
    for(const side of ['L','R']) {
      if(!this.hits(values,side)) { delete this.hints[side]; continue; }
      const ids=IDS(side), base=ids.map(id=>Number(values[id]||0));
      // A lowered resting arm stays parked. Resolve contact by easing the head
      // back instead of repeatedly nudging the arm up/down as tracking changes.
      if (base.every(n=>Math.abs(n)<5) && Math.abs(values['elbow'+side+'Forward']||0)<5) { delete this.hints[side]; unresolved.push(side); continue; }
      const candidate = xyz => { const v={...values};ids.forEach((id,i)=>{const r=this.rig.range(id)||[-180,180];v[id]=clamp(xyz[i],...r);});return v; };
      let found=null;
      if(this.hints[side]) {const v=candidate(base.map((n,i)=>n+this.hints[side][i]*1.05));if(!this.hits(v,side))found=v;}
      for(let radius=5;radius<=165&&!found;radius+=10) for(const d of directions) {
        const v=candidate(base.map((n,i)=>n+d[i]*radius)); if(!this.hits(v,side)) {found=v;break;}
      }
      if(!found) for(const xyz of [[0,0,0],[90,0,0],[145,110,0],[-10,110,0],[90,-60,0]]) {const v=candidate(xyz);if(!this.hits(v,side)){found=v;break;}}
      if (!found) outer: for (const raise of [-10, 0, 30, 60, 90, 120, 145]) for (const forward of [-60, -30, 0, 30, 60, 90, 110]) for (const elbow of [0, 35, 70, 105, 140]) {
        const v = candidate([raise, forward, elbow]); if (!this.hits(v, side)) { found = v; break outer; }
      }
      if(!found) { unresolved.push(side); continue; }
      let lo=0,hi=1;
      for(let i=0;i<7;i++){const mid=(lo+hi)/2,v=candidate(base.map((n,j)=>n+(found[ids[j]]-n)*mid));if(this.hits(v,side))lo=mid;else hi=mid;}
      const t=Math.min(1,hi+.025),safe=candidate(base.map((n,i)=>n+(found[ids[i]]-n)*t));
      const chosen=this.hits(safe,side)?found:safe;
      this.hints[side]=ids.map((id,i)=>chosen[id]-base[i]);
      for(const id of ids) if(Math.abs(chosen[id]-(values[id]||0))>1e-6) {values[id]=chosen[id];changed[id]=chosen[id];}
      limited.push(side);
    }
    // At extreme neck angles the jaw can reach the elbow's fixed socket, where
    // no arm rotation can clear it. Ease the head back only as a last resort.
    if(unresolved.length && headFallback) for(const amount of [.75,.5,.25,0]) {
      const candidate={...input};for(const id of ['headNod','headYaw','rot','headForward']) candidate[id]=(input[id]||0)*amount;
      const result=this.limit(candidate,false);
      if(!result.unresolved.length) {
        const changed={};for(const [id,v] of Object.entries(result.values))if(v!==input[id])changed[id]=v;
        this.cacheKey=key;this.cache={...result,changed};return {...this.cache,values:{...result.values},changed:{...changed}};
      }
    }
    this.cacheKey=key;this.cache={values,changed,limited,unresolved};return {...this.cache,values:{...values},changed:{...changed}};
  }
}
