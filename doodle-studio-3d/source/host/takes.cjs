// Export take: a range of the timeline straight from the 3D view, no Blender.
// The editor draws every frame off-screen at the render size and posts its raw pixels to
// /take-frame; ffmpeg encodes them as they arrive (NVENC when the GPU has it), then the voice
// for the same range goes in, so the MP4 drops into Premiere as it is. A WAV of the same
// range is written beside it. Frames are stepped, not played, so none can drop.
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const safe = s => String(s || 'Untitled').replace(/[\\/:*?"<>|]/g, '_').trim() || 'Untitled';

module.exports = function takes({ settings, rootOf, recordDir = () => settings.get().recordFolder }) {
  const jobs = new Map();
  let encoder = null;
  const ffmpeg = () => settings.get().ffmpeg || 'ffmpeg';

  function pickEncoder() {
    if (encoder) return encoder;
    try {
      const r = spawnSync(ffmpeg(), ['-hide_banner', '-encoders'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
      if (r.error) throw r.error;
      encoder = 'libx264';
      // listed is not enough: NVENC needs the NVIDIA driver, so try one tiny frame first
      if (/\bh264_nvenc\b/.test(r.stdout || '')) {
        const t = spawnSync(ffmpeg(), ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.1', '-frames:v', '1', '-c:v', 'h264_nvenc', '-f', 'null', '-'], { windowsHide: true, timeout: 20000 });
        if (t.status === 0) encoder = 'h264_nvenc';
      }
    } catch (e) {
      throw Error('ffmpeg was not found. Install it, or set its path in settings (ffmpeg).');
    }
    return encoder;
  }

  function nextTake(dir, stem) {
    let n = 1;
    const used = new Set(fs.existsSync(dir) ? fs.readdirSync(dir) : []);
    while (used.has(`${stem}_take_${String(n).padStart(3, '0')}.mp4`)) n++;
    return path.join(dir, `${stem}_take_${String(n).padStart(3, '0')}`);
  }

  // Live-mic voice chains, applied when a Pad recording saves. The raw 24-bit WAV stays untouched in work/audio.
  // 'profile' is tuned for the Sennheiser Profile (USB cardioid condenser): rumble cut at 80 Hz, light hiss
  // reduction, a gentle de-ess and 2.5:1 compression, then a peak limit just under full scale.
  const MIC_FX = {
    profile: 'highpass=f=80:poles=2,afftdn=nr=8:nf=-40,deesser=i=0.25,acompressor=threshold=-18dB:ratio=2.5:attack=8:release=120:makeup=2,alimiter=limit=0.89:level=false',
    raw: '',
  };
  const fxChain = fx => { const c = MIC_FX[fx] ?? ''; return (c ? c + ',' : '') + 'apad'; };

  function videoArgs(enc) {
    return enc === 'h264_nvenc'
      ? ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '17', '-b:v', '0']
      : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16'];
  }

  // { name, root, width, height, fps, frames, audio, audioFrom } -> { id, path }
  // toRecordFolder: a performance recording, saved flat into the folder picked once (like OBS), when one is set
  function start({ name, root, width, height, fps, frames, audio = null, audioFrom = 0, tag = '', toRecordFolder = false, micFx = null }) {
    width = Math.round(width); height = Math.round(height); fps = Number(fps) || 30;
    if (!(width > 0 && height > 0 && width % 2 === 0 && height % 2 === 0)) throw Error('Take size must be even, e.g. 1080×1920');
    if (!(frames > 0)) throw Error('Nothing to export');
    const enc = pickEncoder();
    const rec = toRecordFolder && recordDir();
    const dir = rec || path.join(rootOf(root), safe(name), 'work', 'takes');
    fs.mkdirSync(dir, { recursive: true });
    const stem = nextTake(dir, safe(name).replace(/ /g, '_') + (tag ? '_' + tag : ''));
    const out = stem + '.mp4', seconds = frames / fps;
    const hasAudio = !!(audio && fs.existsSync(audio));
    const args = ['-hide_banner', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-framerate', String(fps), '-i', '-'];
    if (hasAudio) args.push('-ss', Math.max(0, audioFrom).toFixed(4), '-t', seconds.toFixed(4), '-i', audio);
    args.push('-map', '0:v');
    // the voice may end before the range does: pad it with silence, never cut the picture short
    if (hasAudio) args.push('-map', '1:a', '-af', fxChain(micFx), '-c:a', 'aac', '-b:a', micFx ? '320k' : '256k', '-ar', '48000');
    // WebGL rows come bottom-up
    args.push('-vf', 'vflip,format=yuv420p', ...videoArgs(enc), '-r', String(fps), '-movflags', '+faststart', '-t', seconds.toFixed(4), out);
    const proc = spawn(ffmpeg(), args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    const id = require('node:crypto').randomUUID();
    const job = { id, proc, out, stem, width, height, fps, frames, got: 0, audio: hasAudio ? audio : null, audioFrom, micFx: hasAudio ? micFx : null, seconds, log: '', started: Date.now(), failed: null };
    proc.stderr.on('data', d => { job.log = (job.log + d).slice(-6000); });
    proc.on('error', e => { job.failed = e.message; });
    job.exit = new Promise(r => proc.on('close', code => { job.closed = true; r(code); }));
    proc.stdin.on('error', e => { job.failed = job.failed || e.message; });
    jobs.set(id, job);
    return { id, path: out, encoder: enc, audio: !!hasAudio };
  }

  // one frame of raw RGBA (width*height*4 bytes)
  async function frame(id, bytes) {
    const job = jobs.get(id);
    if (!job) throw Error('No such take');
    if (job.failed) throw Error('ffmpeg stopped: ' + job.failed + '\n' + job.log.slice(-800));
    if (bytes.length !== job.width * job.height * 4) throw Error(`Frame is ${bytes.length} bytes, expected ${job.width * job.height * 4}`);
    if (job.closed) throw Error('ffmpeg stopped early:\n' + job.log.slice(-800));
    job.got++;
    if (!job.proc.stdin.write(bytes)) await Promise.race([new Promise(r => job.proc.stdin.once('drain', r)), job.exit]);
    if (job.closed) throw Error('ffmpeg stopped early:\n' + job.log.slice(-800));
  }

  async function end({ id, cancel = false }) {
    const job = jobs.get(id);
    if (!job) throw Error('No such take');
    jobs.delete(id);
    if (cancel) { try { job.proc.kill(); } catch {} await job.exit; try { fs.unlinkSync(job.out); } catch {} return { cancelled: true }; }
    job.proc.stdin.end();
    const code = await job.exit;
    if (code !== 0 || !fs.existsSync(job.out)) throw Error('ffmpeg could not write the take:\n' + job.log.slice(-1200));
    let wav = null;
    if (job.audio) {
      wav = job.stem + '.wav';
      const r = spawnSync(ffmpeg(), ['-hide_banner', '-y', '-ss', job.audioFrom.toFixed(4), '-i', job.audio, '-af', fxChain(job.micFx), '-t', job.seconds.toFixed(4), '-c:a', job.micFx ? 'pcm_s24le' : 'pcm_s16le', '-ar', '48000', wav], { windowsHide: true, timeout: 120000 });
      if (r.status !== 0) wav = null;
    }
    const secs = (Date.now() - job.started) / 1000;
    return { path: job.out, wav, frames: job.got, seconds: +job.seconds.toFixed(2), took: +secs.toFixed(1), msPerFrame: Math.round(secs * 1000 / Math.max(1, job.got)) };
  }

  return { start, frame, end, jobs };
};
module.exports.safe = safe;
