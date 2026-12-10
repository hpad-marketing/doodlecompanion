import { createFaceRecognizer } from './webcam-face.js';
import { ARM_CONTROLS } from './webcam-tabletop.js';
export const BODY_CONTROLS = [...ARM_CONTROLS, 'bodyTilt', 'torsoBow', 'torsoTwist'];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const degrees = r => r * 180 / Math.PI;
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const length = v => Math.hypot(v.x, v.y, v.z);
const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });

export async function createBodyRecognizer() {
  const face = await createFaceRecognizer();
  try {
    const { FilesetResolver, PoseLandmarker } = await import('../vendor/mediapipe/vision_bundle.mjs');
    const base = new URL('../vendor/mediapipe/', import.meta.url);
    const files = await FilesetResolver.forVisionTasks(new URL('wasm', base).href);
    const body = await PoseLandmarker.createFromOptions(files, { baseOptions: {
      modelAssetPath: new URL('pose_landmarker_lite.task', base).href, delegate: 'CPU' },
      runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.55, minPosePresenceConfidence: 0.55, minTrackingConfidence: 0.55 });
    return { face, body, close() { body.close(); face.close(); } };
  } catch (e) { face.close(); throw e; }
}

export function bodySample(result, swap = false, hands = null) {
  const p = result.worldLandmarks?.[0], image = result.landmarks?.[0];
  if (!p || !image) return { values: {}, arms: [], upperArms: [], torso: false, points: image };
  const visible = (i, wrist = false) => p[i] && image[i] && Math.min(image[i].visibility ?? 1, p[i].visibility ?? 1) >= (wrist ? .65 : .55) &&
    (image[i].presence ?? 1) >= 0.5 && image[i].x >= (wrist ? .02 : -.04) && image[i].x <= (wrist ? .98 : 1.04) && image[i].y >= (wrist ? .02 : -.04) && image[i].y <= (wrist ? .98 : 1.04) && [p[i].x, p[i].y, p[i].z].every(Number.isFinite);
  const values = {}, arms = [], upperArms = [], armStatus = {};
  let handRatio = 1;
  for (const [side, shoulder, elbow, wrist] of [['L', 11, 13, 15], ['R', 12, 14, 16]]) {
    const s = swap ? (side === 'L' ? 'R' : 'L') : side;
    armStatus[s] = { shoulder: !!visible(shoulder), elbow: !!visible(elbow), wrist: !!visible(wrist, true) };
    const handAtWrist = hands?.some(hand => hand[0] && image[wrist] && Math.hypot(hand[0].x-image[wrist].x,hand[0].y-image[wrist].y)<.16);
    if (hands != null) armStatus[s].handSupported = !!handAtWrist;
    if (!visible(shoulder) || !armStatus[s].elbow) continue;
    const upper = sub(p[elbow], p[shoulder]);
    if (length(upper) < 0.03) continue;
    values['arm' + s] = degrees(Math.atan2(Math.abs(upper.x), upper.y));
    values['arm' + s + 'Forward'] = degrees(Math.atan2(-upper.z, Math.hypot(upper.x, upper.y)));
    upperArms.push(s);
    values['wrist' + s] = 0;
    if (!visible(wrist, true)) continue;
    const back = sub(p[shoulder], p[elbow]), fore = sub(p[wrist], p[elbow]);
    if (length(fore) < 0.03) continue;
    const cosine = (back.x * fore.x + back.y * fore.y + back.z * fore.z) / (length(back) * length(fore));
    let bend = 180 - degrees(Math.acos(clamp(cosine, -1, 1)));
    const a = image[shoulder], b = image[elbow], c = image[wrist];
    const ux = b.x-a.x, uy = b.y-a.y, fx = c.x-b.x, fy = c.y-b.y;
    const upper2 = Math.hypot(ux,uy), fore2 = Math.hypot(fx,fy);
    // Near the crop boundary the depth model can hallucinate a folded forearm.
    // A clearly visible downward straight limb can safely veto that estimate.
    // Do not use this fallback on foreshortened folds or confident central wrists.
    if (uy > .025 && fy > .025 && upper2 > .04 && fore2 > .04 &&
        (c.y > .90 || Math.min(c.visibility ?? 1, p[wrist].visibility ?? 1) < .8)) {
      const imageBend = degrees(Math.acos(clamp((ux*fx+uy*fy)/(upper2*fore2),-1,1)));
      if (imageBend < 25) bend = Math.min(bend,imageBend+10);
    }
    const jointConfidence = Math.min(b.visibility ?? 1,c.visibility ?? 1,p[elbow].visibility ?? 1,p[wrist].visibility ?? 1);
    const handSupported = hands?.some(hand => hand[0] && Math.hypot(hand[0].x-c.x,hand[0].y-c.y) < .16);
    if (bend > 35 && jointConfidence < .72 && !handSupported) {
      armStatus[s].wrist = false;
      armStatus[s].reason = 'Uncertain fold without a matching visible hand';
      continue;
    }
    const towards = clamp(Math.max(0,-fore.z)/Math.max(.0001,Math.hypot(fore.x,fore.z)),0,1);
    values['elbow' + s] = bend*Math.sqrt(1-towards*towards);
    values['elbow' + s + 'Forward'] = bend*towards;
    const hand=hands?.find(hand=>hand[0]&&Math.hypot(hand[0].x-c.x,hand[0].y-c.y)<.16);
    const a5=hand?.[5],a17=hand?.[17],shoulderSpan=image[11]&&image[12]?Math.hypot(image[11].x-image[12].x,image[11].y-image[12].y):0;
    const palmSpan=a5&&a17?Math.hypot(a5.x-a17.x,a5.y-a17.y,(a5.z||0)-(a17.z||0)):0;
    const palmRatio = shoulderSpan > .08 && palmSpan > 0 ? palmSpan / shoulderSpan / .22 : 1;
    handRatio = Math.max(handRatio, palmRatio);
    values['hand'+s+'Scale'] = clamp(palmRatio, 1, 2);
    arms.push(s);
  }
  const torso = [11, 12, 23, 24].every(i => visible(i));
  if (torso) {
    const shoulders = midpoint(p[11], p[12]), hips = midpoint(p[23], p[24]);
    const spine = sub(shoulders, hips), across = sub(p[12], p[11]);
    values.bodyTilt = degrees(Math.atan2(spine.x, -spine.y));
    values.torsoBow = degrees(Math.atan2(-spine.z, -spine.y));
    values.torsoTwist = degrees(Math.atan2(across.z, Math.abs(across.x)));
  }
  return { values, arms, upperArms, handRatio, torso, armStatus, joints: Object.fromEntries([11,12,13,14,15,16].map(i => [i,{image:image[i],world:p[i]}])), points: image };
}

