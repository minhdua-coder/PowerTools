'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createService } = require('../serve');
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
  const config = { endpoint: 'http://127.0.0.1:' + await listen(azure), apiKey: 'SECRET', model: 'dep', allowedOrigins: [PAGE] };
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
    assert.deepEqual(seen.pop(), { url: '/openai/v1/chat/completions', key: 'SECRET', body: { model: 'dep', messages: [{ role: 'user', content: 'x' }], stream: true } });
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
