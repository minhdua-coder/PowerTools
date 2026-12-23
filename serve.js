'use strict';
/*
 * Service local (không phụ thuộc gì): `npm start` rồi mở http://localhost:47821
 *  - phục vụ trang PowerTools
 *  - POST /api/chat: forward tới Azure AI Foundry. Endpoint, key, model lấy từ config.env (bản tải về) hoặc .env,
 *    trình duyệt không bao giờ thấy key và không đổi được nơi key được gửi tới.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { resolveUrl } = require('./js/core/foundry');

const ROOT = __dirname;
const MAX_BODY = 1024 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};
const PUBLIC = /^(index\.html$|css\/|js\/)/;

function fail(res, status, message) {
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: { message, source: 'service' } }));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function forward(req, res, config) {
  if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return fail(res, 415, 'Cần Content-Type application/json');
  const raw = await readBody(req);
  if (raw === null) { res.setHeader('Connection', 'close'); return fail(res, 413, 'Yêu cầu quá lớn'); }
  let messages;
  try { messages = JSON.parse(raw).messages; } catch { /* báo lỗi bên dưới */ }
  if (!Array.isArray(messages) || !messages.length) return fail(res, 400, 'Thiếu messages');
  if (!config.endpoint || !config.apiKey || !config.model) {
    return fail(res, 503, 'Service chưa cấu hình: điền AZURE_ENDPOINT, AZURE_API_KEY, AZURE_MODEL trong ' + (config.file || '.env') + ' rồi chạy lại service');
  }

  const abort = new AbortController();
  res.on('close', () => abort.abort()); // người dùng bấm Dừng thì ngắt luôn phía Azure
  let upstream;
  try {
    upstream = await fetch(resolveUrl(config.endpoint), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-key': config.apiKey },
      body: JSON.stringify({ model: config.model, messages, stream: true }),
      redirect: 'error', // không để key đi theo redirect sang nơi khác
      signal: abort.signal
    });
  } catch (e) {
    if (abort.signal.aborted) return;
    return fail(res, 502, 'Service không kết nối được tới Azure: ' + ((e.cause && (e.cause.code || e.cause.message)) || e.message));
  }
  res.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') || 'text/plain', 'Cache-Control': 'no-store' });
  if (!upstream.body) { res.end(); return; }
  try { await pipeline(Readable.fromWeb(upstream.body), res); } catch { res.destroy(); }
}

function serveFile(req, res) {
  let rel;
  try { rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, ''); }
  catch { res.writeHead(400).end('Bad request'); return; }
  if (rel === '') rel = 'index.html';
  const file = path.resolve(ROOT, rel);
  if (!PUBLIC.test(path.relative(ROOT, file).split(path.sep).join('/'))) { res.writeHead(404).end('Not found'); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

/** config: { endpoint, apiKey, model, allowedOrigins: string[] } */
function createService(config) {
  return http.createServer((req, res) => {
    const port = req.socket.localPort;
    const hosts = ['localhost:' + port, '127.0.0.1:' + port];
    // Chặn DNS rebinding: tên miền lạ trỏ về 127.0.0.1 sẽ có Host khác.
    if (!hosts.includes(req.headers.host)) { fail(res, 403, 'Host không được phép'); return; }
    const pathname = req.url.split('?')[0];
    if (!pathname.startsWith('/api/')) { serveFile(req, res); return; }

    // Chỉ các trang trong danh sách mới được dùng API; trang web lạ không gọi ké được.
    const origin = req.headers.origin;
    if (!hosts.some((h) => origin === 'http://' + h) && !config.allowedOrigins.includes(origin)) {
      fail(res, 403, 'Origin không được phép: ' + (origin || '(không có)') + '. Thêm vào ALLOWED_ORIGINS trong cấu hình service nếu cần');
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    if (pathname !== '/api/chat') { fail(res, 404, 'Không có API này'); return; }
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'POST');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.headers['access-control-request-private-network']) res.setHeader('Access-Control-Allow-Private-Network', 'true');
      res.writeHead(204).end();
      return;
    }
    if (req.method !== 'POST') { fail(res, 405, 'Chỉ nhận POST'); return; }
    forward(req, res, config).catch(() => fail(res, 500, 'Lỗi trong service'));
  });
}

function main() {
  if (!process.loadEnvFile) { console.error('Cần Node.js 20.12 trở lên, đang dùng ' + process.version); process.exit(1); }
  const file = ['config.env', '.env'].find((name) => fs.existsSync(path.join(ROOT, name)));
  if (file) process.loadEnvFile(path.join(ROOT, file));
  const env = process.env;
  const config = {
    file,
    endpoint: (env.AZURE_ENDPOINT || '').trim(),
    apiKey: (env.AZURE_API_KEY || '').trim(),
    model: (env.AZURE_MODEL || '').trim(),
    allowedOrigins: (env.ALLOWED_ORIGINS === undefined ? 'https://minhdua-coder.github.io' : env.ALLOWED_ORIGINS)
      .split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean)
  };
  let target = 'CHƯA CẤU HÌNH — ' + (file ? 'điền thông tin vào ' + file : 'copy .env.example thành .env rồi điền thông tin');
  if (config.endpoint) {
    try { target = new URL(resolveUrl(config.endpoint)).host + ' · ' + (config.model || 'thiếu AZURE_MODEL') + (config.apiKey ? '' : ' · thiếu AZURE_API_KEY'); }
    catch (e) { console.error('AZURE_ENDPOINT: ' + e.message); process.exit(1); }
  }
  const port = Number(env.PORT) || 47821;
  // Chỉ nghe trên loopback: máy khác trong mạng không truy cập được.
  const server = createService(config);
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? 'Cổng ' + port + ' đang được dùng. Đổi PORT trong cấu hình, rồi sửa địa chỉ service trong tab Cấu hình.' : e.message);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log('PowerTools: http://localhost:' + port);
    console.log('Azure:      ' + target);
  });
}

module.exports = { createService };
if (require.main === module) main();
