'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { toYaml } = require('../js/core/json-yaml');

const ALL = { expandStrings: true, decodeEscapes: true, repairTruncated: true };
const yaml = (text, o) => { const r = toYaml(text, o || ALL); assert.ok(r.ok, r.error && r.error.message); return r.yaml; };

test('object lồng, mảng object dạng gọn, giữ thứ tự key', () => {
  assert.equal(yaml('{"b":1,"a":{"x":[1,{"k":"v","m":null}]},"e":[],"o":{}}'),
    'b: 1\na:\n  x:\n    - 1\n    - k: v\n      m: null\ne: []\no: {}\n');
});

test('mảng trong mảng và gốc là mảng', () => {
  assert.equal(yaml('[[1,2],[[]],true]'), '- - 1\n  - 2\n- - []\n- true\n');
  assert.equal(yaml('[]'), '[]\n');
});

test('chữ \\uXXXX hiện thành chữ có dấu, JSON lồng trong chuỗi được mở ra', () => {
  assert.equal(yaml('{"r":"{\\u0022t\\u00ean\\u0022: \\u0022\\u0110\\u00e0 N\\u1eb5ng\\u0022}"}'), 'r:\n  tên: Đà Nẵng\n');
  assert.equal(yaml('{"r":"{\\"a\\":1}"}', {}), 'r: "{\\"a\\":1}"\n');
});

test('chuỗi nhiều dòng ghi dạng khối, đúng kiểu giữ xuống dòng cuối', () => {
  assert.equal(yaml('{"a":"x\\ny\\n","b":"x\\n  y","c":"x\\n\\n"}'), 'a: |\n  x\n  y\nb: |-\n  x\n    y\nc: |+\n  x\n\n');
  assert.equal(yaml('{"l":["p\\nq"]}'), 'l:\n  - |-\n    p\n    q\n');
  // Dòng đầu bắt đầu bằng khoảng trắng hoặc có \r: dùng nháy kép.
  assert.equal(yaml('{"a":" x\\ny","b":"x\\r\\ny"}'), 'a: " x\\ny"\nb: "x\\r\\ny"\n');
});

test('đặt nháy cho chuỗi dễ bị đọc nhầm thành số, boolean, null hoặc cú pháp YAML', () => {
  const out = yaml('{"a":"yes","b":"123","c":"2026-12-24","d":"","e":"a: b","f":"- x","g":"# c","h":"null","i":"ok text","1":2,"k: v":3}');
  assert.equal(out, 'a: "yes"\nb: "123"\nc: "2026-12-24"\nd: ""\ne: "a: b"\nf: "- x"\ng: "# c"\nh: "null"\ni: ok text\n"1": 2\n"k: v": 3\n');
});

test('số giữ nguyên văn, số mũ thêm dấu chấm và dấu', () => {
  assert.equal(yaml('{"big":12345678901234567890,"f":1.50,"e":1e5,"g":-2.5E-3}'), 'big: 12345678901234567890\nf: 1.50\ne: 1.0e+5\ng: -2.5e-3\n');
});

test('Sort Keys và lỗi JSON', () => {
  assert.equal(yaml('{"b":1,"a":2}', { sortKeys: true }), 'a: 2\nb: 1\n');
  const r = toYaml('{"a":', {});
  assert.equal(r.ok, false);
});

test('JSON bị cắt cụt vẫn ra YAML kèm cờ truncated', () => {
  const r = toYaml('{"a":[1,2', ALL);
  assert.ok(r.ok);
  assert.equal(r.truncated, true);
  assert.equal(r.yaml, 'a:\n  - 1\n  - 2\n');
});
