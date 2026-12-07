// One rest-space home for each eye and the mouth. Expression art may change its
// shape and brows may rise, but the drawing's original page placement is ignored.
import { expressionBrow } from './eyebrows.js';
const cache = new WeakMap();
const clamp = (x,a,b) => Math.max(a,Math.min(b,x));
const points = it => it.pts || it.outer || [];
export function faceBounds(it) {
  const p=points(it);
  return [Math.min(...p.map(p=>p[0])),Math.min(...p.map(p=>p[1])),Math.max(...p.map(p=>p[0])),Math.max(...p.map(p=>p[1]))];
}
const center = b => [(b[0]+b[2])/2,(b[1]+b[3])/2];
const sideOf = b => b[2] < .15 ? 'L' : b[0] > -.15 ? 'R' : 'both';
const area = b => (b[2]-b[0])*(b[3]-b[1]);
function primary(items,side,reference=null) {
  let candidates=items.filter(it=>it.role==='eyes'&&it.kind==='stroke'&&it.gaze===-1&&sideOf(faceBounds(it))===side);
  if(reference)candidates=candidates.filter(it=>center(faceBounds(it))[1]<reference[1]+.4);
  const closed=candidates.filter(it=>it.closed);
  if(closed.length)candidates=closed;
  if(!candidates.length)candidates=items.filter(it=>it.role==='eyes'&&it.gaze===0&&sideOf(faceBounds(it))===side);
  return candidates.sort((a,b)=>area(faceBounds(b))-area(faceBounds(a)))[0];
}
export function anchoredFace(face) {
  if(cache.has(face))return cache.get(face);
  const neutral=face.items.filter(it=>it.face===0), eyes={};
  for(const side of ['L','R']) {
    const it=primary(neutral,side);if(!it){cache.set(face,face);return face;}
    const b=faceBounds(it);eyes[side]={box:b,at:center(b)};
  }
  const neutralMouth=neutral.find(it=>it.role==='mouth');
  const mouthAt=neutralMouth?center(faceBounds(neutralMouth)):[.035,3.43];
  const eyeBottom=Math.min(eyes.L.box[1],eyes.R.box[1]);
  const mouthMax=[Math.max(.7,(eyes.R.at[0]-eyes.L.at[0])*.75),Math.max(.25,2*(eyeBottom-.10-mouthAt[1]))];
  if(face.species==='frog') {
    // Frog's eyes live on moving eye bumps rather than this forehead layout.
    const result={...face,brows:[],placements:[],autoBrows:face.faces.map(expressionBrow),anchors:{eyes,mouth:mouthAt,mouthMax}};
    cache.set(face,result);return result;
  }
  const mouthGroups=new Map();
  for(const it of face.items)if(it.role==='mouth'||it.role==='speech') {
    const key=it.role+':'+(it.role==='mouth'?it.face:it.speech),b=faceBounds(it),was=mouthGroups.get(key);
    mouthGroups.set(key,was?[Math.min(was[0],b[0]),Math.min(was[1],b[1]),Math.max(was[2],b[2]),Math.max(was[3],b[3])]:b);
  }
  const grouped=new Map();for(const it of face.items)if(it.role==='eyes'){const group=grouped.get(it.face)||[];group.push(it);grouped.set(it.face,group);}
  const anchors=new Map();
  for(const [index,items] of grouped) {
    const a={};for(const side of ['L','R']) {const p=primary(items,side,eyes[side].at);a[side]=p?faceBounds(p):eyes[side].box;}
    anchors.set(index,a);
  }
  const placements=[], items=face.items.map(it=>{
    const b=faceBounds(it), at=center(b);let target=at,scale=[1,1],pivot=at,isBrow=false;
    if(it.role==='mouth'||it.role==='speech') {
      const group=mouthGroups.get(it.role+':'+(it.role==='mouth'?it.face:it.speech));pivot=center(group);
      target=mouthAt;
      scale=[Math.min(1,mouthMax[0]/Math.max(.001,group[2]-group[0])),Math.min(1,mouthMax[1]/Math.max(.001,group[3]-group[1]))];
    } else if(it.role==='eyes') {
      const side=sideOf(b);
      if(side!=='both') {
        const home=eyes[side],source=anchors.get(it.face)?.[side]||home.box, eyeAt=center(source);
        pivot=eyeAt;target=home.at;
        scale=[Math.min(1,(home.box[2]-home.box[0])*1.35/Math.max(.001,source[2]-source[0])),Math.min(1,(home.box[3]-home.box[1])*1.35/Math.max(.001,source[3]-source[1]))];
        // Independent high fills are brows. Keep their expressive tilt/curve,
        // while limiting separation from the eye and the ear-root boundary.
        const brow=it.gaze===-1&&at[1]>eyeAt[1]+.3&&b[1]>eyeAt[1]+.12;
        isBrow=brow;
        if(brow) {
          const moved=[home.at[0]+(at[0]-eyeAt[0])*scale[0],home.at[1]+(at[1]-eyeAt[1])*scale[1]];
          pivot=at;target=[clamp(moved[0],home.at[0]-.18,home.at[0]+.18),clamp(moved[1],home.box[3]+.16,home.box[3]+.65)];
          scale=[Math.min(scale[0],(home.box[2]-home.box[0])*1.1/Math.max(.001,b[2]-b[0])),Math.min(scale[1],.75/Math.max(.001,b[3]-b[1]))];
        }
      }
    }
    const transform=[scale[0],scale[1],target[0]-pivot[0]*scale[0],target[1]-pivot[1]*scale[1]];
    const map=p=>[p[0]*transform[0]+transform[2],p[1]*transform[1]+transform[3]];
    placements.push({kind:it.kind,role:it.role,face:it.face,gaze:it.gaze,speech:it.speech,bounds:b,transform,brow:isBrow});
    return {...it,pinnedBrow:isBrow,...(it.pts?{pts:it.pts.map(map)}:{outer:it.outer.map(map),holes:(it.holes||[]).map(h=>h.map(map))})};
  });
  const brows=[];
  for(const side of ['L','R']) {
    const source=items.find(it=>it.face===9&&it.pinnedBrow&&it.kind==='fill'&&sideOf(faceBounds(it))===side);
    if(!source)continue;
    const at=center(faceBounds(source)),home=eyes[side],map=p=>[p[0]-at[0]+home.at[0],(p[1]-at[1])*.65+home.box[3]+.35];
    brows.push({...source,role:'brow',side,face:-1,pinnedBrow:false,outer:source.outer.map(map),holes:(source.holes||[]).map(h=>h.map(map))});
  }
  const result={...face,items:items.filter(it=>!it.pinnedBrow||!brows.length).concat(brows),brows,autoBrows:face.faces.map(expressionBrow),speech_offsets_px:face.speech_offsets_px.map(()=>[0,0]),anchors:{eyes,mouth:mouthAt,mouthMax},placements};
  cache.set(face,result);return result;
}
