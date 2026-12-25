/*
 * text-ops.js — các phép xử lý chuỗi: đổi kiểu chữ (UPPERCASE, camelCase, snake_case…), thay dấu phân cách,
 * tìm và thay, bỏ dấu tiếng Việt, thao tác theo dòng. Chạy được cả trong trình duyệt (window.TextOps) và Node (test).
 *
 *  - Kiểu biến (camel, Pascal, snake, kebab, CONSTANT, dot) đổi TỪNG DÒNG thành một tên riêng, dòng trống giữ nguyên.
 *  - Tách từ: theo mọi ký tự không phải chữ/số, và theo chỗ chuyển hoa-thường (fooBar → foo Bar, XMLHttp → XML Http).
 *    Số dính vào chữ đứng trước (base64Encode → base64 Encode).
 *  - Bỏ dấu tiếng Việt: tách dấu (NFD), bỏ dấu, đổi đ/Đ thành d/D.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TextOps = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const splitLines = (text) => text.split(/\r?\n/);
  const perLine = (text, fn) => splitLines(text).map(fn).join('\n');
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function stripDiacritics(s) {
    return s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').normalize('NFC');
  }

  /** Tách một dòng thành các từ để ghép lại thành tên biến. */
  function words(line, strip) {
    let s = line.normalize('NFC');
    if (strip) s = stripDiacritics(s);
    s = s.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2').replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2');
    return s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  }

  const lower = (w) => w.toLowerCase();
  const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

  /** Đổi mỗi dòng thành một tên: join là dấu nối, fmt(từ, vị trí) là cách viết từng từ. */
  function ident(join, fmt) {
    return (text, o) => perLine(text, (line) => (line.trim() ? words(line, o.strip).map(fmt).join(join) : line));
  }

  const toTitle = (text) => text.normalize('NFC').replace(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu, cap);
  function toSentence(text) {
    return text.normalize('NFC').toLowerCase()
      .replace(/(^|[.!?]\s+|\n\s*)(\p{Ll})/gu, (m, pre, ch) => pre + ch.toUpperCase());
  }
  const swapCase = (text) => Array.from(text, (c) => {
    const u = c.toUpperCase();
    return c === u ? c.toLowerCase() : u;
  }).join('');

  /** Tập ký tự được coi là "dấu phân cách" cho từng lựa chọn (không bao giờ gồm xuống dòng). */
  function separatorRe(o) {
    const one = o.from === 'custom' ? '(?:' + escapeRe(o.fromText || '') + ')'
      : o.from === 'all' ? '[ \\t\\-_./\\\\|,;:]' : '[ \\t]';
    return one + (o.collapse === false ? '' : '+');
  }
  function replaceSeparator(text, o) {
    if (o.from === 'custom' && !o.fromText) return text;
    const re = new RegExp(separatorRe(o), 'g');
    const edge = new RegExp('^(?:' + separatorRe(o) + ')|(?:' + separatorRe(o) + ')$', 'g');
    const to = o.to === undefined ? '-' : o.to;
    return perLine(text, (line) => (o.trimEnds === false ? line : line.replace(edge, '')).replace(re, () => to));
  }

  function findReplace(text, o) {
    if (!o.find) return text;
    const flags = 'g' + (o.caseSensitive ? '' : 'i') + 'u';
    if (o.regex) {
      let re;
      try { re = new RegExp(o.find, flags + 'm'); } catch (e) { throw new Error('Biểu thức regex không hợp lệ: ' + e.message); }
      return text.replace(re, o.replace || '');
    }
    const rep = o.replace || '';
    return text.replace(new RegExp(escapeRe(o.find), flags), () => rep);
  }

  const collator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });

  /** Danh sách phép: nhóm, tên hiện trên nút, mô tả, tham số mặc định (nếu có) và hàm. */
  const OPS = {
    upper: { group: 'case', label: 'UPPERCASE', title: 'Tất cả chữ hoa', fn: (t) => t.toUpperCase() },
    lower: { group: 'case', label: 'lowercase', title: 'Tất cả chữ thường', fn: (t) => t.toLowerCase() },
    title: { group: 'case', label: 'Title Case', title: 'Viết hoa chữ đầu mỗi từ', fn: toTitle },
    sentence: { group: 'case', label: 'Sentence case', title: 'Viết hoa chữ đầu câu, còn lại viết thường', fn: toSentence },
    swap: { group: 'case', label: 'sWAP cASE', title: 'Đảo hoa thành thường và ngược lại', fn: swapCase },

    camel: { group: 'ident', label: 'camelCase', title: 'Mỗi dòng thành một tên kiểu camelCase',
      fn: ident('', (w, i) => (i ? cap(w) : lower(w))) },
    pascal: { group: 'ident', label: 'PascalCase', title: 'Mỗi dòng thành một tên kiểu PascalCase', fn: ident('', cap) },
    snake: { group: 'ident', label: 'snake_case', title: 'Chữ thường, nối bằng _', fn: ident('_', lower) },
    kebab: { group: 'ident', label: 'kebab-case', title: 'Chữ thường, nối bằng -', fn: ident('-', lower) },
    constant: { group: 'ident', label: 'CONSTANT_CASE', title: 'Chữ hoa, nối bằng _', fn: ident('_', (w) => w.toUpperCase()) },
    dot: { group: 'ident', label: 'dot.case', title: 'Chữ thường, nối bằng dấu chấm', fn: ident('.', lower) },
    train: { group: 'ident', label: 'Train-Case', title: 'Viết hoa chữ đầu mỗi từ, nối bằng -', fn: ident('-', cap) },

    separator: { group: 'string', label: 'Thay phân cách', title: 'Thay khoảng trắng (hoặc ký tự khác) bằng dấu bạn chọn',
      params: { from: 'space', fromText: '', to: '-', collapse: true, trimEnds: true }, fn: replaceSeparator },
    replace: { group: 'string', label: 'Tìm & thay', title: 'Thay một chuỗi hoặc regex bằng chuỗi khác',
      params: { find: '', replace: '', regex: false, caseSensitive: false }, fn: findReplace },
    strip: { group: 'string', label: 'Bỏ dấu', title: 'Bỏ dấu tiếng Việt: Đường → Duong', fn: (t) => stripDiacritics(t) },
    trim: { group: 'string', label: 'Trim dòng', title: 'Bỏ khoảng trắng ở đầu và cuối mỗi dòng', fn: (t) => perLine(t, (l) => l.trim()) },
    squeeze: { group: 'string', label: 'Gộp khoảng trắng', title: 'Nhiều khoảng trắng liền nhau thành một, bỏ ở đầu/cuối dòng',
      fn: (t) => perLine(t, (l) => l.replace(/[ \t]+/g, ' ').trim()) },

    noEmpty: { group: 'lines', label: 'Xoá dòng trống', title: 'Bỏ các dòng trống hoặc chỉ có khoảng trắng',
      fn: (t) => splitLines(t).filter((l) => l.trim()).join('\n') },
    sort: { group: 'lines', label: 'Sắp xếp dòng', title: 'Sắp xếp A→Z theo tiếng Việt, số theo giá trị (2 trước 10)',
      fn: (t) => splitLines(t).sort(collator.compare).join('\n') },
    unique: { group: 'lines', label: 'Bỏ dòng trùng', title: 'Giữ lần xuất hiện đầu tiên của mỗi dòng',
      fn: (t) => Array.from(new Set(splitLines(t))).join('\n') },
    reverse: { group: 'lines', label: 'Đảo thứ tự dòng', title: 'Dòng cuối lên đầu', fn: (t) => splitLines(t).reverse().join('\n') }
  };

  const GROUPS = { case: 'Kiểu chữ', ident: 'Kiểu tên biến', string: 'Chuỗi', lines: 'Dòng' };

  /** Tạo một bước mới với tham số mặc định. */
  function step(op, params) {
    if (!OPS[op]) throw new Error('Không có phép ' + op);
    return Object.assign({ op }, OPS[op].params || {}, params || {});
  }

  /** Chạy lần lượt các bước. o.strip: bỏ dấu tiếng Việt khi đổi sang kiểu tên biến (mặc định bật). */
  function apply(text, steps, o) {
    const opt = { strip: !o || o.strip !== false };
    return steps.reduce((t, s) => (OPS[s.op] ? OPS[s.op].fn(t, Object.assign({}, opt, s)) : t), text);
  }

  /** Mô tả ngắn một bước có tham số, để hiện trên chip. */
  function describe(s) {
    const show = (v) => (v === '' ? '(rỗng)' : v === ' ' ? '␣' : v);
    if (s.op === 'separator') {
      const from = s.from === 'custom' ? '"' + show(s.fromText) + '"' : s.from === 'all' ? 'mọi phân cách' : 'khoảng trắng';
      return from + ' → "' + show(s.to) + '"';
    }
    if (s.op === 'replace') return s.find ? (s.regex ? '/' + s.find + '/' : '"' + s.find + '"') + ' → "' + show(s.replace) + '"' : 'chưa nhập';
    return '';
  }

  return { OPS, GROUPS, apply, step, describe, words, stripDiacritics, replaceSeparator, findReplace };
}));
