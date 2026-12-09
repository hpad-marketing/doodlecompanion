// Timeline Home and playhead clamp (user, 2026-12-09):
//  1. Home / First frame jumps the playhead to frame 0 AND scrolls the view back to the start at once,
//     even from frame 1420 with the timeline zoomed in.
//  2. Dragging the playhead back past the start scrolls the view with it and stops at frame 0; the
//     playhead is never drawn over the track names or the name divider (PR 86).
// Run: node tools/test_timeline_home.cjs   (stills land in devout/timeline-home/; VIDEO=1 records a clip too)
const { spawn } = require('child_process'), path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const port = 54397, out = path.join(__dirname, '..', 'devout', 'timeline-home');
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const dev = spawn('node', [path.join(__dirname, 'dev.cjs'), String(port)], { stdio: 'ignore' });
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  await wait(900);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1032 }, recordVideo: !process.env.VIDEO ? undefined : { dir: out, size: { width: 1920, height: 1032 } } });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(`http://127.0.0.1:${port}/`);
  await p.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 90000 });
  // a long shot (1500 frames) zoomed in to single frames, like the user's 1420-frame take
  await p.evaluate(() => { const d = document.querySelector('.timeline-advanced'); if (d) d.open = true; });
  await p.fill('#len-frames', '1500'); await p.press('#len-frames', 'Tab'); await wait(200);
  await p.evaluate(() => { const d = document.querySelector('.timeline-advanced'); if (d) d.open = false; });
  await p.click('.timeline-primary button[title="Zoom to individual frames"]'); await wait(200);
  const state = () => p.evaluate(() => {
    const box = document.querySelector('#tracks'), ph = document.querySelector('#playhead'), r = box.getBoundingClientRect();
    const nameW = parseFloat(getComputedStyle(box.parentElement).getPropertyValue('--track-name-width')) || 240;
    const pr = ph.getBoundingClientRect(), cs = getComputedStyle(ph), dv = document.querySelector('.track-name-divider').getBoundingClientRect();
    const clip = /inset\(\S+ \S+ \S+ ([\d.]+)px/.exec(cs.clipPath || '');
    return { frame: +document.querySelector('#frame-box').value, scroll: box.scrollLeft, laneStart: r.left + nameW,
      phLeft: pr.left + (clip ? +clip[1] : 0), visible: cs.visibility !== 'hidden', dividerRight: dv.right, maxScroll: box.scrollWidth - box.clientWidth };
  });
  const setFrame = async f => {
    await p.evaluate(() => { document.querySelector('.timeline-advanced').open = true; });
    await p.fill('#frame-box', String(f)); await p.press('#frame-box', 'Enter');
    await p.evaluate(() => { document.querySelector('.timeline-advanced').open = false; document.activeElement?.blur?.(); });
  };
  const s0 = await state();
  ok(s0.maxScroll > 2000, 'the zoomed-in timeline scrolls: ' + Math.round(s0.maxScroll) + ' px');

  // ---- 1. Home from frame 1420
  await setFrame(1420); await wait(250);
  let s = await state();
  // the view sits on frame 1420, as it does after playing or scrubbing there
  await p.evaluate(() => { const b = document.querySelector('#tracks'), ppf = (b.scrollWidth - 24) / 1500; b.scrollLeft = 1420 * ppf - 400; }); await wait(250); s = await state();
  ok(s.frame === 1420 && s.scroll > 1000, `at frame ${s.frame}, scrolled ${Math.round(s.scroll)} px from the start`);
  await p.screenshot({ path: path.join(out, '1-before-home-frame1420.png') });
  await p.click('.timeline-primary button[title="First frame (Home)"]');
  await wait(60);   // "immediately": one frame or two, no smooth scroll
  s = await state();
  ok(s.frame === 0, 'Home puts the playhead on frame 0: ' + s.frame);
  ok(s.scroll === 0, 'Home scrolls the timeline back to the start: scrollLeft ' + s.scroll);
  ok(s.visible && Math.abs(s.phLeft + 1 - s.laneStart) <= 2, `the playhead shows on the first frame at the lane start (${s.phLeft.toFixed(1)} vs ${s.laneStart.toFixed(1)})`);
  ok(s.dividerRight <= s.laneStart + 0.5, 'the name divider still ends before frame 0 (PR 86)');
  await p.screenshot({ path: path.join(out, '2-after-home-frame0.png') });
  // the Home key does the same
  await setFrame(1300); await wait(150);
  await p.evaluate(() => { const b = document.querySelector('#tracks'); b.scrollLeft = b.scrollWidth; }); await wait(150);
  await p.click('#viewport, canvas', { position: { x: 5, y: 5 } }).catch(() => {});
  await p.evaluate(() => document.activeElement?.blur?.());
  await p.keyboard.press('Home'); await wait(60);
  s = await state();
  ok(s.frame === 0 && s.scroll === 0, `the Home key does the same (frame ${s.frame}, scroll ${s.scroll})`);
  // End brings the view to the last frame
  await p.click('.timeline-primary button[title="Last frame (End)"]'); await wait(60);
  s = await state();
  ok(s.frame === 1499 && s.visible, `End shows the last frame (${s.frame}, visible ${s.visible})`);

  // ---- 2. Drag the playhead back past the start
  await setFrame(1420); await wait(150);
  await p.evaluate(() => { const b = document.querySelector('#tracks'); b.scrollLeft = b.scrollWidth; }); await wait(200);
  const ruler = await p.locator('#tracks .ruler .lane').boundingBox();
  s = await state();
  const y = ruler.y + ruler.height / 2, startX = s.laneStart + 300;
  await p.mouse.move(startX, y); await p.mouse.down();
  let worst = -Infinity, hiddenFrames = 0, seen = 0;
  // sweep left into the track names and hold there: the view scrolls back while the pointer waits
  for (let x = startX; x > s.laneStart - 180; x -= 20) { await p.mouse.move(x, y); await wait(30); }
  const t0 = Date.now();
  while (Date.now() - t0 < 6000) {
    const t = await state(); seen++;
    if (t.visible) worst = Math.max(worst, t.laneStart - (t.phLeft + 1)); else hiddenFrames++;
    if (seen === 6) await p.screenshot({ path: path.join(out, '3-dragging-back-into-names.png') });
    if (t.frame === 0 && t.scroll === 0) break;
    await wait(40);
  }
  s = await state();
  ok(s.frame === 0, 'dragging back past the start stops at frame 0: ' + s.frame);
  ok(s.scroll === 0, 'the view scrolled back with the drag: scrollLeft ' + s.scroll);
  ok(worst <= 1.5, `the playhead never drew left of the lane start (worst ${worst === -Infinity ? 'n/a' : worst.toFixed(1)} px, ${seen} samples)`);
  await p.screenshot({ path: path.join(out, '4-dragged-past-start-clamped.png') });
  await p.mouse.move(s.laneStart - 400, y); await wait(200);
  s = await state();
  ok(s.frame === 0 && s.visible && Math.abs(s.phLeft + 1 - s.laneStart) <= 2, 'pulled further into the names it stays on frame 0 at the lane edge');
  await p.mouse.up();
  // scrolled away by hand: the playhead at frame 0 is cut, never drawn over the names
  await p.evaluate(() => { const b = document.querySelector('#tracks'); b.scrollLeft = 3000; }); await wait(250);
  s = await state();
  ok(!s.visible || s.phLeft + 1 >= s.laneStart - 0.5, 'scrolled past it by hand, the playhead hides instead of sitting on the names');
  await p.screenshot({ path: path.join(out, '5-scrolled-away-playhead-hidden.png') });
  // the playhead's own arrow is cut at the lane edge on frame 0 too
  await p.click('.timeline-primary button[title="First frame (Home)"]'); await wait(100);
  const clipped = await p.evaluate(() => getComputedStyle(document.querySelector('#playhead')).clipPath);
  ok(/inset/.test(clipped), 'on frame 0 the playhead arrow is cut at the lane edge: ' + clipped);
  ok(!errs.length, 'no page errors ' + errs.slice(0, 3).join(' | '));
  await ctx.close(); await b.close(); dev.kill();
})().catch(e => { console.log('FAIL', e.message); process.exitCode = 1; dev.kill(); process.exit(); });
