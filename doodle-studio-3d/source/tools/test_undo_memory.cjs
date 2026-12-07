// Undo and the Claude change log stay small on a big scene. The PC crashed (out of memory) when an
// MCP pass keyed a 10 MB scene: every call kept a full copy for undo (200 deep) and two more for the
// change log. Here a ~10 MB scene (5 shots of webcam layers) takes 300 MCP calls; undo must stay
// under its cap, every call must be one undo step, and Ctrl+Z / revert_change must still work.
// Run: node tools/test_undo_memory.cjs
const { spawn } = require('child_process'), path = require('path');
const { chromium } = require('playwright');
const port = 54398;
const dev = spawn('node', [path.join(__dirname, 'dev.cjs'), String(port)], { stdio: 'ignore' });
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
(async () => {
  await new Promise(r => setTimeout(r, 900));
  const br = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await (await br.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(`http://127.0.0.1:${port}/`);
  await p.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 90000 });
  // a scene like the PC's: 5 shots, each with a long webcam layer (~2 MB of keys)
  const size = await p.evaluate(() => {
    const s = JSON.parse(JSON.stringify(ds3d.scene));
    const ids = ['armL', 'armR', 'headYaw', 'headNod', 'bodyX', 'bodyY', 'turn', 'legL', 'legR', 'kneeL', 'kneeR', 'torsoTwist'];
    const layer = n => ({ layer: true, name: 'Bunny take 1', on: true, weight: 1, take: { start: 0, end: n }, tracks: Object.fromEntries(ids.map(id => [id, Array.from({ length: n }, (_, i) => ({ f: i, v: +(Math.sin(i) * 20).toFixed(3), ease: 'ease' }))])) });
    const shots = Array.from({ length: 5 }, (_, i) => ({ uid: 'big' + i, code: 'sh0' + (i + 1) + '0', label: '', length: 4000, tracks: {}, layers: [layer(4000)] }));
    ds3d.scene = { ...s, name: 'big', fps: 30, width: 1080, height: 1920, active: 0, shots };
    return JSON.stringify(ds3d.scene).length;
  });
  ok(size > 6e6, `scene is ${(size / 1e6).toFixed(1)} MB`);
  const t0 = Date.now();
  const heap0 = await p.evaluate(() => performance.memory?.usedJSHeapSize || 0);
  for (let i = 0; i < 300; i++) {
    await p.evaluate(i => { ds3dClaude.begin('set_values', 40, false, {}); try { ds3d.setValues({ armL: i % 40 }, (i * 7) % 4000, true); ds3d.setValues({ armR: i % 30 }, (i * 11) % 4000, true); } finally { ds3dClaude.end(20, false); } }, i);
  }
  const ms = Date.now() - t0;
  const st = await p.evaluate(() => ds3d.undoStats());
  const heap1 = await p.evaluate(() => performance.memory?.usedJSHeapSize || 0);
  console.log('     ', JSON.stringify(st), `${ms} ms for 300 calls, heap ${(heap0 / 1e6).toFixed(0)} -> ${(heap1 / 1e6).toFixed(0)} MB`);
  ok(st.bytes < 270 * 1024 * 1024, `undo holds ${(st.bytes / 1e6).toFixed(0)} MB (was ~${(size * 200 / 1e6).toFixed(0)} MB at 200 full copies)`);
  ok(st.undo >= 150, `${st.undo} undo steps kept`);
  ok(st.changeLog === 300, 'every MCP call is in the change log');
  ok(!heap1 || heap1 < 1.2e9, 'the page heap stays well under the limit');
  // one MCP call with many edits = one undo step
  const n0 = st.undo;
  await p.evaluate(() => { ds3dClaude.begin('set_values', 40, false, {}); try { for (let k = 0; k < 25; k++) ds3d.setValues({ headYaw: k }, k * 5, true); } finally { ds3dClaude.end(20, false); } });
  const st2 = await p.evaluate(() => ds3d.undoStats());
  ok(st2.undo - n0 <= 1, `25 edits in one MCP call add ${st2.undo - n0} undo step`);
  const k0 = await p.evaluate(() => (ds3d.state().keyed.headYaw || []).length);
  await p.evaluate(() => ds3d.undo());
  const k1 = await p.evaluate(() => (ds3d.state().keyed.headYaw || []).length);
  ok(k0 >= 25 && k1 < k0 - 20, `one Ctrl+Z takes the whole call back (${k0} -> ${k1} headYaw keys)`);
  await p.evaluate(() => ds3d.redo());
  ok(await p.evaluate(() => (ds3d.state().keyed.headYaw || []).length) === k0, 'redo puts it back');
  // revert one change from the log
  const before = await p.evaluate(() => JSON.stringify(ds3d.state().keyed.armR));
  await p.evaluate(() => { ds3dClaude.begin('set_values', 40, false, {}); try { ds3d.setValues({ armR: 77 }, 3999, true); } finally { ds3dClaude.end(20, false); } });
  const log = await p.evaluate(() => ds3d.production({ action: 'change_log' }));
  const idx = log?.changes?.at(-1)?.index ?? null;
  if (idx != null) {
    const r = await p.evaluate(i => ds3d.production({ action: 'revert_change', index: i }), idx);
    ok(r.restored >= 1 && await p.evaluate(() => JSON.stringify(ds3d.state().keyed.armR)) === before, 'revert_change undoes just that call');
  } else console.log('      (no changeLog hook; revert checked through the MCP suite)');
  ok(!errs.length, 'no page errors ' + errs.join(' | '));
  await br.close(); dev.kill();
})().catch(e => { console.log('FAIL', e.message); dev.kill(); process.exit(1); });
