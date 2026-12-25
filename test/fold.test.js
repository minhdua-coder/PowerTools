'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Fold = require('../js/core/fold');
const { toYaml } = require('../js/core/json-yaml');

const pick = (rs) => rs.map((r) => [r.start, r.end, r.depth, Fold.label(r)]);

test('JSON: object, mảng lồng, số phần tử và phần đóng', () => {
  const lines = JSON.stringify({ a: { b: [1, 2, { c: 3 }], d: 'x' }, e: [], f: [{ g: 1 }] }, null, 2).split('\n');
  const rs = Fold.ranges(lines, 'json');
  assert.deepEqual(pick(rs), [[0, 17, 0, '3 keys'], [1, 10, 1, '2 keys'], [2, 8, 2, '3 items'], [5, 7, 3, '1 key'], [12, 16, 1, '1 item'], [13, 15, 2, '1 key']]);
  assert.equal(rs[1].closer, '},');
  assert.equal(rs[0].closer, '}');
});

test('JSON: dấu ngoặc và dấu phẩy trong chuỗi không tính', () => {
  const lines = ['{', '  "a": "x, {y} [z]",', '  "b": "\\"}"', '}'];
  assert.deepEqual(pick(Fold.ranges(lines, 'json')), [[0, 3, 0, '2 keys']]);
});

test('JSON: một dòng, rỗng, hoặc lỗi thì không có khối gãy', () => {
  assert.deepEqual(Fold.ranges(['{"a":[1,2]}'], 'json'), []);
  assert.deepEqual(Fold.ranges(['{', '  "a": [', '    1'], 'json'), []);
  assert.deepEqual(pick(Fold.ranges(['[', ']'], 'json')), [[0, 1, 0, '0 items']]);
});

test('YAML: key, mảng, phần tử "- key:" và khối |', () => {
  const y = toYaml(JSON.stringify({ a: { b: [1, 2, { c: 3 }], d: 'x' }, e: [], f: [{ g: 1, h: 'l1\nl2\nl3' }] })).yaml;
  const rs = Fold.ranges(y.split('\n'), 'yaml');
  assert.deepEqual(pick(rs), [[0, 5, 1, '2 keys'], [1, 4, 2, '3 items'], [7, 12, 1, '1 item'], [8, 12, 2, '2 keys'], [9, 12, 3, '3 lines']]);
});

test('YAML: nội dung khối | không mở khối con, mảng cùng cột dưới key', () => {
  const lines = ['note: |', '  a:', '    - b', 'list:', '- 1', '- 2', 'z: 1'];
  assert.deepEqual(pick(Fold.ranges(lines, 'yaml')), [[0, 2, 1, '2 lines'], [3, 5, 1, '2 items']]);
});

test('id giữ ổn định khi giá trị đổi nhưng cấu trúc giữ nguyên', () => {
  const a = Fold.ranges(JSON.stringify({ x: { y: [1] } }, null, 2).split('\n'), 'json').map((r) => r.id);
  const b = Fold.ranges(JSON.stringify({ x: { y: [2, 3] } }, null, 2).split('\n'), 'json').map((r) => r.id);
  assert.deepEqual(a, b);
});