export function armFeedback(sample, side) {
  if (sample.arms?.includes(side)) return `${side} elbow ✓ ${Math.round(Math.hypot(sample.values['elbow'+side]||0,sample.values['elbow'+side+'Forward']||0))}°`;
  if (sample.upperArms?.includes(side)) return side + ': shoulder tracked · show wrist for elbow bend';
  const status = sample.armStatus?.[side];
  const missing = ['shoulder', 'elbow', 'wrist'].filter(joint => !status?.[joint]);
  return `${side}: show ${missing.length ? missing.join(' + ') : 'elbow and wrist'}`;
}

export function bodyRetarget(sample, currentValues, range, keepCurrent = false, restOverride = {}, calibrated = false) {
  const human = { ...sample.values };
  const neutral = { armL: 0, armR: 0, armLForward: 0, armRForward: 0, elbowL: 0, elbowR: 0, elbowLForward: 0, elbowRForward: 0,
    wristL: 0, wristR: 0, handLScale: 1, handRScale: 1, bodyTilt: 0, torsoBow: 0, torsoTwist: 0, ...restOverride };
  const rest = Object.fromEntries(BODY_CONTROLS.map(id => [id, keepCurrent ? currentValues[id] || 0 : neutral[id]]));
  const last = { ...rest }, missingSince = {};
  let previousTime = null;
  const acquireSince = {};
  return {
    get values() { return { ...last }; },
    get calibration() { return { sample: { values: { ...human }, arms: ['L','R'].filter(side => Number.isFinite(human['elbow' + side])), torso: ['bodyTilt','torsoBow','torsoTwist'].every(id => Number.isFinite(human[id])) }, rest: { ...rest } }; },
    step(next, settings = {}) {
      const values = { ...next.values };
      const now = settings.now ?? performance.now();
      const dt = Number.isFinite(settings.now) && previousTime != null ? clamp((now-previousTime)/1000,.008,.2) : .1;
      previousTime = now;
      const raiseThreshold = clamp(settings.raiseThreshold ?? 12, 10, 70);
      const shoulderDelta = (id, raw) => {
        const baseline = keepCurrent || calibrated ? human[id] ?? 0 : 0;
        const delta = raw - baseline;
        if (!keepCurrent && !id.endsWith('Forward') && delta < 0) return 0;
        let d = Math.sign(delta) * Math.max(0, Math.abs(delta) - raiseThreshold) * 90 / (90 - raiseThreshold);
        // Elbow first: when the forearm comes up from a bent elbow, the elbow point drifts and the upper arm reads a
        // little raised. Bunny should bend the elbow then, not lift the whole arm. The more the elbow bends, the
        // higher the bar for a shoulder raise; an upper arm that is clearly up (past ~55°) still lifts as before.
        const side = id[3], bend = Math.hypot(values['elbow' + side] || 0, values['elbow' + side + 'Forward'] || 0);
        if (bend > 30 && Math.abs(raw) < 55) {
          const k = clamp((bend - 30) / 60, 0, 1);
          d = Math.sign(d) * Math.max(0, Math.abs(d) - 20 * k) * (1 - 0.55 * k);
        }
        return d;
      };
      const elbowGain = clamp(settings.elbowGain ?? 1.2, 0.5, 2);   // the bend reads a touch stronger, so a gesture lands
      for (const side of ['L', 'R']) if (next.armStatus) {
        const moving = ['arm' + side, 'arm' + side + 'Forward'].some(id =>
          Number.isFinite(values[id]) && Math.abs(shoulderDelta(id, values[id])) > 3) ||
          ['elbow' + side, 'elbow' + side + 'Forward'].some(id =>
            Number.isFinite(values[id]) && Math.abs(values[id] - (keepCurrent ? human[id] ?? 0 : 0)) > 13);
        if (!next.armStatus[side]?.elbow || !moving) delete acquireSince[side];
      }
      const gain = clamp(settings.amount ?? 1, 0.25, 2), smoothing = clamp(settings.smoothing ?? .6,0,.9);
      const alpha = 1-Math.pow(smoothing,dt/.1);
      const move = (id,want) => {
        const lowering = ARM_CONTROLS.includes(id) && Math.abs(want-rest[id]) < Math.abs(last[id]-rest[id])-.1;
        const response = lowering ? Math.max(alpha,1-Math.exp(-dt/.07)) : alpha;
        const scale=/^hand[LR]Scale$/.test(id);
        const speed = scale ? 4 : lowering ? 900 : 150;
        last[id] += clamp((want-last[id])*response,-speed*dt,speed*dt);
        if (Math.abs(want-last[id]) < (scale ? .005 : .35)) last[id] = want;
      };
      if (settings.missingToRest) {
        for (const id of ARM_CONTROLS) {
          if (Number.isFinite(values[id])) { delete missingSince[id]; continue; }
          missingSince[id] ??= now;
          if (now - missingSince[id] < 140) continue;
          move(id,rest[id]);
        }
      }
      for (const [id, raw] of Object.entries(values)) {
        if (!BODY_CONTROLS.includes(id) || !Number.isFinite(raw)) continue;
        if (!(id in human)) { if (keepCurrent) continue; human[id] = raw; }
        let [lo, hi] = range(id);
        const cap = { bodyTilt: 18, torsoBow: 20, torsoTwist: 30 }[id];
        if (cap) { lo = Math.max(lo, -cap); hi = Math.min(hi, cap); }
        const shoulder = /^arm[LR](Forward)?$/.test(id), elbow = /^elbow[LR](Forward)?$/.test(id);
        // Neutral calibration must not turn a bent elbow into a straight arm.
        // Default arms follow anatomical angles; custom-pose alignment stays relative.
        let delta = !keepCurrent && /^hand[LR]Scale$/.test(id) ? raw-1 : !keepCurrent && (shoulder || elbow) ? raw : ((raw - human[id] + 180) % 360 + 360) % 360 - 180;
        if (shoulder) delta = shoulderDelta(id, raw);
        if (elbow) delta = Math.sign(delta) * Math.max(0, Math.abs(delta) - 10);
        let want = clamp(rest[id] + delta * (elbow ? elbowGain : gain), lo, hi);
        if (next.armStatus && Number.isFinite(settings.now) && (shoulder || elbow)) {
          const side = id.match(/[LR]/)[0];
          const quiet = ['arm'+side,'arm'+side+'Forward','elbow'+side,'elbow'+side+'Forward'].every(k => Math.abs(last[k]-rest[k]) < 3);
          if (quiet && Math.abs(want-rest[id]) > 3) {
            acquireSince[side] ??= now;
            if (now-acquireSince[side] < 120) continue;
          } else if (quiet && Math.abs(want-rest[id]) <= 3) want = rest[id];
        }
        move(id,want);
      }
      return { ...last };
    },
  };
}
