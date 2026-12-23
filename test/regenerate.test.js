'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { keyOf, applyChoices, buildRegenerate, extractJson } = require('../js/core/regenerate');
const { diff } = require('../js/core/diff');

const ORIGINAL = { name: 'A', age: 30, tags: ['x', 'y', 'z'], addr: { city: 'NY' } };
const MODIFIED = { name: 'A', age: 31, tags: ['x', 'q'], addr: { city: 'NY', zip: '1' }, phone: '9' };

function fb(d, map) {
  const out = {};
  d.changes.forEach((c) => { if (map[c.pathString]) out[keyOf(c)] = map[c.pathString]; });
  return out;
}

test('applyChoices: không chọn gì thì giữ nguyên bản Modified', () => {
  const d = diff(ORIGINAL, MODIFIED);
  assert.deepEqual(applyChoices(MODIFIED, d.changes, {}), MODIFIED);
});

test('applyChoices: chọn "giữ bản cũ" ở mọi dòng thì ra lại bản Original', () => {
  const d = diff(ORIGINAL, MODIFIED);
  const all = {};
  d.changes.forEach((c) => { all[keyOf(c)] = { choice: 'old' }; });
  assert.deepEqual(applyChoices(MODIFIED, d.changes, all), ORIGINAL);
});

test('applyChoices: xóa cả hai và trộn các lựa chọn', () => {
  const d = diff(ORIGINAL, MODIFIED);
  const r = applyChoices(MODIFIED, d.changes, fb(d, {
    age: { choice: 'remove' }, 'tags[1]': { choice: 'old' }, 'tags[2]': { choice: 'old' }, phone: { choice: 'new' }, 'addr.zip': { choice: 'remove' }
  }));
  assert.deepEqual(r, { name: 'A', tags: ['x', 'y', 'z'], addr: { city: 'NY' }, phone: '9' });
  assert.deepEqual(MODIFIED.tags, ['x', 'q'], 'không sửa vào bản gốc');
});

test('applyChoices: xóa nhiều phần tử mảng không bị lệch index', () => {
  const a = [1, 2, 3, 4];
  const b = [9, 2, 8, 4, 5, 6];
  const d = diff(a, b);
  const r = applyChoices(b, d.changes, fb(d, { '[0]': { choice: 'remove' }, '[2]': { choice: 'remove' }, '[4]': { choice: 'old' }, '[5]': { choice: 'new' } }));
  assert.deepEqual(r, [2, 4, 6]);
});

test('buildRegenerate gửi tùy chọn, comment và JSON nền', () => {
  const d = diff(ORIGINAL, MODIFIED);
  const feedback = fb(d, { age: { choice: 'old', comment: 'tăng lên 40' }, phone: { choice: 'remove' } });
  const local = buildRegenerate({ base: { a: 1 }, applied: true, changes: d.changes, feedback, context: 'ctx' });
  const text = local.messages[1].content;
  assert.equal(local.sent, 1, 'chỉ gửi dòng có comment khi tùy chọn đã áp dụng trên máy');
  assert.match(text, /"path":"age".*"choice":"old \(already applied to BASE\)".*"comment":"tăng lên 40"/);
  assert.match(text, /ctx/);
  assert.match(text, /BASE:\n```json\n\{\n {2}"a": 1\n\}/);

  const remote = buildRegenerate({ base: MODIFIED, applied: false, changes: d.changes, feedback });
  assert.equal(remote.sent, 2);
  assert.match(remote.messages[1].content, /"path":"phone".*remove_both/);
  assert.throws(() => buildRegenerate({ base: 'x'.repeat(300000), applied: true, changes: [], feedback: {} }), /quá lớn/);
});

test('extractJson đọc được code block, JSON trần và báo lỗi', () => {
  assert.deepEqual(extractJson('Đây:\n```json\n{"a": 1}\n```\n').value, { a: 1 });
  assert.deepEqual(extractJson('[1, 2]').value, [1, 2]);
  assert.deepEqual(extractJson('Kết quả {"b": true} nhé').value, { b: true });
  assert.equal(extractJson('```json\n{"a": \n```').ok, false);
  assert.equal(extractJson('không có gì').ok, false);
});

test('applyChoices: đúng vị trí khi mảng được căn theo nội dung', () => {
  const a = { required: ['id', 'name', 'applicationData', 'documents'] };
  const b = { required: ['id', 'name', 'rationale', 'applicationData', 'documents', 'extra'] };
  const d = diff(a, b);
  const pick = (choice) => { const f = {}; d.changes.forEach((c) => { f[keyOf(c)] = { choice }; }); return f; };
  assert.deepEqual(applyChoices(b, d.changes, pick('old')), a);
  assert.deepEqual(applyChoices(b, d.changes, pick('new')), b);
  assert.deepEqual(applyChoices(b, d.changes, fb(d, { 'required[2]': { choice: 'remove' } })), { required: ['id', 'name', 'applicationData', 'documents', 'extra'] });
  const back = diff(b, a); // chiều ngược lại: phần tử bị xoá ở giữa được đưa lại đúng chỗ
  const keep = {};
  back.changes.forEach((c) => { keep[keyOf(c)] = { choice: 'old' }; });
  assert.deepEqual(applyChoices(a, back.changes, keep), b);
});

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function randomJson(r, depth) {
  const t = Math.floor(r() * (depth > 3 ? 4 : 8));
  switch (t) {
    case 0: return Math.floor(r() * 5);
    case 1: return ['a', 'b', 'c'][Math.floor(r() * 3)];
    case 2: return r() < 0.5;
    case 3: return null;
    case 4: case 5: return Array.from({ length: Math.floor(r() * 5) }, () => randomJson(r, depth + 1));
    case 6: return { id: Math.floor(r() * 4), v: randomJson(r, depth + 1) };
    default: {
      const o = {};
      for (let k = Math.floor(r() * 4); k > 0; k--) o[['k1', 'k2', 'k3', 'k4'][Math.floor(r() * 4)]] = randomJson(r, depth + 1);
      return o;
    }
  }
}

test('applyChoices: chọn "giữ bản cũ" hết luôn ra bản gốc, "giữ bản mới" ra bản mới (ngẫu nhiên 500 cặp)', () => {
  const r = rng(777);
  for (let n = 0; n < 500; n++) {
    const a = randomJson(r, 0);
    const b = randomJson(r, 0);
    for (const unordered of [false, true]) {
      const d = diff(a, b, { ignoreArrayOrder: unordered });
      const all = (choice) => { const f = {}; d.changes.forEach((c) => { f[keyOf(c)] = { choice }; }); return f; };
      const ctx = JSON.stringify({ a, b, unordered });
      const old = applyChoices(b, d.changes, all('old'));
      if (unordered) assert.equal(diff(a, old, { ignoreArrayOrder: true }).changes.length, 0, ctx);
      else assert.deepEqual(old, a, ctx);
      assert.deepEqual(applyChoices(b, d.changes, all('new')), b, ctx);
    }
  }
});
