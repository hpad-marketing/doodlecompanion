// Export take: the marked range (or the whole shot) straight from the 3D view, no Blender.
// Every frame is stepped and drawn at the render size, never played, so none can drop; ffmpeg
// on the host encodes them as they arrive and adds the voice for the same range. The MP4 and
// a WAV of the same range land in <Scene>\work\takes\, ready for Premiere.
//
// ctx: { h, api, toast, view, scene, project, range, goto, frame, sceneStart, setExporting, name, root }

let running = null;

export const takeRunning = () => !!running;

function progressBox(h, onCancel) {
  const text = h('span', {}, 'Preparing the take…');
  const bar = h('div', { style: 'height:6px;background:#E0A64B;width:0%;border-radius:3px;transition:width .2s' });
  const box = h('div', { role: 'status', style: 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;background:#1F1F1D;color:#F3D08E;padding:12px 16px;border-radius:12px;min-width:min(440px,90vw);font:600 14px system-ui,sans-serif;box-shadow:0 6px 24px #0006' },
    h('div', { style: 'display:flex;gap:12px;align-items:center;justify-content:space-between' }, text,
      h('button', { type: 'button', onclick: onCancel, style: 'background:#E0A64B;color:#1F1F1D;border:0;border-radius:8px;padding:6px 12px;font:700 13px system-ui;cursor:pointer' }, 'Cancel')),
    h('div', { style: 'margin-top:8px;background:#33332f;border-radius:3px;overflow:hidden' }, bar));
  document.body.append(box);
  return { set: (msg, pct) => { text.textContent = msg; if (pct != null) bar.style.width = pct.toFixed(1) + '%'; }, close: () => box.remove() };
}

const clock = s => { s = Math.max(0, Math.round(s)); return s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`; };

// returns { path, wav, frames, took, msPerFrame } or null when cancelled
// record: a performance recording, saved into the recordings folder picked once (else the scene's takes folder)
export async function exportTake(ctx, { range = null, width = null, height = null, quiet = false, record = false, mic = null } = {}) {
  if (running) throw Error('A take is already exporting.');
  const scene = ctx.scene(), shot = ctx.project(), view = ctx.view();
  const r = range || ctx.range();
  const from = Math.max(0, Math.round(r.in)), to = Math.min(shot.length - 1, Math.round(r.out));
  if (to < from) throw Error('Nothing to export: the range is empty.');
  const W = Math.round((width || scene.width || 1080) / 2) * 2, H = Math.round((height || scene.height || 1920) / 2) * 2;
  const fps = shot.fps || scene.fps || 30, frames = to - from + 1;
  // the same voice the Blender render uses: the shot's own, else the scene's from this shot's start
  // a Pad recording brings its own live mic take (a scene-aligned WAV), which wins over the existing voice
  const audio = mic?.path || shot.audio?.path || scene.audio?.path || null;
  const audioFrom = !mic?.path && shot.audio?.path ? from / fps : (ctx.sceneStart() + from) / scene.fps;
  const job = { cancelled: false };
  running = job;
  const ui = quiet ? { set() {}, close() {} } : progressBox(ctx.h, () => { job.cancelled = true; ui.set('Cancelling…'); });
  if (record) ui.set('Saving the recording…');
  const keep = ctx.frame();
  let id = null;
  try {
    const t = await ctx.api('take-start', { name: ctx.name(), root: ctx.root() || undefined, width: W, height: H, fps, frames, audio, audioFrom, tag: [shot.code, ctx.mode?.()].filter(Boolean).join('_'),   // the stage mode in the name (podcast, whiteboard), so takes sort per mode in Premiere
      toRecordFolder: record, micFx: mic?.path ? (mic.fx || 'profile') : null });
    id = t.id;
    ctx.setExporting(true);
    const bufs = [new Uint8Array(W * H * 4), new Uint8Array(W * H * 4)];
    const started = performance.now();
    let inflight = Promise.resolve();
    for (let i = 0; i < frames; i++) {
      if (job.cancelled) break;
      ctx.goto(from + i);
      const px = view.renderTake(W, H, bufs[i & 1]);
      await inflight;   // the frame before this one has reached ffmpeg: its buffer is free again
      inflight = fetch(`/take-frame?id=${encodeURIComponent(id)}`, { method: 'POST', headers: { 'x-ds3d-take': '1', 'content-type': 'application/octet-stream' }, body: px })
        .then(async res => { if (!res.ok) throw Error(await res.text() || 'Frame was not accepted'); });
      if (i % 10 === 0 || i === frames - 1) {
        const el = (performance.now() - started) / 1000, left = i > 20 ? el / (i + 1) * (frames - i - 1) : null;
        ui.set(`${record ? 'Saving the recording' : 'Take'}: frame ${i + 1} of ${frames}${left != null ? ' · ' + clock(left) + ' left' : ''}`, (i + 1) / frames * 100);
      }
    }
    await inflight;
    ctx.setExporting(false);
    if (job.cancelled) { await ctx.api('take-end', { id, cancel: true }); id = null; ctx.toast('Take cancelled'); return null; }
    ui.set('Finishing the MP4…', 100);
    const out = await ctx.api('take-end', { id }); id = null;
    if (!quiet) ctx.toast(`${record ? 'Recording saved' : 'Take saved'}: ${out.path} (${frames} frames in ${clock(out.took)})`, 9000);
    return { ...out, from, to, width: W, height: H, audio: !!audio };
  } catch (e) {
    if (id) { try { await ctx.api('take-end', { id, cancel: true }); } catch {} }
    throw e;
  } finally {
    ctx.setExporting(false);
    ui.close();
    running = null;
    ctx.goto(keep);
  }
}
