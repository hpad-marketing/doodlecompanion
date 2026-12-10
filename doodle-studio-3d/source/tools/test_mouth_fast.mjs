// Fast talkers: an 80 ms vowel must open Bunny's mouth almost fully and within about one camera frame;
// a held grin keeps its smile (and teeth) when the head tips up 15°.
// Run: node tools/test_mouth_fast.mjs
import { MouthTracker } from '../app/src/webcam-mouth.js';
import { readFace } from '../app/src/webcam-face.js';
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const vowel = interval => {
  const s = o => ({ jaw: .035 + o * .615, gap: .018 + o * .322 });
  let reach = 0, peak = 0, n = 0;
  for (let phase = 0; phase < interval; phase += 3, n++) {
    const tr = new MouthTracker(); let hit = null, p = 0;
    for (let now = phase; now < 900; now += interval) {
      const r = tr.step(s(now >= 300 && now < 380 ? .8 : 0), {}, now);
      p = Math.max(p, r.level); if (hit == null && now >= 300 && r.level >= .64) hit = now - 300;
    }
    reach += hit ?? 999; peak += p;
  }
  return { reach: reach / n, peak: peak / n };
};
const v = vowel(1000 / 30);
ok(v.reach <= 45, `at 30 fps an 80 ms vowel reaches 80% open ${v.reach.toFixed(0)} ms after it starts (was ~589 ms on average, often never)`);
ok(v.peak >= .8, `and opens to ${(v.peak * 100).toFixed(0)}% (was ~55% at the old 15 reads a second)`);
// a fake MediaPipe face: neutral landmarks, a smile score, and a head pitch
const face = (smile, pitchDeg) => {
  const pts = Array.from({ length: 478 }, () => ({ x: .5, y: .5, z: 0 }));
  Object.assign(pts[61], { x: .45, y: .6 }); Object.assign(pts[291], { x: .55, y: .6 });
  Object.assign(pts[13], { x: .5, y: .595 }); Object.assign(pts[14], { x: .5, y: .615 });
  Object.assign(pts[33], { x: .44, y: .45 }); Object.assign(pts[263], { x: .56, y: .45 });
  const t = pitchDeg * Math.PI / 180, data = [1, 0, 0, 0, 0, Math.cos(t), Math.sin(t), 0, 0, -Math.sin(t), Math.cos(t), 0, 0, 0, 0, 1];
  return { faceLandmarks: [pts], facialTransformationMatrixes: [{ data }],
    faceBlendshapes: [{ categories: [['mouthSmileLeft', smile], ['mouthSmileRight', smile], ['jawOpen', .2]].map(([categoryName, score]) => ({ categoryName, score })) }] };
};
const faces = ['00 Neutral', '01 Happy'], center = { headNod: 0, headYaw: 0, rot: 0 };
const rest = readFace(face(.32, 0), faces, { center, expressionSensitivity: 100 });
ok(rest.emotion === 'neutral', 'a faint smile at rest is not a grin');
const grin = readFace(face(.48, 0), faces, { center, expressionSensitivity: 100, mouth: { smileTeeth: true } });
ok(grin.emotion === 'smile' && grin.values.mouthTeeth === 1, 'a grin shows teeth');
// head tipped up 15°: the model's smile score sags to .30
const tipped = readFace(face(.30, 15), faces, { center, smileHeld: false, expressionSensitivity: 100, mouth: { smileTeeth: true } });
ok(tipped.emotion === 'smile' && tipped.values.mouthTeeth === 1, 'the grin and its teeth hold with the head tipped up 15°');
const dropped = readFace(face(.15, 0), faces, { center, smileHeld: true, expressionSensitivity: 100 });
ok(dropped.emotion !== 'smile', 'a real end of the smile still lets go');
process.exitCode = fails ? 1 : 0;
// brows and squints (appended): a full uncalibrated frown reaches -1; a squint lowers the lids
{
  const { squintLids } = await import('../app/src/webcam-face.js');
  const scowl = (() => { const f = face(.1, 0); f.faceBlendshapes[0].categories.push({ categoryName: 'browDownLeft', score: .45 }, { categoryName: 'browDownRight', score: .45 }); return readFace(f, faces, { center }); })();
  ok(scowl.values.browL <= -.9 && scowl.values.browR <= -.9, `a real frown drives the brows all the way down (${scowl.values.browL.toFixed(2)}, was about -0.4)`);
  ok(squintLids(.1, .1) === 0 && squintLids(.5, 0) === 1 && squintLids(.8, 0) === 2 && squintLids(0, .7) >= 1, 'squints and cheek scrunches lower the lids one or two steps');
  ok(squintLids(.9, 0, { eyeInput: 'open' }) === 0, 'eyes set to stay open ignore squints');
  const sq = (() => { const f = face(.1, 0); f.faceBlendshapes[0].categories.push({ categoryName: 'eyeSquintLeft', score: .6 }, { categoryName: 'eyeSquintRight', score: .6 }); return readFace(f, faces, { center }); })();
  ok(sq.values.blink >= 1, 'a webcam squint reaches the lids (blink ' + sq.values.blink + ')');
}
process.exitCode = fails ? 1 : 0;
