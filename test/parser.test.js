'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, tryParse, format, JsonSyntaxError } = require('../js/core/json-parser');

test('parse: giá trị hợp lệ', () => {
  assert.equal(JSON.stringify(parse('{"a":[1,2,{"b":null}],"c":"x\\n\\u0041"}').a), '[1,2,{"b":null}]');
  assert.equal(parse('{"c":"x\\n\\u0041"}').c, 'x\nA');
  assert.equal(parse(' 12.5e2 '), 1250);
  assert.equal(parse('true'), true);
  assert.equal(parse('"hi"'), 'hi');
});

test('parse: key "__proto__" chỉ là key thường', () => {
  const v = parse('{"__proto__":{"polluted":true}}');
  assert.equal(Object.keys(v)[0], '__proto__');
  assert.equal({}.polluted, undefined);
});

test('parse: lỗi kèm số dòng và cột', () => {
  const r = tryParse('{"a": 1, "b": }');
  assert.equal(r.ok, false);
  assert.ok(r.error instanceof JsonSyntaxError);
  assert.equal(r.error.line, 1);
  assert.equal(r.error.column, 15);
  assert.match(r.error.message, /^Line 1: Unexpected token '}'/);

  const multi = tryParse('{\n  "a": 1,\n  "b": [1, 2,]\n}');
  assert.equal(multi.error.line, 3);
});

test('parse: các lỗi phổ biến đều bị từ chối', () => {
  const bad = ['', '{', '[1,]', '{"a":1,}', "{'a':1}", '{"a" 1}', '01', '1.', '-', 'tru', 'nul',
    '"abc', '"a\nb"', '"\\x"', '"\\u12G4"', '{"a":1} x', '[1 2]', '{1:2}'];
  for (const text of bad) {
    assert.equal(tryParse(text).ok, false, JSON.stringify(text));
  }
});

test('parse: lồng quá sâu thì báo lỗi chứ không tràn stack', () => {
  const deep = '['.repeat(5000) + ']'.repeat(5000);
  assert.equal(tryParse(deep).ok, false);
});

test('format: thụt lề 2 khoảng trắng, giữ thứ tự key', () => {
  assert.equal(format('{"b":2,"a":[1,2,3]}'), '{\n  "b": 2,\n  "a": [\n    1,\n    2,\n    3\n  ]\n}');
});

test('format: sortKeys sắp key theo chữ cái ở mọi cấp', () => {
  assert.equal(format('{"b":{"z":1,"y":2},"a":[{"d":1,"c":2}]}', { sortKeys: true }),
    '{\n  "a": [\n    {\n      "c": 2,\n      "d": 1\n    }\n  ],\n  "b": {\n    "y": 2,\n    "z": 1\n  }\n}');
});

test('format: giữ nguyên key dạng số và số nguyên lớn', () => {
  const out = format('{"b":1,"2":2,"1":12345678901234567890,"x":1.50}');
  assert.ok(out.indexOf('"b"') < out.indexOf('"2"'));
  assert.ok(out.indexOf('"2"') < out.indexOf('"1"'));
  assert.match(out, /12345678901234567890/);
  assert.match(out, /1\.50/);
});

test('format: mảng/object rỗng gọn gàng, chuỗi có ký tự đặc biệt', () => {
  assert.equal(format('{"a":[],"b":{},"c":"\\"q\\"\\t"}'), '{\n  "a": [],\n  "b": {},\n  "c": "\\"q\\"\\t"\n}');
});

test('format: ném JsonSyntaxError khi JSON sai', () => {
  assert.throws(() => format('{"a":'), JsonSyntaxError);
});
