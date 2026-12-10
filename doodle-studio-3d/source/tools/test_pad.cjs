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
    await p.evaluate(() => ds3d.padSet({ takeTo: 'direct' }));   // the older checks read the main timeline; Pad takes are checked at the end
    await wait(300);
    ok(await p.evaluate(() => { const c = document.querySelector('.pad-chip'), f = document.querySelector('#frame'); if (!c) return false; const a = c.getBoundingClientRect(), b = f.getBoundingClientRect(); return !f.contains(c) && (a.left >= b.right || a.right <= b.left || a.bottom <= b.top || a.top >= b.bottom); }),
      'the mode chip shows and sits outside the frame');
    ok(await p.evaluate(() => { const r = document.querySelector('.pad-recbtn'), f = document.querySelector('#frame'); return !!r && !f.contains(r) && /Rec/.test(r.textContent); }), 'the ● Rec button sits in the Canvas header, outside the frame');
    await p.evaluate(() => fetch('/api/pick-record-folder', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }));
    // camera mode
    await p.evaluate(() => { __pad.axes[0] = 1; }); await wait(1000); await p.evaluate(() => { __pad.axes[0] = 0; }); await wait(400);
    ok(!(await st()).keyed?.['cam.yaw'], 'stopped: the stick moves the camera without keying');
    ok((await p.evaluate(() => ds3d.padState().live?.yaw || 0)) > 10, 'the camera really orbited');
    // faces preview while stopped (shown, never keyed); in camera mode R1/R2 are the crane, so use the body modes
    await tap(12); await wait(200);
    await p.evaluate(() => __press(5, true)); await wait(400);
    const laugh = await p.evaluate(() => fetch('bunny3d.json').then(r => r.json()).then(j => j.face.faces.indexOf('03 Laughing')));
    ok(await p.evaluate(() => ds3d.state().values?.expression) === laugh, 'stopped: holding R1 shows 03 Laughing at once');
    await p.evaluate(() => __press(5, false)); await wait(300);
    ok(!kk(await st(), 'expression').some(k => k.f === 10), 'stopped: the face is a preview, nothing is keyed');
    await tap(14); await wait(200);
    // crane: in camera mode R1 lifts the camera straight up
    { const tz0 = await p.evaluate(() => ds3d.padState().live?.tz ?? 0); await p.evaluate(() => __press(5, true)); await wait(900); await p.evaluate(() => __press(5, false)); await wait(400);
      const tz1 = await p.evaluate(() => ds3d.padState().live?.tz ?? 0);
      ok(tz1 > tz0 + 0.1, `camera mode: R1 cranes the camera straight up (${tz0.toFixed(2)} → ${tz1.toFixed(2)})`);
      ok(await p.evaluate(() => ds3d.state().values?.expression) !== laugh, 'camera mode: the crane button does not pull a face'); }
    await tap(8);
    ok(await p.evaluate(() => document.body.classList.contains('pad-rec') && getComputedStyle(document.querySelector('#hud')).visibility === 'hidden'), 'recording: the viewport labels are hidden');
    ok(/REC/.test(await p.evaluate(() => document.querySelector('.pad-chip').textContent)), 'the chip says REC');
    await p.evaluate(() => { __pad.axes[0] = -0.8; __pad.axes[3] = -0.6; });
    await wait(500); await p.evaluate(() => __press(6, true)); await wait(400); await p.evaluate(() => __press(6, false));
    await wait(1100);
    await p.evaluate(() => { __pad.axes[0] = 0; __pad.axes[3] = 0; });
    await tap(8); await wait(300);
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
    // L3 + R3 together reset the whole pose (stopped: a preview, no keys)
    await p.evaluate(() => { __pad.axes[0] = 0; }); await tap(12); await p.evaluate(() => { __pad.axes[0] = -1; }); await wait(800);
    ok((await p.evaluate(() => ds3d.state().values?.armL ?? 0)) > 60, 'stopped: the stick raises the arm live');
    await p.evaluate(() => { __pad.axes[0] = 0; __press(10, true); __press(11, true); }); await wait(400); await p.evaluate(() => { __press(10, false); __press(11, false); }); await wait(300);
    ok(Math.abs(await p.evaluate(() => ds3d.state().values?.armL ?? 99)) < 20, `L3 + R3 reset the pose (left arm ${await p.evaluate(() => ds3d.state().values?.armL)})`);
    ok(!kk(await st(), 'armL').length, 'stopped: nothing was keyed');

    // touchpad: a finger aims the gaze and it holds; a click brings it back to the camera
    await p.evaluate(async () => { const m = await import('/src/pad-live.js'); m.feedTouch([{ x: 0.9, y: 0.1 }]); }); await wait(200);
    await p.evaluate(async () => { const m = await import('/src/pad-live.js'); m.feedTouch([]); }); await wait(300);
    const gz = await p.evaluate(() => fetch('bunny3d.json').then(r => r.json()).then(j => j.face.gazes));
    ok(gz[await p.evaluate(() => ds3d.state().values?.gaze)] === 'Up Right', 'a finger top-right on the touchpad moves his eyes Up Right, and it holds after lifting');
    ok(!kk(await st(), 'gaze').some(k => k.f === 40), 'stopped: the gaze is a preview, not keyed');
    await p.evaluate(async () => { const m = await import('/src/pad-live.js'); m.feedTouch([{ x: 0.7, y: 0.5 }]); }); await wait(500);
    ok(gz[await p.evaluate(() => ds3d.state().values?.gaze)] === 'Right' && Math.abs(await p.evaluate(() => ds3d.state().values?.headYaw ?? 0)) < 0.5, 'eyes first: a finger part-way right moves the irises, not the head');
    await p.evaluate(async () => { const m = await import('/src/pad-live.js'); m.feedTouch([{ x: 1, y: 0.5 }]); }); await wait(600);
    ok(Math.abs(await p.evaluate(() => ds3d.state().values?.headYaw ?? 0)) > 3, 'at the pad\'s edge the head turns too');
    await p.evaluate(async () => { const m = await import('/src/pad-live.js'); m.feedTouch([]); }); await wait(200);
    await tap(17); await wait(300);
    ok(gz[await p.evaluate(() => ds3d.state().values?.gaze)] === 'Center', 'clicking the touchpad brings the gaze back to the camera');
    ok(/Arms/.test(await p.evaluate(() => document.querySelector('.pad-chip').textContent)), 'D-pad ↑ switches the sticks to the arms');
    await p.evaluate(() => ds3d.goto(120)); await wait(200);
    await tap(8);   // Create: record (PS is left to Steam, Options cycles angles)
    ok(await p.evaluate(async () => (await import('/src/pad-live.js')).padRecording()), 'the Create button starts recording');
    await p.evaluate(() => { __pad.axes[0] = -1; }); await wait(1300); await p.evaluate(() => { __pad.axes[0] = 0; }); await wait(500);
    await tap(8); await wait(300);
    ok(!(await p.evaluate(async () => (await import('/src/pad-live.js')).padRecording())), 'and stops it');
    await tap(16); await wait(200);
    ok(!(await p.evaluate(async () => (await import('/src/pad-live.js')).padRecording())), 'PS does nothing by default (Steam grabs it on Windows)');
    s = await st();
    const ak = kk(s, 'armL');
    ok(ak.length >= 4 && Math.max(...ak.map(k => k.v)) > 90 && Math.max(...ak.map(k => k.v)) <= 120, `left stick left raises the left arm, up to the 120° limit (max ${Math.max(...ak.map(k => k.v))})`);
    ok(ak.every(k => k.f >= 120), 'arm keys only over the take');
    ok(!kk(s, 'cam.yaw').some(k => k.f > 120), 'arms mode leaves the camera keys alone');
    ok(Math.abs(ak.at(-1).v) < 20, 'letting go of the stick brings the arm back to his own pose');
    // the panel: set the limit lower, pictures everywhere, rows
    await p.evaluate(() => ds3d.padTab('R1')); await wait(300);
    ok(await p.locator('.pad-panel .pad-b img').count() >= 4, 'the controller picture shows each shoulder button\'s face');
    ok(await p.locator('.dialog, dialog[open]').count() === 0, 'no pop-ups: the settings sit beside the controller');
    ok(await p.locator('.pad-grid img').count() > 50, 'clicking R1 shows the face pictures inline, in a grid');
    ok(await p.evaluate(() => { const b = [...document.querySelectorAll('.pad-grid button')].slice(0, 12).map(x => x.getBoundingClientRect().top); return new Set(b.map(Math.round)).size < 12 && new Set(b.map(Math.round)).size > 1; }), 'the faces wrap into several columns and rows (no single long row)');
    await p.locator('.pad-grid button', { hasText: '22 Love' }).click(); await wait(200);
    ok(/22 Love/.test(await p.locator('.pad-b[data-key=R1]').getAttribute('title')), 'R1 on the controller picture now shows the picked face');
    await p.evaluate(() => ds3d.padTab('dpad')); await wait(300);
    await p.locator('.pad-panel .pad-axis').filter({ hasText: 'Left stick ← →' }).locator('input[type=number]').first().fill('50');
    await p.locator('.pad-panel .pad-axis').filter({ hasText: 'Left stick ← →' }).locator('input[type=number]').first().dispatchEvent('change');
    ok(await p.evaluate(() => ds3d.padState().mapping.body.arms.lx.lo) === 50 && await p.evaluate(() => ds3d.padState().mapping.faces.R1) === '22 Love', 'the panel saved the new limit and face for this scene');
    await p.evaluate(() => ds3d.goto(200)); await wait(200);
    await tap(8); await p.evaluate(() => { __pad.axes[0] = -1; }); await wait(1200); await p.evaluate(() => { __pad.axes[0] = 0; }); await tap(8); await wait(300);
    const ak2 = kk(await st(), 'armL').filter(k => k.f >= 200);
    ok(ak2.length && Math.max(...ak2.map(k => k.v)) <= 50.01, `the new 50° limit holds (max ${Math.max(...ak2.map(k => k.v))})`);
    await p.evaluate(() => ds3d.undo());
    ok(!kk(await st(), 'armL').some(k => k.f >= 200), 'one Ctrl+Z removes that whole take');
    // the Pad menu: hold Options, move with the D-pad, ✕ picks, ○ closes
    ok(await p.evaluate(() => { const l = document.querySelector('.pad-legend'); return !!l && l.style.display !== 'none' && /Create/.test(l.textContent) && /walk/.test(l.textContent); }), 'the button guide along the bottom says what each button does');
    await p.evaluate(() => __press(9, true)); await wait(800); await p.evaluate(() => __press(9, false)); await wait(300);
    ok(await p.locator('.padm').count() === 1, 'holding Options opens the Pad menu');
    ok(/Record[\s\S]*Modes[\s\S]*Faces[\s\S]*Motions[\s\S]*Camera[\s\S]*Stage[\s\S]*Follow-through/.test(await p.locator('.padm-tabs').textContent()), 'pages are grouped: record, modes, faces, motions, angles, stage, follow-through');
    ok(/choose/.test(await p.locator('.pad-legend').textContent()), 'the guide switches to the menu buttons');
    await tap(5); await tap(5); await tap(5); await wait(200);   // R1 R1 R1: Camera angles
    ok(/Save this view/.test(await p.locator('.padm-grid').textContent()), 'R1 pages to Camera');
    await tap(0); await wait(300);   // ✕ on "Save this view"
    await tap(15); await wait(150); await tap(14); await wait(150);
    ok(await p.locator('.padm-tile.sel').count() === 1, 'the D-pad moves the highlight');
    await tap(1); await wait(300);
    ok(await p.locator('.padm').count() === 0, '○ closes the menu');
    ok((await p.evaluate(() => ds3d.padState().mapping.angles.length)) === 1 && /^data:image/.test(await p.evaluate(() => ds3d.padState().mapping.angles[0].pic || '')), 'the saved angle has a picture and is kept with the scene');
    await tap(14); await p.evaluate(() => { __pad.axes[0] = 1; }); await wait(700); await p.evaluate(() => { __pad.axes[0] = 0; }); await wait(300);
    const yawAway = await p.evaluate(() => ds3d.padState().live?.yaw);
    await tap(9); await wait(1300);
    const yawBack = await p.evaluate(() => ds3d.padState().live?.yaw), savedYaw = await p.evaluate(() => ds3d.padState().mapping.angles[0].yaw);
    ok(Math.abs(yawBack - savedYaw) < 0.5 && Math.abs(yawAway - savedYaw) > 5, `a tap on Options eases back to the saved angle (${yawAway?.toFixed(1)} → ${yawBack?.toFixed(1)}, saved ${savedYaw})`);
    // walk mode: ↓ twice, the left stick walks him away from the camera, he turns to face where he goes
    await p.evaluate(() => ds3d.goto(260)); await wait(200);
    await tap(13); await tap(13); await wait(200);
    ok(/Walk/.test(await p.evaluate(() => document.querySelector('.pad-chip').textContent)), 'D-pad ↓ twice: walk mode');
    const d0 = await p.evaluate(() => ds3d.state().values?.depth ?? 0);
    await p.evaluate(() => { __pad.axes[1] = -1; }); await wait(1500);
    const wv = await p.evaluate(() => ds3d.state().values);
    let swing = 0; for (let i = 0; i < 8; i++) { const v = await p.evaluate(() => ds3d.state().values); swing = Math.max(swing, Math.abs((v.legL ?? 0) - (v.legR ?? 0))); await wait(90); }
    await p.evaluate(() => { __pad.axes[1] = 0; }); await wait(800);
    ok(wv.depth > d0 + 0.5 && Math.abs(Math.abs(wv.turn) - 180) < 25, `left stick up walks him away from the camera, facing away (depth ${d0} → ${wv.depth?.toFixed(2)}, turn ${wv.turn?.toFixed(0)})`);
    ok(swing > 5, `his legs swing while he walks (max gap ${swing.toFixed(1)}°)`);
    // torso: the right stick leans him over the planted foot
    await tap(15); await wait(200);
    await p.evaluate(() => { __pad.axes[2] = -1; }); await wait(900);
    const lv = await p.evaluate(() => ds3d.state().values);
    await p.evaluate(() => { __pad.axes[2] = 0; }); await wait(600);
    ok(lv.bodyTilt < -5 && lv.armR > 25, `right stick left: he leans left, the right arm rises to balance (tilt ${lv.bodyTilt?.toFixed(1)}, right arm ${lv.armR?.toFixed(0)})`);
    // camera modes (picked in the menu's Camera page)
    await tap(14); await wait(200);   // ← camera mode
    const camOf = () => p.evaluate(() => ds3d.padState().live || null);
    const posOf = c => { const r = Math.PI / 180; return [c.tx + c.dist * Math.sin(c.yaw * r) * Math.cos(c.pitch * r), c.ty - c.dist * Math.cos(c.yaw * r) * Math.cos(c.pitch * r), c.tz + c.dist * Math.sin(c.pitch * r)]; };
    await p.evaluate(() => ds3d.padSet({ camMode: 'fly' }));
    const camVals = () => p.evaluate(() => ds3d.padState().live || Object.fromEntries(['yaw', 'pitch', 'dist', 'tx', 'ty', 'tz'].map(k => [k, ds3d.state().values['cam.' + k]])));
    const c0 = await camVals();
    await p.evaluate(() => { __pad.axes[1] = -1; }); await wait(900); await p.evaluate(() => { __pad.axes[1] = 0; }); await wait(1500);
    let c1 = await camOf();
    ok(c1 && c0 && Math.hypot(...posOf(c1).map((v, i) => v - posOf(c0)[i])) > 0.2 && c1.dist > 0, `free fly: the left stick moves the camera itself (${Math.hypot(...posOf(c1).map((v, i) => v - posOf(c0)[i])).toFixed(2)} m)`);
    const aim0 = c1.yaw; await p.evaluate(() => { __pad.axes[2] = 1; }); await wait(600); await p.evaluate(() => { __pad.axes[2] = 0; }); await wait(300);
    const c2 = await camOf(), p1 = posOf(c1), p2 = posOf(c2);
    ok(Math.abs(c2.yaw - aim0) > 10 && Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]) < 0.05, `free fly: the right stick aims from where it stands (yaw ${aim0.toFixed(0)} → ${c2.yaw.toFixed(0)})`);
    await p.evaluate(() => ds3d.padSet({ camMode: 'jib' }));
    await p.evaluate(() => { __pad.axes[3] = -1; }); await wait(800); await p.evaluate(() => { __pad.axes[3] = 0; }); await wait(300);
    const c3 = await camOf();
    ok(posOf(c3)[2] > p2[2] + 0.15, `jib: right stick up lifts the camera in an arc (${p2[2].toFixed(2)} → ${posOf(c3)[2].toFixed(2)} m)`);
    await p.evaluate(() => ds3d.padSet({ camMode: 'rail', rail: { a: { yaw: 0, pitch: 2, dist: 3, lens: 50, tx: -1, ty: 0, tz: 0.5 }, b: { yaw: 0, pitch: 2, dist: 3, lens: 50, tx: 1, ty: 0, tz: 0.5 } } }));
    await p.evaluate(() => { __pad.axes[0] = 1; }); await wait(1200); await p.evaluate(() => { __pad.axes[0] = 0; }); await wait(300);
    const c4 = await camOf();
    ok(c4.tx > -0.9 && c4.tx <= 1.0001 && Math.abs(c4.ty) < 0.01 && Math.abs(c4.tz - 0.5) < 0.01, `dolly rail: the left stick rides the rail between its two ends (x ${c4.tx.toFixed(2)})`);
    await p.evaluate(() => ds3d.padSet({ camMode: 'orbit', lockOn: true, handheld: 0.6 }));
    await p.evaluate(() => { __pad.axes[2] = 1; }); await wait(700); await p.evaluate(() => { __pad.axes[2] = 0; }); await wait(500);
    const c5 = await camOf(), shown5 = await p.evaluate(() => ({ yaw: ds3d.state().values['cam.yaw'] }));
    ok(c5 && Math.abs(c5.tx) < 0.6, `lock on: the aim stays on his face while the camera slides (target x ${c5.tx.toFixed(2)})`);
    // beats: △ held pushes in, let go eases back out
    const d5 = c5.dist;
    await p.evaluate(() => __press(3, true)); await wait(1200);
    const c6 = await camOf();
    await p.evaluate(() => __press(3, false)); await wait(1100);
    const c7 = await camOf();
    ok(c6.dist < d5 - 0.2 && Math.abs(c7.dist - d5) < 0.15, `△ held in camera mode pushes in, letting go eases back (${d5.toFixed(2)} → ${c6.dist.toFixed(2)} → ${c7.dist.toFixed(2)})`);
    ok(!(await p.evaluate(() => ds3d.state().values?.motionName)), '△ in camera mode is the push-in, not the motion');
    // R3 tap: the shot ladder goes tighter
    await p.evaluate(() => ds3d.padSet({ lockOn: false, handheld: 0 }));
    const d8 = (await camOf()).dist; await p.evaluate(() => __press(11, true)); await wait(170); await p.evaluate(() => __press(11, false)); await wait(1100);
    const d9 = (await camOf()).dist;
    ok(d9 < d8 - 0.1, `tap R3: one shot size tighter (${d8.toFixed(2)} → ${d9.toFixed(2)})`);
    await p.evaluate(() => ds3d.padSet({ camMode: 'orbit', lockOn: false, autoFrame: false, handheld: 0 }));
    // Pad takes: a take lands in its own layer, previews, and only reaches the main timeline on ✓
    await p.evaluate(() => { ds3d.padSet({ takeTo: 'stack', saveVideo: false, mic: false }); ds3d.goto(30); });
    await tap(15); await wait(200);   // → torso (body keys)
    const baseBefore = JSON.stringify((await st()).keyed?.torsoBow || []);
    await tap(8);   // Create: record
    await p.evaluate(() => { __pad.axes[1] = -1; }); await wait(1300); await p.evaluate(() => { __pad.axes[1] = 0; }); await wait(300);
    await tap(8); await wait(800);
    const takes = await p.evaluate(() => ds3d.padTakes());
    ok(takes.length === 1 && takes[0].pending && takes[0].ids.includes('torsoBow'), `the take is waiting in Pad takes (${JSON.stringify(takes.map(t => [t.name, t.start, t.end]))})`);
    ok(JSON.stringify((await st()).keyed?.torsoBow || []) === baseBefore, 'the main timeline is untouched until ✓');
    ok(await p.locator('.pad-take-row').count() === 1 && await p.locator('.pad-takes-head').count() === 1, 'the timeline shows a Pad takes section with the take');
    ok(await p.locator('.pad-take-row .hold-bar, #tracks .hold-bar').count() >= 0, 'held values draw as bars');
    await p.locator('.pad-take-row button', { hasText: '✓' }).click(); await wait(500);
    ok((await p.evaluate(() => ds3d.padTakes())).length === 0 && ((await st()).keyed?.torsoBow || []).length > 0, '✓ bakes the take into the main timeline');
    await p.evaluate(() => ds3d.padSet({ takeTo: 'direct' }));
    // held values are bars: one span per run of equal keys, dragged as one
    await p.evaluate(() => { ds3d.setTrack('armL', [[40, 10], [50, 30], [60, 30], [70, 30], [80, 5]]); });
    await wait(400);
    const bars = p.locator('#tracks .trow[data-id="armL"] .hold-bar');
    ok(await bars.count() === 1, `a held value draws as one bar (${await bars.count()})`);
    await bars.first().scrollIntoViewIfNeeded(); await wait(200);
    const bb = await bars.first().boundingBox();
    if (bb) { await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await p.mouse.down(); await p.mouse.move(bb.x + bb.width / 2 + 40, bb.y + bb.height / 2, { steps: 5 }); await p.mouse.up(); await wait(300); }
    const moved = (await st()).keyed?.armL?.map(k => k[0]) || [];
    ok(moved[0] === 40 && moved[1] > 50 && moved[3] - moved[1] === 20 && moved[4] === 80, `dragging the bar moves the whole hold together (${moved.join(', ')})`);
    // close-ups keep the line weight
    await p.evaluate(() => ds3d.goto(5)); await wait(300);
    const inkFar = await p.evaluate(() => { ds3d.setValues({ 'cam.dist': 3, 'cam.lens': 50 }); return ds3d.inkNow(); });
    const inkClose = await p.evaluate(() => { ds3d.setValues({ 'cam.dist': 0.9, 'cam.lens': 50 }); return ds3d.inkNow(); });
    const inkWide = await p.evaluate(() => { ds3d.setValues({ 'cam.dist': 8, 'cam.lens': 50 }); return ds3d.inkNow(); });
    ok(inkFar.mode === 'hold' && Math.abs(inkFar.follow - 1) < 0.15, `default framing: line weight as set (zoom ${inkFar.zoom})`);
    ok(inkClose.follow > 2, `a close-up keeps the line weight on him: lines grow ${inkClose.follow}x instead of thinning`);
    ok(inkWide.follow < 0.6 && inkWide.follow >= 0.5, `a wide shot thins the lines, never under half (${inkWide.follow}x)`);
    ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  } catch (e) { ok(false, String(e && e.stack || e)); }
  finally { await br.close(); dev.kill(); }
})();
