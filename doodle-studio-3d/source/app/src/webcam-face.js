export const FACE_CONTROLS = ['headYaw', 'headNod', 'rot', 'headForward', 'expression', 'blink', 'gaze', 'mouth', 'mouthOpen', 'mouthWidth', 'mouthTeeth', 'mouthAct', 'browL', 'browR', 'speechMode'];
import { mouthSample, mouthOpening, mouthDrawing } from './webcam-mouth.js';
import { calibratedBrow } from './eyebrows.js';
// Selected-eye compensation gives a comfortable partly-open eye a full-open
// drawing. The ignored eye never enters the blink measurement or its range.
export function eyeBlink(raw, settings = {}) {
  if (settings.eyeInput === 'open') return 0;
  const single = settings.eyeInput === 'left' || settings.eyeInput === 'right';
  const input = Number(settings.eyeLeeway);
  const allowance = Number.isFinite(input) ? clamp(input / 100, 0, .88) : single ? .65 : 0;
  return clamp(Math.round(clamp((raw - allowance) / ((single ? .98 : 1) - allowance), 0, 1) * 4), 0, 4);
}
// Scrunched eyes: a squint (or cheeks pushed up in a big laugh) lowers Bunny's lids a step or two. The eyes and
// the lid-tucked pupils keep their size; only the lid comes down. Off when his eyes are set to stay open.
export function squintLids(squint, cheek, settings = {}) {
  if (settings.eyeInput === 'open' || settings.squint === false) return 0;
  const s = Math.max(squint || 0, (cheek || 0) * .9), on = clamp(Number(settings.squintAt ?? 45) / 100, .2, .9);
  return s < on ? 0 : s < on + .22 ? 1 : 2;
}
export const EMOTIONS = { neutral: '00 Neutral', smile: '01 Happy', sad: '06 Sad', frown: '04 Angry', surprised: '09 Shock' };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Anatomical directions mapped to the mirrored camera preview.
export function eyeGaze(blends, input) {
  const eyes = input === 'left' || input === 'right'
    ? [input === 'left' ? 'Left' : 'Right'] : ['Left','Right'];
  const samples = [];
  for (const side of eyes) {
    const get = name => blends['eye'+name+side];
    if ((get('Blink') ?? 0) > .55) continue;
    const inward=get('LookIn'), outward=get('LookOut'), up=get('LookUp'), down=get('LookDown');
    if (![inward,outward,up,down].every(Number.isFinite)) continue;
    samples.push({x:(inward-outward)*(side==='Left'?1:-1),y:down-up});
  }
  if (!samples.length) return null;
  return {x:samples.reduce((sum,p)=>sum+p.x,0)/samples.length,y:samples.reduce((sum,p)=>sum+p.y,0)/samples.length};
}
export const GAZE_NAMES = ['Center','Left','Right','Up','Down','Up Left','Up Right','Down Left','Down Right'];
export class GazeTracker {
  reset() { this.x=0;this.y=0;this.h=0;this.v=0;this.index=0; }
  constructor() { this.reset(); }
  step(sample, center, enabled = true, amount = 1) {
    if (!enabled || amount === 0) { this.reset();return 0; }
    if (!sample) return this.index; // hold direction through blinks
    this.x+=(sample.x-(center?.x??0)-this.x)*.36;
    this.y+=(sample.y-(center?.y??0)-this.y)*.36;
    const axis=(v,last,threshold)=>Math.abs(v)>threshold || last!==0 && Math.sign(v)===last && Math.abs(v)>threshold*.60 ? Math.sign(v) : 0;
    this.h=axis(this.x * amount,this.h,.17);
    this.v=axis(this.y * amount,this.v,.22);
    this.index=[[5,3,6],[1,0,2],[7,4,8]][this.v+1][this.h+1];
    return this.index;
  }
}

export async function createFaceRecognizer() {
  const { FilesetResolver, FaceLandmarker } = await import('../vendor/mediapipe/vision_bundle.mjs');
  const base = new URL('../vendor/mediapipe/', import.meta.url);
  const files = await FilesetResolver.forVisionTasks(new URL('wasm', base).href);
  return FaceLandmarker.createFromOptions(files, { baseOptions: {
    modelAssetPath: new URL('face_landmarker.task', base).href, delegate: 'CPU' },
    runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true });
}

