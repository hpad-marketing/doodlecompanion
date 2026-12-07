const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');

async function exportGif({ source, destination, fps = 15, width = 640, start = 0, end = null, ffmpeg = 'ffmpeg' }) {
  if (!source || !fs.existsSync(source) || !fs.statSync(source).isFile()) throw Error('Choose an existing rendered video.');
  if (!destination || !/\.gif$/i.test(destination)) throw Error('Choose a .gif output file.');
  fps = Math.max(1, Math.min(30, Math.round(Number(fps) || 15)));
  width = Math.max(64, Math.min(1920, Math.round(Number(width) || 640)));
  start = Number(start); end = end === null || end === '' ? null : Number(end);
  if (!Number.isFinite(start) || start < 0 || end !== null && (!Number.isFinite(end) || end <= start)) throw Error('Out time must be after In time.');
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const tmp = destination + `.partial-${Date.now()}.gif`;
  const args = ['-y', '-v', 'error', '-ss', String(start), '-i', source];
  if (end !== null) args.push('-t', String(end - start));
  args.push('-filter_complex', `[0:v]fps=${fps},scale=${width}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a`, '-loop', '0', '-f', 'gif', tmp);
  try {
    await new Promise((resolve, reject) => {
      const proc = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }); let stderr = '';
      proc.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); });
      proc.on('error', e => reject(Error(e.code === 'ENOENT' ? 'FFmpeg was not found. Set the FFmpeg executable in DS3D settings or add it to PATH.' : e.message)));
      proc.on('close', code => code === 0 ? resolve() : reject(Error(stderr || 'GIF export failed.')));
    });
    if (!fs.existsSync(tmp) || fs.statSync(tmp).size < 20) throw Error('The selected video range contains no frames.');
    fs.renameSync(tmp, destination);
    return { path: destination, source, fps, width, bytes: fs.statSync(destination).size };
  } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
}
module.exports = { exportGif };
