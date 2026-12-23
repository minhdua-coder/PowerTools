/*
 * json-parser.js
 * Parser JSON tự viết: báo lỗi kèm số dòng/cột, và bộ format giữ nguyên thứ tự key
 * và nguyên văn các số (không làm tròn số nguyên lớn).
 *
 * Chạy được cả trong trình duyệt (global `JsonParser`) lẫn Node (require).
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.JsonParser = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  class JsonSyntaxError extends Error {
    constructor(reason, index, line, column) {
      super('Line ' + line + ': ' + reason);
      this.name = 'JsonSyntaxError';
      this.reason = reason;
      this.index = index;
      this.line = line;
      this.column = column;
    }
  }

  // Dùng riêng cho format: object giữ thứ tự khai báo, số giữ nguyên văn.
  class OrderedObject { constructor(entries) { this.entries = entries; } }
  class RawNumber { constructor(raw) { this.raw = raw; } }

  const MAX_DEPTH = 500;
  const NUMBER_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const HEX4_RE = /^[0-9a-fA-F]{4}$/;
  const ESCAPES = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

  function locate(text, index) {
    let line = 1;
    let lastNewline = -1;
    for (let k = text.indexOf('\n'); k !== -1 && k < index; k = text.indexOf('\n', k + 1)) {
      line++;
      lastNewline = k;
    }
    return { line: line, column: index - lastNewline };
  }

  /**
   * @param {string} text
   * @param {boolean} ordered  true: trả về cây giữ thứ tự (cho format); false: object thường (cho diff)
   */
  function run(text, ordered) {
    const n = text.length;
    let i = 0;

    function fail(reason, at) {
      const pos = at === undefined ? i : at;
      const where = locate(text, pos);
      throw new JsonSyntaxError(reason, pos, where.line, where.column);
    }

    function found(at) {
      return at >= n ? 'end of input' : "'" + text[at] + "'";
    }

    function skipWs() {
      while (i < n) {
        const c = text.charCodeAt(i);
        if (c === 32 || c === 9 || c === 10 || c === 13) i++;
        else break;
      }
    }

    function parseValue(depth) {
      skipWs();
      if (i >= n) fail('Unexpected end of input');
      const c = text[i];
      switch (c) {
        case '{': return parseObject(depth);
        case '[': return parseArray(depth);
        case '"': return parseString();
        case 't': return parseLiteral('true', true);
        case 'f': return parseLiteral('false', false);
        case 'n': return parseLiteral('null', null);
        default:
          if (c === '-' || (c >= '0' && c <= '9')) return parseNumber();
          return fail('Unexpected token ' + found(i));
      }
    }

    function parseLiteral(word, value) {
      for (let k = 0; k < word.length; k++) {
        if (text[i + k] !== word[k]) fail('Unexpected token ' + found(i + k), i + k);
      }
      i += word.length;
      return value;
    }

    function parseNumber() {
      NUMBER_RE.lastIndex = i;
      const m = NUMBER_RE.exec(text);
      if (!m) return fail('Invalid number');
      i += m[0].length;
      return ordered ? new RawNumber(m[0]) : Number(m[0]);
    }

    function parseString() {
      const start = i;
      i++; // dấu " mở
      let out = '';
      let chunk = i;
      for (;;) {
        if (i >= n) fail('Unterminated string', start);
        const code = text.charCodeAt(i);
        if (code === 34) {
          out += text.slice(chunk, i);
          i++;
          return out;
        }
        if (code < 32) fail('Unescaped control character in string');
        if (code === 92) {
          out += text.slice(chunk, i);
          const e = text[i + 1];
          if (e === 'u') {
            const hex = text.slice(i + 2, i + 6);
            if (!HEX4_RE.test(hex)) fail('Invalid unicode escape sequence');
            out += String.fromCharCode(parseInt(hex, 16));
            i += 6;
          } else if (e !== undefined && Object.prototype.hasOwnProperty.call(ESCAPES, e)) {
            out += ESCAPES[e];
            i += 2;
          } else {
            fail('Invalid escape sequence' + (e === undefined ? '' : " '\\" + e + "'"));
          }
          chunk = i;
          continue;
        }
        i++;
      }
    }

    function parseObject(depth) {
      if (depth >= MAX_DEPTH) fail('Nesting too deep');
      i++; // {
      const obj = ordered ? [] : Object.create(null);
      skipWs();
      if (text[i] === '}') {
        i++;
        return ordered ? new OrderedObject(obj) : obj;
      }
      for (;;) {
        skipWs();
        if (text[i] !== '"') fail('Expected property name but found ' + found(i));
        const key = parseString();
        skipWs();
        if (text[i] !== ':') fail("Expected ':' after property name but found " + found(i));
        i++;
        const value = parseValue(depth + 1);
        if (ordered) obj.push([key, value]);
        else obj[key] = value;
        skipWs();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; break; }
        fail("Expected ',' or '}' but found " + found(i));
      }
      return ordered ? new OrderedObject(obj) : obj;
    }

    function parseArray(depth) {
      if (depth >= MAX_DEPTH) fail('Nesting too deep');
      i++; // [
      const arr = [];
      skipWs();
      if (text[i] === ']') { i++; return arr; }
      for (;;) {
        arr.push(parseValue(depth + 1));
        skipWs();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; break; }
        fail("Expected ',' or ']' but found " + found(i));
      }
      return arr;
    }

    const result = parseValue(0);
    skipWs();
    if (i < n) fail('Unexpected token ' + found(i) + ' after JSON value');
    return result;
  }

  /** Parse JSON → giá trị JS (object không có prototype). Ném JsonSyntaxError nếu sai. */
  function parse(text) {
    return run(String(text), false);
  }

  // Chuỗi chứa object/array JSON → cây tương ứng; ngược lại trả về null.
  function expandString(value) {
    if (!/^\s*[[{]/.test(value)) return null;
    try { return run(value, true); } catch (e) {
      if (e instanceof JsonSyntaxError) return null;
      throw e;
    }
  }

  function writeNode(node, indent, level, sortKeys, expand) {
    if (expand && typeof node === 'string') {
      const inner = expandString(node);
      if (inner !== null) return writeNode(inner, indent, level, sortKeys, expand);
    }
    if (node instanceof OrderedObject) {
      let entries = node.entries;
      if (entries.length === 0) return '{}';
      if (sortKeys) {
        entries = entries.slice().sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
      }
      const pad = indent.repeat(level + 1);
      const parts = entries.map(function (e) {
        return pad + JSON.stringify(e[0]) + ': ' + writeNode(e[1], indent, level + 1, sortKeys, expand);
      });
      return '{\n' + parts.join(',\n') + '\n' + indent.repeat(level) + '}';
    }
    if (Array.isArray(node)) {
      if (node.length === 0) return '[]';
      const pad = indent.repeat(level + 1);
      const parts = node.map(function (v) { return pad + writeNode(v, indent, level + 1, sortKeys, expand); });
      return '[\n' + parts.join(',\n') + '\n' + indent.repeat(level) + ']';
    }
    if (node instanceof RawNumber) return node.raw;
    return JSON.stringify(node); // string, boolean, null
  }

  /**
   * Làm đẹp JSON từ văn bản gốc. Giữ thứ tự key (trừ khi sortKeys) và giữ nguyên văn các số.
   * expandStrings: giá trị chuỗi mà bên trong là object/array JSON thì được mở ra thành JSON thật.
   * @param {string} text
   * @param {{sortKeys?: boolean, indent?: number, expandStrings?: boolean}} [options]
   */
  function formatJson(text, options) {
    const opts = options || {};
    const indent = ' '.repeat(opts.indent === undefined ? 2 : opts.indent);
    return writeNode(run(String(text), true), indent, 0, !!opts.sortKeys, !!opts.expandStrings);
  }

  /** Không ném lỗi: trả về {ok:true,value} hoặc {ok:false,error}. */
  function tryParse(text) {
    try {
      return { ok: true, value: parse(text) };
    } catch (error) {
      if (error instanceof JsonSyntaxError) return { ok: false, error: error };
      throw error;
    }
  }

  return { parse: parse, tryParse: tryParse, format: formatJson, JsonSyntaxError: JsonSyntaxError };
}));
