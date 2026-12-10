// Webcam arms, elbow first: a forearm raised from a bent elbow (upper arm by the side) bends Bunny's elbow
// and barely moves his shoulder; a genuinely raised upper arm still lifts the shoulder.
// Run: node tools/test_elbow_first.mjs
import { bodyRetarget } from '../app/src/webcam-body.js';
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const range = id => (/elbow/.test(id) ? [0, 150] : [-30, 170]);
const run = values => {
  const r = bodyRetarget({ values: {} }, {}, range);
  let out; for (let t = 0; t < 120; t++) out = r.step({ values, armStatus: { L: { shoulder: true, elbow: true, wrist: true }, R: { shoulder: true, elbow: true, wrist: true } } }, { now: t * 33 });
  return out;
};
// upper arm drifts 30° out as the forearm comes up 100° in front (what the webcam reads for an elbow bend)
const bent = run({ armL: 30, armLForward: 18, elbowL: 20, elbowLForward: 98 });
ok(Math.hypot(bent.elbowL, bent.elbowLForward) > 100, `the elbow bends (${Math.round(Math.hypot(bent.elbowL, bent.elbowLForward))}°)`);
ok(bent.armL < 8 && Math.abs(bent.armLForward) < 6, `the shoulder stays near the side (out ${bent.armL.toFixed(1)}°, forward ${bent.armLForward.toFixed(1)}°)`);
// the same drift with a straight arm is a real (small) raise and still shows
const straight = run({ armL: 30, armLForward: 18, elbowL: 0, elbowLForward: 0 });
ok(straight.armL > bent.armL + 5, `a straight arm at the same angle still lifts (${straight.armL.toFixed(1)}°)`);
// a genuinely raised upper arm lifts the shoulder even with the elbow bent
const up = run({ armL: 110, armLForward: 0, elbowL: 80, elbowLForward: 0 });
ok(up.armL > 90, `a raised upper arm lifts the shoulder (${up.armL.toFixed(1)}°)`);
process.exitCode = fails ? 1 : 0;