// Retarget only controls the Bunny actually has: discrete expressions/mouths and
// eyelid stages, plus bounded head angles. Body and camera are never included.
export function detectPout(sample, { open, jaw, smile, frown, cornerDrop, sensitivity = 1, rest, holding = false }) {
  if (open > (holding ? .34 : .27) || jaw > (holding ? .24 : .19) || smile > .20) return false;
  const relative = (key, baseline) => Math.max(0, sample[key] - (rest?.[key] ?? baseline));
  const shrug = relative('shrug',.03), roll = relative('roll',.04);
  const threshold = (holding ? .10 : .16)/Math.sqrt(sensitivity);
  const forward = Number.isFinite(sample.depth) && Number.isFinite(rest?.depth) && relative('depth',0) > .045;
  return shrug >= threshold*1.5 ||
    (shrug >= threshold && (roll >= .065 || forward || frown >= .045 || cornerDrop >= .025)) ||
    (roll > threshold*1.35 && (shrug >= .07 || forward));
}

export function readFace(result, faces, settings = {}) {
  if (!result.faceLandmarks?.[0] || !result.faceBlendshapes?.[0]) return null;
  const b = Object.fromEntries(result.faceBlendshapes[0].categories.map(c => [c.categoryName, c.score]));
  const mean = (a, c) => ((b[a] || 0) + (b[c] || 0)) / 2;
  const smileRead = mean('mouthSmileLeft', 'mouthSmileRight'), frown = mean('mouthFrownLeft', 'mouthFrownRight');
  // The smile score sags when the head tips up or turns (the model sees the mouth at an angle), which made a
  // held grin, and its teeth, drop out mid-take. Lift it back by how far the head is off the resting angle.
  const pm = result.facialTransformationMatrixes?.[0]?.data;
  const nodNow = pm ? Math.atan2(-pm[9], Math.hypot(pm[8], pm[10])) * 180 / Math.PI : 0, yawNow = pm ? Math.atan2(pm[8], pm[10]) * 180 / Math.PI : 0;
  const poseOff = clamp(Math.abs(nodNow - (settings.center?.headNod ?? nodNow)) / 45 + Math.abs(yawNow - (settings.center?.headYaw ?? yawNow)) / 70, 0, .45);
  const smile = clamp(smileRead / (1 - poseOff), 0, 1);
  // MediaPipe labels are the person's anatomical left/right. The video is
  // mirrored only for display, so compensation must use the unmirrored labels.
  const eye = (left, right) => settings.eyeInput === 'left' ? (b[left] || 0) :
    settings.eyeInput === 'right' ? (b[right] || 0) : settings.eyeInput === 'open' ? 0 : mean(left, right);
  const brow = eye('browDownLeft', 'browDownRight'), jaw = b.jawOpen || 0;
  const browSide = side => clamp((b.browInnerUp||0)*.6+(b['browOuterUp'+side]||0)*.75-(b['browDown'+side]||0)*.9,-1,1);
  const browSample={L:browSide('Left'),R:browSide('Right')};
  // Uncalibrated, a full frown only reads about -0.4 here (browDown rarely passes .5), which drew a small dent.
  // Frowns get 2.4x so a real scowl reaches -1; raises keep 1.3x. Calibration (rest/raised/furrow) still wins.
  const browGain=v=>settings.brows?.channels?.length?v:clamp(v<0?v*2.4:v*1.3,-1,1);
  const brows={L:browGain(calibratedBrow(browSample.L,'L',settings.brows)),R:browGain(calibratedBrow(browSample.R,'R',settings.brows))};
  const selectedBrow = settings.eyeInput === 'left' ? brows.L : settings.eyeInput === 'right' ? brows.R : null;
  const mouth = mouthSample(result), open = mouthOpening(mouth, settings.mouth) ?? 0;
  const sensitivity = clamp(Number(settings.expressionSensitivity ?? 150)/100,.5,3);
  const browLevel = selectedBrow ?? (brows.L+brows.R)/2;
  const calibrated = !!settings.brows?.channels?.length;
  const furrow = calibrated ? browLevel < -.28/sensitivity : brow > .30/sensitivity;
  const cornerDrop = mouth.cornerDrop == null ? 0 : mouth.cornerDrop-(settings.mouth?.calibration?.rest?.cornerDrop ?? 0);
  const downMouth = frown > .18/sensitivity || (open < .45 && cornerDrop > .045/sensitivity && frown > .025);
  const lips = result.faceLandmarks[0];
  const width = Math.hypot((lips[61]?.x ?? 0)-(lips[291]?.x ?? 0),(lips[61]?.y ?? 0)-(lips[291]?.y ?? 0));
  const depth = width > .015 && Number.isFinite(lips[13]?.z) && Number.isFinite(lips[14]?.z)
    ? (lips[13].z - lips[14].z)/width : null;
  const poutSample = { shrug:b.mouthShrugLower || 0, roll:b.mouthRollLower || 0, depth };
  const pout = detectPout(poutSample, { open, jaw, smile, frown, cornerDrop, sensitivity,
    rest:settings.center?.pout, holding:settings.holdingPout });
  // hysteresis: a smile starts above .40 but, once on, holds until it drops below .24, so it doesn't flicker
  const smileOn = (settings.smileHeld ? .24 : .40) / sensitivity;
  const emotion = open > .84 && smile < .35 ? 'surprised' : smile > smileOn ? 'smile' : pout ? 'sad' : furrow ? 'frown' : downMouth ? 'sad' : 'neutral';
  const m = result.facialTransformationMatrixes?.[0]?.data;
  const raw = m ? { headYaw: Math.atan2(m[8], m[10]) * 180 / Math.PI,
    headNod: Math.atan2(-m[9], Math.hypot(m[8], m[10])) * 180 / Math.PI,
    rot: Math.atan2(m[1], m[5]) * 180 / Math.PI } : { headYaw: 0, headNod: 0, rot: 0 };
  raw.pout = poutSample;
  raw.gaze = eyeGaze(b,settings.eyeInput);
  const points = result.faceLandmarks[0], left = points[33], right = points[263];
  if (left && right && [left.x,left.y,right.x,right.y].every(Number.isFinite))
    raw.headSpan = Math.hypot(left.x-right.x,left.y-right.y,(left.z||0)-(right.z||0));
  // distance to the webcam from the face model's own transform: unlike the eye span, it does not shrink when
  // the head turns or nods (the span did, which read as leaning back and slid Bunny's head off his neck)
  if (m && [m[12], m[13], m[14]].every(Number.isFinite)) { const d = Math.hypot(m[12], m[13], m[14]); if (d > 1) raw.dist = d; }
  const center = settings.center || raw, amount = settings.amount ?? 1;
  const forward = raw.dist > 1 && center.dist > 1 ? (1-raw.dist/center.dist)*30*amount
    : raw.headSpan > .02 && center.headSpan > .02 ? (1-center.headSpan/raw.headSpan)*30*amount : 0;
  const cheeky = emotion === 'smile' && smile > .35 && jaw < .23 && (mouth.gap == null || mouth.gap < .14);
  const mouthAct = cheeky ? 5 : emotion === 'smile' ? 1 : pout ? 2 : (emotion === 'sad' || emotion === 'frown') ? 3 : 0;
  const values = {
    headForward: clamp(forward,-5,8),
    headYaw: clamp(-(raw.headYaw - center.headYaw) * amount, -45, 45),
    headNod: clamp((raw.headNod - center.headNod) * amount, -18, 18),
    // Remove the comfortable resting tilt, not the whole roll channel. A user
    // who views with one eye can still deliberately lean toward either shoulder.
    rot: clamp(-(raw.rot - (settings.tiltMode === 'follow' ? 0 : (center.rot || 0))) * amount, -16, 16) || 0,
    mouthAct,
    expression: mouthAct ? 0 : Math.max(0, faces.indexOf(settings.map?.[emotion] || (emotion === 'frown' ? settings.map?.angry : null) || EMOTIONS[emotion])),
    blink: Math.max(eyeBlink(eye('eyeBlinkLeft', 'eyeBlinkRight'), settings), squintLids(eye('eyeSquintLeft', 'eyeSquintRight'), mean('cheekSquintLeft', 'cheekSquintRight'), settings)), gaze: 0,
    mouth: mouthDrawing(open), mouthOpen: open, mouthWidth: 1, mouthTeeth: (emotion === 'smile' ? settings.mouth?.smileTeeth !== false : emotion === 'sad' ? !!settings.mouth?.sadTeeth : emotion === 'frown' ? !!settings.mouth?.frownTeeth : false) ? 1 : 0, browL: selectedBrow ?? brows.L, browR: selectedBrow ?? brows.R, speechMode: 0,
  };
  return { values, raw, emotion, smile, frown, pout, jaw, mouthSample: mouth, browSample, eyeSample: { L: b.eyeBlinkLeft || 0, R: b.eyeBlinkRight || 0 } };
}
