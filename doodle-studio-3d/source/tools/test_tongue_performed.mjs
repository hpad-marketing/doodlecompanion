// The tongue shows only when it is performed (user, 2026-12-09). Lip sync used to put a golden
// tongue on about half of a storytime's talking frames ("why is there a yellow shape above his
// mouth"); now only mouthAct 4, set by webcam tongue-out or the Tongue out button, draws it, in the
// viewport and in the render alike.
import fs from 'node:fs';
import { tongueVisible } from '../app/src/continuous-mouth.js';
let bad = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const lib = new URL('../host/blender/lib/', import.meta.url);
const cm = fs.readFileSync(new URL('continuous_mouth.py', lib), 'utf8');
const map = fs.readFileSync(new URL('ds_map.py', lib), 'utf8');
const drawn = [];
for (let a = 0; a <= 10; a++) for (let o = 0; o <= 1.0001; o += .05) if (tongueVisible(Math.round(o * 100) / 100, a)) drawn.push(a);
ok(drawn.length && drawn.every(a => a === 4), 'the viewport draws the tongue only for mouthAct 4 (performed tongue-out)');
ok(!tongueVisible(.9, 6) && !tongueVisible(.9, 8) && !tongueVisible(.9, 9), 'speech shapes (L, TH, ordinary talk) never show it');
const gate = cm.slice(cm.indexOf('driver.expression={')).match(/'tongue':'([^']+)'/);
ok(gate && gate[1] === 'not (a == 4)', `the render hides the tongue unless mouthAct is 4 (${gate && gate[1]})`);
const ensure = cm.slice(cm.indexOf('def ensure('));
ok(/_mouth_detail\([^)]*'tongue'\)/.test(ensure), 'the renderer still builds the tongue for performed tongue-out');
ok(/_mouth_detail\([^)]*'teeth'\)/.test(ensure) && /_mouth_detail\([^)]*'lower_teeth'\)/.test(ensure), 'upper and lower teeth are still built');
const clamp = Number(map.match(/f\['mouth_act'\] = max\(0, min\((\d+), int\(round/)[1]);
ok(clamp >= 9, `ds_map keeps mouthAct 8 and 9 as authored (clamp ${clamp})`);
process.exit(bad ? 1 : 0);
