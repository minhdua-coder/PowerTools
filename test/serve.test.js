'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createService, createLogger, inspectFiles } = require('../serve');
const { chat } = require('../js/core/foundry');

const listen = (server) => new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server.address().port)));
const PAGE = 'https://page.example';

function call(port, { method = 'POST', path = '/api/chat', headers = {}, body } = {}) {
  return new Promise((ok, no) => {
    const req = http.request({ port, host: '127.0.0.1', method, path, headers }, async (res) => {
      let text = '';
      for await (const c of res) text += c;
      ok({ status: res.statusCode, headers: res.headers, text });
    });
    req.on('error', no);
    req.end(body);
  });
}

test('service local', async (t) => {
  const seen = [];
  let onClose;
  let reply = (res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'); };
  const azure = http.createServer(async (req, res) => {
    let b = '';
    for await (const c of req) b += c;
    seen.push({ url: req.url, key: req.headers['api-key'], body: JSON.parse(b) });
    res.on('close', () => onClose && onClose());
    reply(res);
  });
  const config = { endpoint: 'http://127.0.0.1:' + await listen(azure), apiKey: 'SECRET', model: 'dep', allowedOrigins: [PAGE], maxBody: 1024 * 1024 };
  const service = createService(config);
  const port = await listen(service);
  t.after(() => { for (const s of [azure, service]) { s.closeAllConnections(); s.close(); } });
  const json = { 'content-type': 'application/json', origin: PAGE };
  const body = JSON.stringify({ messages: [{ role: 'user', content: 'x' }], model: 'evil', endpoint: 'https://evil' });

  await t.test('forward với key và model của service, bỏ qua giá trị từ trình duyệt', async () => {
    const r = await call(port, { headers: json, body });
    assert.equal(r.status, 200);
    assert.match(r.text, /"hi"/);
    assert.equal(r.headers['access-control-allow-origin'], PAGE);
    assert.deepEqual(seen.pop(), { url: '/openai/v1/chat/completions', key: 'SECRET', body: { model: 'dep', messages: [{ role: 'user', content: 'x' }], stream: true, stream_options: { include_usage: true } } });
  });

  await t.test('chặn origin lạ, thiếu origin, host lạ, sai content-type', async () => {
    const before = seen.length;
    assert.equal((await call(port, { headers: { ...json, origin: 'https://evil.example' }, body })).status, 403);
    assert.equal((await call(port, { headers: { 'content-type': 'application/json' }, body })).status, 403);
    assert.equal((await call(port, { headers: { ...json, host: 'evil.example' }, body })).status, 403);
    assert.equal((await call(port, { headers: { ...json, 'content-type': 'text/plain' }, body })).status, 415);
    assert.equal((await call(port, { headers: json, body: 'x' })).status, 400);
    assert.equal((await call(port, { headers: json, body: 'x'.repeat(1100000) })).status, 413);
    assert.equal(seen.length, before);
  });

  await t.test('preflight chỉ cho trang trong danh sách', async () => {
    const r = await call(port, { method: 'OPTIONS', headers: { origin: PAGE, 'access-control-request-private-network': 'true' } });
    assert.equal(r.status, 204);
    assert.equal(r.headers['access-control-allow-private-network'], 'true');
    assert.equal((await call(port, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } })).headers['access-control-allow-origin'], undefined);
  });

  await t.test('không phục vụ .env hay file ngoài trang', async () => {
    for (const path of ['/.env', '/.env.example', '/js/../.env', '/js/%2e%2e/.env', '/serve.js', '/package.json', '/.git/config']) {
      assert.equal((await call(port, { method: 'GET', path })).status, 404, path);
    }
    assert.equal((await call(port, { method: 'GET', path: '/' })).status, 200);
  });

  await t.test('chuyển tiếp lỗi của Azure, ngắt Azure khi trình duyệt dừng', async () => {
    reply = (res) => res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":{"message":"bad"}}');
    const r = await call(port, { headers: json, body });
    assert.equal(r.status, 401);
    assert.match(r.text, /bad/);

    const closed = new Promise((ok) => { onClose = ok; });
    reply = (res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('data: {}\n\n'); };
    const req = http.request({ port, host: '127.0.0.1', method: 'POST', path: '/api/chat', headers: json }, () => req.destroy());
    req.on('error', () => {});
    req.end(body);
    await closed;
  });

  await t.test('chưa cấu hình thì báo rõ qua chat()', async (t2) => {
    config.apiKey = '';
    const real = globalThis.fetch;
    t2.mock.method(globalThis, 'fetch', (url, init) => real(url, { ...init, headers: { ...init.headers, origin: PAGE } }));
    await assert.rejects(chat({ mode: 'service', serviceUrl: 'http://127.0.0.1:' + port }, [{ role: 'user', content: 'x' }]), /^Error: Service chưa cấu hình/);
  });
});

