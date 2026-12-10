// Podcast mode on a scene whose shot has a set of its own (the user's "Claude pass" scene: the shot
// stood in the bedroom, with Location cuts). Turning podcast mode on used to fail with
// "Cannot read properties of null (reading 'bodyY')" and leave the scene half switched.
// Needs the podcast room in the Doodle Library (DSL_LIBRARY); skips without it.
// Run: node tools/test_podcast_shotset.cjs
const { spawn } = require('child_process'), path = require('path');
const { chromium } = require('playwright');
const port = 54337;
const dev = spawn('node', [path.join(__dirname, 'dev.cjs'), String(port)], { stdio: 'ignore' });
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
(async () => {
  await new Promise(r => setTimeout(r, 900));
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1600, height: 1000 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(`http://127.0.0.1:${port}/`);
  await p.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 90000 });
  const ev = (fn, ...a) => p.evaluate(fn, ...a);
  if (!(await ev(() => ds3d.podcast({ action: 'status' }).installed))) { console.log('skip: the podcast room is not in the library'); await b.close(); dev.kill(); return; }
  await ev(() => { const s = ds3d.project; s.stage = { set: 'bedroom', setProps: { bed: false }, seat: null }; s.locations = [{ f: 0, set: 'bedroom' }, { f: 60, set: 'kitchen' }]; });
  let r = await ev(() => { try { return ds3d.podcast({ action: 'on' }); } catch (e) { return { err: e.message }; } });
  ok(!r.err, 'podcast mode turns on over a shot with its own set' + (r.err ? ': ' + r.err : ''));
  ok(r.on && r.seat && typeof r.seat.bodyY === 'number', 'he is seated (bodyY ' + r.seat?.bodyY + ')');
  const st = await ev(() => ({ shot: ds3d.project.stage, scene: ds3d.scene.stage }));
  ok(!st.shot?.set && st.scene.set === 'podcastroom' && st.scene.mode === 'podcast', 'the shot now stands in the podcast room (its own bedroom set is cleared)');
  ok(/Location cuts/.test(r.note || ''), 'the reply warns about Location cuts to other sets');
  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs[0] : ''));
  await b.close(); dev.kill();
})().catch(e => { console.log('FAIL', e.message); process.exitCode = 1; dev.kill(); });
