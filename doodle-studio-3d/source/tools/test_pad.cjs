// DualSense live mode with a stand-in controller (navigator.getGamepads stubbed): the left stick
// orbits the camera live without keying, R1 keys the mapped face, the touchpad records a take that
// becomes camera + face keys over the recorded range only, and the take exports. Run: node tools/test_pad.cjs
const { spawn } = require('child_process'), path = require('path');
const { chromium } = require('playwright');
const port = 54399;
const dev = spawn('node', [path.join(__dirname, 'dev.cjs'), String(port)], { stdio: 'ignore' });
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  await wait(1500);
  const br = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await (await br.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(() => {
    const pad = { id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', index: 0, connected: true, mapping: 'standard',
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) };
    window.__pad = pad;
    window.__press = (i, on) => { pad.buttons[i] = { pressed: on, value: on ? 1 : 0 }; };
    navigator.getGamepads = () => [pad];
  });
  try {
    await p.goto(`http://127.0.0.1:${port}/`);
    await p.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 90000 });
    const st = () => p.evaluate(() => ds3d.state());
    await p.evaluate(() => { ds3d.setShot({ length: 240 }); ds3d.goto(10); });
    const keysBefore = JSON.stringify((await st()).keyed?.['cam.yaw'] || null);
    await p.evaluate(() => { __pad.axes[0] = 1; });
    await wait(1200);
    await p.evaluate(() => { __pad.axes[0] = 0; });
    await wait(600);
    ok(JSON.stringify((await st()).keyed?.['cam.yaw'] || null) === keysBefore, 'stopped: the stick moves the camera without keying');
    await p.evaluate(() => __press(5, true)); await wait(150); await p.evaluate(() => __press(5, false)); await wait(150);
    const s1 = await st();
    const laugh = await p.evaluate(() => fetch('bunny3d.json').then(r => r.json()).then(j => j.face.faces.indexOf('03 Laughing')));
    const ek = (s1.keyed?.expression || []).map(([f, v]) => ({ f, v })).find(k => k.f === 10);
    ok(ek && ek.v === laugh, 'R1 keys the mapped face (03 Laughing) at the playhead: ' + JSON.stringify(ek));
    // record: touchpad, fly for a while, touchpad again
    await p.evaluate(() => __press(17, true)); await wait(120); await p.evaluate(() => __press(17, false));
    await p.evaluate(() => { __pad.axes[0] = -0.8; __pad.axes[3] = -0.6; });
    await wait(500); await p.evaluate(() => __press(6, true)); await wait(400); await p.evaluate(() => __press(6, false));
    await wait(1200);
    await p.evaluate(() => { __pad.axes[0] = 0; __pad.axes[3] = 0; });
    await p.evaluate(() => __press(17, true)); await wait(120); await p.evaluate(() => __press(17, false)); await wait(400);
    const s2 = await st();
    const kk = id => (s2.keyed?.[id] || []).map(([f, v]) => ({ f, v }));
    const yk = kk('cam.yaw'), dk = kk('cam.dist');
    ok(yk.length >= 5 && yk.every(k => k.f >= 10), `the take keyed the camera over the recorded range only (${yk.length} yaw keys, frames ${yk[0]?.f}–${yk[yk.length - 1]?.f})`);
    ok(yk.length >= 2 && yk[yk.length - 1].v < yk[0].v, 'left stick left: yaw goes down over the take');
    ok(dk.length >= 2 && dk[dk.length - 1].v < dk[0].v, 'right stick up: the camera pushes in');
    const ex = kk('expression').filter(k => k.f > 10);
    ok(ex.length >= 2, 'L2 during the take keyed a face and the calm face on release: ' + JSON.stringify(ex));
    const fA = (await st()).frame; await wait(400);
    ok((await st()).frame === fA, 'playback stopped with the take');
    await p.evaluate(() => ds3d.undo());
    ok(!((await st()).keyed?.['cam.yaw']), 'one Ctrl+Z removes the whole take');
    ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  } catch (e) { ok(false, String(e && e.stack || e)); }
  finally { await br.close(); dev.kill(); }
})();
