const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export function expressionBrow(name='') {
  return /angry|furious|villain|grumpy/i.test(name)?-.7:/shock|surpris|disbelief/i.test(name)?.7:/sad|worri|defensive/i.test(name)?.3:0;
}
export const browValue=(value,name)=>value == null || value>1 ? expressionBrow(name) : clamp(value,-1,1);
export function calibrateBrows(samples,eyeInput='left') {
  const channels=eyeInput==='left'?['L']:eyeInput==='right'?['R']:['L','R'];
  for(const side of channels) {
    const rest=samples.rest?.[side],up=samples.raised?.[side],down=samples.furrow?.[side];
    if(![rest,up,down].every(Number.isFinite)||up-rest<.06||rest-down<.04)
      throw Error('The raised and furrowed brows were too similar to resting. Try a clearer raise and gentle frown. Your previous calibration is kept.');
  }
  return {version:1,channels,...structuredClone(samples)};
}
export function calibratedBrow(value,side,calibration) {
  if(!calibration?.channels?.includes(side))return value;
  const rest=calibration.rest[side],delta=value-rest;
  const span=delta>=0?calibration.raised[side]-rest:rest-calibration.furrow[side];
  return Math.sign(delta)*clamp((Math.abs(delta)-.008)/Math.max(.02,span-.008),0,1);
}
export function medianBrows(samples) {
  const result={};
  for(const side of ['L','R']) {
    const sorted=samples.map(s=>s[side]).filter(Number.isFinite).sort((a,b)=>a-b);
    if(sorted.length<3)throw Error('Keep your face visible for a moment, then capture again.');
    result[side]=sorted[Math.floor(sorted.length/2)];
  }
  return result;
}
export function browPoint(point,side,eye,value) {
  const v=clamp(value,-1,1), x=point[0]-eye.at[0];
  // a frown (v<0) drops the whole brow and pulls its inner end down hard toward the nose, so it reads as a
  // real scowl, not a small dent; it still stops just above the eye so the eyes keep their size
  const end=clamp(point[1]+(v>=0?.25:-.17-(side==='L'?1:-1)*x*.95),eye.box[3]+.08,eye.box[3]+.90);
  return [point[0],point[1]+(end-point[1])*Math.abs(v)];
}
