'use strict';
/*
 * Service local (không phụ thuộc gì): `npm start` rồi mở http://localhost:47821
 *  - phục vụ trang PowerTools
 *  - POST /api/chat: forward tới Azure AI Foundry. Endpoint, key, model lấy từ config.env (bản tải về) hoặc .env,
 *    trình duyệt không bao giờ thấy key và không đổi được nơi key được gửi tới.
 *  - log mỗi lần gửi/nhận (nội dung, số token) ra cửa sổ service và logs/YYYY-MM-DD.jsonl; không ghi key.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { resolveUrl, createSseReader } = require('./js/core/foundry');

const ROOT = __dirname;
const MAX_BODY_MB = 50; // mặc định; đổi bằng MAX_BODY_MB trong config.env (có thể gửi kèm ảnh/file base64)
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};
const PUBLIC = /^(index\.html$|css\/|js\/)/;
const MAX_LOG_BODY = 256 * 1024; // phần thân lỗi (không phải SSE) giữ tối đa chừng này trong log

/*
 * Log mỗi lần gửi tới Azure và mỗi lần nhận về: một dòng ngắn trên cửa sổ service,
 * và một dòng JSON đầy đủ trong <dir>/YYYY-MM-DD.jsonl (nội dung messages, câu trả lời, token).
 * Không bao giờ ghi API key hay header.
 * opts: { dir: string|null (null = không ghi file), content: bool, files: bool (ghi cả dữ liệu base64 của file), print: fn|null }
 */
function createLogger(opts) {
  const o = opts || {};
  let seq = 0;
  let warned = false;
  const day = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  function write(entry) {
    if (!o.dir) return;
    const line = JSON.stringify(entry) + '\n';
    const file = path.join(o.dir, day(new Date(entry.time)) + '.jsonl');
    fs.mkdir(o.dir, { recursive: true }, () => fs.appendFile(file, line, (err) => {
      if (err && !warned && o.print) { warned = true; o.print('Không ghi được log vào ' + file + ': ' + err.message); }
    }));
  }
  return {
    content: o.content !== false,
    files: o.files === true,
    nextId: () => String(++seq).padStart(4, '0'),
    write,
    print: (text) => { if (o.print) o.print(new Date().toLocaleTimeString('vi-VN', { hour12: false }) + ' ' + text); }
  };
}

const NO_LOG = createLogger({ dir: null, print: null });
const preview = (text, n) => {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
};
const textOf = (content) => typeof content === 'string' ? content
  : Array.isArray(content) ? content.map((p) => (p && (p.text || (p.type && '[' + p.type + ']'))) || '').join(' ') : JSON.stringify(content);
// chỉ chữ (bỏ file/ảnh) để đếm ký tự
const charsOf = (content) => Array.isArray(content) ? content.reduce((n, p) => n + ((p && typeof p.text === 'string') ? p.text.length : 0), 0) : textOf(content).length;
const fmt = (n) => Number(n).toLocaleString('en-US');
/** số byte → "980 B", "12.3 KB", "4.56 MB" */
function size(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(2) + ' MB';
}

/*
 * Tìm file/ảnh/âm thanh gửi kèm trong messages (content parts kiểu OpenAI):
 * image_url { url: "data:...;base64,..." | "https://..." }, input_audio { data, format }, file { file_data, filename }.
 * Trả về danh sách file và bản messages để ghi log: dữ liệu base64 thay bằng một chuỗi ngắn (trừ khi keepData).
 */
