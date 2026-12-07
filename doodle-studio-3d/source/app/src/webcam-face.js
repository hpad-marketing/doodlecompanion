export const FACE_CONTROLS = ['headYaw', 'headNod', 'rot', 'headForward', 'expression', 'blink', 'gaze', 'mouth', 'mouthOpen', 'mouthWidth', 'mouthTeeth', 'browL', 'browR', 'speechMode'];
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
export const EMOTIONS = { neutral: '00 Neutral', smile: '01 Happy', sad: '06 Sad', frown: '04 Angry', surprised: '09 Shock' };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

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
export function readFace(result, faces, settings = {}) {
  if (!result.faceLandmarks?.[0] || !result.faceBlendshapes?.[0]) return null;
  const b = Object.fromEntries(result.faceBlendshapes[0].categories.map(c => [c.categoryName, c.score]));
  const mean = (a, c) => ((b[a] || 0) + (b[c] || 0)) / 2;
  const smile = mean('mouthSmileLeft', 'mouthSmileRight'), frown = mean('mouthFrownLeft', 'mouthFrownRight');
  // MediaPipe labels are the person's anatomical left/right. The video is
  // mirrored only for display, so compensation must use the unmirrored labels.
  const eye = (left, right) => settings.eyeInput === 'left' ? (b[left] || 0) :
    settings.eyeInput === 'right' ? (b[right] || 0) : settings.eyeInput === 'open' ? 0 : mean(left, right);
  const brow = eye('browDownLeft', 'browDownRight'), jaw = b.jawOpen || 0;
  const browSide = side => clamp((b.browInnerUp||0)*.6+(b['browOuterUp'+side]||0)*.75-(b['browDown'+side]||0)*.9,-1,1);
  const browSample={L:browSide('Left'),R:browSide('Right')};
  const brows={L:calibratedBrow(browSample.L,'L',settings.brows),R:calibratedBrow(browSample.R,'R',settings.brows)};
  const selectedBrow = settings.eyeInput === 'left' ? brows.L : settings.eyeInput === 'right' ? brows.R : null;
  const mouth = mouthSample(result), open = mouthOpening(mouth, settings.mouth) ?? 0;
  const sensitivity = clamp(Number(settings.expressionSensitivity ?? 150)/100,.5,3);
  const browLevel = selectedBrow ?? (brows.L+brows.R)/2;
  const calibrated = !!settings.brows?.channels?.length;
  const furrow = calibrated ? browLevel < -.28/sensitivity : brow > .30/sensitivity;
  const cornerDrop = mouth.cornerDrop == null ? 0 : mouth.cornerDrop-(settings.mouth?.calibration?.rest?.cornerDrop ?? 0);
  const downMouth = frown > .18/sensitivity || (open < .45 && cornerDrop > .045/sensitivity && frown > .025);
  const emotion = open > .84 && smile < .35 ? 'surprised' : smile > .40/sensitivity ? 'smile' : furrow ? 'frown' : downMouth ? 'sad' : 'neutral';
  const m = result.facialTransformationMatrixes?.[0]?.data;
  const raw = m ? { headYaw: Math.atan2(m[8], m[10]) * 180 / Math.PI,
    headNod: Math.atan2(-m[9], Math.hypot(m[8], m[10])) * 180 / Math.PI,
    rot: Math.atan2(m[1], m[5]) * 180 / Math.PI } : { headYaw: 0, headNod: 0, rot: 0 };
  const points = result.faceLandmarks[0], left = points[33], right = points[263];
  if (left && right && [left.x,left.y,right.x,right.y].every(Number.isFinite))
    raw.headSpan = Math.hypot(left.x-right.x,left.y-right.y,(left.z||0)-(right.z||0));
  const center = settings.center || raw, amount = settings.amount ?? 1;
  const forward = raw.headSpan > .02 && center.headSpan > .02 ? (1-center.headSpan/raw.headSpan)*30*amount : 0;
  const values = {
    headForward: clamp(forward,-5,8),
    headYaw: clamp(-(raw.headYaw - center.headYaw) * amount, -45, 45),
    headNod: clamp((raw.headNod - center.headNod) * amount, -18, 18),
    // Remove the comfortable resting tilt, not the whole roll channel. A user
    // who views with one eye can still deliberately lean toward either shoulder.
    rot: clamp(-(raw.rot - (settings.tiltMode === 'follow' ? 0 : (center.rot || 0))) * amount, -16, 16) || 0,
    expression: Math.max(0, faces.indexOf(settings.map?.[emotion] || (emotion === 'frown' ? settings.map?.angry : null) || EMOTIONS[emotion])),
    blink: eyeBlink(eye('eyeBlinkLeft', 'eyeBlinkRight'), settings), gaze: 0,
    mouth: mouthDrawing(open), mouthOpen: open, mouthWidth: 1, mouthTeeth: (emotion === 'smile' ? settings.mouth?.smileTeeth !== false : emotion === 'sad' ? !!settings.mouth?.sadTeeth : emotion === 'frown' ? !!settings.mouth?.frownTeeth : false) ? 1 : 0, browL: selectedBrow ?? brows.L, browR: selectedBrow ?? brows.R, speechMode: 0,
  };
  return { values, raw, emotion, smile, frown, jaw, mouthSample: mouth, browSample, eyeSample: { L: b.eyeBlinkLeft || 0, R: b.eyeBlinkRight || 0 } };
}
