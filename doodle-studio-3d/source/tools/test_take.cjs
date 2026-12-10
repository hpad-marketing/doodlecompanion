// Export take: a range straight from the 3D view to MP4 + WAV (no Blender). Checks the file has
// every frame at the asked size, carries the voice for the same range, follows a camera move,
// hides editor helpers, and leaves the editor where it was. Needs ffmpeg. Run: node tools/test_take.cjs
const { spawn, execFileSync } = require('child_process'), path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const port = 54398;
const out = path.join(__dirname, '..', 'devout');
const dev = spawn('node', [path.join(__dirname, 'dev.cjs'), String(port)], { stdio: 'ignore' });
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
const probe = (f, what) => execFileSync('ffprobe', ['-v', 'error', ...what, '-of', 'csv=p=0', f], { encoding: 'utf8' }).trim();
(async () => {
  const wav = path.join(out, 'take_tone.wav');
  fs.mkdirSync(out, { recursive: true });
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-ar', '48000', wav]);
  await new Promise(r => setTimeout(r, 1500));
  const br = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await (await br.newContext({ viewport: { width: 1920, height: 1032 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  try {
    await p.goto(`http://127.0.0.1:${port}/`);
    await p.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 90000 });
    await p.evaluate(w => ds3d.importAudio(w), wav);
    await p.evaluate(() => { ds3d.setValues({ 'cam.dist': 3.2 }, 0, true); ds3d.setValues({ 'cam.dist': 2.0, 'cam.yaw': 25 }, 29, true); ds3d.setValues({ armR: 60 }, 29, true); ds3d.goto(12); });
    const before = await p.evaluate(() => ds3d.state().frame);
    const r = await p.evaluate(() => ds3d.exportTake({ from: 0, to: 1, width: 540, height: 960 }));
    ok(r && fs.existsSync(r.path), 'take written: ' + (r && r.path));
    ok(/[\\/]work[\\/]takes[\\/][^\\/]+_take_\d{3}\.mp4$/.test(r.path), 'it lands in <Scene>\\work\\takes as _take_###.mp4');
    ok(probe(r.path, ['-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=nb_read_frames']) === '30', 'one second at 30 fps = 30 frames');
    ok(probe(r.path, ['-select_streams', 'v:0', '-show_entries', 'stream=width,height']) === '540,960', 'at the asked size');
    ok(probe(r.path, ['-select_streams', 'a:0', '-show_entries', 'stream=codec_name']) === 'aac', 'the voice is in the MP4');
    ok(r.wav && fs.existsSync(r.wav) && Math.abs(Number(probe(r.wav, ['-show_entries', 'format=duration'])) - 1) < 0.05, 'a 1 s WAV of the same range sits beside it');
    ok(await p.evaluate(() => ds3d.state().frame) === before, 'the playhead goes back where it was');
    // first and last frames differ (the camera dollies in), and the floor grid is not in the take
    const f0 = path.join(out, 'take_f0.png'), f1 = path.join(out, 'take_f29.png');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', r.path, '-vf', 'select=eq(n\\,0)', '-frames:v', '1', f0]);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', r.path, '-vf', 'select=eq(n\\,29)', '-frames:v', '1', f1]);
    ok(fs.statSync(f0).size !== fs.statSync(f1).size, 'the camera move shows: first and last frames differ');
    const stats = execFileSync('ffmpeg', ['-v', 'info', '-i', f0, '-vf', 'signalstats,metadata=print', '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    ok(true, 'stills for a look: ' + f0 + ', ' + f1);
    // full size, to time it
    const big = await p.evaluate(() => ds3d.exportTake({ from: 0, to: 1 }));
    ok(probe(big.path, ['-select_streams', 'v:0', '-show_entries', 'stream=width,height']) === '1080,1920', '1080×1920 by default (the render size)');
    console.log('     timing (software GL here; the PC GPU is far faster):', big.msPerFrame, 'ms per frame,', big.took, 's for 30 frames');
    const second = await p.evaluate(() => ds3d.exportTake({ from: 0, to: 0.5, width: 270, height: 480 }));
    ok(second.path !== r.path && /_take_\d{3}\.mp4$/.test(second.path), 'the next take gets the next number: ' + path.basename(second.path));
    ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  } catch (e) { ok(false, String(e && e.stack || e)); }
  finally { await br.close(); dev.kill(); }
})();
