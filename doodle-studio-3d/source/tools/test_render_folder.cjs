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
  let st = { state: 'rendering', id: 'Claude pass scene', step: 'sh010-2', phase: 'render', part: 2, parts: 5, frame: 1240, frames: 14400, percent: 8.6, eta: 2520, queued: 0 };
  await p.route('**/api/render-status', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(st) }));
  await p.waitForSelector('#render-progress', { timeout: 8000 });
  const bar = await p.locator('#render-progress').textContent();
  ok(/frame 1,240 \/ 14,400/.test(bar) && /8\.6%/.test(bar) && /about 42 min left/.test(bar) && /part 2 of 5 \(sh010-2\)/.test(bar), 'the bar shows the frame, percent, time left and part: ' + bar);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
  const w = await p.evaluate(() => document.querySelector('#render-progress .rp-fill').style.width);
  ok(w === '8.6%', 'the bar fills to the percent: ' + w);
  st = { ...st, phase: 'join', frame: 7200, percent: 50, eta: 95 };
  await p.waitForTimeout(1500);
  ok(/Joining the video · frame 7,200 \/ 14,400 · 50\.0%/.test(await p.locator('#render-progress').textContent()), 'then the join: ' + await p.locator('#render-progress .rp-title').textContent());
  const usable = await p.evaluate(() => { const r = document.querySelector('#render-progress').getBoundingClientRect(); const el = document.elementFromPoint(20, 20); return r.height < 120 && !document.querySelector('#render-progress').contains(el); });
  ok(usable, 'the bar is small and leaves the app usable');
  st = { state: 'idle', queued: 0 };
  await p.waitForTimeout(1500);
  ok(!(await p.locator('#render-progress').count()), 'the bar goes away when the render ends');
  ok(!errs.length, 'no page errors ' + errs.join(' | '));
  await b.close(); dev.kill();
})().catch(e => { console.log('FAIL', e.message); process.exitCode = 1; dev.kill(); });
