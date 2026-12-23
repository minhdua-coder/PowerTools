'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse } = require('../js/core/json-parser');
const { diff, toJsonPatch, createIgnore, parsePattern, formatPath, toPointer } = require('../js/core/diff');

const A = parse('{"name":"John Doe","age":30,"email":"john@example.com","address":{"city":"New York","country":"USA"},"hobbies":["reading","gaming","cooking"]}');
const B = parse('{"name":"John Doe","email":"john.doe@example.com","age":31,"address":{"city":"Boston","country":"USA"},"hobbies":["reading","gaming","traveling"],"phone":"+1-234-567-8900"}');

const summary = (r) => r.changes.map((c) => `${c.type}:${c.pathString}`);

test('diff: cặp mẫu cho 4 modified + 1 added, bỏ qua thứ tự key', () => {
  const r = diff(A, B);
  assert.deepEqual(r.counts, { added: 1, removed: 0, modified: 4 });
  assert.deepEqual(summary(r).sort(), [
    'added:phone', 'modified:address.city', 'modified:age', 'modified:email', 'modified:hobbies[2]'
  ]);
  const age = r.changes.find((c) => c.pathString === 'age');
  assert.equal(age.oldValue, 30);
  assert.equal(age.newValue, 31);
});

test('diff: hai bên giống nhau (khác thứ tự key) → không có thay đổi', () => {
  assert.equal(diff(parse('{"a":1,"b":[1,{"c":2,"d":3}]}'), parse('{"b":[1,{"d":3,"c":2}],"a":1}')).changes.length, 0);
});

test('diff: swap đổi added thành removed', () => {
  const r = diff(B, A);
  assert.deepEqual(r.counts, { added: 0, removed: 1, modified: 4 });
});

test('diff: đổi kiểu dữ liệu là modified; số khác chuỗi, null khác object', () => {
  const r = diff(parse('{"active":true,"n":1,"x":null,"l":[]}'), parse('{"active":"yes","n":"1","x":{},"l":{}}'));
  assert.equal(r.counts.modified, 4);
});

test('diff: gốc là giá trị nguyên thuỷ', () => {
  const r = diff(1, 2);
  assert.equal(r.changes[0].pathString, '$');
  assert.deepEqual(toJsonPatch(r.changes), [{ op: 'replace', path: '', value: 2 }]);
});

test('diff: mảng object ghép theo id, id khác nhau là phần tử khác', () => {
  const a = parse('{"items":[{"id":1,"updatedAt":"2024-01-01"},{"id":2,"updatedAt":"2024-01-02"}],"active":true}');
  const b = parse('{"items":[{"id":1,"updatedAt":"2025-06-30"},{"id":3,"updatedAt":"2025-06-30"}],"active":"yes"}');
  const r = diff(a, b);
  assert.deepEqual(summary(r), [
    'modified:items[0].updatedAt', 'removed:items[1]', 'added:items[1]', 'modified:active'
  ]);
});

test('diff: mảng khác độ dài → added/removed ở cuối', () => {
  assert.deepEqual(summary(diff(parse('[1,2,3]'), parse('[1,2]'))), ['removed:[2]']);
  assert.deepEqual(summary(diff(parse('[1]'), parse('[1,2,3]'))), ['added:[1]', 'added:[2]']);
});

test('diff: key có ký tự đặc biệt hiển thị dạng ["..."]', () => {
  const r = diff(parse('{"a.b":1,"c d":{"e":1}}'), parse('{"a.b":2,"c d":{"e":2}}'));
  assert.deepEqual(r.changes.map((c) => c.pathString), ['["a.b"]', '["c d"].e']);
});

/* ------------------------------------------------ Căn mảng theo nội dung */

test('diff: chèn một giá trị vào giữa mảng chỉ báo một ADDED (không lệch phần sau)', () => {
  const required = ['id', 'name', 'type', 'status', 'score', 'applicationData', 'documents'];
  const a = { items: { required } };
  const b = { items: { required: required.slice(0, 5).concat('rationale', required.slice(5)) } };
  assert.deepEqual(summary(diff(a, b)), ['added:items.required[5]']);
  assert.deepEqual(summary(diff(b, a)), ['removed:items.required[5]']);
});

test('diff: mảng object chèn ở giữa được ghép theo id', () => {
  const a = parse('[{"id":1,"v":"a"},{"id":2,"v":"b"},{"id":3,"v":"c"}]');
  const b = parse('[{"id":1,"v":"a"},{"id":9,"v":"new"},{"id":2,"v":"B"},{"id":3,"v":"c"}]');
  const r = diff(a, b);
  assert.deepEqual(summary(r), ['added:[1]', 'modified:[2].v']);
  const m = r.changes[1];
  assert.deepEqual([m.oldPath, m.newPath], [[1, 'v'], [2, 'v']]);
});

