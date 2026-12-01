// Runs the journal on the Mac: the API, the built app, and the 8 pm / 9 pm market checks.
// On Vercel the same API runs as a function (api/index.mjs) and Vercel Schedules run the checks.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { handle, send } from './app.mjs';
import { startMarketSchedule } from './market.mjs';

const PORT = Number(process.env.PORT ?? 5200);
const DIST = path.join(import.meta.dirname, '..', 'dist');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json' };

async function serveStatic(res, pathname) {
  let file = path.normalize(path.join(DIST, decodeURIComponent(pathname)));
  if (!file.startsWith(DIST)) return send(res, 403, { error: 'Forbidden' });
  try {
    if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html');
  } catch {
    file = path.join(DIST, 'index.html'); // app routes fall back to the shell
  }
  try {
    const body = await readFile(file);
    const ext = path.extname(file);
    res.writeHead(200, {
      'Content-Type': TYPES[ext] ?? 'application/octet-stream',
      'Cache-Control': file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Run "npm run build" first, or use "npm run dev".');
  }
}

const server = createServer(async (req, res) => {
  if (await handle(req, res)) return;
  if (req.method === 'GET') return serveStatic(res, new URL(req.url ?? '/', 'http://local').pathname);
  send(res, 405, { error: 'Method not allowed' });
});

startMarketSchedule();

server.listen(PORT, '0.0.0.0', () => {
  const lan = Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
  console.log(`Journal server on http://localhost:${PORT}${lan ? `  (phone on the same Wi-Fi: http://${lan}:${PORT})` : ''}`);
});
