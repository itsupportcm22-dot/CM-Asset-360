import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleLanApi } from './lan-scanner.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const host = process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1';
const port = Number(process.env.PORT) || 5173;
const startedAt = Date.now();
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

if (!fs.existsSync(path.join(root, 'index.html'))) {
  console.error('ยังไม่มี build กรุณารัน npm run build ก่อน');
  process.exit(1);
}

const server = http.createServer(async (req, res) => {
  // Enterprise healthcheck endpoint for monitoring / Windows Service wrappers.
  if (req.url === '/api/health' && (req.method === 'GET' || req.method === 'HEAD')) {
    const body = JSON.stringify({
      ok: true,
      service: 'cm-asset-360',
      mode: host === '0.0.0.0' ? 'lan' : 'local',
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }

  // Handle built-in LAN Discovery & Agent Ingest endpoints first.
  if (await handleLanApi(req, res)) return;

  if (!['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(405, { 'X-Content-Type-Options': 'nosniff' });
    res.end();
    return;
  }
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    let file = path.resolve(root, '.' + pathname);
    if (file !== root && !file.startsWith(root + path.sep)) {
      res.writeHead(403);
      res.end();
      return;
    }
    let stat = await fs.promises.stat(file).catch(() => null);
    if (!stat?.isFile()) {
      file = path.join(root, 'index.html');
      stat = await fs.promises.stat(file);
    }
    res.writeHead(200, {
      'Content-Type': types[path.extname(file)] ?? 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': path.extname(file) === '.html' ? 'no-store' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  } catch {
    res.writeHead(400);
    res.end('Invalid request');
  }
});

// Enterprise socket & request timeout hardening (3 min ceiling for deep LAN/WMI subnet sweeps).
server.requestTimeout = 180000;
server.headersTimeout = 15000;
server.keepAliveTimeout = 10000;

server.on('error', (error) => {
  console.error(
    error.code === 'EADDRINUSE'
      ? `พอร์ต ${port} ถูกใช้งานอยู่ กรุณาปิดเซิร์ฟเวอร์เดิมก่อนเปิดแอป`
      : error.message,
  );
  process.exit(1);
});

const shutdown = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(port, host, () =>
  console.log(
    `CM Asset 360 พร้อมใช้งานบนเครื่อง: http://127.0.0.1:${port}${host === '0.0.0.0' ? `\nเปิดผ่าน IP ของเครื่องนี้ในเครือข่ายได้ที่พอร์ต ${port} (รองรับรับข้อมูล PowerShell Agent ที่ /api/lan/ingest)` : ''}\nปิดหน้าต่างนี้หรือกด Ctrl+C เพื่อหยุดเซิร์ฟเวอร์ ข้อมูลยังเก็บอยู่ในเบราว์เซอร์`,
  ),
);
