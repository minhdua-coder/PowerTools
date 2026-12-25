'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/core/text-ops');
const run = (text, op, params, o) => T.apply(text, [T.step(op, params)], o);

test('kiểu chữ', () => {
  assert.equal(run('xin chào thế giới', 'upper'), 'XIN CHÀO THẾ GIỚI');
  assert.equal(run('XIN Chào', 'lower'), 'xin chào');
  assert.equal(run("đường phố hà nội, it's ok", 'title'), "Đường Phố Hà Nội, It's Ok");
  assert.equal(run('HELLO WORLD. how are YOU? fine\nnew line', 'sentence'), 'Hello world. How are you? Fine\nNew line');
  assert.equal(run('Hello World', 'swap'), 'hELLO wORLD');
});

test('kiểu tên biến, bỏ dấu mặc định, từng dòng', () => {
  const s = 'Số hợp đồng bảo hiểm';
  assert.equal(run(s, 'camel'), 'soHopDongBaoHiem');
  assert.equal(run(s, 'pascal'), 'SoHopDongBaoHiem');
  assert.equal(run(s, 'snake'), 'so_hop_dong_bao_hiem');
  assert.equal(run(s, 'kebab'), 'so-hop-dong-bao-hiem');
  assert.equal(run(s, 'constant'), 'SO_HOP_DONG_BAO_HIEM');
  assert.equal(run(s, 'dot'), 'so.hop.dong.bao.hiem');
  assert.equal(run(s, 'train'), 'So-Hop-Dong-Bao-Hiem');
  assert.equal(run(s, 'camel', null, { strip: false }), 'sốHợpĐồngBảoHiểm');
  assert.equal(run('first name\n\nlast-name', 'snake'), 'first_name\n\nlast_name');
});

test('tách từ theo hoa-thường và số', () => {
  assert.equal(run('XMLHttpRequest', 'snake'), 'xml_http_request');
  assert.equal(run('policyNumber', 'kebab'), 'policy-number');
  assert.equal(run('base64Encode', 'pascal'), 'Base64Encode');
  assert.equal(run('APPLICATION_NUMBER', 'camel'), 'applicationNumber');
  assert.equal(run('  user.id / api-key  ', 'constant'), 'USER_ID_API_KEY');
});

test('thay phân cách', () => {
  assert.equal(run('  hello   big world ', 'separator'), 'hello-big-world');
  assert.equal(run('a b', 'separator', { to: '_' }), 'a_b');
  assert.equal(run('a-b_c.d e', 'separator', { from: 'all', to: ' ' }), 'a b c d e');
  assert.equal(run('a, b, c', 'separator', { from: 'custom', fromText: ', ', to: '|' }), 'a|b|c');
  assert.equal(run('a  b', 'separator', { collapse: false }), 'a--b');
  assert.equal(run('a b\nc d', 'separator'), 'a-b\nc-d');
});

test('chuỗi bước: thay phân cách rồi viết thường', () => {
  const steps = [T.step('separator', { to: '-' }), T.step('lower')];
  assert.equal(T.apply('Trang Chủ Mới', steps), 'trang-chủ-mới');
  assert.equal(T.apply('Trang Chủ Mới', [T.step('strip'), ...steps]), 'trang-chu-moi');
});

test('tìm và thay', () => {
  assert.equal(run('Foo foo', 'replace', { find: 'foo', replace: 'bar' }), 'bar bar');
  assert.equal(run('Foo foo', 'replace', { find: 'foo', replace: 'bar', caseSensitive: true }), 'Foo bar');
  assert.equal(run('a1 b22', 'replace', { find: '(\\w)(\\d+)', replace: '$2$1', regex: true }), '1a 22b');
  assert.equal(run('a$b', 'replace', { find: '$', replace: '$&' }), 'a$&b');
  assert.throws(() => run('x', 'replace', { find: '(', regex: true }), /regex/);
});

test('dòng', () => {
  assert.equal(run('b\n\n a \n', 'noEmpty'), 'b\n a ');
  assert.equal(run('item10\nitem2\nÁo\nan', 'sort'), 'an\nÁo\nitem2\nitem10');
  assert.equal(run('a\nb\na', 'unique'), 'a\nb');
  assert.equal(run('1\n2\n3', 'reverse'), '3\n2\n1');
  assert.equal(run(' a  b \n\tc', 'squeeze'), 'a b\nc');
  assert.equal(run('Đặng Văn Ư', 'strip'), 'Dang Van U');
});
