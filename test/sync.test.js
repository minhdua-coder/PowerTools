'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Sync = require('../js/core/json-sync');
const { toYaml } = require('../js/core/json-yaml');

const SRC = '{"a":{"b":[1,2,{"c":3}],"d":"x"},"e":[],"f":[{"g":1,"h":"l1\\nl2\\nl3"}],"r":"{\\u0022s\\u0022: [1,2]}"}';
const OPTS = { expandStrings: true, repairTruncated: true };
const slice = (text, loc, path) => { const x = loc.byPath.get(JSON.stringify(path)); return x && text.slice(x.start, x.end); };

test('YAML: mỗi đường dẫn có dòng đầu và dòng cuối', () => {
  const r = toYaml(SRC, OPTS);
  const lines = r.yaml.split('\n');
  const at = (p) => { const x = r.paths.get(JSON.stringify(p)); return [x.start, x.end]; };
  assert.deepEqual(at(['a']), [0, 5]);
  assert.deepEqual(at(['a', 'b']), [1, 4]);
  assert.equal(lines[at(['a', 'b', 2, 'c'])[0]].trim(), '- c: 3');
  assert.deepEqual(at(['f', 0, 'h']), [9, 12]); // khối | nhiều dòng
  assert.deepEqual(at(['e']), [6, 6]);
  assert.deepEqual(at(['r', 's', 1]), [16, 16]); // JSON lồng trong chuỗi đã mở
  const idx = Sync.lineIndex(r.paths, lines.length);
  assert.deepEqual(idx[4], ['a', 'b', 2, 'c']);
  assert.deepEqual(idx[11], ['f', 0, 'h']);
});

test('YAML: key dài dạng "? key" và gốc là mảng', () => {
  const long = 'k'.repeat(1100);
  const r = toYaml(JSON.stringify([{ [long]: { x: 1 } }, 5]));
  const lines = r.yaml.split('\n');
  const x = r.paths.get(JSON.stringify([0, long, 'x']));
  assert.equal(lines[x.start].trim(), 'x: 1');
  assert.equal(lines[r.paths.get('[1]').start], '- 5');
});

test('JSON: vị trí theo đường dẫn, thành viên tính từ key', () => {
  const loc = Sync.locate(SRC, OPTS);
  assert.equal(slice(SRC, loc, ['a', 'b']), '"b":[1,2,{"c":3}]');
  assert.equal(slice(SRC, loc, ['a', 'b', 2]), '{"c":3}');
  assert.equal(slice(SRC, loc, ['r', 's', 1]), '2');
  assert.equal(slice(SRC, loc, ['r', 's']), '\\u0022s\\u0022: [1,2]');
  assert.deepEqual(Sync.pathAt(loc, SRC.indexOf('"c"') + 1), ['a', 'b', 2, 'c']);
  assert.deepEqual(Sync.pathAt(loc, SRC.indexOf('"d"')), ['a', 'd']);
});

test('JSON: không mở chuỗi lồng khi tắt tuỳ chọn', () => {
  const loc = Sync.locate(SRC, { expandStrings: false });
  assert.equal(loc.byPath.has('["r","s"]'), false);
  assert.deepEqual(Sync.find(loc.byPath, ['r', 's', 1]).path, ['r']);
});

test('JSON bị escape thành chuỗi: vị trí tính trên văn bản đã dán', () => {
  const quoted = JSON.stringify(SRC);
  const loc = Sync.locate(quoted, OPTS);
  assert.equal(slice(quoted, loc, ['a', 'b']), '\\"b\\":[1,2,{\\"c\\":3}]');
  assert.equal(slice(quoted, loc, ['r', 's', 1]), '2');
  const bare = quoted.slice(1, -1);
  assert.equal(slice(bare, Sync.locate(bare, OPTS), ['f', 0, 'g']), '\\"g\\":1');
  const u = '{\\u0022name\\u0022: \\u0022A\\u0022, \\u0022n\\u0022: [1]}';
  assert.equal(slice(u, Sync.locate(u, OPTS), ['n', 0]), '1');
  const twice = JSON.stringify(quoted);
  assert.equal(slice(twice, Sync.locate(twice, OPTS), ['a', 'd']), '\\\\\\"d\\\\\\":\\\\\\"x\\\\\\"');
});

test('JSON bị cắt cụt: phần còn lại vẫn có vị trí', () => {
  const cut = SRC.slice(0, 40);
  const loc = Sync.locate(cut, OPTS);
  assert.equal(slice(cut, loc, ['a', 'd']), '"d":"x"');
  assert.equal(Sync.locate(cut, { repairTruncated: false }), null);
});

test('đầu vào hỏng thì trả về null', () => {
  assert.equal(Sync.locate('{"a": 1,, }', OPTS), null);
  assert.equal(Sync.locate('', OPTS), null);
});

test('mọi đường dẫn bên YAML đều tìm được bên JSON (mẫu của tab YAML)', () => {
  const sample = '{\n  "applicant": {\n    "name": "Nguy\\u1EC5n",\n    "tags": ["vip", "yes"]\n  },\n  "documents": [\n    { "type": "CCCD", "pages": [1, 2] }\n  ],\n' +
    '  "result": "{\\u0022status\\u0022: \\u0022Needs Review\\u0022, \\u0022score\\u0022: 0.82}",\n  "reviewer": null\n}';
  const r = toYaml(sample, OPTS);
  const loc = Sync.locate(sample, OPTS);
  for (const [k] of r.paths) assert.ok(loc.byPath.has(k), k);
  assert.equal(slice(sample, loc, ['result', 'score']), '\\u0022score\\u0022: 0.82');
});

test('formatPath: ba kiểu đường dẫn để copy', () => {
  const p = ['documents', 0, 'type'];
  assert.equal(Sync.formatPath(p), 'documents[0].type');
  assert.equal(Sync.formatPath(p, 'jsonpath'), '$.documents[0].type');
  assert.equal(Sync.formatPath(p, 'pointer'), '/documents/0/type');
  const odd = [0, 'a b', "it's", 'x/y~z'];
  assert.equal(Sync.formatPath(odd), '[0]["a b"]["it\'s"]["x/y~z"]');
  assert.equal(Sync.formatPath(odd, 'jsonpath'), "$[0]['a b']['it\\'s']['x/y~z']");
  assert.equal(Sync.formatPath(odd, 'pointer'), '/0/a b/it\'s/x~1y~0z');
  assert.equal(Sync.formatPath(['$ref', '_k1']), '$ref._k1');
  assert.equal(Sync.formatPath(p, 'jq'), '.documents[0].type');
  assert.equal(Sync.formatPath(odd, 'jq'), '.[0]["a b"]["it\'s"]["x/y~z"]');
  assert.equal(Sync.formatPath(['a', 'b-c', 'd'], 'jq'), '.a["b-c"].d');
});
