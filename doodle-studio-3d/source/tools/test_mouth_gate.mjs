// Webcam mouth for beards and moustaches: sensitivity past 100%, a gate that keeps a shut mouth shut,
// and reading from the lips only or the jaw only.
import { mouthOpening, MouthTracker } from '../app/src/webcam-mouth.js';
let fail = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail = 1; };
const cal = { rest: { jaw: .05, gap: .02 }, open: { jaw: .55, gap: .30 }, channels: ['jaw', 'gap'] };
// a closed mouth under a moustache: the lips read a little open, the jaw reads shut
const shut = { jaw: .07, gap: .06 };
ok(mouthOpening(shut, { calibration: cal, sensitivity: 100 }) > 0.05, `without a gate the shut mouth reads open (${mouthOpening(shut, { calibration: cal, sensitivity: 100 }).toFixed(3)})`);
ok(mouthOpening(shut, { calibration: cal, sensitivity: 100, gate: .12 }) === 0, 'a 12% gate keeps it shut');
ok(mouthOpening(shut, { calibration: cal, sensitivity: 100, read: 'jaw' }) < .05, 'jaw only ignores the hidden lip line');
const half = { jaw: .30, gap: .16 }, small = { jaw: .10, gap: .045 };
ok(mouthOpening(small, { calibration: cal, sensitivity: 250 }) > mouthOpening(small, { calibration: cal, sensitivity: 200 }), 'sensitivity keeps rising past 200%');
const t = new MouthTracker(); let lv;
for (let i = 0; i < 6; i++) lv = t.step(half, { calibration: cal, sensitivity: 150, gate: .12 }, i * 33).level;
for (let i = 6; i < 9; i++) lv = t.step(shut, { calibration: cal, sensitivity: 150, gate: .12 }, i * 33).level;
ok(lv === 0, 'with the gate, closing after talking lands on fully shut');
process.exit(fail);
