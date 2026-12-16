// Lets the sketch editors (/editor.html) save straight into the repo, under
// sketches/. Part of the dev server only: there is nothing of it in a build.
//
//   GET  /__sketches             { levels: [{ name, at }], boards: [...], maps: [...] }
//   GET  /__sketches/levels/foo  that sketch
//   PUT  /__sketches/levels/foo  write it
//
// It writes files, so it is fussy about who is asking: only this machine, only
// a page served by this same server, and only names that cleanName() leaves alone.
import fs from 'node:fs/promises';
import path from 'node:path';
import { DIRS, cleanName, toText } from './format.js';

const BASE = '/__sketches';
const MAX = 4e6; // bytes
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)(:\d+)?$/i;

const trusted = (req) => {
  const from = req.socket.remoteAddress ?? '';
  if (!/^(::1|127\.|::ffff:127\.)/.test(from)) return false;
  const host = req.headers.host ?? '';
  if (!LOCAL.test(host)) return false; // some other name pointed at this machine
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  return !origin || origin.replace(/^https?:\/\//, '') === host;
};

async function readBody(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    if ((size += part.length) > MAX) throw new Error('too big');
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

export function sketches() {
  return {
    name: 'ascizard-sketches',
    apply: 'serve',
    configureServer(server) {
      const root = path.join(server.config.root, 'sketches');
      server.middlewares.use(async (req, res, next) => {
        const url = (req.url ?? '').split('?')[0];
        if (url !== BASE && !url.startsWith(`${BASE}/`)) return next();
        const send = (status, body) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.setHeader('cache-control', 'no-store');
          res.end(typeof body === 'string' ? body : JSON.stringify(body));
        };
        try {
          if (!trusted(req)) return send(403, { error: 'only for the editor page on this machine' });
          const [dir, name, ...rest] = url.slice(BASE.length + 1).split('/');
          if (!dir) {
            if (req.method !== 'GET') return send(405, { error: 'list is read-only' });
            const out = {};
            for (const d of DIRS) {
              const files = await fs.readdir(path.join(root, d)).catch(() => []);
              out[d] = await Promise.all(files.filter((f) => f.endsWith('.json')).map(async (f) => (
                { name: f.slice(0, -5), at: (await fs.stat(path.join(root, d, f))).mtimeMs }
              )));
              out[d].sort((a, b) => b.at - a.at);
            }
            return send(200, out);
          }
          if (!DIRS.includes(dir) || !name || rest.length || cleanName(name) !== name) return send(400, { error: 'no such sketch' });
          const file = path.join(root, dir, `${name}.json`);
          if (req.method === 'GET') {
            const text = await fs.readFile(file, 'utf8').catch(() => null);
            return text === null ? send(404, { error: 'no such sketch' }) : send(200, text);
          }
          if (req.method === 'PUT') {
            const doc = await readBody(req);
            const drawn = doc && (dir === 'levels' ? Array.isArray(doc.blocks) : Array.isArray(doc.rows) && doc.rows.every((r) => typeof r === 'string'));
            if (!drawn) return send(400, { error: 'that is not a sketch' });
            await fs.mkdir(path.dirname(file), { recursive: true });
            await fs.writeFile(file, toText({ ...doc, name }));
            return send(200, { ok: true, file: `sketches/${dir}/${name}.json` });
          }
          return send(405, { error: 'GET or PUT' });
        } catch (err) {
          return send(500, { error: err.message });
        }
      });
    },
  };
}
