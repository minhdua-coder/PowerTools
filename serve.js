'use strict';
// Server tĩnh tối giản (không phụ thuộc gì): `npm start` rồi mở http://localhost:8080
// Không bắt buộc: có thể mở thẳng index.html bằng trình duyệt.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 8080;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};
const PUBLIC = /^(index\.html|css\/|js\/)/;

http.createServer((req, res) => {
  let rel;
  try { rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, ''); }
  catch { res.writeHead(400).end('Bad request'); return; }
  if (rel === '') rel = 'index.html';

  const file = path.resolve(ROOT, rel);
  const inside = file === ROOT || file.startsWith(ROOT + path.sep);
  if (!inside || !PUBLIC.test(path.relative(ROOT, file).split(path.sep).join('/'))) {
    res.writeHead(404).end('Not found');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`PowerTools: http://localhost:${PORT}`));
