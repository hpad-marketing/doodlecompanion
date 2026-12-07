const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

module.exports = async function snapshotWav(source, previous, directory) {
  if (typeof source !== 'string' || !path.isAbsolute(source) || !/\.wav$/i.test(source)) throw Error('Choose an exported WAV file.');
  const stat = await fs.stat(source);
  if (!stat.isFile() || stat.size > 300e6) throw Error('Choose a WAV file under 300 MB.');
  const revision = createHash('sha256').update(JSON.stringify([source,stat.size,stat.mtimeMs,stat.ctimeMs])).digest('hex');
  if (revision === previous || Date.now() - stat.mtimeMs < 500) return null;
  const data = await fs.readFile(source);
  const after = await fs.stat(source);
  if (after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs || after.size !== stat.size || data.length !== stat.size) return null;
  if (data.length < 44 || data.toString('ascii',0,4) !== 'RIFF' || data.toString('ascii',8,12) !== 'WAVE' ||
      data.readUInt32LE(4) + 8 !== data.length) throw Error('Waiting for a complete Audacity WAV export.');
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, revision + '.wav');
  await fs.writeFile(file, data, { flag: 'wx' }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  return { path: file, revision };
};
