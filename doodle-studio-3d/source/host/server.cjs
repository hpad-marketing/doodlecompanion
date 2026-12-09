// Local server for Doodle Studio 3D: serves the editor and its /api (files, renders).
// Bound to 127.0.0.1 only. The 2D Doodle Studio's ports (54183 etc.) are never touched.
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.mjs': 'text/javascript', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };

// reference videos the user picked: served by a random token, with Range requests so the
// editor can seek them. Only files registered through ref-video are reachable.
const refs = new Map();
const VIDEO = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' };
function registerRef(file) {
  const ext = path.extname(String(file)).toLowerCase();
  if (!VIDEO[ext]) throw Error('Reference video must be mp4, m4v, webm or mov');
  if (!fs.statSync(file).isFile()) throw Error('Not a file');
  const token = require('node:crypto').randomBytes(12).toString('hex');
  refs.set(token, file);
  return { url: `/ref/${token}${ext}`, path: file };
}
async function serveRef(req, res, name) {
  const file = refs.get(name.replace(/[.][a-z0-9]+$/i, ''));
  if (!file) { res.writeHead(404); return res.end(); }
  const size = (await fs.promises.stat(file)).size, type = VIDEO[path.extname(file).toLowerCase()];
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (!m) { res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes' }); return fs.createReadStream(file).pipe(res); }
  let a = m[1] === '' ? size - Number(m[2]) : Number(m[1]), b = m[1] !== '' && m[2] !== '' ? Number(m[2]) : size - 1;
  a = Math.max(0, a); b = Math.min(size - 1, b);
  if (a > b) { res.writeHead(416, { 'content-range': `bytes */${size}` }); return res.end(); }
  res.writeHead(206, { 'content-type': type, 'content-length': b - a + 1, 'content-range': `bytes ${a}-${b}/${size}`, 'accept-ranges': 'bytes' });
  fs.createReadStream(file, { start: a, end: b }).pipe(res);
}

module.exports = function start({ root, port = 54190, api = {}, mcp = null, statics = {}, takeFrame = null }) {
  const obsSession = require('node:crypto').randomUUID();
  let obsFrame = null, obsVersion = 0;
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/obs-frame') {
        const headers = { 'cache-control': 'no-store' };
        if (req.method === 'GET') {
          const fresh = obsFrame && Date.now() - obsFrame.time < 2000;
          if (!fresh) { res.writeHead(204, headers); return res.end(); }
          if (url.searchParams.get('after') === obsFrame.version) {
            res.writeHead(304, headers); return res.end();
          }
          res.writeHead(200, { ...headers, 'content-type': 'image/webp', 'x-frame-version': obsFrame.version });
          return res.end(obsFrame.bytes);
        }
        if (req.headers.origin !== `http://127.0.0.1:${server.address().port}` ||
            req.headers['x-ds3d-obs'] !== '1') {
          res.writeHead(403, headers); return res.end();
        }
        if (req.method === 'DELETE') {
          obsFrame = null;
          res.writeHead(204, headers); return res.end();
        }
        if (req.method !== 'POST' || req.headers['content-type'] !== 'image/webp') {
          res.writeHead(415, headers); return res.end();
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 2 * 1024 * 1024) {
            res.writeHead(413, { ...headers, connection: 'close' });
            return res.end();
          }
          chunks.push(chunk);
        }
        const bytes = Buffer.concat(chunks);
        if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') {
          res.writeHead(400, headers); return res.end();
        }
        obsFrame = { bytes, time: Date.now(), version: obsSession + '-' + (++obsVersion) };
        res.writeHead(204, headers); return res.end();
      }
      // Export take: one raw RGBA frame per POST from the editor (same origin only)
      if (url.pathname === '/take-frame' && takeFrame) {
        if (req.method !== 'POST' || (req.headers.origin && req.headers.origin !== `http://127.0.0.1:${port}`) || req.headers['x-ds3d-take'] !== '1') { res.writeHead(403); return res.end(); }
        const chunks = []; let size = 0;
        for await (const chunk of req) { size += chunk.length; if (size > 64 * 1024 * 1024) { res.writeHead(413, { connection: 'close' }); return res.end(); } chunks.push(chunk); }
        try { await takeFrame(url.searchParams.get('id'), Buffer.concat(chunks)); }
        catch (e) { res.writeHead(500, { 'content-type': 'text/plain' }); return res.end(String(e.message || e)); }
        res.writeHead(204); return res.end();
      }
      if (url.pathname === '/mcp' && mcp) {
        let body = '';
        for await (const chunk of req) body += chunk;
        return mcp(req, res, body);
      }
      if (url.pathname.startsWith('/ref/')) return serveRef(req, res, url.pathname.slice(5));
      if (url.pathname.startsWith('/api/')) {
        // the editor's own calls: same-origin only
        const o = req.headers.origin;
        if (o && o !== `http://127.0.0.1:${port}`) { res.writeHead(403); return res.end('Forbidden origin'); }
        const name = url.pathname.slice(5);
        const fn = api[name];
        if (!fn) { res.writeHead(404); return res.end('No such action: ' + name); }
        let body = '';
        for await (const chunk of req) body += chunk;
        let args = {};
        try { args = body ? JSON.parse(body) : {}; } catch { res.writeHead(400, { 'content-type': 'text/plain' }); return res.end('Bad JSON for ' + name); }
        const out = await fn(args, req);
        if (Buffer.isBuffer(out)) {
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': out.length, 'cache-control': 'no-store' });
          return res.end(out);
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(out ?? {}));
      }
      let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
      if (!p) p = 'index.html';
      // extra read-only folders, e.g. lib/ -> the Doodle Library's previews on this PC
      const pre = Object.keys(statics).find(k => p.startsWith(k + path.sep) || p.startsWith(k + '/'));
      const base = pre ? path.resolve(statics[pre]()) : root;
      const file = pre ? path.join(base, p.slice(pre.length + 1)) : path.join(root, p);
      if (!file.startsWith(base + path.sep) || (pre && !/[.](png|jpg|webp|ttf|glb|mp3|obj)$/i.test(file))) { res.writeHead(403); return res.end(); }
      const data = await fs.promises.readFile(file);
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(data);
    } catch (e) {
      // an error after the reply started (a dropped connection mid-stream) must not throw again
      if (res.headersSent) { try { res.end(); } catch {} return; }
      try { res.writeHead(e.code === 'ENOENT' ? 404 : 500, { 'content-type': 'text/plain' }); res.end(String((e && e.message) || e)); } catch {}
    }
  });
  return new Promise((ok, fail) => {
    server.once('error', e => fail(e.code === 'EADDRINUSE' ? Object.assign(Error(`Port ${port} on this PC is already in use, so Doodle Studio 3D and its MCP can't start. Another copy may still be closing: wait a few seconds and open it again, or restart the PC.`), { code: e.code }) : e));
    server.listen(port, '127.0.0.1', () => { server.on('error', () => {}); ok(server); });
  });
};
module.exports.registerRef = registerRef;