test('service ghi log gửi và nhận', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-log-'));
  const printed = [];
  let reply;
  const seen = [];
  const azure = http.createServer(async (req, res) => {
    let b = '';
    for await (const c of req) b += c;
    seen.push(JSON.parse(b));
    reply(res, JSON.parse(b));
  });
  const config = { endpoint: 'http://127.0.0.1:' + await listen(azure), apiKey: 'SECRET-KEY-123', model: 'dep', allowedOrigins: [PAGE] };
  const service = createService(config, createLogger({ dir, print: (s) => printed.push(s) }));
  const port = await listen(service);
  t.after(() => { for (const s of [azure, service]) { s.closeAllConnections(); s.close(); } fs.rmSync(dir, { recursive: true, force: true }); });
  const json = { 'content-type': 'application/json', origin: PAGE };
  const read = async (n) => {
    for (let i = 0; i < 50; i++) {
      const files = fs.readdirSync(dir);
      const lines = files.length ? fs.readFileSync(path.join(dir, files[0]), 'utf8').trim().split('\n').filter(Boolean) : [];
      if (lines.length >= n) return { files, entries: lines.map((l) => JSON.parse(l)), text: lines.join('\n') };
      await new Promise((ok) => setTimeout(ok, 20));
    }
    throw new Error('không thấy log');
  };

  await t.test('ghi nội dung gửi, nội dung nhận và token thật từ usage', async () => {
    reply = (res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'apim-request-id': 'req-1' });
      res.write('data: {"id":"c1","model":"gpt-x","choices":[{"delta":{"content":"Xin "}}]}\n\n');
      res.write('data: {"id":"c1","choices":[{"delta":{"content":"chào"},"finish_reason":"stop"}]}\n\n');
      res.write('data: {"id":"c1","choices":[],"usage":{"prompt_tokens":12,"completion_tokens":3,"total_tokens":15,"prompt_tokens_details":{"cached_tokens":4},"completion_tokens_details":{"reasoning_tokens":0}}}\n\n');
      res.end('data: [DONE]\n\n');
    };
    const msgs = [{ role: 'system', content: 'Bạn là trợ lý' }, { role: 'user', content: 'Chào bạn' }];
    const r = await call(port, { headers: json, body: JSON.stringify({ messages: msgs }) });
    assert.equal(r.status, 200);
    assert.match(r.text, /"usage"/); // trang vẫn nhận nguyên luồng
    const { files, entries, text } = await read(2);
    assert.match(files[0], /^\d{4}-\d{2}-\d{2}\.jsonl$/);
    const [sent, got] = entries;
    assert.equal(sent.type, 'request');
    assert.equal(got.type, 'response');
    assert.equal(sent.id, got.id);
    assert.deepEqual(sent.messages, msgs);
    assert.equal(sent.messageCount, 2);
    assert.equal(sent.chars, 'Bạn là trợ lý'.length + 'Chào bạn'.length);
    assert.equal(sent.bytes, Buffer.byteLength(JSON.stringify({ messages: msgs })));
    assert.match(sent.size, / B$/);
    assert.equal(sent.fileCount, 0);
    assert.equal(sent.origin, PAGE);
    assert.equal(sent.model, 'dep');
    assert.equal(got.status, 200);
    assert.equal(got.content, 'Xin chào');
    assert.equal(got.bytes, Buffer.byteLength(r.text));
    assert.equal(got.size, got.bytes + ' B');
    assert.equal(got.finishReason, 'stop');
    assert.deepEqual(got.usage, { prompt: 12, completion: 3, total: 15, cached: 4, reasoning: 0 });
    assert.equal(got.upstreamRequestId, 'req-1');
    assert.equal(got.model, 'gpt-x');
    assert.equal(typeof got.durationMs, 'number');
    assert.equal(got.estimatedTokens, undefined);
    assert.doesNotMatch(text, /SECRET-KEY-123/);
    assert.ok(printed.some((l) => /→ #0001 gửi 2 messages/.test(l)));
    assert.ok(printed.some((l) => /← #0001 200 .*token: gửi 12 · nhận 3 · tổng 15 \(cache 4\)/.test(l)));
    assert.ok(printed.every((l) => !l.includes('SECRET-KEY-123')));
  });

  await t.test('ghi lỗi của Azure', async () => {
    reply = (res) => res.writeHead(429, { 'content-type': 'application/json' }).end('{"error":{"message":"Rate limit"}}');
    const r = await call(port, { headers: json, body: JSON.stringify({ messages: [{ role: 'user', content: 'x' }] }) });
    assert.equal(r.status, 429);
    const got = (await read(4)).entries[3];
    assert.equal(got.status, 429);
    assert.equal(got.error, 'Rate limit');
    assert.match(got.body, /Rate limit/);
  });

  await t.test('API không nhận stream_options thì gửi lại không có nó và ước tính token', async () => {
    seen.length = 0;
    reply = (res, body) => {
      if (body.stream_options) { res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":{"message":"Unrecognized request argument supplied: stream_options"}}'); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: {"choices":[{"delta":{"content":"abcdefgh"},"finish_reason":"stop"}]}\n\n');
    };
    const r = await call(port, { headers: json, body: JSON.stringify({ messages: [{ role: 'user', content: 'x'.repeat(40) }] }) });
    assert.equal(r.status, 200);
    assert.equal(seen.length, 2);
    assert.equal(seen[1].stream_options, undefined);
    const got = (await read(6)).entries[5];
    assert.equal(got.usage, null);
    assert.equal(got.estimatedTokens.prompt, 10);
    assert.equal(got.estimatedTokens.completion, 2);
  });

  await t.test('LOG_CONTENT=off thì không ghi nội dung', async () => {
    const quiet = createService(config, createLogger({ dir, content: false, print: null }));
    const p2 = await listen(quiet);
    t.after(() => { quiet.closeAllConnections(); quiet.close(); });
    reply = (res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: {"choices":[{"delta":{"content":"bí mật"}}]}\n\n'); };
    await call(p2, { headers: json, body: JSON.stringify({ messages: [{ role: 'user', content: 'riêng tư' }] }) });
    const { entries } = await read(8);
    assert.equal(entries[6].messages, undefined);
    assert.equal(entries[7].content, undefined);
    assert.equal(entries[7].chars, 'bí mật'.length);
  });
});

test('file gửi kèm: đếm dung lượng, không ghi base64 vào log', async (t) => {
  const png = Buffer.alloc(3000, 7).toString('base64');
  const pdf = Buffer.alloc(150000, 1).toString('base64');
  const messages = [{ role: 'user', content: [
    { type: 'text', text: 'Xem giúp' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,' + png } },
    { type: 'image_url', image_url: { url: 'https://example.com/a.png' } },
    { type: 'file', file: { filename: 'hd.pdf', file_data: 'data:application/pdf;base64,' + pdf } },
    { type: 'input_audio', input_audio: { data: Buffer.alloc(2000, 3).toString('base64'), format: 'wav' } }
  ] }];
  const { files, logged } = inspectFiles(messages, false);
  assert.deepEqual(files.map((f) => [f.kind, f.mime, f.name, f.bytes]), [
    ['image', 'image/png', null, 3000], ['file', 'application/pdf', 'hd.pdf', 150000], ['audio', 'audio/wav', null, 2000]
  ]);
  assert.equal(files[1].size, '146.5 KB');
  const text = JSON.stringify(logged);
  assert.ok(!text.includes(png) && !text.includes(pdf));
  assert.match(text, /\[file application\/pdf hd\.pdf, 146\.5 KB — dữ liệu không ghi vào log\]/);
  assert.match(text, /https:\/\/example\.com\/a\.png/);
  assert.equal(JSON.stringify(messages).includes(pdf), true); // bản gửi Azure không bị đổi
  assert.equal(JSON.stringify(inspectFiles(messages, true).logged).includes(pdf), true);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-log-'));
  let got;
  const azure = http.createServer(async (req, res) => {
    let b = '';
    for await (const c of req) b += c;
    got = JSON.parse(b);
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n');
  });
  const printed = [];
  const service = createService({ endpoint: 'http://127.0.0.1:' + await listen(azure), apiKey: 'K', model: 'dep', allowedOrigins: [PAGE] },
    createLogger({ dir, print: (s) => printed.push(s) }));
  const port = await listen(service);
  t.after(() => { for (const s of [azure, service]) { s.closeAllConnections(); s.close(); } fs.rmSync(dir, { recursive: true, force: true }); });
  const body = JSON.stringify({ messages });
  const r = await call(port, { headers: { 'content-type': 'application/json', origin: PAGE }, body });
  assert.equal(r.status, 200);
  assert.deepEqual(got.messages, messages); // file tới Azure đầy đủ
  let entries = [];
  for (let i = 0; i < 50 && entries.length < 2; i++) {
    await new Promise((ok) => setTimeout(ok, 20));
    const f = fs.readdirSync(dir)[0];
    if (f) entries = fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  }
  assert.equal(entries[0].bytes, Buffer.byteLength(body));
  assert.equal(entries[0].fileCount, 3);
  assert.equal(entries[0].fileBytes, 155000);
  assert.ok(!fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8').includes(pdf));
  assert.ok(printed.some((l) => /→ #0001 gửi 1 messages, \d+\.\d KB \(3 file: 2\.9 KB, 146\.5 KB, 2\.0 KB\)/.test(l)));
});
