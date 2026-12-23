'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { formatText } = require('../js/core/json-format');
const { format, closeTruncated } = require('../js/core/json-parser');

const ALL = { expandStrings: true, decodeEscapes: true, repairTruncated: true };
const ok = (text, o) => { const r = formatText(text, o || ALL); assert.ok(r.ok, r.error && r.error.message); return r; };

// Escape giống log thật: nháy thành \u0022, xuống dòng thành \n, chữ ngoài ASCII thành \uXXXX (chữ hoa).
function escapeLikeLog(text) {
  return text.replace(/["\\\n]/g, (c) => (c === '"' ? '\\u0022' : c === '\n' ? '\\n' : '\\\\'))
    .replace(/[^\x00-\x7f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
}
const INNER = { overview: { status: 'Needs Review', summary: 'Đã kiểm tra hồ sơ của Nguyễn Văn A' }, issues: [{ type: 'Missing', message: 'Thiếu ảnh mặt sau' }] };

test('chữ mã \\uXXXX được hiện thành chữ có dấu', () => {
  const r = ok('{"city":"\\u0110\\u00e0 N\\u1eb5ng","k\\u00e9y":1}');
  assert.equal(r.json, '{\n  "city": "Đà Nẵng",\n  "kéy": 1\n}');
});

test('chế độ ASCII giữ dạng \\uXXXX, minify bỏ khoảng trắng', () => {
  const r = ok('{ "city": "Đà Nẵng" }', { ascii: true, minify: true });
  assert.equal(r.json, '{"city":"\\u0110\\u00e0 N\\u1eb5ng"}');
  assert.deepEqual(JSON.parse(r.json), { city: 'Đà Nẵng' });
});

test('thụt lề bằng tab hoặc 4 dấu cách', () => {
  assert.equal(ok('{"a":[1]}', { indent: '\t' }).json, '{\n\t"a": [\n\t\t1\n\t]\n}');
  assert.equal(ok('{"a":1}', { indent: 4 }).json, '{\n    "a": 1\n}');
});

test('JSON lồng trong chuỗi với \\u0022 và \\n được mở thành cây', () => {
  const text = '{"output":"' + escapeLikeLog(JSON.stringify(INNER, null, 2)) + '","model":"m","usage":{"inputTokens":12}}';
  const r = ok(text);
  assert.deepEqual(JSON.parse(r.json), { output: INNER, model: 'm', usage: { inputTokens: 12 } });
  assert.match(r.json, /"summary": "Đã kiểm tra hồ sơ của Nguyễn Văn A"/);
  assert.equal(r.expanded, 1);
  assert.deepEqual(r.repaired, []);
});

test('JSON lồng bị cắt cụt vẫn mở được và báo đường dẫn', () => {
  const full = escapeLikeLog(JSON.stringify(INNER, null, 2));
  const cut = full.slice(0, full.indexOf('Thi') + 3); // cắt giữa giá trị "message"
  const r = ok('{"output":"' + cut + '","model":"m"}');
  const v = JSON.parse(r.json);
  assert.equal(v.output.overview.status, 'Needs Review');
  assert.equal(v.output.issues[0].type, 'Missing');
  assert.equal(v.model, 'm');
  assert.deepEqual(r.repaired, ['$.output']);
});

test('chuỗi bị cắt giữa một mã \\uXXXX', () => {
  const full = escapeLikeLog(JSON.stringify(INNER, null, 2));
  const cut = full.slice(0, full.indexOf('Thi') + 6); // ...Thi\u1
  const r = ok('{"output":"' + cut + '","model":"m"}');
  assert.equal(r.cutEscapes, 1);
  assert.equal(JSON.parse(r.json).output.issues[0].message, 'Thi');
  assert.deepEqual(r.repaired, ['$.output']);
  assert.equal(formatText('{"output":"' + cut + '"}', { expandStrings: true }).ok, false);
});

test('tắt repairTruncated thì chuỗi bị cắt giữ nguyên là chuỗi', () => {
  const r = ok('{"a":"{\\"b\\": [1, 2"}', { expandStrings: true });
  assert.equal(JSON.parse(r.json).a, '{"b": [1, 2');
});

test('closeTruncated: các kiểu bị cắt thường gặp', () => {
  const v = (t) => JSON.parse(format(closeTruncated(t)));
  assert.deepEqual(v('{"a": [1, 2'), { a: [1, 2] });
  assert.deepEqual(v('{"a": "xin ch'), { a: 'xin ch' });
  assert.deepEqual(v('{"a": 1, "b'), { a: 1, b: null });
  assert.deepEqual(v('{"a": 1, "b":'), { a: 1, b: null });
  assert.deepEqual(v('{"a": 1,'), { a: 1 });
  assert.deepEqual(v('{"a": tr'), { a: null });
  assert.deepEqual(v('{"a": "x\\u00'), { a: 'x' });
  assert.deepEqual(v('{"a": "x\\'), { a: 'x' });
  assert.deepEqual(v('[{"a": {"b": [true'), [{ a: { b: [true] } }]);
  assert.equal(closeTruncated('{"a": 1}'), null);
});

test('cả khối JSON bị cắt cụt cũng xem được', () => {
  const r = ok('{"a": {"b": "Đà');
  assert.equal(r.truncated, true);
  assert.deepEqual(JSON.parse(r.json), { a: { b: 'Đà' } });
  assert.equal(formatText('{"a": {"b": "Đà', {}).ok, false);
});

test('\\u còn sót dạng chữ (escape hai lần) được giải mã', () => {
  const r = ok('{"name":"Nguy\\\\u1ec5n V\\\\u0103n A"}');
  assert.equal(r.json, '{\n  "name": "Nguyễn Văn A"\n}');
  assert.equal(r.decoded, 2);
  assert.equal(ok('{"name":"Nguy\\\\u1ec5n"}', {}).json, '{\n  "name": "Nguy\\\\u1ec5n"\n}');
});

test('cả JSON bị escape (\\u0022 ngoài chuỗi, nhiều lớp) và BOM', () => {
  assert.deepEqual(JSON.parse(ok('{\\u0022a\\u0022: \\u0022\\u00e0\\u0022}').json), { a: 'à' });
  const twice = JSON.stringify(JSON.stringify(JSON.stringify({ a: "Đà" })));
  const r = ok(twice);
  assert.equal(r.layers, 2);
  assert.deepEqual(JSON.parse(r.json), { a: 'Đà' });
  const bom = ok('\uFEFF{"a":1}');
  assert.equal(bom.bom, true);
});

test('JSON sai báo lỗi có dòng và cột', () => {
  const r = formatText('{\n  "a": 1,\n  "b": }', ALL);
  assert.equal(r.ok, false);
  assert.equal(r.error.line, 3);
  assert.equal(r.error.column, 8);
});
