import { tongueDetector } from './webcam-tongue.js';
import { BodyOverlay } from './webcam-overlay.js';
import { calibrateBrows, medianBrows } from './eyebrows.js';
// Camera frames and inference stay on this device. Assets are bundled, not fetched
// from a CDN. Starting and stopping the camera are explicit user actions.
import { HANDS, bunnyPresets, BODY_NAMES, bodyValues, valuesForMode, FACE_IDS, YOUTUBE_SHORTCUTS } from './webcam-presets.js';
import { GazeTracker, GAZE_NAMES, createFaceRecognizer, readFace, FACE_CONTROLS, EMOTIONS } from './webcam-face.js';
import { ARM_CONTROLS, DESK_POSE } from './webcam-tabletop.js';
import { createBodyRecognizer, bodySample, bodyRetarget, BODY_CONTROLS, armFeedback } from './webcam-body.js';
import { performancePanel } from './webcam-performance.js';
import { movableWebcamPanel } from './webcam-panel.js';
import { proximityPush } from './webcam-perspective.js';
import { MouthTracker, medianMouth, mouthCalibration, phoneticCalibration } from './webcam-mouth.js';
export const GESTURES = Object.freeze({ Open_Palm: 'Open palm', Closed_Fist: 'Fist',
  Pointing_Up: 'Point up', Thumb_Up: 'Thumbs up', Thumb_Down: 'Thumbs down',
  Victory: 'Peace sign', ILoveYou: 'I love you' });

// A gesture fires once after a steady hold, then must change or be released.
export function gestureGate(hold = 350, release = 250, confidence = 0.7) {
  let candidate = '', since = 0, fired = '', absent = null;
  const check = (name, score, now) => {
    const valid = Object.hasOwn(GESTURES, name) && score >= confidence;
    check.state = { name: valid ? name : '', progress: 0, score };
    if (!valid) {
      candidate = ''; absent ??= now;
      if (now - absent >= release) fired = '';
      return null;
    }
    absent = null;
    if (candidate !== name) { candidate = name; since = now; }
    check.state.progress = Math.min(1, (now - since) / hold);
    if (now - since < hold || fired === name) return null;
    fired = name;
    return name;
  };
  check.state = { name: '', progress: 0, score: 0 };
  return check;
}

export async function createRecognizer({ numHands = 1 } = {}) {
  const { FilesetResolver, GestureRecognizer } = await import('../vendor/mediapipe/vision_bundle.mjs');
  const assets = new URL('../vendor/mediapipe/', import.meta.url);
  const vision = await FilesetResolver.forVisionTasks(new URL('wasm', assets).href);
  return GestureRecognizer.createFromOptions(vision, {
    baseOptions: { modelAssetPath: new URL('gesture_recognizer.task', assets).href, delegate: 'CPU' },
    runningMode: 'VIDEO', numHands,
    minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.6,
  });
}

let active;
export const webcamSession=()=>active;
export function stopWebcam() { active?.close(); }

