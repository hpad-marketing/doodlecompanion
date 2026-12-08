// The Location row: one shot cuts between up to 4 sets over time without splitting the voice or the
// animation. Pure model first (spans, the 4-set cap, stage at a frame, split shot keeps cuts and
// layers apart), then the real editor: the row draws, the MCP tool keys cuts, the 3D view follows the
// playhead, renders split into one part per location, Ctrl+Z works. Run: node tools/test_location.cjs
const { spawn } = require('child_process'), path = require('path');
const { chromium } = require('playwright');
const port = 54397;
const dev = spawn('node', [path.join(__dirname, 'dev.cjs'), String(port)], { stdio: 'ignore' });
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
(async () => {
  const P = await import(path.join(__dirname, '..', 'app', 'src', 'project.js'));
  const W = await import(path.join(__dirname, '..', 'app', 'src', 'workflow.js'));
  const sc = { fps: 30, active: 0, stage: { set: 'cafe', time: 'day' }, shots: [{ uid: 'a', code: 'sh010', length: 300, tracks: {} }, { uid: 'b', code: 'sh020', length: 60, tracks: {}, stage: { set: 'bedroom' } }] };
  const s = sc.shots[0];
  ok(P.locationSpans(sc, s).length === 1 && P.locationSpans(sc, s)[0].set === 'cafe', 'no cuts: one span in the scene set');
  P.setLocation(sc, s, 100, 'office'); P.setLocation(sc, s, 200, 'studio');
  const sp = P.locationSpans(sc, s);
  ok(JSON.stringify(sp) === JSON.stringify([{ from: 0, to: 100, set: 'cafe' }, { from: 100, to: 200, set: 'office' }, { from: 200, to: 300, set: 'studio' }]), 'cuts make spans: ' + JSON.stringify(sp));
  ok(P.stageOf(sc, s, 150).set === 'office' && P.stageOf(sc, s, 150).time === 'day' && P.stageOf(sc, s, 99).set === 'cafe' && P.stageOf(sc, s).set === 'cafe', 'the stage at a frame takes the cut\'s set and keeps the rest');
  ok(P.locationsUsed(sc).length === 4, 'cafe, bedroom, office, studio in use');
  let threw = ''; try { P.setLocation(sc, s, 250, 'kitchen'); } catch (e) { threw = e.message; }
  ok(/at most 4/.test(threw), 'a fifth location is refused: ' + threw);
  P.setLocation(sc, s, 250, 'bedroom');
  ok(P.locationSpans(sc, s).length === 4, 'reusing a location is fine');
  P.removeLocation(s, 250);
  // render chunks: the user's 20,067-frame shot with its four location spans renders in about four
  // chunks, cut again inside a long location, with no gap or overlap; short renders stay whole
  {
    const spans = [{ from: 0, to: 2400 }, { from: 2400, to: 11000 }, { from: 11000, to: 12500 }, { from: 12500, to: 20067 }];
    const pcs = P.renderPieces(spans, 20067, P.chunkSize(20067, 30));
    const joined = pcs.every((x, i) => x.to > x.from && (!i || x.from === pcs[i - 1].to)) && pcs[0].from === 0 && pcs[pcs.length - 1].to === 20067;
    ok(joined && pcs.length >= 4 && pcs.length <= 7 && Math.max(...pcs.map(x => x.to - x.from)) <= 6000, 'a long location shot renders in about four chunks: ' + pcs.map(x => x.to - x.from).join(' + '));
    const one = P.renderPieces([{ from: 0, to: 20067 }], 20067, P.chunkSize(20067, 30));
    ok(one.length === 4 && one.every(x => Math.abs((x.to - x.from) - 5017) <= 1), 'one long location: four equal chunks: ' + one.map(x => x.to - x.from).join(' + '));
    ok(P.renderPieces([{ from: 0, to: 600 }], 600, P.chunkSize(600, 30)).length === 1, 'a 20 s shot renders in one piece');
  }
  // split a shot that has cuts and animation layers: each half keeps its own
  s.layers = [{ layer: true, name: 'Bunny take 1', on: true, weight: 1, take: { start: 0, end: 300 }, tracks: { armL: [{ f: 0, v: 0, ease: 'linear' }, { f: 140, v: 14, ease: 'linear' }, { f: 299, v: 29.9, ease: 'linear' }], mouth: [{ f: 0, v: 1, ease: 'hold' }, { f: 160, v: 5, ease: 'hold' }] } },
    { layer: true, name: 'early only', on: true, weight: 1, take: { start: 0, end: 90 }, tracks: { headYaw: [{ f: 10, v: 3 }, { f: 80, v: 5 }] } }];
  const before = f => P.valueAt(s, 'armL', f);
  const v149 = before(149), v151 = before(151);
  const b = W.splitShotAt(sc, 0, 150);
  ok(s.layers.length === 2 && b.layers.length === 1 && b.layers[0].name === 'Bunny take 1', 'a layer whose take ended before the cut stays with the first half only');
  ok(b.layers[0].tracks.armL.every(k => k.f >= 0 && k.f < 150) && s.layers[0].tracks.armL.every(k => k.f < 150), 'layer keys are split, not copied');
  ok(Math.abs(P.valueAt(s, 'armL', 149) - v149) < 1e-6 && Math.abs(P.valueAt(b, 'armL', 1) - v151) < 1e-6, 'the layered motion plays the same across the cut');
  ok(b.layers[0].take.start === 0 && b.layers[0].take.end === 150 && s.layers[0].take.end === 150, 'take ranges are cut too: ' + JSON.stringify([s.layers[0].take, b.layers[0].take]));
  ok(b.layers[0].tracks.mouth[0].f === 0 && b.layers[0].tracks.mouth[0].v === 1 && b.layers[0].tracks.mouth[1].f === 10, 'a held mouth carries over and the next one moves with the cut');
  ok(JSON.stringify(s.locations) === JSON.stringify([{ f: 100, set: 'office' }]) && JSON.stringify(b.locations) === JSON.stringify([{ f: 0, set: 'office' }, { f: 50, set: 'studio' }]), 'location cuts split too, the second half opens where the first left off');

  await new Promise(r => setTimeout(r, 900));
  const br = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await (await br.newContext({ viewport: { width: 1920, height: 1032 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(`http://127.0.0.1:${port}/`);
  await p.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 90000 });
  ok(await p.locator('#tracks .location-row').count() === 1, 'the timeline has a Location row');
  const r1 = await p.evaluate(() => ds3d.location({ action: 'cuts', cuts: [{ frame: 0, set: 'cafe' }, { frame: 30, set: 'office' }, { seconds: 2, set: 'studio' }] }));
  ok(r1.spans.length === 3 && r1.spans[1].set === 'office' && r1.cuts[2].frame === 2 * (await p.evaluate(() => ds3d.state().fps ?? 24)), 'MCP cuts: ' + JSON.stringify(r1.spans));
  await p.waitForTimeout(300);
  ok(await p.locator('#tracks .location-row .loc-span').count() === 3, 'three blocks on the row');
  const at = await p.evaluate(() => ds3d.location({ action: 'list' }).shots[0].spans.find(x => x.from <= 40 && x.to > 40)?.set);
  ok(at === 'office', 'at frame 40 the shot is in the office');
  const tooMany = await p.evaluate(() => { try { ds3d.location({ action: 'set', frame: 10, set: 'kitchen' }); ds3d.location({ action: 'set', frame: 12, set: 'garden' }); return 'no error'; } catch (e) { return e.message; } });
  ok(/at most 4/.test(tooMany), 'the editor refuses a fifth location: ' + tooMany);
  const parts = await p.evaluate(() => ds3d.renderPartsPreview ? ds3d.renderPartsPreview() : null);
  ok(parts && parts.length >= 3 && parts[0].range.in === 0 && parts.every(x => x.frames === parts[0].frames) && parts.some(x => x.set === 'office') && parts.every((x, i) => !i || x.range.in === parts[i - 1].range.out + 1), 'a render splits into one part per location, each carrying the whole shot: ' + JSON.stringify(parts));
  const n0 = await p.evaluate(() => ds3d.location({ action: 'list' }).shots[0].cuts.length);
  await p.evaluate(() => ds3d.location({ action: 'clear' }));
  ok(await p.evaluate(() => ds3d.location({ action: 'list' }).shots[0].cuts.length) === 0, 'clear removes the cuts');
  await p.evaluate(() => ds3d.undo());
  ok(await p.evaluate(() => ds3d.location({ action: 'list' }).shots[0].cuts.length) === n0, 'Ctrl+Z brings them back');
  ok(!errs.length, 'no page errors ' + errs.join(' | '));
  await br.close(); dev.kill();
})().catch(e => { console.log('FAIL', e.message); dev.kill(); process.exit(1); });
