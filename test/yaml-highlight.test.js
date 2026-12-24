'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { highlight } = require('../js/core/yaml-highlight');
const { toYaml } = require('../js/core/json-yaml');

// Đổi HTML thành dạng dễ so: [key:a]
const show = (lines) => highlight(lines).map((h) => h.replace(/<span class="tk-(\w+)">/g, '[$1:').replace(/<\/span>/g, ']')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
const strip = (h) => h.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

test('tô màu key, chuỗi, số, true/false/null', () => {
  assert.deepEqual(show(['name: Đà Nẵng', 'age: 34', 'ok: true', 'x: null', '"1": "123"', 'e: []']),
    ['[key:name]: [str:Đà Nẵng]', '[key:age]: [num:34]', '[key:ok]: [lit:true]', '[key:x]: [lit:null]', '[key:"1"]: [str:"123"]', '[key:e]: []']);
});

test('mảng lồng và object trong mảng', () => {
  assert.deepEqual(show(['list:', '  - - 1', '    - a: b', '  - c']),
    ['[key:list]:', '  - - [num:1]', '    - [key:a]: [str:b]', '  - [str:c]']);
});

test('nội dung khối | là chuỗi, kể cả dòng trông như key', () => {
  assert.deepEqual(show(['note: |', '  a: b', '', '  - x', 'next: 1', 'l:', '  - |-', '    p', '  - 2']),
    ['[key:note]: [lit:|]', '[str:  a: b]', '[str:]', '[str:  - x]', '[key:next]: [num:1]', '[key:l]:', '  - [lit:|-]', '[str:    p]', '  - [num:2]']);
});

test('không làm mất hay đổi ký tự nào, ký tự HTML được escape', () => {
  const r = toYaml('{"<b>":"a & <i>","s":"x\\ny","n":[1,"2",{"k: v":null}]}', {});
  const lines = r.yaml.split('\n');
  const html = highlight(lines);
  assert.ok(!html.join('').includes('<b>'));
  assert.deepEqual(html.map(strip), lines);
});
