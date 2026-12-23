'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveUrl, buildReview, createSseReader, chat } = require('../js/core/foundry');
const { diff } = require('../js/core/diff');

test('resolveUrl nhận các dạng endpoint của Azure', () => {
  const v1 = 'https://r.openai.azure.com/openai/v1/chat/completions';
  for (const s of ['', '/', '/openai', '/openai/v1', '/openai/v1/', '/openai/v1/responses', '/openai/v1/chat/completions']) {
    assert.equal(resolveUrl('https://r.openai.azure.com' + s), v1, s);
  }
  assert.equal(resolveUrl('https://r.services.ai.azure.com/api/projects/p1'), 'https://r.services.ai.azure.com/openai/v1/chat/completions');
  const full = 'https://r.openai.azure.com/openai/deployments/d/chat/completions?api-version=2024-10-21';
  assert.equal(resolveUrl(full), full);
  assert.throws(() => resolveUrl('http://r.openai.azure.com'), /https/);
  assert.throws(() => resolveUrl('abc'), /URL/);
});

test('buildReview chỉ gửi phần thay đổi và báo số mục bị bỏ', () => {
  const r = buildReview(diff({ same: 'KEEP', a: 1 }, { same: 'KEEP', a: 2 }), { context: 'ctx' });
  assert.match(r.messages[1].content, /"path":"a","old":1,"new":2/);
  assert.match(r.messages[1].content, /ctx/);
  assert.doesNotMatch(r.messages[1].content, /KEEP/);
  const big = buildReview(diff([], Array.from({ length: 500 }, () => 'x'.repeat(5000))));
  assert.ok(big.omitted > 0 && big.sent + big.omitted === 500);
  assert.ok(big.messages[1].content.length < 65000);
});

test('SSE bị cắt giữa chừng vẫn ghép đúng', () => {
  const src = 'data: {"n":1}\r\n\r\ndata: {"n":2}\n\ndata: [DONE]\n\n';
  for (let size = 1; size < 20; size++) {
    const got = [];
    const r = createSseReader((d) => got.push(d.n));
    for (let i = 0; i < src.length; i += size) r.push(src.slice(i, i + size));
    r.end();
    assert.deepEqual(got, [1, 2]);
  }
});

test('chat gửi đúng header/body và diễn giải lỗi HTTP', async (t) => {
  let sent;
  const config = { endpoint: 'https://r.openai.azure.com', apiKey: 'k', model: 'm' };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent = init;
    return new Response('data: {"choices":[]}\n\ndata: {"choices":[{"delta":{"content":"Chào"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n', { headers: { 'content-type': 'text/event-stream' } });
  });
  assert.deepEqual(await chat(config, []), { text: 'Chào', finishReason: 'stop' });
  assert.equal(sent.headers['api-key'], 'k');
  assert.deepEqual(JSON.parse(sent.body), { model: 'm', messages: [], stream: true });

  globalThis.fetch.mock.mockImplementation(async () => new Response('{"error":{"message":"nope"}}', { status: 404 }));
  await assert.rejects(chat(config, []), /404.*deployment.*nope/);
});
