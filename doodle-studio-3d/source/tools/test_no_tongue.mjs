// No tongue anywhere (user, 2026-12-09: "why is there a yellow shape above his mouth", then
// "let's just remove it"). Blender used to draw a golden tongue on every frame with
// mouth_open >= .14, and ds_map clamped lip sync's mouthAct 9 (ordinary speech) to 7, so about half
// of a storytime's talking frames had a soft yellow blob over the mouth.
import fs from 'node:fs';
import { tongueVisible } from '../app/src/continuous-mouth.js';
let bad = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const lib = new URL('../host/blender/lib/', import.meta.url);
const cm = fs.readFileSync(new URL('continuous_mouth.py', lib), 'utf8');
const map = fs.readFileSync(new URL('ds_map.py', lib), 'utf8');
let drawn = [];
for (let a = 0; a <= 9; a++) for (let o = -1; o <= 1.0001; o += .05) if (tongueVisible(Math.round(o * 100) / 100, a)) drawn.push(`act ${a} open ${o.toFixed(2)}`);
ok(drawn.length === 0, `the viewport never draws a tongue${drawn.length ? ': ' + drawn.slice(0, 5).join(', ') : ''}`);
const ensure = cm.slice(cm.indexOf('def ensure('));
ok(!/_mouth_detail\([^)]*'tongue'\)/.test(ensure), 'the renderer never builds the tongue');
ok(/_mouth_detail\([^)]*'teeth'\)/.test(ensure) && /_mouth_detail\([^)]*'lower_teeth'\)/.test(ensure), 'upper and lower teeth are still built');
const clamp = Number(map.match(/f\['mouth_act'\] = max\(0, min\((\d+), int\(round/)[1]);
ok(clamp >= 9, `ds_map keeps mouthAct 8 and 9 as authored (clamp ${clamp})`);
process.exit(bad ? 1 : 0);
