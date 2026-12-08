// Render asks where to save: Change… (a native folder dialog in the app; DS3D_PICK_FOLDER here) picks
// another drive, the choice is remembered on the scene, the free-space check reads that drive, and the
// render request carries the folder. Claude's render tools take folder too. The render progress bar
// shows frame x / y, percent and time left while you keep working.
const { chromium } = require('playwright');
const { spawn } = require('child_process'), path = require('path'), fs = require('fs'), os = require('os');
const port = 54241, out = path.join(__dirname, '..', 'devout'), pick = fs.mkdtempSync(path.join(os.tmpdir(), 'ds3d-renders-'));
const dev = spawn('node', [path.join(__dirname, 'dev.cjs'), String(port)], { stdio: 'ignore', env: { ...process.env, DS3D_PICK_FOLDER: pick } });
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
const read = f => { try { return JSON.parse(fs.readFileSync(path.join(out, f), 'utf8')); } catch { return null; } };
(async () => {
  await new Promise(r => setTimeout(r, 2500));
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1600, height: 1000 } }); const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(`http://127.0.0.1:${port}/`); await p.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 90000 });
  for (const f of ['render-req.json', 'scene-root.json']) try { fs.unlinkSync(path.join(out, f)); } catch {}
  // Render this shot: the dialog shows DeepInDoodles first
  await p.keyboard.press('Escape');
  await p.locator('body').press('Control+r');
  await p.waitForSelector('.ds-modal [aria-label="Render here"]', { timeout: 5000 });
  const first = await p.locator('.render-root-path').textContent();
  ok(/devout|DeepInDoodles/.test(first), 'Render asks where to save, starting at the default: ' + first);
  await p.locator('[aria-label="Change render folder"]').click();
  await p.waitForFunction(f => document.querySelector('.render-root-path')?.textContent === f, pick, { timeout: 5000 });
  await p.waitForTimeout(400);
  ok(/250 GB free/.test(await p.locator('.ds-modal').textContent()), 'the free space shown is the picked drive\'s');
  await p.locator('[aria-label="Render here"]').click();
  await p.waitForTimeout(1500);
  // DeepInDoodles reports 3 GB here: a low-space confirm would have cancelled the render, so this also shows the check read the picked drive
  ok(read('render-req.json')?.root === pick, 'the shot render goes to the picked folder: ' + JSON.stringify(read('render-req.json')?.root));
  ok(await p.evaluate(() => ds3d.scene.renderRoot) === pick, 'the scene remembers the folder');
  // Render scene: the dialog opens on the remembered folder; Cancel renders nothing
  await p.locator('#render-btn').click();
  await p.waitForSelector('.ds-modal [aria-label="Render here"]', { timeout: 5000 });
  ok(await p.locator('.render-root-path').textContent() === pick, 'the next Render opens on the remembered folder');
  await p.locator('.ds-modal button', { hasText: 'Cancel' }).click();
  await p.waitForTimeout(500);
  ok(!fs.existsSync(path.join(out, 'scene-root.json')) && !(await p.locator('.ds-modal').count()), 'Cancel renders nothing');
  // Claude: render_scene with folder (checked path, no dialog)
  await p.evaluate(() => { ds3d.scene.audio = null; });
  const r = await p.evaluate(f => ds3d.renderScene({ preview: true, folder: f }).then(() => 'ok', e => 'ERR ' + e.message), pick);
  await p.waitForTimeout(1500);
  ok(r === 'ok' && read('scene-root.json')?.root === pick && !(await p.locator('.ds-modal').count()), 'Claude\'s render_scene takes folder, with no dialog: ' + r);
  await p.evaluate(() => ds3d.renderScene({ preview: true, folder: '' }));
  await p.waitForTimeout(1500);
  ok(read('scene-root.json')?.root === null && !(await p.evaluate(() => ds3d.scene.renderRoot)), 'folder "" goes back to DeepInDoodles');
  // the progress bar: frame x / y, percent and time left, across the parts, then the join
  // a chunk first poses its frames (no frame rendered yet): the bar says so, with a count
  let st = { state: 'rendering', id: 'Claude pass scene', step: 'sh010', phase: 'render', part: 1, parts: 5, frame: 0, frames: 14400, percent: 0, eta: null, queued: 0, prep: { done: 1200, total: 2940, eta: 300 }, partFrame: 0, partFrames: 2880, chunksDone: 0 };
  await p.route('**/api/render-status', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(st) }));
  await p.waitForSelector('#render-progress', { timeout: 8000 });
  const prep = await p.locator('#render-progress .rp-title').textContent();
  ok(/Preparing chunk 1 of 5 · posing frame 1,200 \/ 2,940/.test(prep), 'before its first frame a chunk shows its set-up count: ' + prep);
  const full = await p.evaluate(() => { const t = document.querySelector('#render-progress .rp-title'); return t.scrollWidth <= t.clientWidth + 1; });
  ok(full, 'the whole posing count fits on the bar (the total after "/" is never cut off)');
  ok(/posing: about 5 min left/.test(await p.locator('#render-progress .rp-eta').textContent()), 'posing has its own time left: ' + await p.locator('#render-progress .rp-eta').textContent());
  ok(/before Blender draws the pictures/.test(await p.locator('#render-progress .rp-detail').textContent()), 'the bar says what posing is');
  st = { ...st, step: 'sh010-2', part: 2, frame: 1240, percent: 8.6, eta: 2520, prep: null, partFrame: 1240 - 2880 < 0 ? 400 : 0, partFrames: 2880, chunksDone: 1, lastChunk: '/tmp/x/Claude_pass_sh010_v001.mp4' };
  await p.waitForTimeout(1500);
  const bar = await p.locator('#render-progress').textContent();
  ok(/Rendering chunk 2 of 5 · frame 400 \/ 2,880/.test(bar) && /1,240 \/ 14,400 frames overall \(8\.6%\)/.test(bar) && /about 42 min left/.test(bar) && /1 chunk finished/.test(bar), 'the bar shows the chunk, its frames, the frames overall, percent and time left: ' + bar);
  ok(await p.locator('#render-progress .rp-open').count() === 1, 'a finished chunk can be opened from the bar (Show chunks)');
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
  const w = await p.evaluate(() => document.querySelector('#render-progress .rp-fill').style.width);
  ok(w === '8.6%', 'the bar fills to the percent: ' + w);
  st = { ...st, phase: 'join', frame: 7200, percent: 50, eta: 95 };
  await p.waitForTimeout(1500);
  ok(/Joining the chunks into one video · frame 7,200 \/ 14,400 · 50\.0%/.test(await p.locator('#render-progress').textContent()), 'then the join: ' + await p.locator('#render-progress .rp-title').textContent());
  const usable = await p.evaluate(() => { const r = document.querySelector('#render-progress').getBoundingClientRect(); const el = document.elementFromPoint(20, 20); return r.height < 120 && !document.querySelector('#render-progress').contains(el); });
  ok(usable, 'the bar is small and leaves the app usable');
  st = { state: 'idle', queued: 0 };
  await p.waitForTimeout(1500);
  ok(!(await p.locator('#render-progress').count()), 'the bar goes away when the render ends');
  ok(!errs.length, 'no page errors ' + errs.join(' | '));
  await b.close(); dev.kill();
})().catch(e => { console.log('FAIL', e.message); process.exitCode = 1; dev.kill(); });
