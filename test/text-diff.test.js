'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/core/text-diff');

/** Dựng lại bản mới từ các khối và kiểm tra dòng "giống" thật sự giống (theo khoá so sánh). */
function rebuild(r) {
  const out = [];
  r.blocks.forEach((b) => {
    if (b.type === 'eq') for (let t = 0; t < b.len; t++) out.push(r.newLines[b.b + t]);
    else for (let t = 0; t < b.insLen; t++) out.push(r.newLines[b.b + t]);
  });
  return out;
}

/** Áp patch unified lên văn bản cũ (đủ cho test, không có fuzz). */
function applyPatch(oldText, patch) {
  const sp = T.splitLines(oldText), old = sp.lines;
  const lines = patch.split('\n');
  const out = [];
  let i = 0;
  let noEol = false;
  for (let k = 2; k < lines.length; k++) {
    const l = lines[k];
    const m = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@$/.exec(l);
    if (m) {
      const start = Number(m[2] === '0' ? m[1] : m[1] - 1);
      while (i < start) out.push(old[i++]);
      continue;
    }
    if (l.startsWith(' ')) { out.push(old[i++]); noEol = false; }
    else if (l.startsWith('-')) { i++; noEol = false; }
    else if (l.startsWith('+')) { out.push(l.slice(1)); noEol = false; }
    else if (l.startsWith('\\')) { if (lines[k - 1].startsWith('+') || lines[k - 1].startsWith(' ')) noEol = true; }
  }
  while (i < old.length) { out.push(old[i++]); noEol = sp.noFinalNewline; }
  return out.join('\n') + (out.length && !noEol ? '\n' : '');
}

test('ví dụ cơ bản: thêm, xoá, sửa và patch giống git', () => {
  const r = T.diff('a\nb c d\nc\nd\n', 'a\nb C d\nc\nx\nd\n');
  assert.equal(r.stats.modified, 1);
  assert.equal(r.stats.added, 1);
  assert.equal(T.unifiedPatch(r), '--- a/old.txt\n+++ b/new.txt\n@@ -1,4 +1,5 @@\n a\n-b c d\n+b C d\n c\n+x\n d\n');
});

test('hai văn bản giống nhau, văn bản rỗng', () => {
  assert.ok(T.diff('x\ny\n', 'x\ny\n').identical);
  assert.ok(T.diff('', '').identical);
  const r = T.diff('', 'a\nb\n');
  assert.equal(r.stats.added, 2);
  assert.equal(T.unifiedPatch(r), '--- a/old.txt\n+++ b/new.txt\n@@ -0,0 +1,2 @@\n+a\n+b\n');
});

test('histogram giữ nguyên khối dài, không ghép nhầm vào dấu } lặp lại', () => {
  const a = ['function a() {', '  one();', '}', '', 'function b() {', '  two();', '}', ''].join('\n');
  const b = ['function a() {', '  one();', '}', '', 'function c() {', '  three();', '}', '', 'function b() {', '  two();', '}', ''].join('\n');
  const r = T.diff(a, b);
  const ch = r.blocks.filter((x) => x.type === 'change');
  assert.equal(ch.length, 1);
  assert.equal(ch[0].delLen, 0);
  // khối thêm bắt đầu bằng "function c() {" và kết thúc bằng dòng trống
  assert.deepEqual(r.newLines.slice(ch[0].b, ch[0].b + ch[0].insLen), ['function c() {', '  three();', '}', '']);
});

test('bỏ qua khoảng trắng, hoa/thường và kiểu dấu tiếng Việt', () => {
  assert.ok(!T.diff('a  b\n', 'a b\n').identical);
  assert.ok(T.diff('  a  b \n', 'a b\n', { ignoreWhitespace: 'change' }).identical);
  assert.ok(T.diff('a b\n', 'ab\n', { ignoreWhitespace: 'all' }).identical);
  assert.ok(T.diff('a \n', 'a\n', { ignoreWhitespace: 'trailing' }).identical);
  assert.ok(!T.diff(' a\n', 'a\n', { ignoreWhitespace: 'trailing' }).identical);
  assert.ok(T.diff('Xin Chào\n', 'xin chào\n', { ignoreCase: true }).identical);
  const nfd = 'Tiếng Việt'.normalize('NFD');
  assert.ok(T.diff('Tiếng Việt\n', nfd + '\n').identical);
  assert.ok(!T.diff('Tiếng Việt\n', nfd + '\n', { normalizeUnicode: false }).identical);
});

test('CRLF và LF không tính là khác, nhưng được ghi nhận', () => {
  const r = T.diff('a\r\nb\r\n', 'a\nb\n');
  assert.ok(r.identical);
  assert.deepEqual(r.eol, { old: 'CRLF', new: 'LF' });
});

test('thiếu xuống dòng ở cuối file là một thay đổi', () => {
  const r = T.diff('a\nb\n', 'a\nb');
  assert.ok(!r.identical);
  assert.equal(T.unifiedPatch(r), '--- a/old.txt\n+++ b/new.txt\n@@ -1,2 +1,2 @@\n a\n-b\n+b\n\\ No newline at end of file\n');
  assert.ok(T.diff('a\nb \n', 'a\nb', { ignoreWhitespace: 'trailing' }).identical);
});

test('so trong dòng theo từ, không cắt đôi từ tiếng Việt', () => {
  const r = T.inlineDiff('Khách hàng Nguyễn Văn An ký hợp đồng ngày 15/12', 'Khách hàng Nguyễn Văn Ân ký hợp đồng lao động ngày 16/12', 'word');
  assert.deepEqual(r.left.filter((s) => s.op === 'del').map((s) => s.text), ['An', '15']);
  assert.deepEqual(r.right.filter((s) => s.op === 'ins').map((s) => s.text), ['Ân', 'lao động ', '16']);
  assert.equal(r.left.map((s) => s.text).join(''), 'Khách hàng Nguyễn Văn An ký hợp đồng ngày 15/12');
});

