// Turns frames sent by the game into a video, for reviewing scenes without
// playing them (src/record/). Part of the dev server only.
//
//   POST /__record/start?name=foo&fps=30   start recordings/review/foo.mp4
//   POST /__record/frame                   one frame, as a PNG
//   POST /__record/end                     finish it
//
// It runs ffmpeg and writes files, so like the sketch editor's plugin it only
// listens to pages from this machine and this server, and to plain names.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BASE = '/__record';
const MAX = 40e6; // bytes in one frame
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

const trusted = (req) => {
  if (!/^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress ?? '')) return false;
  const host = req.headers.host ?? '';
  if (!LOCAL.test(host)) return false;
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  return !origin || origin.replace(/^https?:\/\//, '') === host;
};

async function body(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    if ((size += part.length) > MAX) throw new Error('too big');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

export function recorder() {
  let job = null; // { name, ffmpeg, part, out, frames }
  return {
    name: 'ascizard-recorder',
    apply: 'serve',
    configureServer(server) {
      const dir = path.join(server.config.root, 'recordings', 'review');
      server.middlewares.use(async (req, res, next) => {
        const [url, query = ''] = (req.url ?? '').split('?');
        if (url !== BASE && !url.startsWith(`${BASE}/`)) return next();
        const send = (status, out) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(out)); };
        try {
          if (!trusted(req) || req.method !== 'POST') return send(403, { error: 'only for the game on this machine' });
          const what = url.slice(BASE.length + 1);
          if (what === 'start') {
            const q = new URLSearchParams(query), name = q.get('name') ?? '', fps = Math.max(1, Math.min(60, Number(q.get('fps')) || 30));
            if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(name)) return send(400, { error: 'a plain name, please' });
            if (job) job.ffmpeg.stdin.destroy();
            fs.mkdirSync(dir, { recursive: true });
            const out = path.join(dir, `${name}.mp4`), part = path.join(dir, `${name}.part.mp4`);
            const ffmpeg = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
              '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2:color=0xf4f1e8', '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', part], { stdio: ['pipe', 'ignore', 'inherit'] });
            const done = new Promise((ok) => ffmpeg.on('close', ok));
            job = { name, ffmpeg, part, out, frames: 0, done };
            return send(200, { ok: true });
          }
          if (!job) return send(409, { error: 'nothing is being recorded' });
          if (what === 'frame') {
            const png = await body(req);
            job.frames++;
            if (!job.ffmpeg.stdin.write(png)) await new Promise((ok) => job.ffmpeg.stdin.once('drain', ok));
            return send(200, { frames: job.frames });
          }
          if (what === 'end') {
            const j = job;
            job = null;
            j.ffmpeg.stdin.end();
            const code = await j.done;
            if (code !== 0) return send(500, { error: `ffmpeg stopped with ${code}` });
            fs.renameSync(j.part, j.out);
            return send(200, { file: path.relative(server.config.root, j.out), frames: j.frames });
          }
          return send(404, { error: 'start, frame or end' });
        } catch (err) {
          send(500, { error: String(err.message ?? err) });
        }
      });
    },
  };
}