const DATA_URL = /^data:([^;,]*)(;[^,]*)?,/;
function base64Bytes(b64) {
  const n = b64.replace(/\s/g, '').length;
  return Math.max(0, Math.floor(n * 3 / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0));
}
function inspectFiles(messages, keepData) {
  const files = [];
  function data(value, kind, mime, name, where) {
    if (typeof value !== 'string') return value;
    const m = DATA_URL.exec(value);
    if (!m && (value.length < 512 || /^https?:\/\//i.test(value))) return value; // URL (https://...) hoặc id file: giữ nguyên
    const b64 = m ? value.slice(m[0].length) : value;
    const isBase64 = m ? /;base64/.test(m[2] || '') : true;
    const bytes = isBase64 ? base64Bytes(b64) : Buffer.byteLength(decodeURIComponent(b64));
    const f = { message: where.message, part: where.part, kind, mime: (m && m[1]) || mime || null, name: name || null, bytes, size: size(bytes) };
    files.push(f);
    return keepData ? value : '[' + kind + (f.mime ? ' ' + f.mime : '') + (f.name ? ' ' + f.name : '') + ', ' + f.size + ' — dữ liệu không ghi vào log]';
  }
  const logged = messages.map((msg, i) => {
    if (!msg || !Array.isArray(msg.content)) return msg;
    return { ...msg, content: msg.content.map((p, j) => {
      if (!p || typeof p !== 'object') return p;
      const where = { message: i, part: j };
      if (p.type === 'image_url' && p.image_url) {
        const url = typeof p.image_url === 'string' ? p.image_url : p.image_url.url;
        const out = data(url, 'image', null, null, where);
        return { ...p, image_url: typeof p.image_url === 'string' ? out : { ...p.image_url, url: out } };
      }
      if (p.type === 'input_audio' && p.input_audio) {
        return { ...p, input_audio: { ...p.input_audio, data: data(p.input_audio.data, 'audio', p.input_audio.format ? 'audio/' + p.input_audio.format : null, null, where) } };
      }
      if (p.type === 'file' && p.file) {
        return { ...p, file: { ...p.file, file_data: data(p.file.file_data, 'file', null, p.file.filename, where) } };
      }
      return p;
    }) };
  });
  return { files, logged };
}

/** usage của Azure → { prompt, completion, total, cached, reasoning } */
function readUsage(u) {
  if (!u) return null;
  const pd = u.prompt_tokens_details || {};
  const cd = u.completion_tokens_details || {};
  return {
    prompt: u.prompt_tokens ?? null,
    completion: u.completion_tokens ?? null,
    total: u.total_tokens ?? null,
    cached: pd.cached_tokens ?? null,
    reasoning: cd.reasoning_tokens ?? null
  };
}

/** Theo dõi luồng trả về để ghi log: gom nội dung, finish_reason, usage, không đổi dữ liệu gửi cho trình duyệt. */
function createCollector(isSse) {
  const r = { content: '', finishReason: null, usage: null, model: null, responseId: null, error: null, raw: '', rawCut: false, firstAt: null };
  function onData(data) {
    if (data.model) r.model = data.model;
    if (data.id) r.responseId = data.id;
    if (data.usage) r.usage = data.usage;
    if (data.error) r.error = data.error;
    for (const c of data.choices || []) {
      const piece = (c.delta || c.message || {}).content;
      if (piece) { if (r.firstAt === null) r.firstAt = Date.now(); r.content += piece; }
      if (c.finish_reason) r.finishReason = c.finish_reason;
    }
  }
  const sse = createSseReader((d) => { try { onData(d); } catch { /* bỏ qua mẩu lạ */ } });
  const decoder = new TextDecoder();
  return {
    result: r,
    push(buf) {
      const text = decoder.decode(buf, { stream: true });
      if (isSse) { try { sse.push(text); } catch { /* dòng không phải JSON */ } return; }
      if (r.raw.length < MAX_LOG_BODY) r.raw += text; else r.rawCut = true;
    },
    end() {
      if (isSse) { try { sse.end(); } catch { /* bỏ qua */ } return; }
      try { onData(JSON.parse(r.raw)); } catch { /* không phải JSON */ }
    }
  };
}

function fail(res, status, message) {
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: { message, source: 'service' } }));
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function forward(req, res, config, log) {
  if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return fail(res, 415, 'Cần Content-Type application/json');
  const limit = config.maxBody || MAX_BODY_MB * 1024 * 1024;
  const raw = await readBody(req, limit);
  if (raw === null) {
    res.setHeader('Connection', 'close');
    log.print('✕ từ chối yêu cầu lớn hơn ' + size(limit) + ' (MAX_BODY_MB trong config.env)');
    return fail(res, 413, 'Yêu cầu lớn hơn ' + size(limit) + '. Tăng MAX_BODY_MB trong config.env của service rồi chạy lại nếu cần');
  }
  const bytes = Buffer.byteLength(raw);
  let messages;
  try { messages = JSON.parse(raw).messages; } catch { /* báo lỗi bên dưới */ }
  if (!Array.isArray(messages) || !messages.length) return fail(res, 400, 'Thiếu messages');

  const id = log.nextId();
  const started = Date.now();
  const chars = messages.reduce((n, m) => n + charsOf(m && m.content), 0);
  const lastUser = [...messages].reverse().find((m) => m && m.role === 'user');
  const { files, logged } = inspectFiles(messages, log.files);
  const fileBytes = files.reduce((n, f) => n + f.bytes, 0);
  let target = null;
  try { const u = new URL(resolveUrl(config.endpoint)); target = u.host + u.pathname; } catch { /* chưa cấu hình */ }
  log.write({
    time: new Date(started).toISOString(), id, type: 'request', origin: req.headers.origin || null,
    target, model: config.model || null, messageCount: messages.length,
    bytes, size: size(bytes), chars,
    fileCount: files.length, fileBytes, files,
    roles: messages.map((m) => m && m.role),
    ...(log.content ? { messages: logged } : {})
  });
  log.print('→ #' + id + ' gửi ' + messages.length + ' messages, ' + size(bytes)
    + (files.length ? ' (' + files.length + ' file: ' + files.map((f) => f.size).join(', ') + ')' : '')
    + (lastUser ? ' · "' + preview(textOf(lastUser.content), 80) + '"' : ''));

  const done = (fields) => {
    const entry = { time: new Date().toISOString(), id, type: 'response', durationMs: Date.now() - started, ...fields };
    log.write(entry);
    const u = entry.usage;
    const tokens = u ? 'token: gửi ' + fmt(u.prompt ?? '?') + ' · nhận ' + fmt(u.completion ?? '?') + ' · tổng ' + fmt(u.total ?? '?')
      + (u.cached ? ' (cache ' + fmt(u.cached) + ')' : '') + (u.reasoning ? ' (suy luận ' + fmt(u.reasoning) + ')' : '')
      : entry.estimatedTokens ? 'token ước tính: gửi ~' + fmt(entry.estimatedTokens.prompt) + ' · nhận ~' + fmt(entry.estimatedTokens.completion) : '';
    log.print('← #' + id + ' ' + (entry.status || '-') + ' ' + (entry.durationMs / 1000).toFixed(1) + 's'
      + (entry.size ? ' · ' + entry.size : '')
      + (entry.aborted ? ' · trình duyệt đã dừng' : '') + (entry.finishReason ? ' · ' + entry.finishReason : '')
      + (tokens ? ' · ' + tokens : '')
      + (entry.error ? ' · lỗi: ' + preview(entry.error, 160) : entry.content ? ' · "' + preview(entry.content, 80) + '"' : ''));
  };

  if (!config.endpoint || !config.apiKey || !config.model) {
    const message = 'Service chưa cấu hình: điền AZURE_ENDPOINT, AZURE_API_KEY, AZURE_MODEL trong ' + (config.file || '.env') + ' rồi chạy lại service';
    done({ status: 503, error: message });
    return fail(res, 503, message);
  }

  const abort = new AbortController();
  res.on('close', () => abort.abort()); // người dùng bấm Dừng thì ngắt luôn phía Azure
  const send = (withUsage) => fetch(resolveUrl(config.endpoint), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'api-key': config.apiKey },
    // include_usage: Azure gửi thêm một mẩu cuối có số token (choices rỗng, trang bỏ qua).
    body: JSON.stringify({ model: config.model, messages, stream: true, ...(withUsage ? { stream_options: { include_usage: true } } : {}) }),
    redirect: 'error', // không để key đi theo redirect sang nơi khác
    signal: abort.signal
  });
  let upstream;
  let usageAsked = true;
  try {
    upstream = await send(true);
    if (upstream.status === 400) {
      // Bản API cũ không nhận stream_options: gửi lại không có nó, token khi đó chỉ ước tính.
      const text = await upstream.clone().text();
      if (/stream_options|include_usage/i.test(text)) { usageAsked = false; upstream = await send(false); }
    }
  } catch (e) {
    if (abort.signal.aborted) { done({ status: null, aborted: true }); return; }
    const message = 'Service không kết nối được tới Azure: ' + ((e.cause && (e.cause.code || e.cause.message)) || e.message);
    done({ status: 502, error: message });
    return fail(res, 502, message);
  }

  const type = upstream.headers.get('content-type') || 'text/plain';
  const collector = createCollector(/event-stream/.test(type));
  res.writeHead(upstream.status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  let aborted = false;
  let received = 0;
  if (upstream.body) {
    const tap = new Transform({ transform(chunk, enc, cb) { received += chunk.length; collector.push(chunk); cb(null, chunk); } });
    try { await pipeline(Readable.fromWeb(upstream.body), tap, res); } catch { aborted = abort.signal.aborted; res.destroy(); }
  } else res.end();
  collector.end();

  const r = collector.result;
  const ok = upstream.status >= 200 && upstream.status < 300;
  const usage = readUsage(r.usage);
  const fields = {
    status: upstream.status,
    upstreamRequestId: upstream.headers.get('apim-request-id') || upstream.headers.get('x-request-id') || null,
    responseId: r.responseId, model: r.model,
    firstTokenMs: r.firstAt === null ? null : r.firstAt - started,
    finishReason: r.finishReason, usage, bytes: received, size: size(received), chars: r.content.length
  };
  if (aborted) fields.aborted = true;
  if (!usage && (ok || aborted)) {
    // Không có số thật (stream bị ngắt, hoặc API không trả usage): ước tính ~4 ký tự / token.
    fields.estimatedTokens = { prompt: Math.ceil(chars / 4), completion: Math.ceil(r.content.length / 4), note: aborted ? 'Dừng giữa chừng, Azure chưa gửi số token' : usageAsked ? 'Azure không trả usage' : 'API không nhận stream_options' };
  }
  if (log.content) fields.content = r.content;
  if (r.error) fields.error = r.error.message || r.error.code || JSON.stringify(r.error);
  else if (!ok) fields.error = r.raw.slice(0, 2000) || 'HTTP ' + upstream.status;
  if (!ok && log.content && r.raw) fields.body = r.raw + (r.rawCut ? '…[đã cắt]' : '');
  done(fields);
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

/** config: { endpoint, apiKey, model, allowedOrigins: string[], maxBody?: byte }; log: createLogger(...) hoặc bỏ trống để không ghi log */
function createService(config, log) {
  const logger = log || NO_LOG;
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
    forward(req, res, config, logger).catch(() => fail(res, 500, 'Lỗi trong service'));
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
  const logOn = !/^(off|false|0|no)$/i.test((env.LOG || '').trim());
  const logDir = logOn ? path.resolve(ROOT, (env.LOG_DIR || '').trim() || 'logs') : null;
  const logContent = !/^(off|false|0|no)$/i.test((env.LOG_CONTENT || '').trim());
  const logFiles = /^(on|true|1|yes)$/i.test((env.LOG_FILES || '').trim());
  const maxMb = Number((env.MAX_BODY_MB || '').trim()) || MAX_BODY_MB;
  config.maxBody = Math.round(maxMb * 1024 * 1024);
  const server = createService(config, createLogger({ dir: logDir, content: logContent, files: logFiles, print: logOn ? console.log : null }));
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? 'Cổng ' + port + ' đang được dùng. Đổi PORT trong cấu hình, rồi sửa địa chỉ service trong tab Cấu hình.' : e.message);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log('PowerTools: http://localhost:' + port);
    console.log('Azure:      ' + target);
    console.log('Log:        ' + (logDir ? path.join(logDir, 'YYYY-MM-DD.jsonl') + (logContent ? '' : ' (không ghi nội dung)') : 'tắt (LOG=off)'));
    console.log('Giới hạn:   mỗi yêu cầu tối đa ' + size(config.maxBody) + ' (MAX_BODY_MB)');
  });
}

module.exports = { createService, createLogger, inspectFiles };
if (require.main === module) main();
