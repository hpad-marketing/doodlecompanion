import { setKey, valueAt } from './project.js';
const SWAP = /^(arm|elbow|wrist|leg|knee|foot|ear)([LR])(.*)$/;
const NEGATE = new Set(['turn', 'headYaw', 'rot', 'bodyTilt', 'torsoTwist', 'bodyX', 'bodyRot']);
const RELATIVE = new Set(['bodyX', 'bodyY', 'depth', 'turn']);

// Same control mapping and relative placement rules as the native library inserter,
// evaluated on a temporary track set. Preview never changes the user's shot.
export function motionClip(motion, base, knownIds, mirror = false, gazeNames = []) {
  const known = new Set(knownIds), ids = new Set(), first = {}, project = { tracks: {} };
  for (const [frame, values] of motion.poses || []) {
    for (let [id, value] of Object.entries(values)) {
      if (mirror) {
        const side = SWAP.exec(id); if (side) id = side[1] + (side[2] === 'L' ? 'R' : 'L') + side[3];
        if (NEGATE.has(id)) value = -value;
        if (id === 'gaze') { const label = gazeNames[value] || '', index = gazeNames.indexOf(label.replace(/Left|Right/, s => s === 'Left' ? 'Right' : 'Left')); if (index >= 0) value = index; }
      }
      if (!known.has(id) || !Number.isFinite(value) || !Number.isFinite(frame)) continue;
      if (!(id in first)) { first[id] = value; setKey(project, id, 0, base[id] || 0); }
      if (RELATIVE.has(id)) value = (base[id] || 0) + value - first[id];
      setKey(project, id, Math.max(0, frame), value); ids.add(id);
    }
  }
  if (ids.has('mouth') && !ids.has('mouthOpen')) { setKey(project,'mouthOpen',0,-1); setKey(project,'mouthWidth',0,1); ids.add('mouthOpen'); ids.add('mouthWidth'); }
  if (ids.has('expression')) for (const id of ['browL','browR']) if(!ids.has(id)) { setKey(project,id,0,2);ids.add(id); }
  const frames = Math.max(1, Math.round(motion.frames || Math.max(0, ...(motion.poses || []).map(p => p[0])) + 1));
  return { id: motion.id, name: motion.name, frames, ids: [...ids],
    valuesAt: f => Object.fromEntries([...ids].map(id => [id, valueAt(project, id, Math.max(0, Math.min(frames - 1, f)))])) };
}