export function openWebcam(ctx, services = {}) {
  if (active) { active.box.focus(); return active; }
  const { h } = ctx, scene = ctx.scene(), shot = ctx.shot(), character = ctx.character();
  const valid = () => ctx.scene() === scene && ctx.shot() === shot && ctx.character() === character;
  const presets = character === 'bunny' ? bunnyPresets(ctx.faces?.() || []) : {};
  if (!scene.webcamCameraTemplate) {
    try {
      const personal = JSON.parse(localStorage.getItem('ds3d.webcam.templates') || '[]').find(t => t.character === character && t.name === 'My Bunny performance');
      if (personal) {
        ctx.pushUndo('Use personal performance setup');
        for (const [key, value] of Object.entries(personal.setup || {})) if (value !== null && scene[key] == null) scene[key] = structuredClone(value);
        scene.webcamCameraTemplate = structuredClone(personal); scene.webcamCameraTemplate.setup ||= {}; ctx.changed();
      }
    } catch {}
  }

  let preferredEye = 'left', preferredTilt = 'upright';
  try { preferredEye = localStorage.getItem('ds3d.webcam.eyeInput') || 'left'; preferredTilt = localStorage.getItem('ds3d.webcam.tiltMode') || 'upright'; } catch {}
  if (!['upright', 'follow'].includes(preferredTilt)) preferredTilt = 'upright';
  if (!['left', 'right', 'both', 'open'].includes(preferredEye)) preferredEye = 'left';
  if (!scene.webcamFaceSettings?.eyeInput) {
    ctx.pushUndo('Eye tracking compensation');
    scene.webcamFaceSettings = { ...scene.webcamFaceSettings, eyeInput: preferredEye }; ctx.changed();
  }
  if (!scene.webcamFaceSettings.tiltMode) {
    ctx.pushUndo('Head tilt normalization'); scene.webcamFaceSettings.tiltMode = preferredTilt; ctx.changed();
  }
  // First use is ready to perform. Never replace the user's existing assignments.
  if (character === 'bunny' && !scene.webcamBunnySetup) {
    ctx.pushUndo('Set up Bunny webcam poses');
    scene.webcamPoses = { ...presets, ...scene.webcamPoses };
    scene.webcamBunnySetup = 1; ctx.changed();
  }
  if (character === 'bunny' && !scene.webcamYouTubeSetup) {
    ctx.pushUndo('YouTube performance shortcuts'); scene.webcamMotions ||= {}; scene.webcamActions ||= {};
    for (const [key, action] of Object.entries(YOUTUBE_SHORTCUTS)) if (!scene.webcamMotions[key] && scene.webcamActions[key] !== 'pose') { scene.webcamMotions[key] = { ...action }; scene.webcamActions[key] = 'motion'; }
    scene.webcamMotionTriggers ??= true; scene.webcamMotionOptions ||= { face: true, arms: false, inPlace: true }; scene.webcamYouTubeSetup = 1; ctx.changed();
  }
  let stream, recognizer, closed = false, starting = false, recording = false, taking = false, took = false;
  let disposePanel = null;
  let generation = 0, raf = 0, originalPreview = null, restorePlayback, activeKey = '', changes = 0;
  let lastEmotion = 'neutral', teethSeen = 0;
  let gate, lastVideo = -1, lastInfer = -Infinity, lastFrame = -Infinity, inferMs = 20, camFrameMs = 33;
  // how late a reading is by the time it is keyed: one camera frame (exposure + transfer) plus the model's time
  const mouthLeadMs = () => Math.round(camFrameMs + inferMs);
  let mode = ['follow', 'tabletop', 'mimic'].includes(scene.webcamMode) ? scene.webcamMode : 'follow', faceCenter = scene.webcamFaceSettings.center || scene.webcamCameraTemplate?.calibration?.faceCenter || null, faceSmooth = null, faceRaw = null;
  if (scene.webcamMode !== mode) { scene.webcamMode = mode; ctx.changed(); }
  let lastFaceSample = -1;
  const mouthTracker = new MouthTracker();
  let mouthSamples = [], mouthStage = '', mouthRest = null, phoneticSamples = {};
  let browSamples = [], browStage = '', browCaptures = {};
  let eyeSamples = [];
  let tableEngine = null, tableInput = {}, tableLimited = 0;
  let bodyEngine = null, bodyInput = null, poseOverride = null;
  const armValues = values => Object.fromEntries(Object.entries(values).filter(([id]) => ARM_CONTROLS.includes(id)));
  const entries = () => scene.webcamPoses || {};
  const status = h('p', { class: 'wc-status', role: 'status', 'aria-live': 'polite' },
    '');
  const ready = h('p', { class: 'wc-ready', 'aria-live': 'polite' });
  const timelineHint = h('span', { class: 'of', 'data-wc': 'record-guide' });
  const shortcutGuide = h('div', { class: 'wc-shortcut-guide', 'aria-label': 'Hand shortcut guide' });
  const say = text => { status.textContent = text; };
  const video = h('video', { autoplay: true, muted: true, playsinline: true, 'aria-label': 'Webcam preview' }); video.muted = true;
  const bodyOverlay = new BodyOverlay();
  const skeleton = h('canvas', { 'aria-hidden': true });
  const cameraEmpty = h('span', { class: 'wc-camera-empty' }, 'Camera off');
  const cameraView = h('div', { class: 'wc-video' }, video, skeleton, cameraEmpty);
  const detected = h('strong', { 'data-wc': 'detected' }, 'No camera yet');
  const confidence = h('span', { class: 'wc-muted', 'data-wc': 'confidence' }, 'Face and shortcut detection appear here');
  const progress = h('progress', { max: 1, value: 0, 'aria-label': 'Gesture hold progress' });
  const poseNow = h('strong', { 'data-wc': 'pose' }, 'Live performance');
  const clearance = h('span', { class: 'wc-muted', 'data-wc': 'head-clearance' });
  const modes = h('div', { class: 'wc-tracking', role: 'group', 'aria-label': 'Performance tracking' });
  const shortcutStatus = h('span', { class: 'wc-muted', 'data-wc': 'shortcut-status', 'aria-live': 'polite' });
  const recordTime = h('span', { class: 'wc-muted', 'data-wc': 'record-time' });
  const device = h('select', { 'aria-label': 'Camera', onchange: () => { say('Camera selected. Click Start camera.'); } }, h('option', { value: '' }, 'Default camera'));
  const detection = h('select', { 'aria-label': 'Detection speed', onchange: () => { resetGate(); } },
    h('option', { value: 'balanced' }, 'Balanced'), h('option', { value: 'responsive' }, 'Responsive'), h('option', { value: 'steady' }, 'Steady'));
  const captureMode=h('select',{'aria-label':'Take capture'},h('option',{value:'audio',selected:scene.webcamTakeMode!=='camera'},'Camera + voice'),h('option',{value:'camera',selected:scene.webcamTakeMode==='camera'},'Camera only · keep existing voice'));
  captureMode.addEventListener('change',()=>{ctx.pushUndo('Take capture mode');scene.webcamTakeMode=captureMode.value;ctx.changed();});
  const from = h('select', { 'aria-label': 'Record from' }, h('option', { value: 'start' }, 'Beginning of shot'), h('option', { value: 'playhead' }, 'Current playhead'), h('option', { value: 'range' }, 'Marked In → Out'));
  const headAmount = h('input', { type: 'range', min: 0, max: 200, value: scene.webcamFaceSettings?.headAmount ?? 100, 'aria-label': 'Head movement' });
  const smoothAmount = h('input', { type: 'range', min: 0, max: 90, value: scene.webcamFaceSettings?.smoothing ?? 50, 'aria-label': 'Face smoothing' });
  const expressionSensitivity = h('input', { type: 'range', min: 50, max: 300, value: scene.webcamFaceSettings.expressionSensitivity ?? 150, 'aria-label': 'Expression sensitivity' });
  const mouthSensitivity = h('input', { type: 'range', min: 50, max: 300, step: 5, value: scene.webcamFaceSettings?.mouth?.sensitivity ?? 115, 'aria-label': 'Mouth sensitivity' });
  // beard and moustache: a gate that keeps the mouth shut below it, and which part of the face to read
  const mouthGate = h('input', { type: 'range', min: 0, max: 40, step: 1, value: Math.round((scene.webcamFaceSettings?.mouth?.gate ?? 0) * 100), 'aria-label': 'Closed below', title: 'Readings under this count as a closed mouth. Raise it if his mouth stays a little open when yours is shut.' });
  const mouthGateOut = h('output', {}, mouthGate.value + '%');
  const mouthRead = h('select', { 'aria-label': 'Read the mouth from', title: 'A moustache can hide the lip line and a beard the jaw: try each and keep the one whose closed mouth reads 0%.' },
    ...[['both', 'Lips + jaw'], ['gap', 'Lips only'], ['jaw', 'Jaw only']].map(([v, n]) => h('option', { value: v, selected: (scene.webcamFaceSettings?.mouth?.read || 'both') === v }, n)));
  const saveMouthRead = () => { scene.webcamFaceSettings.mouth = { ...scene.webcamFaceSettings.mouth, gate: +mouthGate.value / 100, read: mouthRead.value }; mouthGateOut.textContent = mouthGate.value + '%'; ctx.changed(); };
  mouthGate.addEventListener('input', saveMouthRead); mouthRead.addEventListener('change', () => { saveMouthRead(); });
  const mouthLook = (key, label, fallback) => {
    const teeth = h('input', {
      type: 'checkbox', checked: !!(scene.webcamFaceSettings.mouth?.[key] ?? fallback),
      onchange: () => {
        ctx.pushUndo('Change mouth look');
        scene.webcamFaceSettings.mouth = { ...scene.webcamFaceSettings.mouth, [key]: teeth.checked };
        ctx.changed();
      }
    });
    return h('label', { class: 'wc-check' }, teeth, `Show teeth: ${label}`);
  };
  let manualTongue=false, tongueBefore=null;
  let detectTongue=tongueDetector();
  const tongueTracking=h('input',{type:'checkbox',checked:scene.webcamFaceSettings.trackTongue!==false,'aria-label':'Track tongue out',
    onchange:e=>{scene.webcamFaceSettings.trackTongue=e.target.checked;detectTongue=tongueDetector();ctx.changed();}});
  const tongueButton=h('button',{'aria-pressed':'false',onclick:e=>{
    manualTongue=!manualTongue;
    e.currentTarget.setAttribute('aria-pressed',String(manualTongue));
    if (manualTongue) {
      originalPreview ??= ctx.previewSnapshot();
      const before=ctx.rigValues();
      tongueBefore=Object.fromEntries(['mouth','mouthAct','mouthOpen','mouthWidth'].map(id=>[id,before[id]]));
      ctx.applyPose({mouth:2,mouthAct:4,mouthOpen:.5,mouthWidth:1},false);
      poseNow.textContent='Tongue out';
    } else if (tongueBefore) {
      ctx.applyPose(tongueBefore,false);
      tongueBefore=null;
      poseNow.textContent='Live performance';
    }
  }},'Tongue out');
  const smileMouth = mouthLook('smileTeeth', 'Smile mouth', true), sadMouth = mouthLook('sadTeeth', 'Sad mouth', false), frownMouth = mouthLook('frownTeeth', 'Frown mouth', false);
  const eyeInput = h('select', { 'aria-label': 'Eye control' },
    ...[['left', 'Use my left eye · ignore my right eye'], ['both', 'Use both eyes'], ['right', 'Use my right eye · ignore my left eye'], ['open', 'Keep Bunny’s eyes open']].map(([key, label]) =>
      h('option', { value: key, selected: key === scene.webcamFaceSettings.eyeInput }, label)));
  const eyeLeeway = h('input', { type: 'range', min: 0, max: 88, step: 1, value: scene.webcamFaceSettings.eyeLeeway ?? (['left','right'].includes(scene.webcamFaceSettings.eyeInput) ? 65 : 0), 'aria-label': 'Open-eye allowance' });
  const eyeHelp = h('p', { class: 'wc-note', 'data-wc': 'eye-status', role: 'status' }, 'Keep your right eye closed if comfortable. A partly open left eye can fully open Bunny’s eyes. Higher allowance is more forgiving; closing the left eye still blinks.');
  const eyeLevel = h('span', { class: 'wc-muted', 'data-wc': 'eye-level' }, 'Open-eye allowance: ' + eyeLeeway.value + '%');
  const captureEye = h('button', { onclick: () => {
    if (!recognizer || recording || ctx.playing()) return say('Start the camera and pause the timeline to set your comfortable open eye.');
    if (!['left','right'].includes(eyeInput.value)) return say('Choose Use my left eye or Use my right eye first.');
    const side = eyeInput.value === 'left' ? 'L' : 'R';
    const samples = eyeSamples.filter(s => performance.now() - s.at < 1000).map(s => s[side]).sort((a,b) => a-b);
    if (samples.length < 3) return say('Keep your face visible briefly, then try again.');
    const baseline = samples[Math.floor(samples.length / 2)];
    if (baseline > .88) return say('Open your selected eye a little, as comfortably as you can, then click again.');
    eyeLeeway.value = Math.min(88, Math.round((baseline + .08) * 100));
    saveFaceSettings(); faceSmooth = null; eyeLevel.textContent = 'Open-eye allowance: ' + eyeLeeway.value + '%';
    eyeHelp.textContent = 'Comfortable open eye learned. Bunny’s eyes open fully here. Save my setup keeps this with your mouth and eyebrow calibration.';
  } }, 'Use this as my open eye');
  eyeLeeway.addEventListener('input', () => { eyeLevel.textContent = 'Open-eye allowance: ' + eyeLeeway.value + '%'; });
  eyeLeeway.addEventListener('change', () => { saveFaceSettings(); faceSmooth = null; });
  const tiltMode = h('select', { 'aria-label': 'Head tilt behavior' }, ...[['upright', 'Normalize resting tilt · follow my movement'], ['follow', 'Follow full camera tilt']].map(([key, label]) => h('option', { value: key, selected: key === (scene.webcamFaceSettings.tiltMode || preferredTilt) }, label)));
  const saveFaceSettings = () => {
    ctx.pushUndo('Face tracking settings');
    scene.webcamFaceSettings = { ...scene.webcamFaceSettings, headAmount: +headAmount.value, smoothing: +smoothAmount.value, expressionSensitivity: +expressionSensitivity.value, eyeInput: eyeInput.value, eyeLeeway: +eyeLeeway.value, tiltMode: tiltMode.value,
      mouth: { ...scene.webcamFaceSettings.mouth, sensitivity: +mouthSensitivity.value } };
    try { localStorage.setItem('ds3d.webcam.eyeInput', eyeInput.value); localStorage.setItem('ds3d.webcam.tiltMode', tiltMode.value); } catch {}
    ctx.changed();
  };
  expressionSensitivity.addEventListener('change', saveFaceSettings);
  eyeInput.addEventListener('change', () => { eyeSamples = []; gazeTracker.reset(); eyeLeeway.value = ['left','right'].includes(eyeInput.value) ? 65 : 0; eyeLevel.textContent = 'Open-eye allowance: ' + eyeLeeway.value + '%'; saveFaceSettings(); say(eyeInput.value === 'left' ? 'Your right eye is ignored. Your left eye controls Bunny’s eyelids.' : 'Eye control updated.'); });
  tiltMode.addEventListener('change', () => { saveFaceSettings(); faceSmooth = null; say(tiltMode.value === 'upright' ? 'Resting tilt is neutral. Bunny follows sideways tilts, turns and nods from that alignment.' : 'Bunny follows your full sideways camera tilt, including your resting angle.'); });
  headAmount.addEventListener('change', saveFaceSettings); smoothAmount.addEventListener('change', saveFaceSettings);
  mouthSensitivity.addEventListener('change', () => { saveFaceSettings(); mouthTracker.reset(); });
  const mouthFeedback = h('span', { class: 'wc-muted', 'data-wc': 'mouth-level' }, 'Mouth tracking uses jaw and inner lips');
  const mouthHelp = h('p', { class: 'wc-note', 'data-wc': 'mouth-calibration-status', role: 'status' }, scene.webcamFaceSettings.mouth?.calibration ? 'Mouth calibration loaded.' : 'Moustache or beard? Teach closed lips, Ah, Ee and Oo. Sound is optional; only mouth measurements are saved.');
  const cancelMouth = h('button', { hidden: true, onclick: () => cancelMouthCalibration() }, 'Cancel mouth calibration');
  const calibrateMouth = h('button', { onclick: () => {
    if (!recognizer) return say('Start the camera before calibrating your mouth.');
    if (recording || ctx.playing()) return say('Pause the timeline before calibrating your mouth.');
    try {
      if (!mouthStage) {
        mouthStage = 'rest'; mouthSamples = []; phoneticSamples = {}; cancelMouth.hidden = false;
        calibrateMouth.textContent = 'Capture relaxed mouth';
        mouthHelp.textContent = '1 of 4 · Relax your lips and keep them gently closed for a moment, then click Capture relaxed mouth.';
      } else {
        const sample = medianMouth(mouthSamples.filter(s => performance.now()-s.at < 1000));
        phoneticSamples[mouthStage] = sample;
        if (mouthStage === 'rest') {
          mouthRest = sample; mouthStage = 'ah'; mouthSamples = [];
          calibrateMouth.textContent = 'Capture Ah';
          mouthHelp.textContent = '2 of 4 · Say or silently shape “ah” as in father. Open comfortably, hold it, then Capture Ah.';
        } else if (mouthStage === 'ah') {
          mouthCalibration(mouthRest,sample); mouthStage = 'ee'; mouthSamples = [];
          calibrateMouth.textContent = 'Capture Ee';
          mouthHelp.textContent = '3 of 4 · Shape “ee” as in see. Spread your lips, hold it, then Capture Ee.';
        } else if (mouthStage === 'ee') {
          mouthStage = 'oo'; mouthSamples = []; calibrateMouth.textContent = 'Capture Oo';
          mouthHelp.textContent = '4 of 4 · Shape “oo” as in food. Round your lips forward, hold it, then Capture Oo.';
        } else {
          const profile = phoneticCalibration(phoneticSamples);
          ctx.pushUndo('Calibrate phonetic mouth tracking');
          scene.webcamFaceSettings.mouth = { ...scene.webcamFaceSettings.mouth, sensitivity: +mouthSensitivity.value, ...profile };
          ctx.changed(); mouthTracker.reset(); cancelMouthCalibration(false);
          mouthHelp.textContent = 'Ah, Ee, Oo and closed lips learned. Opening and width now move continuously. Save my setup keeps your profile.';
        }
      }
    } catch(e) { mouthHelp.textContent = e.message; }
  } }, 'Calibrate my mouth');
  function cancelMouthCalibration(message = true) {
    mouthStage = ''; mouthRest = null; phoneticSamples = {}; mouthSamples = []; cancelMouth.hidden = true;
    calibrateMouth.textContent = scene.webcamFaceSettings.mouth?.calibration ? 'Recalibrate my mouth' : 'Calibrate my mouth';
    if (message) mouthHelp.textContent = 'Calibration cancelled. Your previous mouth settings are kept.';
  }
  const browHelp = h('p', {class:'wc-note','data-wc':'brow-calibration-status',role:'status'},scene.webcamFaceSettings.brows?'Eyebrow calibration loaded.':'Teach your resting, raised and furrowed brow positions.');
  const cancelBrows = h('button',{hidden:true,onclick:()=>cancelBrowCalibration()},'Cancel eyebrow calibration');
  const calibrateBrowButton = h('button',{onclick:()=>{
    if(!recognizer)return say('Start the camera before calibrating your eyebrows.');
    if(recording||ctx.playing())return say('Pause the timeline before calibrating your eyebrows.');
    try {
      if(!browStage) { browStage='rest';browSamples=[];browCaptures={};cancelBrows.hidden=false;calibrateBrowButton.textContent='Capture relaxed eyebrows';browHelp.textContent='1 of 3 · Relax your forehead and eyebrows. Hold briefly, then Capture relaxed eyebrows.'; }
      else {
        browCaptures[browStage]=medianBrows(browSamples.filter(s=>performance.now()-s.at<1000));
        if(browStage==='rest') {browStage='raised';browSamples=[];calibrateBrowButton.textContent='Capture raised eyebrows';browHelp.textContent='2 of 3 · Raise your eyebrows comfortably without tilting your head. Hold briefly, then capture.';}
        else if(browStage==='raised') {browStage='furrow';browSamples=[];calibrateBrowButton.textContent='Capture furrowed eyebrows';browHelp.textContent='3 of 3 · Gently pull your eyebrows down and inward like a mild frown. Hold briefly, then capture.';}
        else {
          const calibration=calibrateBrows(browCaptures,eyeInput.value);ctx.pushUndo('Calibrate eyebrows');scene.webcamFaceSettings.brows=calibration;faceSmooth=null;ctx.changed();cancelBrowCalibration(false);browHelp.textContent='Eyebrows calibrated. Save my setup keeps this with your mouth calibration.';
        }
      }
    }catch(e){browHelp.textContent=e.message;}
  }},'Calibrate my eyebrows');
  function cancelBrowCalibration(message=true) {
    browStage='';browSamples=[];browCaptures={};cancelBrows.hidden=true;calibrateBrowButton.textContent=scene.webcamFaceSettings.brows?'Recalibrate my eyebrows':'Calibrate my eyebrows';if(message)browHelp.textContent='Calibration cancelled. Your previous eyebrow settings are kept.';
  }
  const tableSettings = scene.webcamTabletop || {};
  const armAmount = h('input', { type: 'range', min: 25, max: 200, value: tableSettings.amount ?? 80, 'aria-label': 'Arm movement' });
  const raiseThreshold = h('input', { type: 'range', min: 10, max: 70, value: Math.max(10, tableSettings.raiseThreshold ?? 12), 'aria-label': 'Arm raise threshold' });
  const armSmoothing = h('input', { type: 'range', min: 0, max: 90, value: tableSettings.smoothing ?? 60, 'aria-label': 'Arm smoothing' });
  const swapHands = h('input', { type: 'checkbox', checked: !!tableSettings.swap, 'aria-label': 'Swap arms' });
  const tableFace = h('input', { type: 'checkbox', checked: true, 'aria-label': 'Track my face too' });
  const keepArms = h('input', { type: 'checkbox', checked: !!tableSettings.keepCurrent, 'aria-label': 'Use current Bunny arm pose' });
  function saveTableSettings(recalibrate = false) {
    ctx.pushUndo('Tabletop tracking settings'); scene.webcamTabletop = {
      amount: +armAmount.value, smoothing: +armSmoothing.value, raiseThreshold: +raiseThreshold.value, swap: swapHands.checked, face: tableFace.checked, keepCurrent: keepArms.checked,
    }; ctx.changed();
    if (recalibrate) { tableEngine = null; buttons(); say('Settings changed. Show your shoulders, elbows and wrists and calibrate again.'); }
  }
  raiseThreshold.addEventListener('change', () => saveTableSettings()); armAmount.addEventListener('change', () => saveTableSettings()); armSmoothing.addEventListener('change', () => saveTableSettings());
  swapHands.addEventListener('change', () => saveTableSettings(true)); keepArms.addEventListener('change', () => saveTableSettings(true));
  tableFace.addEventListener('change', () => saveTableSettings());
  const calibrateDesk = h('button', { class: 'primary', onclick: () => {
    if (!recognizer || !tableInput.arms?.length) return say('Show a shoulder, elbow and wrist together so the arm bend can be read.');
    originalPreview ??= ctx.previewSnapshot();
    tableEngine = bodyRetarget(tableInput, ctx.rigValues(), ctx.range, keepArms.checked, DESK_POSE, true);
    if (faceRaw && !faceCenter) setFaceCenter(faceRaw);
    ctx.applyPose(armValues(tableEngine.values), false); buttons();
    say('Desk pose calibrated. Raise your arms and fold your elbows. Arms hidden for a moment settle back to rest.');
  } }, 'Calibrate desk pose');
  const tabletopOptions = h('div', { class: 'wc-face-options' },
    h('b', {}, 'Arm response'),
    h('p', { class: 'wc-note' }, 'Sit at your desk. Show your shoulders, elbows and wrists, rest comfortably, then calibrate. Raise your upper arms and fold your elbows to puppet Bunny. Body position, legs and camera stay unchanged.'),
    h('label', {}, 'Arm raise threshold (degrees)', raiseThreshold), h('p', { class: 'wc-note' }, 'Set your resting pose with your arms relaxed at your sides. Small movements around that position are ignored. Raise the threshold if Bunny’s arms still lift at rest. Forearm bends are tracked separately when your wrist is visible.'), h('label', {}, 'Arm lift amount', armAmount), h('label', {}, 'Arm smoothing', armSmoothing),
    h('label', { class: 'wc-check' }, swapHands, ' Swap arms'), 
    h('label', { class: 'wc-check' }, keepArms, ' Use current Bunny arm pose'),
    h('p', { class: 'wc-note' }, 'Use Swap arms if the sides feel wrong. Elbow folding comes from your arm joints; no individual finger mapping is needed.'));
  const bodySettings = scene.webcamBody || {};
  const bodyAmount = h('input', { type: 'range', min: 25, max: 150, value: bodySettings.amount ?? 100, 'aria-label': 'Body movement' });
  const bodySmoothing = h('input', { type: 'range', min: 0, max: 90, value: bodySettings.smoothing ?? 60, 'aria-label': 'Body smoothing' });
  const swapArms = h('input', { type: 'checkbox', checked: !!bodySettings.swap, 'aria-label': 'Swap arms' });
  const keepBody = h('input', { type: 'checkbox', checked: !!bodySettings.keepCurrent, 'aria-label': 'Use current Bunny pose as rest' });
  function saveBodySettings(recalibrate = false) {
    ctx.pushUndo('Body mimic settings'); scene.webcamBody = { amount: +bodyAmount.value, smoothing: +bodySmoothing.value,
      swap: swapArms.checked, keepCurrent: keepBody.checked }; ctx.changed();
    if (recalibrate) { bodyEngine = null; buttons(); say('Show your torso and arms, then calibrate again.'); }
  }
  bodyAmount.addEventListener('change', () => saveBodySettings()); bodySmoothing.addEventListener('change', () => saveBodySettings());
  swapArms.addEventListener('change', () => saveBodySettings(true)); keepBody.addEventListener('change', () => saveBodySettings(true));
  const bodyOptions = h('div', { class: 'wc-face-options' }, h('b', {}, 'Torso response'),
    h('p', { class: 'wc-note' }, 'Move the camera back enough to show your shoulders, hips, elbows and hands. Stand or sit comfortably, calibrate, then move your torso and arms. Legs, character position and camera are not driven.'),
    h('button', { class: 'primary', hidden: true, onclick: () => {
      if (!recognizer || !bodyInput?.torso || bodyInput.arms.length !== 2) return say('Include your shoulders, hips and both arms in the camera before calibrating.');
      originalPreview ??= ctx.previewSnapshot();
      bodyEngine = bodyRetarget(bodyInput, ctx.rigValues(), ctx.range, keepBody.checked, {}, true);
      if (faceRaw && !faceCenter) setFaceCenter(faceRaw);
      ctx.applyPose(bodyEngine.values, false); buttons(); say('Body calibrated. Your torso and arms now follow continuously.');
    } }, 'Calibrate body pose'),
    h('label', {}, 'Body movement', bodyAmount), h('label', {}, 'Body smoothing', bodySmoothing),
    h('label', { class: 'wc-check' }, swapArms, ' Swap arms'), h('label', { class: 'wc-check' }, keepBody, ' Use current Bunny pose as rest'));
  const gazeTracker = new GazeTracker();
  const gazeSettings = () => scene.webcamFaceSettings;
  const gazeEnabled = () => gazeSettings().trackGaze !== false;
  const gazeStatus = h('output', { 'aria-live': 'off' }, gazeEnabled() ? 'Center' : 'Off');
  const gazeAmount = h('input', { type: 'range', min: 0, max: 200, step: 5,
    value: gazeSettings().gazeAmount ?? 100, disabled: !gazeEnabled(), 'aria-label': 'Eye gaze movement' });
  const gazePercent = h('output', {}, gazeAmount.value + '%');
  gazeAmount.oninput = () => {
    gazeSettings().gazeAmount = Number(gazeAmount.value);
    gazePercent.textContent = gazeAmount.value + '%';
    ctx.changed();
  };
  let lastRawGaze = null;
  const locked = () => !!ctx.gazeLock?.();
  const gazeRadio = (enabled, label) => h('label', {},
    h('input', { type: 'radio', name: 'wc-eye-gaze', checked: enabled === 'center' ? locked() : !locked() && gazeEnabled() === enabled, onchange: e => {
      if (!e.target.checked) return;
      ctx.gazeLock?.(enabled === 'center');
      if (enabled === 'center') { gazeStatus.textContent = 'Centred'; gazeTracker.reset(); ctx.changed(); return; }
      gazeSettings().trackGaze = enabled;
      gazeAmount.disabled = !enabled;
      gazeStatus.textContent = enabled ? 'Center' : 'Off';
      gazeTracker.reset();
      if (!enabled && originalPreview) ctx.restoreGazePreview?.(originalPreview);
      ctx.changed();
    } }), ' ' + label);
  const gazeControls = h('fieldset', { class: 'wc-gaze-controls' },
    h('legend', {}, 'Eye gaze'),
    h('div', { class: 'row' }, gazeRadio(true, 'Track my eyes'), gazeRadio('center', 'Centred (always into the camera)'), gazeRadio(false, 'Off'), gazeStatus),
    h('div', { class: 'row' },
      h('button', { type: 'button', title: 'Look straight into your webcam, then press: this becomes "looking at the camera" for the eye you chose', onclick: () => {
        if (!lastRawGaze || !faceCenter) return say('No eyes seen yet: start the webcam and look into it.');
        faceCenter.gazeBy = { ...faceCenter.gazeBy, [eyeInput.value]: { ...lastRawGaze } }; gazeTracker.reset();
        persistCenter(); ctx.changed(); say('Eyes centred: this is now "looking at the camera".');
      } }, 'I’m looking at the camera: centre eyes'),
      h('label', { class: 'wc-check', title: 'His head and eyes turn to the camera wherever it moves (the sticks, a saved angle, a keyed move). Your face still drives the mouth, brows and expressions.' },
        h('input', { type: 'checkbox', checked: !!ctx.followCam?.(), onchange: e => { ctx.followCam?.(e.target.checked); ctx.changed(); } }), ' Follow camera (head and eyes)')),
    h('label', { class: 'row', title: 'Lower values require a bigger look to move the character’s eyes. 0% keeps the eyes centered.' },
      'Movement', gazeAmount, gazePercent));
  function setFaceCenter(value) {
    faceCenter = { ...value }; faceSmooth = null; gazeTracker.reset();
    scene.webcamFaceSettings = { ...scene.webcamFaceSettings, center: { ...faceCenter }, tiltMode: tiltMode.value, eyeInput: eyeInput.value };
    if (scene.webcamCameraTemplate) { scene.webcamCameraTemplate.calibration ||= {}; scene.webcamCameraTemplate.setup ||= {}; scene.webcamCameraTemplate.calibration.faceCenter = { ...faceCenter }; scene.webcamCameraTemplate.setup.webcamFaceSettings = structuredClone(scene.webcamFaceSettings); }
    try { localStorage.setItem('ds3d.webcam.faceCenter.' + character, JSON.stringify(faceCenter)); } catch {}
    ctx.changed();
  }
  // the scene's centre and the per-character copy in localStorage move together, so a new scene never starts from a stale centre
  function persistCenter() { if (!faceCenter) return; scene.webcamFaceSettings.center = { ...faceCenter }; try { localStorage.setItem('ds3d.webcam.faceCenter.' + character, JSON.stringify(faceCenter)); } catch {} }
  if (!faceCenter) { try { faceCenter = JSON.parse(localStorage.getItem('ds3d.webcam.faceCenter.' + character) || 'null') || JSON.parse(localStorage.getItem('ds3d.webcam.templates') || '[]').find(t => t.character === character && t.name === 'My Bunny performance')?.calibration?.faceCenter || null; } catch {} }
  if (faceCenter && !scene.webcamFaceSettings.center) { persistCenter(); ctx.changed(); }
  const calibrateNeutral = h('button', { class: 'primary', onclick: () => {
    const armsReady = mode === 'tabletop' && tableInput.arms?.length > 0 || mode === 'mimic' && bodyInput?.torso && bodyInput.arms.length === 2;
    if (!faceRaw && !armsReady) return say('Start the camera and show your face, or both shoulders, elbows and wrists.');
    ctx.pushUndo('Calibrate comfortable neutral pose'); if (faceRaw) setFaceCenter(faceRaw);
    if (mode === 'tabletop' && tableInput.arms?.length) calibrateDesk.click();
    else if (mode === 'mimic' && bodyInput?.torso && bodyInput.arms.length === 2) bodyOptions.querySelector('button').click();
    else say(mode === 'follow' ? 'Comfortable face alignment saved. Sideways tilts, turns and nods follow from this neutral angle.' : 'Face aligned. To calibrate arms too, show shoulders, elbows and wrists and press this button again.');
    if (!faceRaw) say('Arm rest pose calibrated. Your saved face alignment is kept; show your face when you want to update it.');
  } }, 'Set my resting pose');
  const faceOptions = h('div', { class: 'wc-face-options' }, h('p', { class: 'wc-note' }, 'Your comfortable face alignment is shared by face, arm and torso tracking. Resting tilt becomes neutral; sideways movement still follows. Eyebrows stay visible and track your raises and furrows.'),
    h('label', {}, 'Head tilt', tiltMode), h('label', {}, 'Eye control', eyeInput),
    h('p', { class: 'wc-note' }, 'Right-eye compensation is on by default: your left eye drives both Bunny eyelids. Left and right refer to your own eyes, not the mirrored preview. Bunny’s gaze stays centered.'),
    h('label', {}, 'Open-eye allowance', eyeLeeway), eyeLevel, captureEye, eyeHelp,
    h('p', { class: 'wc-note' }, 'Your head also follows forward/back movement. Camera → Lens & angle → FOV push makes nearby head and hand movement look larger. Set my resting pose centres your depth too.'),
    h('label', {}, 'Head movement', headAmount), h('label', {}, 'Smoothing', smoothAmount),
    h('label', {}, 'Mouth sensitivity', mouthSensitivity), h('label', {}, 'Closed below', mouthGate, mouthGateOut), h('label', {}, 'Read from', mouthRead), mouthFeedback,
    h('p', { class: 'wc-note' }, 'Beard or moustache? Sit a little closer so your mouth fills more of the picture, light your face from the front (light from above shades the lip line under a moustache), then run Calibrate my mouth. If his mouth stays open when yours is shut, raise Closed below until the mouth reading shows 0%.'), smileMouth, sadMouth, frownMouth, h('label',{class:'wc-check'},tongueTracking,' Track tongue out'),
    h('label', {}, 'Expression sensitivity', expressionSensitivity),
    h('p', { class: 'wc-note' }, 'Push your lower lip forward and up over your upper lip for a sad pout. Pull your brows together and down for Frown. Raise sensitivity for subtler expressions.'),
    h('p', { class: 'wc-note' }, 'Smiles curve upward; sad mouths curve downward. Choose teeth for each. Opening and Ee/Oo width stay continuous. Save my setup keeps these looks.'),
    h('div', { class: 'row' }, calibrateMouth, cancelMouth), mouthHelp,
    h('div',{class:'row'},calibrateBrowButton,cancelBrows),browHelp,
    h('details', {}, h('summary', {}, 'Customize face expressions'), ...Object.entries(EMOTIONS).map(([key, name]) => {
      const select = h('select', { 'aria-label': `${key} face expression`, onchange: () => {
        ctx.pushUndo('Customize face response'); scene.webcamFaceMap ||= {}; scene.webcamFaceMap[key] = select.value; ctx.changed();
      } }, ...(ctx.faces?.() || []).map(f => h('option', { value: f, selected: f === (scene.webcamFaceMap?.[key] || name) }, f)));
      return h('label', {}, key[0].toUpperCase() + key.slice(1), select);
    })));
  const autoFov = h('input', { type: 'checkbox', checked: scene.webcamAutoFov !== false });
  let depthPush = 0, depthTime = null;
  function resetPerspective() {
    depthPush = 0;
    depthTime = null;
    ctx.performanceDepth?.(0, true);
  }
  autoFov.addEventListener('change', () => {
    ctx.pushUndo('Automatic performance perspective');
    scene.webcamAutoFov = autoFov.checked;
    ctx.changed();
    resetPerspective();
  });
  function followPerspective(face, arms, now, refresh = false) {
    if (!autoFov.checked) return;
    const restSpan = faceCenter?.headSpan;
    const headRatio = restSpan > .02 && face?.raw.headSpan > .02 ? face.raw.headSpan / restSpan : 1;
    const desired = proximityPush({ headRatio, handRatio: arms?.handRatio });
    const elapsed = depthTime == null ? 70 : Math.min(150, now - depthTime);
    depthTime = now;
    depthPush += (desired - depthPush) * (1 - Math.exp(-elapsed / (desired > depthPush ? 95 : 180)));
    if (depthPush < .005) depthPush = 0;
    ctx.performanceDepth?.(depthPush, refresh);
  }
  const trackArms = h('input', { type: 'checkbox', checked: mode !== 'follow', 'aria-label': 'Track my arms and elbows' });
  const trackTorso = h('input', { type: 'checkbox', checked: mode === 'mimic', 'aria-label': 'Track my torso too' });
  const changeTracking = () => {
    if (recording) return;
    const next = trackArms.checked ? trackTorso.checked ? 'mimic' : 'tabletop' : 'follow';
    if (mode === next) return;
    const restart = !!stream || starting; stopCamera(); mode = next;
    ctx.pushUndo('Performance tracking options'); scene.webcamMode = mode; ctx.changed(); drawModes();
    if (restart) startCamera();
  };
  trackArms.addEventListener('change', changeTracking); trackTorso.addEventListener('change', changeTracking);
  function drawModes() {
    trackArms.checked = mode !== 'follow'; trackTorso.checked = mode === 'mimic';
    modes.replaceChildren(h('label', { class: 'wc-check' }, trackArms, ' Track my arms and elbows'),
      h('label', { class: 'wc-check', hidden: mode === 'follow' }, trackTorso, ' Track my torso too'));
    tabletopOptions.hidden = mode !== 'tabletop'; bodyOptions.hidden = mode !== 'mimic';
    faceOptions.hidden = false; mappings.hidden = !performanceUI.enabled;
    box.querySelector('.wc-shortcuts').hidden = !performanceUI.enabled;
    progress.hidden = !performanceUI.enabled; shortcutGuide.hidden = !performanceUI.enabled;
    shortcutStatus.hidden = !performanceUI.enabled;
  }
  const camera = h('button', { class: 'primary', onclick: () => stream || starting ? stopCamera() : startCamera() }, 'Start camera');
  const record = h('button', { disabled: true, onclick: () => recording ? stopRecording() : startRecording() }, 'Record take');
  const mappings = h('div', { class: 'wc-cards' });
  function makeGestureGate() {
    const [hold, threshold] = detection.value === 'responsive' ? [180, 0.55] : detection.value === 'steady' ? [500, 0.75] : [300, 0.65];
    return gestureGate(hold, 250, threshold);
  }
  function resetGate() { gate = makeGestureGate(); progress.value = 0; performanceUI.resetGate(); }
  let guideSignature = '';
  let reviewing = false;
  function updateWorkflow() {
    clearance.textContent = ctx.handClearance?.() || '';
    const armsReady = mode === 'tabletop' ? !!tableEngine : mode === 'mimic' ? !!bodyEngine : true;
    const needsRest = !scene.webcamFaceSettings.center || !armsReady;
    let step = 1, text = 'Start camera. Your saved setup will load automatically.';
    if (starting) text = 'Opening camera…';
    else if (recording) { step = 3; text = 'Recording now. Perform naturally; press Record / stop take when finished.'; }
    else if (ctx.playing()) { step = 3; text = 'Reviewing timeline. Camera stays on; tracking and shortcuts resume when you pause.'; }
    else if (took) { step = 3; text = 'Take recorded. Press Play on the timeline to review, then Save the scene to keep your animation.'; }
    else if (recognizer) {
      step = needsRest ? 2 : 3;
      text = needsRest ? mode !== 'follow' && !armsReady ? 'Check Bunny. Show shoulders, elbows and wrists, then Set my resting pose to add arms. Face and hand shortcuts already work.' : 'Sit comfortably and click Set my resting pose once. Then start your take.' : 'Ready to perform. Start a take when you’re ready.';
    }
    const signature = `${step}|${text}`;
    if (signature !== guideSignature) {
      guideSignature = signature; ready.textContent = text;
    }
    camera.classList.toggle('primary', !recognizer && !starting);
    calibrateNeutral.classList.toggle('primary', !!recognizer && needsRest && !recording);
    calibrateNeutral.disabled = !recognizer || recording;
    record.classList.toggle('primary', !!recognizer && !recording && !needsRest);
    timelineHint.textContent = recording ? 'Recording your performance' : ctx.playing() ? 'Reviewing timeline · camera input paused' : took ? 'Press Play to review. Save scene keeps the animation.' : captureMode.value==='audio'?'Record take captures camera and microphone together.':'Camera-only retake keeps the existing voice unchanged.';
  }
  function buttons() {
    ctx.trackingActive?.(!!recognizer);
    camera.textContent = starting ? 'Cancel' : stream ? 'Stop camera' : 'Start camera';
    record.disabled = starting || taking || !recognizer;captureMode.disabled=recording||taking; trackArms.disabled = trackTorso.disabled = recording; record.textContent = recording ? '■ Stop recording' : '● Record take';
    record.classList.toggle('wc-recording', recording); mappings.inert = recording;
    faceOptions.inert = recording;
    tabletopOptions.inert = recording;
    bodyOptions.inert = recording;
    performanceUI.recordingChanged();
    device.disabled = starting || !!stream; from.disabled = recording;
    cameraEmpty.hidden = !!stream; updateWorkflow();
  }
  function highlight() {
    for (const card of mappings.children) card.classList.toggle('wc-active', card.dataset.gesture === activeKey);
  }
  function restorePreview() {
    if (valid() && originalPreview !== null) ctx.restorePreview(took ? {} : originalPreview);
    originalPreview = null; poseOverride = null; activeKey = ''; poseNow.textContent = 'Live performance'; highlight();
  }
  function stopRecording() {
    if (!recording) return;
    recording = false; restorePlayback?.(); restorePlayback = null;
    ctx.refresh(); buttons(); say(`Take recorded: ${changes} ${['follow', 'tabletop', 'mimic'].includes(mode) ? 'tracking samples' : 'pose changes'}. Play the timeline to review. Undo removes this take.`);
  }
  function stopCamera() {
    resetPerspective();
    generation++; starting = false; cancelAnimationFrame(raf); stopRecording();
    stream?.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null;
    recognizer?.close(); recognizer = null;
    mouthTracker.reset(); if (mouthStage) cancelMouthCalibration(); mouthSamples = []; if(browStage)cancelBrowCalibration();browSamples=[];
    bodyOverlay.reset();
    faceSmooth = null; faceRaw = null; gazeTracker.reset(); eyeSamples = []; lastFaceSample = -1;
    tableEngine = null; tableInput = {}; tableLimited = 0;
    bodyEngine = null; bodyInput = null;
    skeleton.getContext('2d').clearRect(0, 0, skeleton.width, skeleton.height);
    restorePreview(); resetGate(); detected.textContent = 'Camera off'; confidence.textContent = 'Test the poses below without a camera';
    buttons(); say('Camera stopped. Your poses and recorded keys are kept.');
  }
  function close() {
    if (closed) return;
    closed = true; stopCamera(); performanceUI.close(); disposePanel?.(); observer.disconnect(); box.remove(); active = null;
  }
  function assign(key, pose) {
    if (!valid()) return close();
    ctx.pushUndo('Assign webcam pose'); scene.webcamPoses ||= {};
    scene.webcamActions ||= {};
    if (pose) { scene.webcamPoses[key] = { ...pose, name: pose.name, character: pose.character, values: { ...pose.values } }; scene.webcamActions[key] = 'pose'; }
    else { delete scene.webcamPoses[key]; delete scene.webcamMotions?.[key]; delete scene.webcamActions[key]; }
    ctx.changed(); resetGate(); redrawMappings(); say(pose ? `${GESTURES[key]} now triggers ${pose.name}.` : `${GESTURES[key]} disabled.`);
  }
  function trigger(key, previewOnly = false) {
    if (!valid()) { close(); return false; }
    if (performanceUI.isMotion(key)) { poseOverride = null; performanceUI.play(key); return true; }
    const pose = entries()[key];
    if (!pose) { say(`${GESTURES[key]} is disabled. Open its Edit controls to assign a pose.`); return false; }
    if (pose.character !== character) { say('This pose belongs to another character. Assign a pose for the current character.'); return false; }
    if (!recording || previewOnly) originalPreview ??= ctx.previewSnapshot();
    const selectedValues = valuesForMode(pose.values, mode);
    if (!recognizer && !('mouthOpen' in selectedValues)) { selectedValues.mouthOpen = -1; selectedValues.mouthWidth = 1; }
    if (recognizer) for (const id of ['headYaw','headNod','rot','headForward','blink','gaze','mouth','mouthOpen','mouthWidth','mouthTeeth','browL','browR','speechMode']) delete selectedValues[id];
    poseOverride = Object.fromEntries(Object.entries(selectedValues).filter(([id]) => !['headYaw','headNod','rot','headForward','blink','gaze','mouth','mouthOpen','mouthWidth','mouthTeeth','browL','browR','speechMode'].includes(id)));
    ctx.applyPose(selectedValues, recording && !previewOnly);
    activeKey = key; poseNow.textContent = pose.name; highlight();
    if (recording && !previewOnly) changes++;
    say(`${GESTURES[key]} → ${pose.name}${recording && !previewOnly ? ` · recorded at frame ${ctx.frame()}` : ' · preview only'}`);
    return true;
  }
  async function startRecording(options=null) {
    if(taking||recording)return;
    if (!recognizer || !valid()) return;
    if (!['follow', 'tabletop', 'mimic'].includes(mode) && !Object.values(entries()).some(p => p.character === character)) return say('Assign at least one pose first.');
    performanceUI.beforeRecord();
    if (!options && from.value === 'start') ctx.rewind?.();
    const recordBounds = options?.bounds || (from.value === 'range' ? performanceUI.range() : null);
    if (recordBounds) ctx.seek(recordBounds.in);
    if (mode === 'tabletop' && tableEngine) ctx.applyPose({ ...armValues(tableEngine.values), ...(tableFace.checked && faceSmooth ? faceSmooth : {}) }, false);
    if (mode === 'mimic' && bodyEngine) ctx.applyPose({ ...bodyEngine.values, ...faceSmooth }, false);
    if (ctx.frame() >= ctx.length() - 1) return say('Choose Beginning of shot, or move the playhead before the end.');
    const controls = mode === 'mimic' ? [...BODY_CONTROLS, ...FACE_CONTROLS] : mode === 'tabletop' ? [...ARM_CONTROLS, ...(tableFace.checked ? FACE_CONTROLS : [])] : mode === 'follow' ? FACE_CONTROLS : mode === 'face' ? [...FACE_IDS] : mode === 'body' ? Object.keys(ctx.capturePose()).filter(id => !FACE_IDS.has(id)) : undefined;
    taking=true;buttons();try{restorePlayback = await ctx.beginTake(controls, recordBounds, options?.withAudio??captureMode.value==='audio'); recording = true; took = true; changes = 0; lastFaceSample = -1; resetGate(); buttons();
    say(captureMode.value==='audio'?'Recording camera and voice. This take stops at the end of the shot.':'Recording camera only. Existing voice is kept and plays with the timeline.');
    }catch(e){say('Take could not start: '+e.message);}finally{taking=false;buttons();}
  }
  async function refreshDevices() {
    try {
      const chosen = device.value, devices = await navigator.mediaDevices.enumerateDevices();
      const cameras = devices.filter(d => d.kind === 'videoinput');
      device.replaceChildren(h('option', { value: '' }, 'Default camera'), ...cameras.map((d, i) => h('option', { value: d.deviceId }, d.label || `Camera ${i + 1}`)));
      if (cameras.some(d => d.deviceId === chosen)) device.value = chosen;
    } catch { /* The Start button supplies an actionable permission error. */ }
  }
  async function startCamera() {
    const token = ++generation; starting = true; buttons(); say('Opening camera…'); detected.textContent = 'Opening camera…';
    try {
      const incoming = await (services.getUserMedia || (c => navigator.mediaDevices.getUserMedia(c)))({ video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 },   // more frames = fast vowels caught
        ...(device.value ? { deviceId: { exact: device.value } } : { facingMode: 'user' }) }, audio: false });
      if (closed || token !== generation) { incoming.getTracks().forEach(t => t.stop()); return; }
      stream = incoming; video.srcObject = stream; buttons(); await video.play();
      cameraView.style.aspectRatio = `${video.videoWidth || 640}/${video.videoHeight || 480}`;
      refreshDevices(); say('Camera connected. Loading local tracking…'); detected.textContent = 'Loading recognition…';
      const model = await (mode === 'mimic' ? (services.createBodyRecognizer || createBodyRecognizer) : mode === 'tabletop' ? (services.createTabletopRecognizer || createBodyRecognizer) : mode === 'follow' ? (services.createFaceRecognizer || createFaceRecognizer) : (services.createRecognizer || createRecognizer))({ numHands: performanceUI.enabled ? 2 : 1 });
      if (closed || token !== generation) { model.close(); return; }
      recognizer = model; await ensureMotionTracker();
      if (closed || token !== generation) return;
      starting = false; resetGate(); lastVideo = -1; lastInfer = -Infinity; lastFrame = performance.now();
      if (ctx.cameraTemplate || scene.webcamCameraTemplate) restoreTemplateCalibration(ctx.cameraTemplate || scene.webcamCameraTemplate);
      stream.getVideoTracks()[0]?.addEventListener('ended', () => { if (stream === incoming) stopCamera(); });
      buttons(); say(faceCenter ? 'Saved face alignment loaded.' : '');
      raf = requestAnimationFrame(loop);
    } catch (e) {
      if (closed || token !== generation) return;
      stopCamera();
      detected.textContent = 'Camera needs attention';
      say(e.name === 'NotAllowedError' ? 'Camera permission denied. Allow camera access for DS3D, then click Start camera.' :
        e.name === 'NotFoundError' ? 'No camera found. Connect a webcam and try again.' :
        e.name === 'NotReadableError' ? 'Camera is busy. Close other apps using it, choose a camera, and try again.' : `Camera could not start: ${e.message}`);
    }
  }
  function drawHand(landmarks, clear = true, color = '#8dffba') {
    if (clear) { skeleton.width = video.videoWidth || 640; skeleton.height = video.videoHeight || 480; }
    const W = skeleton.width, H = skeleton.height, g = skeleton.getContext('2d');
    if (!landmarks) return;
    g.strokeStyle = color; g.fillStyle = '#1F1F1D'; g.lineWidth = Math.max(2, W / 220);
    for (const chain of [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17]]) {
      g.beginPath(); chain.forEach((i, n) => g[n ? 'lineTo' : 'moveTo'](landmarks[i].x * W, landmarks[i].y * H)); g.stroke();
    }
    for (const p of landmarks) { g.beginPath(); g.arc(p.x * W, p.y * H, Math.max(3, W / 120), 0, Math.PI * 2); g.fill(); g.stroke(); }
  }
  function drawBody(sample, now, swap) {
    const g=skeleton.getContext('2d'),W=skeleton.width,H=skeleton.height;
    g.strokeStyle='#86caff';g.lineWidth=3;
    for(const [a,b] of bodyOverlay.sample(sample,now,swap)) {
      g.beginPath();g.moveTo(a.x*W,a.y*H);g.lineTo(b.x*W,b.y*H);g.stroke();
    }
  }
  let motionTrackerLoading = null;
  async function ensureMotionTracker() {
    if ((!performanceUI.enabled && !['mimic','tabletop'].includes(mode)) || !['follow', 'mimic', 'tabletop'].includes(mode) || !recognizer || recognizer.motionHands) return;
    if (motionTrackerLoading) return motionTrackerLoading;
    const owner = recognizer;
    motionTrackerLoading = (async () => {
      const hands = await createRecognizer({ numHands: 2 });
      if (closed || recognizer !== owner) { hands.close(); return; }
      const close = owner.close.bind(owner); owner.motionHands = hands;
      owner.close = () => { owner.motionHands?.close(); owner.motionHands = null; close(); };
    })().finally(() => { motionTrackerLoading = null; });
    return motionTrackerLoading;
  }
  function restoreTemplateCalibration(template) {
    const c = template.calibration; if (!c) return;
    originalPreview ??= ctx.previewSnapshot(); faceCenter = scene.webcamFaceSettings.center || c.faceCenter || faceCenter; if (scene.webcamFaceSettings.center) try { localStorage.setItem('ds3d.webcam.faceCenter.' + character, JSON.stringify(faceCenter)); } catch {}
    const rest = { ...ctx.rigValues(), ...c.bunnyRest };
    if (mode === 'tabletop' && c.table?.arms?.length === 2) { tableEngine = bodyRetarget(c.table, rest, ctx.range, c.restPolicy === 'lowered-v2' && keepArms.checked, DESK_POSE, true); ctx.applyPose(armValues(tableEngine.values), false); }
    if (mode === 'mimic' && c.body) { bodyEngine = bodyRetarget(c.body, rest, ctx.range, keepBody.checked, {}, true); ctx.applyPose(bodyEngine.values, false); }
  }
  function loop(now) {
    if (closed || !stream) return;
    if (!valid()) return close();
    if (recording && !ctx.playing()) stopRecording();
    if (ctx.playing() && !recording) {
      if (!reviewing) { reviewing = true; resetPerspective(); resetGate(); performanceUI.pauseForPlayback(); skeleton.getContext('2d').clearRect(0, 0, skeleton.width, skeleton.height); }
      detected.textContent = '▶ Timeline playback'; confidence.textContent = 'Camera on · input paused until playback stops';
      updateWorkflow(); raf = requestAnimationFrame(loop); return;
    }
    if (reviewing) { reviewing = false; resetGate(); faceSmooth = null; mouthTracker.reset(); lastInfer = -Infinity; }
    recordTime.textContent = `${(ctx.frame() / (ctx.fps?.() || 30)).toFixed(1)} / ${(ctx.length() / (ctx.fps?.() || 30)).toFixed(1)} s`;
    if (video.readyState >= 2 && video.currentTime !== lastVideo && now - lastInfer >= (mode === 'tabletop' || mode === 'mimic' ? 100 : 15)) {
      lastVideo = video.currentTime; lastInfer = now; lastFrame = now;
      try {
        if (['follow', 'tabletop', 'mimic'].includes(mode)) {
          const table = mode === 'tabletop', body = mode === 'mimic', multi = table || body;
          const handResult = recognizer.motionHands?.recognizeForVideo(video,now);
          const t0 = performance.now();
          const result = multi ? ((!table || tableFace.checked) ? recognizer.face.detectForVideo(video, now) : {}) : recognizer.detectForVideo(video, now);
          inferMs = inferMs * .9 + (performance.now() - t0) * .1;
          { const fr = stream?.getVideoTracks?.()[0]?.getSettings?.().frameRate; if (fr > 5) camFrameMs = 1000 / fr; }
          const face = readFace(result, ctx.faces?.() || [], { smileHeld: lastEmotion === 'smile', center: faceCenter, amount: Number(headAmount.value) / 100, map: scene.webcamFaceMap, expressionSensitivity: +expressionSensitivity.value, eyeInput: eyeInput.value, eyeLeeway: +eyeLeeway.value, tiltMode: tiltMode.value, mouth: scene.webcamFaceSettings.mouth, brows: scene.webcamFaceSettings.brows, holdingPout: faceSmooth?.mouthAct === 2 });
          skeleton.width = video.videoWidth || 640; skeleton.height = video.videoHeight || 480;
          let tonguePose = manualTongue ? {mouth:2,mouthAct:4,mouthOpen:.5,mouthWidth:1} : null;
          if (face) {
            eyeSamples.push({ ...face.eyeSample, at: now }); eyeSamples = eyeSamples.filter(s => now - s.at < 1000);
            eyeLevel.textContent = eyeInput.value === 'open' ? 'Bunny’s eyes stay open' : `Open-eye allowance: ${eyeLeeway.value}% · ${eyeInput.value === 'both' ? 'Both eyes' : eyeInput.value === 'left' ? 'Left eye' : 'Right eye'} · ${face.values.blink === 0 ? 'Fully open' : face.values.blink >= 3 ? 'Blinking' : 'Partly open'}`;
            browSamples.push({...face.browSample,at:now});browSamples=browSamples.filter(s=>now-s.at<1000);
            const mouth = mouthTracker.step(face.mouthSample, scene.webcamFaceSettings.mouth, now);
            face.values.mouth = 2; face.values.mouthOpen = face.pout ? Math.min(.12, mouth.level) : mouth.level; face.values.mouthWidth = face.pout ? Math.min(.78, mouth.width) : mouth.width;
            if (face.pout || mouth.level <= .025 || mouth.width < .8) face.values.mouthTeeth = 0;
            lastEmotion = face.emotion;
            // teeth hold: once showing, they stay until the reason to hide them has lasted 300 ms (a head tip or one
            // noisy frame no longer blinks them off); a pout still hides them at once
            if (face.values.mouthTeeth) teethSeen = now; else if (!face.pout && teethSeen && now - teethSeen < 300) face.values.mouthTeeth = 1; else teethSeen = 0;
            if (face.values.mouthAct === 5 && mouth.level <= .025) face.values.mouthAct = 1;
            if (face.values.mouthAct===5) {
              face.values.mouthOpen=.34;
              face.values.mouthWidth=Math.max(1.2,mouth.width);
              face.values.mouthTeeth=1;
            }
            let tongueOut=manualTongue;
            if (!tongueOut && tongueTracking.checked) {
              try { tongueOut=detectTongue(result,video,mouth.level,face.jaw); } catch {}
            }
            tonguePose = tongueOut ? {mouth:2,mouthAct:4,mouthOpen:Math.max(.46,face.values.mouthOpen),mouthWidth:Math.max(.85,face.values.mouthWidth)} : null;
            mouthSamples.push({ ...face.mouthSample, at: now }); mouthSamples = mouthSamples.filter(s=>now-s.at<1000);
            mouthFeedback.textContent = mouth.available ? `Mouth ${Math.round(mouth.level*100)}% · ${mouth.label} · ${face.mouthSample.gap == null ? 'jaw estimate' : 'jaw + inner lips'}` : 'Mouth landmarks unavailable';
            faceRaw = face.raw; faceCenter ||= { ...face.raw };
            if (!(faceCenter.dist > 1) && face.raw.dist > 1) { faceCenter = { ...faceCenter, dist: face.raw.dist }; persistCenter(); ctx.changed(); }   // older calibrations have no distance yet
            if (!(faceCenter.headSpan > .02) && face.raw.headSpan > .02) {
              faceCenter = { ...faceCenter, headSpan: face.raw.headSpan };
              persistCenter(); ctx.changed();
            }
            // the gaze centre belongs to the eye being read: a centre taken with the other eye (or both) is
            // what left a squinting eye off-centre when Use my left / right eye was switched
            const eyeKey = eyeInput.value;
            if (face.raw.gaze && !faceCenter.gazeBy?.[eyeKey]) { faceCenter.gazeBy = { ...faceCenter.gazeBy, [eyeKey]: { ...face.raw.gaze } }; persistCenter(); ctx.changed(); }
            lastRawGaze = face.raw.gaze;
            const gazeOv = ctx.gazeOverride?.();
            if (gazeOv != null) { face.values.gaze = gazeOv; gazeStatus.textContent = gazeOv === 0 ? 'Centred' : GAZE_NAMES[gazeOv]; }
            else if (gazeEnabled()) {
              face.values.gaze = gazeTracker.step(face.raw.gaze, faceCenter.gazeBy?.[eyeKey], true, Number(gazeAmount.value) / 100);
              gazeStatus.textContent = GAZE_NAMES[face.values.gaze];
            } else delete face.values.gaze;
            const headOv = ctx.headOverride?.();   // Follow camera: his head points at the camera, not where yours does
            if (headOv) Object.assign(face.values, headOv);
            originalPreview ??= ctx.previewSnapshot();
            const alpha = 1 - Number(smoothAmount.value) / 100;
            for (const id of ['headYaw', 'headNod', 'rot', 'headForward', 'browL', 'browR']) face.values[id] = (faceSmooth?.[id] ?? face.values[id]) * (1 - alpha) + face.values[id] * alpha;
            faceSmooth = face.values;
            const key = recording && ctx.frame() !== lastFaceSample;
            if (!multi) { followPerspective(face, null, now); ctx.applyPose({ ...face.values, ...poseOverride, ...tonguePose }, key, { mouthLeadMs: mouthLeadMs() }); if (key) { changes++; lastFaceSample = ctx.frame(); } }
            detected.textContent = '● Face tracked'; confidence.textContent = `Smile ${Math.round(face.smile * 100)}% · downturned mouth ${Math.round(face.frown * 100)}% · mouth ${Math.round(mouth.level * 100)}%`;
            poseNow.textContent = tongueOut ? 'Tongue out' : face.values.mouthAct===5 ? 'Cheeky grin' : face.pout ? 'Sad pout' : face.emotion[0].toUpperCase() + face.emotion.slice(1); progress.value = 1;
            const g = skeleton.getContext('2d'); g.fillStyle = '#8dffba';
            for (const i of [1, 33, 263, 61, 291, 10, 152]) { const p = result.faceLandmarks[0][i]; g.beginPath(); g.arc(p.x * skeleton.width, p.y * skeleton.height, 4, 0, Math.PI * 2); g.fill(); }
          } else { faceRaw = null; eyeSamples = []; browSamples=[]; mouthSamples = []; mouthTracker.reset(); mouthFeedback.textContent = 'Show your face to read your mouth'; detected.textContent = 'No face found'; confidence.textContent = 'Face the camera in good light'; progress.value = 0; }
          if (table) {
            tableInput = bodySample(recognizer.body.detectForVideo(video, now), swapHands.checked, handResult?.landmarks);
            ctx.trackingSample?.(tableInput);
            drawBody(tableInput,now,swapHands.checked);
            if (!tableEngine && (tableInput.upperArms?.length || tableInput.arms.length) && !keepArms.checked) tableEngine = bodyRetarget(tableInput, ctx.rigValues(), ctx.range, false, DESK_POSE);
            let values = face?.values || {};
            if (tableEngine) {
              const solved = tableEngine.step(tableInput, { amount: +armAmount.value / 100, smoothing: +armSmoothing.value / 100, raiseThreshold: +raiseThreshold.value, missingToRest: true, now });
              values = { ...values, ...armValues(solved) };
            }
            followPerspective(face, tableInput, now, !Object.keys(values).length);
            if (Object.keys(values).length) {
              originalPreview ??= ctx.previewSnapshot();
              const key = recording && ctx.frame() !== lastFaceSample;
              ctx.applyPose({ ...values, ...poseOverride, ...tonguePose }, key, { mouthLeadMs: mouthLeadMs() }); if (key) { changes++; lastFaceSample = ctx.frame(); }
            }
            detected.textContent = tableEngine ? '● Tabletop following' : 'Face live · calibrate arms when visible';
            confidence.textContent = `${armFeedback(tableInput, 'L')} · ${armFeedback(tableInput, 'R')}${tableFace.checked ? ` · face ${face ? '✓' : '—'}` : ''}`;
            poseNow.textContent = performanceUI.armOverride ? `${performanceUI.armOverride} controls the arms · Return to live resumes your elbows` : poseOverride && ARM_CONTROLS.some(id => id in poseOverride) ? 'Pose holds the arms · Return to live resumes your elbows' : tableEngine ? `Bunny elbows ${Math.round(Math.hypot(values.elbowL||0,values.elbowLForward||0))}° / ${Math.round(Math.hypot(values.elbowR||0,values.elbowRForward||0))}°` : 'Include elbows and wrists in the camera view'; progress.value = tableInput.arms.length / 2;
          }
          if (body) {
            bodyInput = bodySample(recognizer.body.detectForVideo(video, now), swapArms.checked, handResult?.landmarks);
            ctx.trackingSample?.(bodyInput);
            drawBody(bodyInput,now,swapArms.checked);
            if (!bodyEngine && (bodyInput.upperArms?.length || bodyInput.arms.length || bodyInput.torso) && !keepBody.checked) bodyEngine = bodyRetarget(bodyInput, ctx.rigValues(), ctx.range);
            let values = face?.values || {};
            if (bodyEngine) values = { ...values, ...bodyEngine.step(bodyInput, { amount: +bodyAmount.value / 100, smoothing: +bodySmoothing.value / 100, raiseThreshold: 12, missingToRest: true, now }) };
            followPerspective(face, bodyInput, now, !Object.keys(values).length);
            if (Object.keys(values).length) {
              originalPreview ??= ctx.previewSnapshot(); const key = recording && ctx.frame() !== lastFaceSample;
              ctx.applyPose({ ...values, ...poseOverride, ...tonguePose }, key); if (key) { changes++; lastFaceSample = ctx.frame(); }
            }
            detected.textContent = bodyEngine ? '● Face + body following' : 'Face live · calibrate torso when visible';
            confidence.textContent = `Torso ${bodyInput.torso ? '✓' : '—'} · ${armFeedback(bodyInput, 'L')} · ${armFeedback(bodyInput, 'R')} · face ${face ? '✓' : '—'}`;
            poseNow.textContent = bodyEngine ? 'Torso + arms' : 'Show torso and arms'; progress.value = (bodyInput.arms.length + (bodyInput.torso ? 1 : 0)) / 3;
          }
          if (!multi && !face) followPerspective(null, null, now, true);
          if (recognizer.motionHands && performanceUI.enabled) {
            const signal = performanceUI.gesture(handResult, now);
            progress.value = signal?.progress || 0;
            shortcutStatus.textContent = signal?.name ? `${performanceUI.assignment(signal.name)?.name || entries()[signal.name]?.name || GESTURES[signal.name]} · ${Math.round(signal.score * 100)}% · ${signal.progress < 1 ? 'hold…' : 'ready'}` : 'Show one hand to trigger a shortcut';
          }
          updateWorkflow(); raf = requestAnimationFrame(loop); return;
        }
        const result = recognizer.recognizeForVideo(video, now), top = result.gestures?.[0]?.[0], hand = result.landmarks?.[0];
        drawHand(hand);
        const fired = gate(top?.categoryName, top?.score || 0, now);
        progress.value = gate.state.progress;
        const known = Object.hasOwn(GESTURES, top?.categoryName);
        detected.textContent = known ? `${HANDS[top.categoryName][0]} ${GESTURES[top.categoryName]}` : hand ? 'Hand found' : 'No hand found';
        confidence.textContent = known ? `${Math.round(top.score * 100)}% confidence${gate.state.name ? ' · hold steady' : ' · turn palm towards camera'}` :
          hand ? 'Face your palm towards the camera' : 'Raise one hand into the picture';
        if (fired) trigger(fired);
      } catch (e) { stopCamera(); say(`Camera tracking stopped: ${e.message}`); return; }
    } else if (now - lastFrame > 3000) {
      detected.textContent = 'Camera picture paused'; confidence.textContent = 'Stop and restart the camera, or choose another device';
    }
    raf = requestAnimationFrame(loop);
  }
  function redrawMappings() {
    const count = Object.values(entries()).filter(p => p?.character === character).length;
    ready.textContent = `${count} of 7 gestures connected${character === 'bunny' ? ' to Bunny' : ''}`;
    mappings.replaceChildren(...Object.entries(GESTURES).map(([key, label]) => {
      const pose = entries()[key], saved = ctx.poses().filter(p => p.character === character), motion = performanceUI.assignment(key), usesMotion = performanceUI.isMotion(key);
      const action = h('select', { 'aria-label': `${label} action`, onchange: () => {
        if (action.value === 'motion' && !motion) return performanceUI.choose(key);
        ctx.pushUndo('Gesture action type'); scene.webcamActions ||= {}; scene.webcamActions[key] = action.value; ctx.changed(); redrawMappings();
      } }, h('option', { value: 'pose', selected: !usesMotion }, 'Pose / expression'), h('option', { value: 'motion', selected: usesMotion }, 'Library motion'));
      const select = h('select', { 'aria-label': `${label} saved pose`, onchange: () => { if (select.value) assign(key, ctx.poses().find(p => p.name === select.value && p.character === character)); } },
        h('option', { value: '' }, 'Choose saved pose…'), ...saved.map(p => h('option', { value: p.name }, p.name)));
      select.addEventListener('focus', () => { select.replaceChildren(h('option', { value: '' }, 'Choose saved pose…'), ...ctx.poses().filter(p => p.character === character).map(p => h('option', { value: p.name }, p.name))); });
      const name = h('input', { type: 'text', value: pose?.name || label, maxlength: 40, 'aria-label': `${label} preset name`, onchange: () => {
        if (pose && name.value.trim()) assign(key, { ...pose, name: name.value.trim() });
      } });
      const expression = h('select', { 'aria-label': `${label} expression`, onchange: () => assign(key, {
        ...pose, name: pose?.name || label, character, values: { ...(pose?.values || ctx.capturePose()), expression: Number(expression.value), mouth: 0, speechMode: 0 },
      }) }, ...(ctx.faces?.() || []).map((f, i) => h('option', { value: i, selected: i === (pose?.values?.expression ?? 0) }, f)));
      const body = h('select', { 'aria-label': `${label} body pose`, onchange: () => {
        if (body.value) assign(key, { ...pose, body: body.value, name: pose?.name || label, character, values: { ...(pose?.values || {}), ...bodyValues(body.value) } });
      } }, h('option', { value: '' }, 'Custom / captured'), ...Object.entries(BODY_NAMES).map(([k, n]) => h('option', { value: k, selected: pose?.body === k }, n)));
      return h('article', { class: 'wc-card', 'data-gesture': key },
        h('div', { class: 'wc-card-title' }, h('span', { class: 'wc-hand', 'aria-hidden': true }, HANDS[key][0]),
          h('div', {}, h('b', {}, label), h('span', { class: 'wc-pose-name' }, usesMotion ? `Motion · ${motion.name}` : pose?.name || 'Disabled'))),
        h('button', { class: 'wc-test', disabled: !pose && !usesMotion, 'aria-label': usesMotion ? `Preview ${label} motion` : `Test ${label} pose`, onclick: () => trigger(key, true) }, usesMotion ? '▶ Preview motion' : '▶ Test pose'),
        h('details', {}, h('summary', {}, 'Customize preset'), h('label', {}, 'Action', action), h('button', { onclick: () => performanceUI.choose(key) }, 'Choose library motion…'),
          h('label', {}, 'Preset name', name),
          h('label', {}, 'Expression', expression), h('label', {}, 'Body pose', body), h('label', {}, 'Saved pose', select),
          h('button', { onclick: () => assign(key, { name: label + ' pose', character, values: ctx.capturePose() }) }, 'Use current pose'),
          h('button', { disabled: !pose, onclick: () => assign(key, null) }, 'Disable')));
    })); highlight();
    shortcutGuide.replaceChildren(h('div', { style: 'grid-column:1/-1;font-size:12px;font-weight:600' }, 'Hand signs · click an action to preview'), ...Object.entries(HANDS).map(([key, [icon, label]], i) => { const motion = performanceUI.assignment(key), pose = entries()[key], name = performanceUI.isMotion(key) ? motion.name : `${String.fromCharCode(65 + i)} · ${pose?.name || 'Unassigned'}`; return h('button', { title: `${label} → ${name}. Click to preview without the camera.`, disabled: !motion && !pose, onclick: () => trigger(key, true), 'aria-label': `Preview shortcut ${String.fromCharCode(65 + i)}` }, `${icon} ${name}`); }));
  }
  const performanceUI = performancePanel(ctx, {
    h, say, valid, shortcutGuide, mode: () => mode, recording: () => recording, gestures: GESTURES,
    gate: makeGestureGate, triggerPose: key => trigger(key), onMotion: () => { poseOverride = null; }, clearPose: () => { poseOverride = null; restorePreview(); }, assignmentsChanged: () => { redrawMappings(); drawModes(); },
    enableChanged: () => { drawModes(); ensureMotionTracker().catch(e => say('Motion trigger tracking: ' + e.message)); },
    captureTemplate: () => {
      if ((!recognizer || !faceRaw && !tableEngine && !bodyEngine) && scene.webcamCameraTemplate?.calibration) return { ...structuredClone(scene.webcamCameraTemplate.calibration), faceCenter: faceCenter ? { ...faceCenter } : null };
      if (!faceRaw && !tableEngine && !bodyEngine) return null;
      if (!recognizer) return null;
      return { mode, restPolicy: 'lowered-v2', bunnyRest: { ...ctx.capturePose(), ...(mode === 'tabletop' ? armValues(tableEngine?.calibration.rest || {}) : mode === 'mimic' ? bodyEngine?.calibration.rest || {} : {}) }, faceCenter: faceCenter ? { ...faceCenter } : null,
        table: tableEngine?.calibration.sample || scene.webcamCameraTemplate?.calibration?.table || null,
        body: bodyEngine?.calibration.sample || scene.webcamCameraTemplate?.calibration?.body || null };
    },
    loadTemplate: template => { close(); ctx.reopen(template); },
  });
  const css = `.wc-pages{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;margin-bottom:12px}.wc-pages button{min-width:0;padding:7px 2px}.wc-pages button[aria-pressed="true"]{font-weight:700;box-shadow:inset 0 -3px currentColor}.wc-page[hidden],.wc-shortcuts[hidden]{display:none}.wc-live-actions{margin:0 0 8px}.wc-panel .wc-camera-row{flex-wrap:wrap}.wc-panel .wc-video{width:min(174px,100%)}.wc-panel .wc-signal{min-width:min(120px,100%)}.wc-performance{margin:10px 0}.wc-performance>details{border:1px solid #79602f;padding:7px;margin:5px 0}.wc-performance summary{cursor:pointer;font-weight:600}.wc-performance select,.wc-performance input[type=text]{display:block;width:100%;margin:5px 0}.wc-performance .wc-check,.wc-face-options label.wc-check{display:flex;align-items:center;gap:6px;margin:8px 0}.wc-check input{margin:0!important;flex:none}.wc-loop-inputs{display:flex;gap:8px}.wc-loop-inputs label{flex:1}.wc-loop-inputs input{display:block;width:100%}.wc-check input{display:inline-block!important;width:auto!important;margin-right:5px}.wc-divider[hidden]{display:none}.wc-modes{display:grid;grid-template-columns:1fr 1fr;gap:5px;margin:10px 0}.wc-modes button{padding:7px 3px}.wc-modes button[aria-pressed="true"]{background:#1f1f1d;color:#e0a64b}.wc-face-options{border:1px solid #79602f;padding:8px;margin:8px 0}.wc-face-options[hidden],.wc-cards[hidden]{display:none}.wc-face-options label{display:block;font-size:12px;margin-top:7px}.wc-face-options input,.wc-face-options select{display:block;width:100%}.wc-card details input{width:100%;display:block;margin:4px 0}.wc-card details label{display:block;margin-top:6px}.wc-panel{position:fixed;right:12px;top:112px;width:490px;max-width:calc(100vw - 24px);max-height:calc(100vh - 136px);display:flex;flex-direction:column;z-index:1000;background:#e0a64b;color:#1f1f1d;border:2px solid #1f1f1d;box-shadow:5px 5px #1f1f1d;font:13px system-ui;box-sizing:border-box}.wc-panel *{box-sizing:border-box}.wc-panel [hidden],.webcam-timeline-controls [hidden]{display:none!important}.wc-status:empty{display:none}.wc-steps{display:flex;list-style:none;padding:0;margin:0 0 8px;gap:5px}.wc-steps li{flex:1;border:1px solid #79602f;padding:5px;text-align:center;font-size:12px}.wc-step-current{background:#1f1f1d;color:#e0a64b;font-weight:700}.wc-step-done{opacity:.65}.wc-shortcut-guide{display:grid;grid-template-columns:1fr 1fr;gap:5px;margin:8px 0}.wc-shortcut-guide[hidden]{display:none}.wc-shortcut-guide button{text-align:left;font-size:12px;padding:5px 7px}.wc-body[hidden]{display:none}.wc-tracking .wc-check{display:flex;gap:7px;align-items:center;margin-top:10px}.wc-adjustments,.wc-shortcuts{border:1px solid #79602f;margin-top:10px;padding:8px}.wc-adjustments>summary,.wc-shortcuts>summary{cursor:pointer;font-weight:600}#timeline-tools .webcam-timeline-controls{font-size:12px}#timeline-tools .webcam-timeline-range .wc-loop-inputs{display:flex;gap:6px}#timeline-tools .wc-loop-inputs input{display:inline-block;width:65px}#timeline-tools .wc-loop-inputs label{flex:none}#timeline-tools .wc-transport{margin:0;display:flex;gap:5px}#timeline-tools .wc-transport button{padding:3px 7px}#timeline-tools .wc-check{display:flex;align-items:center;gap:4px}#timeline-tools .wc-muted{display:inline}#timeline-tools .wc-note{margin:2px 0;font-size:11px}.wc-panel button{cursor:pointer}.wc-header{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border-bottom:2px solid #1f1f1d}.wc-header h3{margin:0;font-size:16px}.wc-muted{display:block;font-size:12px;opacity:.8}.wc-body{padding:10px 12px;overflow:auto}.wc-ready{margin:0 0 8px;font-weight:600}.wc-camera-row{display:flex;gap:12px;align-items:center}.wc-video{position:relative;width:174px;flex-shrink:0;aspect-ratio:4/3;background:#1f1f1d;overflow:hidden;border-radius:4px}.wc-video video,.wc-video canvas{position:absolute;inset:0;width:100%;height:100%;transform:scaleX(-1)}.wc-camera-empty{position:absolute;inset:0;display:grid;place-items:center;color:#e0a64b}.wc-camera-empty[hidden]{display:none}.wc-signal{flex:1;min-width:0;display:grid;gap:6px}.wc-signal strong{font-size:16px}.wc-panel progress{width:100%;height:8px;accent-color:#1f1f1d}.wc-transport{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}.wc-transport button{padding:8px 12px}.wc-recording{background:#812f26!important;color:white!important}.wc-status{margin:8px 0;min-height:0;font-size:12px;line-height:1.4}.wc-settings{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}.wc-settings label{flex:1;min-width:125px;font-size:11px;font-weight:600}.wc-settings select{display:block;width:100%;max-width:100%;margin-top:3px}.wc-divider{display:flex;justify-content:space-between;align-items:center;margin:12px 0 8px;border-top:1px solid #1f1f1d;padding-top:10px}.wc-divider h4{margin:0}.wc-cards{display:grid;grid-template-columns:1fr 1fr;gap:8px}.wc-card{border:1px solid #79602f;background:#edbb63;padding:8px;border-radius:5px;min-width:0}.wc-card.wc-active{outline:3px solid #1f1f1d;background:#ffe0a1}.wc-card-title{display:flex;gap:8px;align-items:center;min-height:43px}.wc-hand{font-size:26px;line-height:1}.wc-pose-name{display:block;font-size:12px;margin-top:2px}.wc-test{width:100%;margin-top:6px;text-align:center}.wc-card details{font-size:11px;margin-top:7px}.wc-card summary{cursor:pointer}.wc-card details select,.wc-card details button{display:block;width:100%;max-width:100%;margin-top:5px}.wc-note{font-size:11px;line-height:1.4;margin:8px 0 0}`;
  const pages = [];
  const pageButtons = [];
  function showPage(index) {
    pages.forEach((page, i) => { page.hidden = i !== index; });
    pageButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
  }
  for (const [index, label] of ['Live', 'Tracking', 'Shortcuts'].entries()) {
    pages.push(h('section', { class: 'wc-page', 'aria-label': label, hidden: index !== 0 }));
    pageButtons.push(h('button', { type: 'button', 'aria-pressed': String(index === 0), onclick: () => showPage(index) }, label));
  }
  const [livePage, trackingPage, shortcutsPage] = pages;
  const timelineAction = ctx.timelineRecord ? h('button', {
    type: 'button', onclick: ctx.timelineRecord, title: 'Uses the recording inputs and range on the timeline'
  }, 'Record / stop take') : null;
  livePage.append(
    h('div', { class: 'wc-transport wc-live-actions' }, camera, calibrateNeutral, timelineAction),
    h('div', { class: 'wc-transport' },
      h('button', { type: 'button', onclick: () => ctx.browsePerformances().catch(error => say(error.message)) }, 'YouTube presets'),
      h('button', { type: 'button', onclick: ctx.stopPerformancePreview }, 'Stop preset preview')),
    gazeControls,
    ready,
    h('div', { class: 'wc-camera-row' }, cameraView, h('div', { class: 'wc-signal' }, detected, confidence, progress, poseNow, shortcutStatus, clearance)),
    modes,
    h('label', { class: 'wc-check' }, autoFov, ' Automatic FOV'),
    h('p', { class: 'wc-note' }, 'Lean in or reach toward the webcam for a wider view. Enable arm tracking for hand gestures.'),
    h('div', { class: 'wc-transport' }, tongueButton));
  trackingPage.append(
    h('div', { class: 'wc-settings' }, h('label', {}, 'Camera', device)),
    h('div', { class: 'wc-transport' }, ctx.recordVoice ? h('button', { onclick: ctx.recordVoice }, 'Microphone settings') : null),
    faceOptions, tabletopOptions, bodyOptions);
  shortcutsPage.append(
    performanceUI.el,
    h('details',{},h('summary',{},'Triggered motion range'),performanceUI.timelineEl),
    h('div', { class: 'wc-settings' }, h('label', {}, 'Shortcut response', detection)),
    h('section', { class: 'wc-shortcuts', 'aria-label': 'Customize hand shortcuts' },
      h('div', { class: 'wc-divider' }, h('h4', {}, 'Gesture assignments'), character === 'bunny' ? h('button', { onclick: () => {
        if (recording) return say('Stop recording before restoring presets.');
        ctx.pushUndo('Restore Bunny webcam poses'); scene.webcamPoses = structuredClone(presets);
        ctx.changed(); resetGate(); redrawMappings(); say('Bunny poses restored.');
      } }, 'Restore Bunny poses') : null), mappings));
  const box = h('section', { class: 'wc-panel', role: 'region', 'aria-label': 'Performance', tabindex: -1 }, h('style', {}, css),
    h('header', { class: 'wc-header dock-title' },
      h('button', { type: 'button', class: 'grip', 'aria-label': 'Move Performance panel' }, '⢿'),
      h('h3', {}, 'Performance'), h('button', { onclick: close }, 'Close')),
    h('div', { class: 'wc-body' },
      h('nav', { class: 'wc-pages', 'aria-label': 'Performance sections' }, ...pageButtons),
      ...pages, status));
  box.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
  const observer = new MutationObserver(() => { if (!box.isConnected) close(); }); observer.observe(document.body, { childList: true });
  resetGate(); redrawMappings(); drawModes(); document.body.append(box);
  disposePanel = movableWebcamPanel(box);
  buttons(); refreshDevices();
  active = { box, close, async prepare(){if(!recognizer)await startCamera();if(!recognizer)throw Error('Camera could not start. Check the Performance panel.');}, get recording(){return recording;}, stopTake:stopRecording, async startTake(options){if(!recognizer)await startCamera();if(!recognizer)throw Error('Camera could not start. Check Performance camera settings.');await startRecording(options);if(!recording)throw Error('Camera take could not start. Check the Performance panel.');} }; box.focus(); return active;
}


