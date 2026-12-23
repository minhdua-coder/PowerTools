'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fromString, toStringLiteral } = require('../js/core/from-string');

const obj = { a: 1, b: 'x "y"\n z', c: ['\\', "it's"] };
const json = JSON.stringify(obj);
const value = (text, o) => { const r = fromString(text, o); assert.ok(r.ok, r.error && r.error.message); return JSON.parse(r.json); };

test('gỡ được mọi dạng chuỗi thường gặp', () => {
  let s = json;
  for (let layers = 0; layers < 5; layers++) {
    const r = fromString(s);
    assert.equal(r.layers, layers);
    assert.deepEqual(JSON.parse(r.json), obj);
    if (layers) assert.deepEqual(value(s.slice(1, -1)), obj, 'thiếu nháy ngoài, lớp ' + layers);
    s = JSON.stringify(s);
  }
  assert.deepEqual(value("'" + json + "'"), obj);
  assert.deepEqual(value('{\n  \\"a\\": 1\n}'), { a: 1 });
  assert.deepEqual(value('{\\n  "a": 1\\n}'), { a: 1 });
  assert.deepEqual(value("'{\\n \"a\": \"it\\'s\"}'"), { a: "it's" });
});

test('chuỗi thường không bị gỡ, số lớn giữ nguyên văn', () => {
  assert.equal(fromString('"hello"').json, '"hello"');
  assert.match(fromString('"{\\"n\\":12345678901234567890}"').json, /12345678901234567890/);
});

test('expandStrings mở JSON lồng, bỏ qua chuỗi không phải JSON', () => {
  const src = JSON.stringify({ p: JSON.stringify({ q: JSON.stringify([1]) }), t: '[abc', n: '12' });
  assert.deepEqual(value(src, { expandStrings: true }), { p: { q: [1] }, t: '[abc', n: '12' });
  assert.equal(typeof value(src).p, 'string');
});

test('đầu vào sai trả về lỗi có vị trí', () => {
  assert.equal(fromString('{"a": }').ok, false);
  const r = fromString('"{\\"a\\": }"');
  assert.equal(r.ok, false);
  assert.equal(r.layers, 1);
  assert.equal(r.error.column, 7);
});

test('toStringLiteral đi và về không đổi', () => {
  const pretty = JSON.stringify(obj, null, 2);
  assert.equal(JSON.parse(toStringLiteral(pretty).text), pretty);
  assert.equal(JSON.parse(toStringLiteral(pretty, { minify: true }).text), json);
  assert.equal(toStringLiteral('{').ok, false);
});
