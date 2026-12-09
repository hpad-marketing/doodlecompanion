// The renderer shows the tongue only where the viewport does (user, 2026-12-09: "why is there a
// yellow shape above his mouth"). Blender used to draw the golden tongue on every frame with
// mouth_open >= .14, and ds_map clamped lip sync's mouthAct 9 (ordinary speech) to 7, so about half
// of a storytime's talking frames had a soft yellow tongue blob over the mouth.
import fs from 'node:fs';
import { tongueVisible } from '../app/src/continuous-mouth.js';
let bad = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const lib = new URL('../host/blender/lib/', import.meta.url);
const cm = fs.readFileSync(new URL('continuous_mouth.py', lib), 'utf8');
const map = fs.readFileSync(new URL('ds_map.py', lib), 'utf8');
// the delete gate: True removes the tongue for that frame
const gate = cm.slice(cm.indexOf('driver.expression={')).match(/'tongue':'([^']+)'/)[1];
const toJs = s => s.replace(/\bnot\b/g, '!').replace(/\band\b/g, '&&').replace(/\bor\b/g, '||')
  .replace(/a in \(([^)]*)\)/g, (_, l) => '[' + l + '].includes(a)').replace(/==/g, '===').replace(/!=/g, '!==');
const hidden = new Function('o', 'a', 'return ' + toJs(gate) + ';');
// what ds_map hands Blender for an authored mouthAct
const clamp = Number(map.match(/f\['mouth_act'\] = max\(0, min\((\d+), int\(round/)[1]);
let mismatch = [];
for (let a = 0; a <= 9; a++) for (let o = -1; o <= 1.0001; o += .01) {
  const r = Math.round(o * 100) / 100, b = Math.min(clamp, a);
  if (!hidden(r, b) !== tongueVisible(r, a)) mismatch.push(`act ${a} open ${r}`);
}
ok(clamp >= 9, `ds_map keeps mouthAct 8 and 9 (clamp ${clamp})`);
ok(mismatch.length === 0, `Blender tongue matches the viewport for every act and opening${mismatch.length ? ': ' + mismatch.slice(0, 5).join(', ') : ''}`);
ok(!tongueVisible(.32, 9) && hidden(.32, Math.min(clamp, 9)), 'ordinary speech (act 9) open .32 draws no tongue');
ok(!hidden(.3, 6) && !hidden(.3, 8) && !hidden(0, 4), 'L, TH and tongue-out still draw it');
process.exit(bad ? 1 : 0);