test('diff: mảng object không có id được ghép với object giống nhất', () => {
  const a = parse('[{"t":"x","n":1},{"t":"y","n":2}]');
  const b = parse('[{"t":"z","n":0,"q":1},{"t":"x","n":1},{"t":"y","n":3}]');
  assert.deepEqual(summary(diff(a, b)), ['added:[0]', 'modified:[2].n']);
});

/* ------------------------------------------------------- Ignore Array Order */

test('ignoreArrayOrder: [1,2,3] và [3,2,1]', () => {
  const a = parse('{"b":2,"a":[1,2,3]}');
  const b = parse('{"a":[3,2,1],"b":2}');
  assert.deepEqual(summary(diff(a, b)), ['removed:a[0]', 'removed:a[1]', 'added:a[1]', 'added:a[2]']);
  assert.equal(diff(a, b, { ignoreArrayOrder: true }).changes.length, 0);
});

test('ignoreArrayOrder: phần tử lệch được báo đúng, kể cả trùng lặp', () => {
  const r = diff(parse('[1,1,2]'), parse('[2,1]'), { ignoreArrayOrder: true });
  assert.deepEqual(summary(r), ['removed:[1]']);
  const r2 = diff(parse('["a","b"]'), parse('["b","c","d"]'), { ignoreArrayOrder: true });
  assert.deepEqual(r2.counts, { added: 1, removed: 0, modified: 1 });
});

test('ignoreArrayOrder: object trong mảng được so sâu và bỏ qua thứ tự key', () => {
  const a = parse('[{"id":1,"v":"x"},{"id":2,"v":"y"}]');
  const b = parse('[{"v":"y","id":2},{"v":"z","id":1}]');
  const r = diff(a, b, { ignoreArrayOrder: true });
  assert.deepEqual(summary(r), ['modified:[1].v']);
});

test('ignoreArrayOrder: áp dụng cho mảng lồng nhau', () => {
  assert.equal(diff(parse('[[1,2],[3,4]]'), parse('[[4,3],[2,1]]'), { ignoreArrayOrder: true }).changes.length, 0);
});

/* ------------------------------------------------------------ Ignore Paths */

test('ignorePaths: path đơn giản và nhiều dòng', () => {
  const r = diff(A, B, { ignorePaths: ['email', 'address.city'] });
  assert.deepEqual(r.counts, { added: 1, removed: 0, modified: 2 });
});

test('ignorePaths: wildcard [*] và bỏ qua cả thay đổi added/removed', () => {
  const r = diff(A, B, { ignorePaths: ['hobbies[*]', 'address.country', 'phone'] });
  assert.deepEqual(r.counts, { added: 0, removed: 0, modified: 3 });
  assert.equal(r.changes.some((c) => c.pathString.startsWith('hobbies')), false);
});

test('ignorePaths: items[*].updatedAt', () => {
  const a = parse('{"items":[{"id":1,"updatedAt":"x"},{"id":2,"updatedAt":"y"}]}');
  const b = parse('{"items":[{"id":1,"updatedAt":"p"},{"id":2,"updatedAt":"q"}]}');
  assert.equal(diff(a, b).changes.length, 2);
  assert.equal(diff(a, b, { ignorePaths: ['items[*].updatedAt'] }).changes.length, 0);
});

test('ignorePaths: bỏ qua cả nhánh con', () => {
  const r = diff(parse('{"meta":{"a":1,"b":{"c":2}}}'), parse('{"meta":{"a":9,"b":{"c":3},"d":1}}'), { ignorePaths: ['meta'] });
  assert.equal(r.changes.length, 0);
});

test('ignorePaths: glob key và [*] / .* tương đương', () => {
  const a = parse('{"user_id":1,"user_name":"a","other":1}');
  const b = parse('{"user_id":2,"user_name":"b","other":2}');
  assert.deepEqual(summary(diff(a, b, { ignorePaths: ['user*'] })), ['modified:other']);
  assert.equal(diff(a, b, { ignorePaths: ['*'] }).changes.length, 0);
});

test('ignorePaths: tương tác với ignoreArrayOrder', () => {
  const a = parse('[{"id":1,"ts":1},{"id":2,"ts":2}]');
  const b = parse('[{"id":2,"ts":20},{"id":1,"ts":10}]');
  assert.equal(diff(a, b, { ignoreArrayOrder: true, ignorePaths: ['[*].ts'] }).changes.length, 0);
});