test('so trong dòng theo ký tự giữ nguyên chữ có dấu tổ hợp', () => {
  const x = 'Văn An'.normalize('NFD'), y = 'Văn Ân'.normalize('NFD');
  const r = T.inlineDiff(x, y, 'char');
  assert.equal(r.left.map((s) => s.text).join(''), x);
  assert.equal(r.right.map((s) => s.text).join(''), y);
  const del = r.left.filter((s) => s.op === 'del').map((s) => s.text).join('');
  assert.equal(del.normalize('NFC'), 'A');
});

test('dòng khác hẳn không bị tô chữ, mảnh giống quá ngắn được gộp', () => {
  const r = T.inlineDiff('the quick brown fox jumps', 'a slow red dog runs', 'word');
  assert.deepEqual(r.left, [{ op: 'del', text: 'the quick brown fox jumps' }]);
});

test('ghép dòng xoá với dòng thêm giống nhất', () => {
  const r = T.diff('alpha one\nbeta two\ngamma three\n', 'totally new\nbeta two!\nalpha one?\n');
  const ch = r.blocks.find((x) => x.type === 'change');
  // không được ghép chéo làm đảo thứ tự; cặp phải tăng dần
  for (let k = 1; k < ch.pairs.length; k++) assert.ok(ch.pairs[k][0] > ch.pairs[k - 1][0] && ch.pairs[k][1] > ch.pairs[k - 1][1]);
  assert.ok(ch.pairs.length >= 1);
});

test('đánh dấu khối di chuyển, bỏ qua khối quá ngắn', () => {
  const A = ['import x', '', 'function alpha() {', '  return computeSomething(1);', '}', '', 'function beta() {', '  return other(2);', '}', ''];
  const B = ['import x', '', 'function beta() {', '  return other(2);', '}', '', 'function alpha() {', '  return computeSomething(1);', '}', ''];
  const r = T.diff(A.join('\n'), B.join('\n'));
  assert.equal(r.moves.count, 1);
  assert.equal(r.stats.moved, 3);
  assert.equal(r.stats.modified, 0);
  const short = T.diff('x\na\ny\n', 'a\nx\ny\n');
  assert.equal(short.stats.moved, 0);
  assert.equal(T.diff(A.join('\n'), B.join('\n'), { detectMoves: false }).stats.moved, 0);
});

test('hàng hai cột và một cột, gập đoạn giống dài', () => {
  const a = Array.from({ length: 30 }, (_, i) => 'line ' + i);
  const b = a.slice();
  b[15] = 'changed';
  const r = T.diff(a.join('\n'), b.join('\n'));
  const side = T.sideRows(r, 3);
  assert.equal(side.filter((x) => x.kind === 'fold').length, 2);
  assert.equal(side.filter((x) => x.kind === 'chg').length, 1);
  assert.equal(side.length, 2 + 6 + 1);
  const uni = T.unifiedRows(r, Infinity);
  assert.equal(uni.length, 31);
  assert.deepEqual(uni.filter((x) => x.kind !== 'eq').map((x) => x.kind), ['del', 'ins']);
});

test('ngẫu nhiên: luôn dựng lại đúng bản mới và patch áp được', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const vocab = ['}', '', '{', '  return x;', 'function a() {', 'Xin chào thế giới', 'const z = 2;', '// comment'];
  const gen = (n) => Array.from({ length: n }, () => (rnd(10) < 6 ? vocab[rnd(vocab.length)] : 'line ' + rnd(40)));
  for (let it = 0; it < 300; it++) {
    const A = gen(rnd(40));
    const B = A.slice();
    for (let k = rnd(6) + 1; k > 0; k--) {
      const op = rnd(4), p = rnd(B.length + 1);
      if (op === 0) B.splice(p, 0, ...gen(rnd(4) + 1));
      else if (op === 1) B.splice(p, rnd(4) + 1);
      else if (op === 2 && B.length) B[Math.min(p, B.length - 1)] += ' changed';
      else { const blk = B.splice(rnd(B.length + 1), rnd(4) + 1); B.splice(rnd(B.length + 1), 0, ...blk); }
    }
    const ta = A.join('\n') + (rnd(5) ? '\n' : ''), tb = B.join('\n') + (rnd(5) ? '\n' : '');
    const r = T.diff(ta, tb);
    assert.deepEqual(rebuild(r), r.newLines);
    r.blocks.filter((b) => b.type === 'eq').forEach((b) => {
      for (let t = 0; t < b.len; t++) assert.equal(r.oldLines[b.a + t], r.newLines[b.b + t]);
    });
    if (!r.identical) assert.equal(applyPatch(ta, T.unifiedPatch(r)), tb, JSON.stringify([ta, tb]));
  }
});

test('văn bản lớn chạy đủ nhanh', () => {
  const N = 30000;
  const A = Array.from({ length: N }, (_, i) => (i % 7 ? 'const v' + i + ' = f(' + i + ');' : '}'));
  const B = A.slice();
  for (let k = 0; k < 300; k++) B.splice((k * 97) % B.length, 1, 'new ' + k);
  const t = Date.now();
  const r = T.diff(A.join('\n'), B.join('\n'));
  assert.ok(Date.now() - t < 3000);
  assert.deepEqual(rebuild(r), r.newLines);
});
