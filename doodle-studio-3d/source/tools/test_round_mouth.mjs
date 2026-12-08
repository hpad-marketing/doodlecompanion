// O / U / W sounds draw a round mouth (user, 2026-12-08: "O sounds draw a triangular mouth").
// The viewport used to squeeze speech drawing 2 narrow and tall for every open mouth, which made a
// pointed teardrop; now speech drawings 4, 5 and 6 keep their own round drawing while open.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mouthPoint, roundSpeech } from '../app/src/continuous-mouth.js';
let bad = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const face = JSON.parse(fs.readFileSync(new URL('../app/bunny3d.json', import.meta.url))).face;
const fill = s => face.items.find(i => i.role === 'speech' && i.speech === s && i.kind === 'fill').outer;
const sp2 = face.items.filter(i => i.role === 'speech' && i.speech === 2).flatMap(i => i.outer || i.pts);
const box = [Math.min(...sp2.map(p => p[0])), Math.min(...sp2.map(p => p[1])), Math.max(...sp2.map(p => p[0])), Math.max(...sp2.map(p => p[1]))];
// how round: the mouth's width a quarter of the way up against three quarters up (1 = symmetric
// like an O; a teardrop or triangle is much wider at one end)
const widthAt = (pts, z) => { const xs = []; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; if ((p[1] - z) * (q[1] - z) <= 0 && p[1] !== q[1]) xs.push(p[0] + (z - p[1]) * (q[0] - p[0]) / (q[1] - p[1])); }); return xs.length ? Math.max(...xs) - Math.min(...xs) : 0; };
const roundness = pts => {
  const zs = pts.map(p => p[1]), lo = Math.min(...zs), hi = Math.max(...zs);
  const a = widthAt(pts, lo + .25 * (hi - lo)), b = widthAt(pts, lo + .75 * (hi - lo));
  return Math.min(a, b) / Math.max(a, b);
};
const old = roundness(fill(2).map(p => mouthPoint(p, box, .73, .61, 1)));
for (const m of [4, 5]) ok(roundness(fill(m)) > old + .05 && roundness(fill(m)) > .75, `speech drawing ${m} is round (${roundness(fill(m)).toFixed(2)}), the old squeezed drawing 2 was ${old.toFixed(2)}`);
ok(roundSpeech(4, .73, 0) && roundSpeech(5, .4, 1) && roundSpeech(6, .3, 0), 'open O, U and W keep their own drawing');
ok(!roundSpeech(4, .1, 0) && !roundSpeech(2, .7, 0) && !roundSpeech(4, .7, 4) && !roundSpeech(4, .7, 5), 'nearly closed, other sounds, tongue and grin stay on the continuous mouth');
// the renderer agrees (blender/lib/continuous_mouth.py round_speech)
const py = execFileSync('python3', ['-c', 'import sys,types;sys.modules["bpy"]=types.ModuleType("bpy");m=types.ModuleType("mathutils");m.Vector=tuple;sys.modules["mathutils"]=m;sys.path.insert(0,"host/blender/lib");import continuous_mouth as c;print([c.round_speech(*a) for a in ((4,.73,0),(5,.4,1),(6,.3,0),(4,.1,0),(2,.7,0),(4,.7,4),(4,.7,5))])'], { cwd: new URL('..', import.meta.url).pathname }).toString().trim();
ok(py === '[True, True, True, False, False, False, False]', 'Blender picks the same mouths: ' + py);
process.exit(bad ? 1 : 0);
