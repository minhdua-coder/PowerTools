/*
 * from-string.js — chuyển một chuỗi (đã escape / bọc nháy, có thể nhiều lớp) về văn bản JSON.
 * Global `JsonFromString` trong trình duyệt, hoặc require trong Node.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./json-parser'));
  else root.JsonFromString = factory(root.JsonParser);
}(typeof self !== 'undefined' ? self : this, function (Parser) {
  'use strict';

  const MAX_LAYERS = 20;
  const RAW_CONTROL = { '\n': '\\n', '\r': '\\r', '\t': '\\t' };

  /** Gỡ một lớp escape kiểu JSON. Trả về null nếu text không phải nội dung chuỗi hợp lệ. */
  function unescapeOnce(text) {
    const r = Parser.tryParse('"' + text.replace(/[\n\r\t]/g, (c) => RAW_CONTROL[c]) + '"');
    return r.ok && r.value !== text ? r.value : null;
  }

  /** Như trên nhưng chấp nhận dấu " chưa escape và \' (chuỗi nháy đơn của JS/Python). */
  function unescapeLoose(text) {
    return unescapeOnce(text.replace(/\\[\s\S]|"/g, (m) => (m === '"' ? '\\"' : m === "\\'" ? "'" : m === '\\`' ? '`' : m)));
  }

  function decode(text, layers) {
    const cur = text.trim();
    const parsed = Parser.tryParse(cur);
    if (parsed.ok) {
      // Chuỗi JSON mà bên trong trông giống JSON thì gỡ tiếp; còn "hello" thì giữ nguyên.
      if (typeof parsed.value === 'string' && /^\s*[[{"\\]/.test(parsed.value) && layers < MAX_LAYERS) {
        return decode(parsed.value, layers + 1);
      }
      return { ok: true, json: cur, layers: layers };
    }
    const failure = { ok: false, error: parsed.error, layers: layers };
    if (layers >= MAX_LAYERS) return failure;

    const quote = cur.length > 1 && (cur[0] === "'" || cur[0] === '`') && cur[cur.length - 1] === cur[0];
    const body = quote ? cur.slice(1, -1) : cur;

    // '{\n "a": "x\\n"}' — literal in ra từ JS/Python: chỉ nhận nếu gỡ xong là JSON hợp lệ ngay.
    const direct = quote && Parser.tryParse(body).ok;
    if (!direct) {
      const loose = unescapeLoose(body);
      if (loose !== null && Parser.tryParse(loose).ok) return decode(loose, layers + 1);
    }
    if (quote) return decode(body, layers + 1);

    const strict = unescapeOnce(body);
    return strict === null ? failure : decode(strict, layers + 1);
  }

  /**
   * @param {string} text
   * @param {{sortKeys?: boolean, expandStrings?: boolean}} [options]
   * @returns {{ok: true, json: string, layers: number} | {ok: false, error: Error, layers: number}}
   */
  function fromString(text, options) {
    const r = decode(String(text), 0);
    if (r.ok) r.json = Parser.format(r.json, options);
    return r;
  }

  /** JSON → chuỗi đã escape. minify bỏ khoảng trắng nhưng vẫn giữ nguyên văn các số. */
  function toStringLiteral(text, options) {
    const r = Parser.tryParse(text);
    if (!r.ok) return { ok: false, error: r.error, layers: 0 };
    return { ok: true, text: JSON.stringify(options && options.minify ? minify(text) : text) };
  }

  function minify(text) {
    // text đã được kiểm tra hợp lệ: khoảng trắng nằm ngoài chuỗi đều bỏ được.
    return text.replace(/"(?:[^"\\]|\\.)*"|\s+/g, (m) => (m[0] === '"' ? m : ''));
  }

  return { fromString: fromString, toStringLiteral: toStringLiteral };
}));
