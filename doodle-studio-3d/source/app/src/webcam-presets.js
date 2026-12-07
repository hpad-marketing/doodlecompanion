import { GESTURES as BODY } from './reels.js';
export const BODY_NAMES = { rest: 'Rest', open: 'Open arms', point: 'Point', chest: 'Hand to chest', shrug: 'Shrug', cheer: 'Celebrate', count: 'Explain', lean: 'Lean in', stop: 'Stop', slump: 'Slump' };
export const bodyValues = key => ({ ...BODY.rest, headYaw: 0, torsoTwist: 0, bodyTilt: 0, wristL: 0, wristR: 0, ...BODY[key] });
export const FACE_IDS = new Set(['headForward', 'expression', 'blink', 'gaze', 'mouth', 'mouthOpen', 'mouthWidth', 'mouthTeeth', 'mouthAct', 'browL', 'browR', 'speechMode']);
export function valuesForMode(values, mode) {
  return Object.fromEntries(Object.entries(values).filter(([id]) => mode === 'face' ? FACE_IDS.has(id) : mode === 'body' ? !FACE_IDS.has(id) : true));
}

export const HANDS = {
  Open_Palm: ['✋', 'Open palm'], Closed_Fist: ['✊', 'Fist'], Pointing_Up: ['☝', 'Point up'],
  Thumb_Up: ['👍', 'Thumbs up'], Thumb_Down: ['👎', 'Thumbs down'], Victory: ['✌', 'Peace sign'], ILoveYou: ['🤟', 'I love you'],
};

// Upper-body presets use the existing Bunny rig's gesture controls. Position,
// camera, clothing, proportions and leg controls are never part of a preset.
export function bunnyPresets(faces = []) {
  const neutral = { ...BODY.rest, headYaw: 0, torsoTwist: 0, bodyTilt: 0, wristL: 0, wristR: 0,
    expression: 0, blink: 0, gaze: 0, mouth: 0, speechMode: 0 };
  const make = (name, body, face, extra = {}) => ({ name, character: 'bunny', body,
    values: { ...neutral, ...BODY[body], expression: Math.max(0, faces.indexOf(face)), ...extra } });
  return {
    Open_Palm: make('Hello', 'open', '01 Happy', { headYaw: -8 }),
    Closed_Fist: make('Determined', 'chest', '20 Determined', { headNod: 4 }),
    Pointing_Up: make('Idea', 'point', 'Lightbulb', { headYaw: 10 }),
    Thumb_Up: make('Happy', 'open', '01 Happy', { headNod: -4, rot: -5 }),
    Thumb_Down: make('Sad', 'slump', '06 Sad', { headYaw: -8, headNod: 8 }),
    Victory: make('Celebrate', 'cheer', '03 Laughing'),
    ILoveYou: make('Love', 'chest', '22 Love', { armR: 14, armRForward: 52, elbowR: 100, rot: 6 }),
  };
}

// The user's seated YouTube workflow: one hand chooses a library action.
export const YOUTUBE_SHORTCUTS = {
  Open_Palm: { id: 'motion-wave-hello', name: 'A · Intro', frames: 60 },
  Closed_Fist: { id: 'motion-explain-hands', name: 'B · Explain', frames: 84 },
  Pointing_Up: { id: 'motion-point-at-title', name: 'C · Point at title', frames: 90 },
  Thumb_Up: { id: 'motion-totally-agree', name: 'D · Agree', frames: 60 },
  Thumb_Down: { id: 'motion-helpless-shrug', name: 'E · Skeptical reaction', frames: 96 },
  Victory: { id: 'motion-wave-bye-close', name: 'F · Outro', frames: 96 },
  ILoveYou: { id: 'motion-thanks-for-watching', name: 'G · Thanks', frames: 96 },
};
