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
