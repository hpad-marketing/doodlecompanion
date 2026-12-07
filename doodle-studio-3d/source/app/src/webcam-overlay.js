// Only draw confirmed tracking, never the pose model's guessed hidden limbs.
export class BodyOverlay {
  constructor() { this.reset(); }
  reset() { this.groups = new Map(); }
  sample(sample, now, swap = false) {
    const p = sample?.points;
    if (!p) { this.reset(); return []; }
    const valid = i => p[i] && (p[i].visibility ?? 1) >= .75 && [p[i].x,p[i].y].every(Number.isFinite) && p[i].x >= 0 && p[i].x <= 1 && p[i].y >= 0 && p[i].y <= 1;
    const out = [];
    const draw = (key, ids, links, confirmed, delay = 0) => {
      if (!confirmed || !ids.every(valid)) { this.groups.delete(key); return; }
      let state = this.groups.get(key);
      if (!state || now-state.time > 300) { state={start:now,time:now,points:new Map(ids.map(i=>[i,{x:p[i].x,y:p[i].y}]))};this.groups.set(key,state); }
      const alpha=1-Math.exp(-Math.max(0,now-state.time)/65);
      for(const i of ids) { const q=state.points.get(i);q.x+=(p[i].x-q.x)*alpha;q.y+=(p[i].y-q.y)*alpha; }
      state.time=now;
      if(now-state.start<delay)return;
      for(const [a,b] of links)out.push([{...state.points.get(a)},{...state.points.get(b)}]);
    };
    draw('shoulders',[11,12],[[11,12]],true);
    draw('torso',[11,12,23,24],[[11,23],[12,24],[23,24]],sample.torso);
    for(const [side,ids] of [['L',[11,13,15]],['R',[12,14,16]]]) {
      const target=swap?(side==='L'?'R':'L'):side,status=sample.armStatus?.[target];
      const confirmed=status?.shoulder&&status?.elbow&&status?.wrist&&status?.handSupported!==false&&sample.arms?.includes(target);
      draw(side,ids,[[ids[0],ids[1]],[ids[1],ids[2]]],confirmed,100);
    }
    return out;
  }
}
