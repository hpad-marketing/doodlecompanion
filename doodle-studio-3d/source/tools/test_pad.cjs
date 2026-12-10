// DualSense live mode with a stand-in controller (navigator.getGamepads stubbed). Camera mode: the
// left stick orbits live without keying; R1/L2 key the mapped faces; the touchpad records a take that
// becomes camera + face keys over the recorded range only. Arms mode (D-pad ↑): the left stick drives
// the left arm up to its range limit and no further, the limit set in the panel holds, the viewport
// labels are hidden while recording and the mode chip sits outside the frame. One Ctrl+Z per take.
// Run: node tools/test_pad.cjs
const { spawn } = require('child_process'), path = require('path');
const { chromium } = require('playwright');
const port = 54399;
const fs = require('fs'), os = require('os');
const recDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds3d-rec-'));
const dev = spawn('node', [path.join(__dirname, 'dev.cjs'), String(port)], { stdio: 'ignore', env: { ...process.env, DS3D_PICK_FOLDER: recDir } });
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  await wait(1500);
  // a stand-in mic (Chromium's fake device beeps), so the live voice path runs end to end
  const br = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const p = await (await br.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(() => {
    const pad = { id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', index: 0, connected: true, mapping: 'standard',
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) };
    window.__pad = pad;
    window.__press = (i, on) => { pad.buttons[i] = { pressed: on, value: on ? 1 : 0 }; };
    navigator.getGamepads = () => [pad];
  });
  // held long enough for a slow CI frame to see it (a 150 ms tap could fall between two frames)
  const tap = async i => { await p.evaluate(i => __press(i, true), i); await wait(400); await p.evaluate(i => __press(i, false), i); await wait(250); };
  try {
    await p.goto(`http://127.0.0.1:${port}/`);
    await p.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 90000 });
    const st = () => p.evaluate(() => ds3d.state());
    const kk = (s, id) => (s.keyed?.[id] || []).map(([f, v]) => ({ f, v }));
    await p.evaluate(() => { ds3d.setShot({ length: 300 }); ds3d.goto(10); });
    await wait(300);
    ok(await p.evaluate(() => { const c = document.querySelector('.pad-chip'), f = document.querySelector('#frame'); if (!c) return false; const a = c.getBoundingClientRect(), b = f.getBoundingClientRect(); return !f.contains(c) && (a.left >= b.right || a.right <= b.left || a.bottom <= b.top || a.top >= b.bottom); }),
      'the mode chip shows and sits outside the frame');
    ok(await p.evaluate(() => { const r = document.querySelector('.pad-recbtn'), f = document.querySelector('#frame'); return !!r && !f.contains(r) && /Rec/.test(r.textContent); }), 'the ● Rec button sits in the Canvas header, outside the frame');
    await p.evaluate(() => fetch('/api/pick-record-folder', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }));
    // camera mode
    await p.evaluate(() => { __pad.axes[0] = 1; }); await wait(1000); await p.evaluate(() => { __pad.axes[0] = 0; }); await wait(400);
    ok(!(await st()).keyed?.['cam.yaw'], 'stopped: the stick moves the camera without keying');
    ok((await p.evaluate(() => ds3d.padState().live?.yaw || 0)) > 10, 'the camera really orbited');
    await tap(5);
    const laugh = await p.evaluate(() => fetch('bunny3d.json').then(r => r.json()).then(j => j.face.faces.indexOf('03 Laughing')));
    ok(kk(await st(), 'expression').find(k => k.f === 10)?.v === laugh, 'R1 keys 03 Laughing at the playhead');
    await tap(9);
    ok(await p.evaluate(() => document.body.classList.contains('pad-rec') && getComputedStyle(document.querySelector('#hud')).visibility === 'hidden'), 'recording: the viewport labels are hidden');
    ok(/REC/.test(await p.evaluate(() => document.querySelector('.pad-chip').textContent)), 'the chip says REC');
    await p.evaluate(() => { __pad.axes[0] = -0.8; __pad.axes[3] = -0.6; });
    await wait(500); await p.evaluate(() => __press(6, true)); await wait(400); await p.evaluate(() => __press(6, false));
    await wait(1100);
    await p.evaluate(() => { __pad.axes[0] = 0; __pad.axes[3] = 0; });
    await tap(9); await wait(300);
    ok(await p.evaluate(() => !document.body.classList.contains('pad-rec')), 'the labels come back after the take');
    // like OBS: stopping saves the video by itself, into the folder picked once
    for (let t = 0; t < 480 && !fs.readdirSync(recDir).some(f => /\.mp4$/.test(f)); t++) await wait(500);
    await p.waitForFunction(() => !/Saving/.test(document.querySelector('.pad-recbtn').textContent), null, { timeout: 240000 });
    const saved = fs.readdirSync(recDir);
    ok(saved.some(f => /_take_001\.mp4$/.test(f)), `stop saved the MP4 to the recordings folder (${saved.join(', ')})`);
    {
      const { spawnSync } = require('child_process'), probe = f => spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,sample_rate,bit_rate,bits_per_raw_sample,bits_per_sample', '-of', 'json', path.join(recDir, f)], { encoding: 'utf8' }).stdout;
      const mp4 = saved.find(f => /_take_001\.mp4$/.test(f)), wav = saved.find(f => /_take_001\.wav$/.test(f));
      const a = mp4 && JSON.parse(probe(mp4)).streams.find(x => x.codec_type === 'audio');
      ok(a && a.codec_name === 'aac' && +a.sample_rate === 48000, `the MP4 carries the live mic as 48 kHz AAC (${a ? a.codec_name + ' ' + a.sample_rate + ' ' + a.bit_rate : 'no audio'})`);
      const w = wav && JSON.parse(probe(wav)).streams[0];
      ok(w && w.codec_name === 'pcm_s24le' && +w.sample_rate === 48000, `a 24-bit 48 kHz WAV saved beside it for Premiere (${w ? w.codec_name : 'none'})`);
      const layers = await p.evaluate(() => ds3d.audioLayers());
      ok(layers.some(l => l.kind === 'voice'), 'the mic take sits on the timeline as a voice layer');
    }
    // the rest of the takes only check keys: switch the video off in the panel
    await p.evaluate(() => ds3d.padTab('ps'));
    await p.getByLabel('Save a video when I stop').uncheck();
    let s = await st();
    const yk = kk(s, 'cam.yaw'), dk = kk(s, 'cam.dist');
    ok(yk.length >= 5 && yk.every(k => k.f >= 10), `camera keyed over the recorded range only (${yk.length} keys, ${yk[0]?.f}–${yk.at(-1)?.f})`);
    ok(yk.at(-1).v < yk[0].v && dk.at(-1).v < dk[0].v, 'left stick left turns the camera, right stick up pushes in');
    ok(kk(s, 'expression').filter(k => k.f > 10).length >= 2, 'L2 keyed shocked, letting go keyed the calm face');
    ok(!s.keyed?.armL, 'camera mode never touches the arms');
    // arms mode
    await tap(12);
    await p.evaluate(() => ds3d.padTab('ps')); await wait(200);
    ok(/Steam/.test(await p.evaluate(() => document.querySelector('.pad-panel').textContent)), 'the Pad tab has the record-button choice and the Steam note');
    await p.evaluate(() => ds3d.goto(40)); await wait(200);
    // △○✕□ actions: □ resets the whole pose, ✕ brings the eyes back
    await p.evaluate(() => { __pad.axes[0] = 0; }); await tap(12); await p.evaluate(() => { __pad.axes[0] = -1; }); await wait(800); await p.evaluate(() => { __pad.axes[0] = 0; }); await wait(300);
    await tap(2); await wait(300);
    ok(Math.abs(await p.evaluate(() => ds3d.state().values?.armL ?? 99)) < 20, `□ resets the pose (left arm ${await p.evaluate(() => ds3d.state().values?.armL)})`);

    // touchpad: a finger aims the gaze and it holds; a click brings it back to the camera
    await p.evaluate(async () => { const m = await import('/src/pad-live.js'); m.feedTouch([{ x: 0.9, y: 0.1 }]); }); await wait(200);
    await p.evaluate(async () => { const m = await import('/src/pad-live.js'); m.feedTouch([]); }); await wait(300);
    const gz = await p.evaluate(() => fetch('bunny3d.json').then(r => r.json()).then(j => j.face.gazes));
    ok(gz[kk(await st(), 'gaze').find(k => k.f === 40)?.v] === 'Up Right', 'a finger top-right on the touchpad keys gaze Up Right, and it holds after lifting');
    await tap(17); await wait(300);
    ok(gz[kk(await st(), 'gaze').find(k => k.f === 40)?.v] === 'Center', 'clicking the touchpad brings the gaze back to the camera');
    ok(/Arms/.test(await p.evaluate(() => document.querySelector('.pad-chip').textContent)), 'D-pad ↑ switches the sticks to the arms');
    await p.evaluate(() => ds3d.goto(120)); await wait(200);
    await tap(9);   // Options: record (PS is left to Steam)
    ok(await p.evaluate(async () => (await import('/src/pad-live.js')).padRecording()), 'the Options button starts recording');
    await p.evaluate(() => { __pad.axes[0] = -1; }); await wait(1300); await p.evaluate(() => { __pad.axes[0] = 0; }); await wait(500);
    await tap(9); await wait(300);
    ok(!(await p.evaluate(async () => (await import('/src/pad-live.js')).padRecording())), 'and stops it');
    await tap(16); await wait(200);
    ok(!(await p.evaluate(async () => (await import('/src/pad-live.js')).padRecording())), 'PS does nothing by default (Steam grabs it on Windows)');
    s = await st();
    const ak = kk(s, 'armL');
    ok(ak.length >= 4 && Math.max(...ak.map(k => k.v)) > 90 && Math.max(...ak.map(k => k.v)) <= 120, `left stick left raises the left arm, up to the 120° limit (max ${Math.max(...ak.map(k => k.v))})`);
    ok(ak.filter(k => k.f !== 40).every(k => k.f >= 120), 'arm keys only over the take (40 is the □ reset key from earlier)');
    ok(!kk(s, 'cam.yaw').some(k => k.f > 120), 'arms mode leaves the camera keys alone');
    ok(Math.abs(ak.at(-1).v) < 20, 'letting go of the stick brings the arm back to his own pose');
    // the panel: set the limit lower, pictures everywhere, rows
    await p.evaluate(() => ds3d.padTab('R1')); await wait(300);
    ok(await p.locator('.pad-panel .pad-b img').count() >= 4, 'the controller picture shows each shoulder button\'s face');
    ok(await p.locator('.dialog, dialog[open]').count() === 0, 'no pop-ups: the settings sit beside the controller');
    ok(await p.locator('.pad-strip img').count() > 50, 'clicking R1 shows the face pictures inline');
    await p.locator('.pad-strip button', { hasText: '22 Love' }).click(); await wait(200);
    ok(/22 Love/.test(await p.locator('.pad-b[data-key=R1]').getAttribute('title')), 'R1 on the controller picture now shows the picked face');
    await p.evaluate(() => ds3d.padTab('dpad')); await wait(300);
    await p.locator('.pad-panel .pad-axis').filter({ hasText: 'Left stick ← →' }).locator('input[type=number]').first().fill('50');
    await p.locator('.pad-panel .pad-axis').filter({ hasText: 'Left stick ← →' }).locator('input[type=number]').first().dispatchEvent('change');
    ok(await p.evaluate(() => ds3d.padState().mapping.body.arms.lx.lo) === 50 && await p.evaluate(() => ds3d.padState().mapping.faces.R1) === '22 Love', 'the panel saved the new limit and face for this scene');
    await p.evaluate(() => ds3d.goto(200)); await wait(200);
    await tap(9); await p.evaluate(() => { __pad.axes[0] = -1; }); await wait(1200); await p.evaluate(() => { __pad.axes[0] = 0; }); await tap(9); await wait(300);
    const ak2 = kk(await st(), 'armL').filter(k => k.f >= 200);
    ok(ak2.length && Math.max(...ak2.map(k => k.v)) <= 50.01, `the new 50° limit holds (max ${Math.max(...ak2.map(k => k.v))})`);
    await p.evaluate(() => ds3d.undo());
    ok(!kk(await st(), 'armL').some(k => k.f >= 200), 'one Ctrl+Z removes that whole take');
    ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  } catch (e) { ok(false, String(e && e.stack || e)); }
  finally { await br.close(); dev.kill(); }
})();
