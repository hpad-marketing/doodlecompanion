// Location row renders: one shot cut into parts (each carries the whole shot, Blender renders only
// its range), joined into one video of the full length, with the scene's audio layer mixed in. Uses bpy standing in for Blender.
// Run: DS3D_BPY=<python with bpy> node tools/test_location_render.cjs
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const appDir = path.join(__dirname, '..', 'host');
const root = path.join(__dirname, '..', 'devout', 'DeepInDoodles'), picked = fs.mkdtempSync(path.join(require('os').tmpdir(), 'ds3d-renders-'));
let done;
const r = require('../host/render.cjs')({ appDir, settings: { set: () => {}, get: () => ({ rendersRoot: root, blender: path.join(__dirname, 'fakeblender.sh') }) },
  notify: j => { console.log('NOTIFY', j.id, j.state, j.detail || '', j.video, JSON.stringify((j.shots || []).map(s => [s.code, !!s.reused]))); done(j); } });
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
const cam = i => ({ yaw: i * 2, pitch: 5, dist: 3, lens: 35, roll: 0, tx: 0, ty: 0, tz: 0.52 });
const full = { fps: 30, width: 540, height: 960, frames: Array.from({ length: 12 }, (_, i) => ({ armL: i * 6, cam: cam(i) })) };
const shots = [{ code: 'sh010', shot: full, range: { in: 0, out: 4 } }, { code: 'sh010-2', shot: { ...full, stage: { time: 'night' } }, range: { in: 5, out: 11 } }];
(async () => {
  const seen = [];
  const poll = setInterval(() => { const st = r.status(); if (st.state !== 'idle') seen.push(st); }, 200);
  const j = await new Promise(res => { done = res; console.log(r.renderScene({ name: 'Location Test', fps: 30, width: 540, height: 960, preview: true, shots, root: picked, post: { soundtracks: [{ name: 'Voice layer', path: path.join(__dirname, 'fixtures', 'beat.wav'), keys: [[0, 1]] }] } })); });
  ok(j.state === 'done' && j.video && fs.existsSync(j.video), 'the parts render and join: ' + j.video);
  clearInterval(poll);
  // the progress bar's numbers: one total across the parts, then the join as its own pass
  const rend = seen.filter(x => x.phase === 'render'), join = seen.filter(x => x.phase === 'join');
  ok(rend.length && rend.every(x => x.frames === 12 && x.parts === 2 && x.percent >= 0 && x.percent <= 100) && rend.some(x => x.part === 2 && x.frame > 5), 'progress counts both parts in one total: ' + JSON.stringify(rend.slice(-1)[0]));
  ok(rend.every((x, i) => !i || x.frame >= rend[i - 1].frame), 'the frame count only goes up while rendering');
  ok(join.length === 0 || join.every(x => x.frame <= x.frames), 'the join reports its own pass: ' + JSON.stringify(join.slice(-1)[0] || 'too quick to see'));
  ok(j.video.startsWith(path.join(picked, 'Location Test')) && (j.shots || []).every(s => s.out.startsWith(picked)), 'the video and its parts go to the folder picked on Render');
  const logs = (j.shots || []).map(s => { try { return fs.readFileSync(path.join(s.check, 'blender.log'), 'utf8'); } catch { return ''; } });
  ok(logs.length === 2 && logs.every(l => /DS3D_PREP:\d+\/\d+/.test(l)), 'each part reports its posing pass for the bar (DS3D_PREP)');
  ok(rend.some(x => x.chunksDone >= 1 && x.lastChunk) || seen.length < 3, 'the status lists the finished chunks: ' + JSON.stringify(rend.slice(-1)[0]?.chunksDone));
  const outs = (j.shots || []).map(s => s.out);
  const count = f => { try { return +execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', f]).toString().trim(); } catch { return null; } };
  const n = outs.map(count);
  if (n.every(x => x != null)) {
    ok(n[0] === 5 && n[1] === 7, 'each part renders only its frames: ' + n.join(' + '));
    ok(count(j.video) === 12, 'the joined video is the whole shot: ' + count(j.video) + ' frames');
    // an audio layer (scene.soundtracks, e.g. the imported voice) is mixed into the joined video
    const aud = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_type,duration', '-of', 'csv=p=0', j.video]).toString().trim();
    ok(/^audio/.test(aud), 'the audio layer is in the joined video: ' + aud);
  } else console.log('      (no ffprobe: frame counts not checked)');
})();
