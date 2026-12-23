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

  /**
   * JSON bị cắt cụt (thiếu phần cuối) → văn bản đã tự đóng chuỗi và ngoặc. Trả về null nếu không cứu được.
   * Chỉ dùng để xem: phần bị mất không khôi phục được.
   */
  function closeTruncated(text) {
    const stack = []; // mỗi phần tử: { c: '{' | '[', expectKey: boolean, afterKey: boolean }
    let inStr = false;
    let strIsKey = false;
    for (let k = 0; k < text.length; k++) {
      const c = text[k];
      if (inStr) {
        if (c === '\\') { k++; continue; }
        if (c === '"') {
          inStr = false;
          if (strIsKey && stack.length) stack[stack.length - 1].afterKey = true;
        }
        continue;
      }
      if (c === '"') {
        inStr = true;
        const top = stack[stack.length - 1];
        strIsKey = !!(top && top.c === '{' && top.expectKey);
        if (top) top.expectKey = false;
        continue;
      }
      if (c === '{' || c === '[') stack.push({ c: c, expectKey: c === '{', afterKey: false });
      else if (c === '}' || c === ']') stack.pop();
      else if (c === ',' && stack.length) {
        const top = stack[stack.length - 1];
        if (top.c === '{') top.expectKey = true;
      } else if (c === ':' && stack.length) stack[stack.length - 1].afterKey = false;
    }
    if (!inStr && stack.length === 0) return null; // không phải bị cắt cụt
    let out = text;
    const top = stack[stack.length - 1];
    if (inStr) {
      // Bỏ escape dở dang ở cuối: một dấu \ lẻ, hoặc \u chưa đủ 4 chữ số.
      out = out.replace(/((?:^|[^\\])(?:\\\\)*)\\(?:u[0-9a-fA-F]{0,3})?$/, '$1');
      out += '"';
      if (strIsKey) out += ': null';
    } else {
      out = out.replace(/\s+$/, '');
      // Số hoặc true/false/null bị cắt giữa chừng: bỏ đi cho chắc.
      out = out.replace(/(?:-?\d+(?:\.\d*)?(?:[eE][+-]?\d*)?|-|\b[tfn][a-z]*)$/, (m) =>
        (/^(?:true|false|null)$/.test(m) || /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(m) ? m : ''));
      out = out.replace(/\s+$/, '');
      if (/[,]$/.test(out)) out = out.slice(0, -1);
      else if (/:$/.test(out)) out += ' null';
      else if (top && top.c === '{' && top.afterKey && /"$/.test(out)) out += ': null';
    }
    for (let k = stack.length - 1; k >= 0; k--) out += stack[k].c === '{' ? '}' : ']';
    try { run(out, true); return out; } catch (e) {
      if (e instanceof JsonSyntaxError) return null;
      throw e;
    }
  }

  // Chuỗi chứa object/array JSON → cây tương ứng; ngược lại trả về null.
  function expandString(value, ctx, path) {
    if (!/^\s*[[{]/.test(value)) return null;
    try { return run(value, true); } catch (e) {
      if (!(e instanceof JsonSyntaxError)) throw e;
      if (!ctx.repair) return null;
      // Chỉ cứu khi lỗi nằm ở cuối chuỗi (bị cắt), không sửa JSON sai ở giữa.
      if (!/end of input|Unterminated string/.test(e.reason)) return null;
      const fixed = closeTruncated(value);
      if (fixed === null) return null;
      ctx.stats.repaired.push(path);
      return run(fixed, true);
    }
  }

  // "\u00e0" còn nằm nguyên dạng chữ trong giá trị chuỗi (bị escape hai lần) → ký tự thật.
  const LITERAL_U_RE = /\\+u([0-9a-fA-F]{4})/g;
  function decodeLiteral(s, ctx) {
    if (s.indexOf('\\') === -1) return s;
    return s.replace(LITERAL_U_RE, function (m, hex) {
      ctx.stats.decoded++;
      return String.fromCharCode(parseInt(hex, 16));
    });
  }

  function writeString(s, ctx) {
    let out = JSON.stringify(s);
    if (ctx.ascii) {
      out = out.replace(/[\u007f-\uffff]/g, function (c) { return '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'); });
    }
    return out;
  }

  function childPath(path, key) {
    if (typeof key === 'number') return path + '[' + key + ']';
    return /^[A-Za-z_$][\w$]*$/.test(key) ? path + '.' + key : path + '[' + JSON.stringify(key) + ']';
  }

  function writeNode(node, level, ctx, path) {
    if (typeof node === 'string') {
      if (ctx.decodeEscapes) node = decodeLiteral(node, ctx);
      if (ctx.expand) {
        const inner = expandString(node, ctx, path);
        if (inner !== null) { ctx.stats.expanded++; return writeNode(inner, level, ctx, path); }
      }
      return writeString(node, ctx);
    }
    const nl = ctx.minify ? '' : '\n';
    const sep = ctx.minify ? ':' : ': ';
    if (node instanceof OrderedObject) {
      let entries = node.entries;
      if (entries.length === 0) return '{}';
      if (ctx.sortKeys) {
        entries = entries.slice().sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
      }
      const pad = ctx.minify ? '' : ctx.indent.repeat(level + 1);
      const parts = entries.map(function (e) {
        const key = ctx.decodeEscapes ? decodeLiteral(e[0], ctx) : e[0];
        return pad + writeString(key, ctx) + sep + writeNode(e[1], level + 1, ctx, childPath(path, e[0]));
      });
      return '{' + nl + parts.join(',' + nl) + nl + (ctx.minify ? '' : ctx.indent.repeat(level)) + '}';
    }
    if (Array.isArray(node)) {
      if (node.length === 0) return '[]';
      const pad = ctx.minify ? '' : ctx.indent.repeat(level + 1);
      const parts = node.map(function (v, k) { return pad + writeNode(v, level + 1, ctx, childPath(path, k)); });
      return '[' + nl + parts.join(',' + nl) + nl + (ctx.minify ? '' : ctx.indent.repeat(level)) + ']';
    }
    if (node instanceof RawNumber) return node.raw;
    return JSON.stringify(node); // boolean, null
  }

  /**
   * Làm đẹp JSON từ văn bản gốc. Giữ thứ tự key (trừ khi sortKeys) và giữ nguyên văn các số.
   * Chữ có dấu luôn được ghi ra thành ký tự thật (\u00e0 → à), trừ khi ascii.
   * @param {string} text
   * @param {{sortKeys?: boolean, indent?: number|string, minify?: boolean, expandStrings?: boolean,
   *   ascii?: boolean, decodeEscapes?: boolean, repairTruncated?: boolean, stats?: object}} [options]
   *   expandStrings: giá trị chuỗi mà bên trong là object/array JSON thì được mở ra thành JSON thật.
   *   ascii: ghi ký tự ngoài ASCII thành \uXXXX.
   *   decodeEscapes: "\\u00e0" còn sót dạng chữ trong chuỗi (escape hai lần) cũng được giải mã.
   *   repairTruncated: chuỗi JSON lồng bị cắt cụt thì tự đóng ngoặc để vẫn mở được.
   *   stats: nếu truyền vào, được điền { decoded, expanded, repaired: [đường dẫn] }.
   */
  function formatJson(text, options) {
    const opts = options || {};
    const indent = typeof opts.indent === 'string' ? opts.indent : ' '.repeat(opts.indent === undefined ? 2 : opts.indent);
    const stats = opts.stats || {};
    stats.decoded = 0;
    stats.expanded = 0;
    stats.repaired = [];
    const ctx = {
      indent: indent, minify: !!opts.minify, sortKeys: !!opts.sortKeys, expand: !!opts.expandStrings,
      ascii: !!opts.ascii, decodeEscapes: !!opts.decodeEscapes, repair: !!opts.repairTruncated, stats: stats
    };
    return writeNode(run(String(text), true), 0, ctx, '$');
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

  /** Parse JSON → cây giữ thứ tự key (OrderedObject) và nguyên văn số (RawNumber). Ném JsonSyntaxError nếu sai. */
  function parseOrdered(text) {
    return run(String(text), true);
  }

  return {
    parse: parse, tryParse: tryParse, parseOrdered: parseOrdered, format: formatJson, closeTruncated: closeTruncated,
    JsonSyntaxError: JsonSyntaxError, OrderedObject: OrderedObject, RawNumber: RawNumber
  };
}));
