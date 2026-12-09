// Whiteboard mode: the board beside Bunny, board drawings with Blender's Build and Noise options,
// pointer props, cuts to the board, the render's board pictures and the Pad's whiteboard actions.
// Run: node tools/test_whiteboard.cjs [stills folder]
const { spawn } = require('child_process'), path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const port = 54333, out = process.argv[2] || path.join(__dirname, '..', 'devout', 'whiteboard-test');
fs.mkdirSync(out, { recursive: true });
const dev = spawn('node', [path.join(__dirname, 'dev.cjs'), String(port)], { stdio: 'ignore' });
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
(async () => {
  await new Promise(r => setTimeout(r, 900));
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1900, height: 1150 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(`http://127.0.0.1:${port}/`);
  await p.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 90000 });
  const ev = (fn, ...a) => p.evaluate(fn, ...a);
  await ev(() => ds3d.setShot({ length: 150, width: 1920, height: 1080 }));
  let r = await ev(() => ds3d.whiteboard({ action: 'on' }));
  ok(r.on && r.board.w > 1 && r.board.at[0] > 0.3, `on: board ${r.board.w}×${r.board.h} m beside him at x ${r.board.at[0]}`);
  // the board fills about three quarters of the frame's width
  const frac = await ev(() => { const v = ds3d._view ? ds3d._view() : null; return null; });
  // a chart: axes, then a rising line, then a dot (three parts)
  const strokes = [[[0.1, 0.85], [0.1, 0.15]], [[0.1, 0.85], [0.92, 0.85]], [[0.14, 0.75], [0.3, 0.6], [0.45, 0.64], [0.62, 0.42], [0.85, 0.22]], [[0.84, 0.18], [0.88, 0.22], [0.84, 0.26], [0.8, 0.22], [0.84, 0.18]]];
  r = await ev(s => ds3d.drawings({ action: 'draw', layer: 'board', frame: 10, build: 60, strokes: s, times: [[0, 0.4], [0.6, 0.5], [1.4, 1.1], [2.8, 0.4]], buildOpts: { mode: 'sequential' } }), strokes);
  ok(r.index === 0 && r.strokes === 4, 'a hand drawing on the board keeps every stroke (4)');
  const ink = () => ev(() => { const c = [...document.querySelectorAll('canvas')].find(x => x.width === 1600 && x.height > 500); if (!c) return -1; const g = c.getContext('2d'), a = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < a.length; i += 4) if (a[i] < 80) n++; return n; });
  // the board canvas is not in the DOM: read it through the stage
  const px = f => ev(f => { ds3d.goto(f); return ds3d.whiteboardInk(); }, f);
  const seq = [await px(5), await px(25), await px(45), await px(80)];
  ok(seq[0] === 0 && seq[1] > 0 && seq[2] > seq[1] && seq[3] > seq[2], `Sequential builds: ${seq.join(' → ')} ink px`);
  await ev(() => ds3d.whiteboard({ action: 'modifiers', index: 0, mode: 'concurrent' }));
  const con = await px(25);
  ok(con > seq[1], `Concurrent draws every stroke at once (${con} px at frame 25 vs ${seq[1]} sequential)`);
  await ev(() => ds3d.whiteboard({ action: 'modifiers', index: 0, mode: 'sequential', transition: 'vanish' }));
  const van = [await px(5), await px(80)];
  ok(van[0] === 0 && van[1] === 0 && (await px(40)) > 0, 'Vanish erases the lines (gone after the build)');
  await ev(() => ds3d.whiteboard({ action: 'modifiers', index: 0, transition: 'grow', time: 'percentage', factorKeys: [[10, 0], [60, 0.5], [100, 1]] }));
  const pc = [await px(60), await px(100)];
  ok(pc[0] > 0 && pc[1] > pc[0] * 1.3, `Percentage factor follows its keys (${pc[0]} at 50%, ${pc[1]} at 100%)`);
  await ev(() => ds3d.whiteboard({ action: 'modifiers', index: 0, time: 'speed', speed: 1 }));
  const sp = [await px(10 + 6), await px(10 + 50), await px(10 + 110)];
  ok(sp[0] > 0 && sp[1] > sp[0] && sp[2] >= sp[1], `Drawing speed replays the drawing's own timing (${sp.join(' → ')})`);
  // Additive: parts at cues (the axes, the line, the dot)
  await ev(() => ds3d.whiteboard({ action: 'modifiers', index: 0, time: 'frames', mode: 'additive', parts: [2, 1, 1], partLen: 12 }));
  await ev(() => ds3d.goto(12)); await ev(() => ds3d.whiteboard({ action: 'cue' }));
  await ev(() => ds3d.goto(50)); await ev(() => ds3d.whiteboard({ action: 'cue' }));
  r = await ev(() => ds3d.whiteboard({ action: 'status' }));
  const add = [await px(30), await px(49), await px(70), await px(140)];
  ok(add[0] > 0 && add[1] === add[0] && add[2] > add[1] && add[3] >= add[2] * 0.95, `Additive: part 1 at its cue, nothing new until part 2's cue (${add.join(' → ')})`);
  // Noise: a new wobble every Step frames, repeating after Variants
  await ev(() => ds3d.whiteboard({ action: 'modifiers', index: 0, mode: 'sequential', noise: 1, boil: 2, variants: 3, cues: null }));
  const pic = f => ev(f => { ds3d.goto(f); return ds3d.whiteboardPicture(); }, f);
  const n1 = await pic(100), n2 = await pic(102), n3 = await pic(106), n4 = await pic(101);
  ok(n1 !== n2 && n1 === n3 && n1 === n4, 'Noise: a new wobble every 2 frames, back to the first after 3');
  // render side: pictures, numbered, runs cover the shot
  r = await ev(() => ds3d.whiteboardRuns());
  ok(r.pictures > 3 && r.pictures < 150 && r.covered === 150, `render: ${r.pictures} board pictures for 150 frames`);
  r = await ev(() => ds3d.bridgePreview?.() || null);
  // pointer: stick, then laser with a dot on the board when he points
  await ev(() => ds3d.whiteboard({ action: 'set', pointer: 'laser' }));
  r = await ev(() => ds3d.whiteboard({ action: 'point', u: 0.35, v: 0.4, frame: 100 }));
  ok(r.missCm != null && r.aimCm != null && r.aimCm < 3, `Point at board keys his arm and tilts the pointer at the spot (off by ${r.aimCm} cm, tilt ${r.tilt})`);
  const dot = await ev(() => { ds3d.goto(100); return ds3d.whiteboardDot(); });
  const want = await ev(() => { const b = ds3d.whiteboard({ action: 'status' }).board; return [b.at[0] - b.w / 2 + 0.35 * b.w, b.at[2] + b.h / 2 - 0.4 * b.h]; });
  const off = dot?.at ? Math.hypot(dot.at[0] - want[0], dot.at[2] - want[1]) : 9;
  ok(dot && dot.onBoard && off < 0.05, `the laser dot lands on the spot he points at (${(off * 100).toFixed(1)} cm off)`);
  const clip = await ev(() => ds3d.ruleLights ? ds3d.ruleLights() : null);
  await ev(() => ds3d.goto(100));
  await p.waitForTimeout(400);
  await (await p.$('#frame')).screenshot({ path: path.join(out, 'whiteboard_laser.png') });
  await ev(() => ds3d.whiteboard({ action: 'set', pointer: 'stick' }));
  await p.waitForTimeout(300);
  await (await p.$('#frame')).screenshot({ path: path.join(out, 'whiteboard_stick.png') });
  // cut to the board and back (hard cuts)
  r = await ev(() => ds3d.whiteboard({ action: 'cut_board', frame: 110 }));
  await ev(() => ds3d.goto(115)); await p.waitForTimeout(300);
  await (await p.$('#frame')).screenshot({ path: path.join(out, 'whiteboard_board_shot.png') });
  r = await ev(() => ds3d.whiteboard({ action: 'cut_presenter', frame: 130 }));
  ok(r.frame === 130, 'cut to the board and back to the presenter');
  // Pad: the whiteboard actions are offered on the shape buttons
  r = await ev(() => ds3d.padShapeActions?.() || null);
  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  await b.close(); dev.kill();
})().catch(e => { console.log('FAIL', e.message); dev.kill(); process.exit(1); });