test('ignorePaths: pattern dở dang KHÔNG bao giờ ném lỗi (lỗi sập trang của bản gốc)', () => {
  const partial = ['items[', '[', '*]', '[*', 'a..b', '.a', 'a.', '[0]x', 'a[b]', '(', '"', "['x", '$', ''];
  for (const p of partial) {
    assert.doesNotThrow(() => diff(A, B, { ignorePaths: [p] }), JSON.stringify(p));
  }
  const ig = createIgnore(['items[', 'email', '  ']);
  assert.deepEqual(ig.invalid, ['items[']);
  assert.equal(ig.count, 1);
  // pattern sai bị bỏ qua, pattern đúng vẫn hoạt động
  assert.equal(diff(A, B, { ignorePaths: ['items[', 'email'] }).counts.modified, 3);
});

test('parsePattern: các cú pháp được hỗ trợ', () => {
  assert.equal(parsePattern('a.b.c').length, 3);
  assert.equal(parsePattern('a[0].b').length, 3);
  assert.equal(parsePattern('$.a[*]').length, 2);
  assert.equal(parsePattern('["a.b"]').length, 1);
  assert.equal(parsePattern("['a.b'].c").length, 2);
  assert.equal(parsePattern('items[*].updatedAt').length, 3);
  assert.equal(parsePattern('items['), null);
});

/* -------------------------------------------------------------- JSON Patch */

test('toJsonPatch: cặp mẫu', () => {
  const patch = toJsonPatch(diff(A, B).changes);
  assert.deepEqual(patch.filter((p) => p.op === 'replace').map((p) => p.path).sort(),
    ['/address/city', '/age', '/email', '/hobbies/2']);
  assert.deepEqual(patch.find((p) => p.op === 'add'), { op: 'add', path: '/phone', value: '+1-234-567-8900' });
});

test('toPointer / formatPath', () => {
  assert.equal(toPointer(['a/b', 'c~d', 0]), '/a~1b/c~0d/0');
  assert.equal(toPointer([]), '');
  assert.equal(formatPath([]), '$');
  assert.equal(formatPath(['a', 1, 'b']), 'a[1].b');
});

// --- áp dụng patch (rút gọn) để kiểm tra "A + patch = B" ---
function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
function applyPatch(doc, patch) {
  let root = clone(doc);
  for (const op of patch) {
    const segs = op.path === '' ? [] : op.path.slice(1).split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
    if (segs.length === 0) { root = clone(op.value); continue; }
    let parent = root;
    for (let k = 0; k < segs.length - 1; k++) parent = parent[segs[k]];
    const last = segs[segs.length - 1];
    if (Array.isArray(parent)) {
      const idx = last === '-' ? parent.length : Number(last);
      if (op.op === 'add') parent.splice(idx, 0, clone(op.value));
      else if (op.op === 'remove') parent.splice(idx, 1);
      else parent[idx] = clone(op.value);
    } else if (op.op === 'remove') delete parent[last];
    else parent[last] = clone(op.value);
  }
  return root;
}

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function randomJson(r, depth) {
  const t = Math.floor(r() * (depth > 3 ? 4 : 7));
  switch (t) {
    case 0: return Math.floor(r() * 5);
    case 1: return ['a', 'b', 'c'][Math.floor(r() * 3)];
    case 2: return r() < 0.5;
    case 3: return null;
    case 4: case 5: return Array.from({ length: Math.floor(r() * 4) }, () => randomJson(r, depth + 1));
    default: {
      const o = {};
      for (let k = Math.floor(r() * 4); k > 0; k--) o[['k1', 'k2', 'k3', 'k4'][Math.floor(r() * 4)]] = randomJson(r, depth + 1);
      return o;
    }
  }
}

test('toJsonPatch: áp dụng patch lên A luôn ra B (kiểm tra ngẫu nhiên 500 cặp)', () => {
  const r = rng(12345);
  for (let n = 0; n < 500; n++) {
    const a = parse(JSON.stringify(randomJson(r, 0)));
    const b = parse(JSON.stringify(randomJson(r, 0)));
    const patch = toJsonPatch(diff(a, b).changes);
    assert.deepEqual(applyPatch(a, patch), clone(b), JSON.stringify({ a, b, patch }));
  }
});

test('toJsonPatch: mảng bị rút ngắn xoá từ cuối về đầu', () => {
  const patch = toJsonPatch(diff(parse('{"a":[1,2,3,4]}'), parse('{"a":[1]}')).changes);
  assert.deepEqual(patch.map((p) => p.path), ['/a/3', '/a/2', '/a/1']);
});
