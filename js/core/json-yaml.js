/*
 * json-yaml.js — JSON → YAML cho tab YAML. Đầu vào đi qua cùng bước xử lý của tab Format
 * (JSON bị escape, \uXXXX, JSON lồng trong chuỗi, JSON bị cắt cụt), rồi ghi ra YAML dễ đọc:
 * giữ thứ tự key và nguyên văn số, chuỗi nhiều dòng ghi dạng khối `|`, chỉ đặt nháy khi cần.
 * Global `JsonYaml` trong trình duyệt, hoặc require trong Node.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./json-parser'), require('./json-format'));
  else root.JsonYaml = factory(root.JsonParser, root.JsonFormat);
}(typeof self !== 'undefined' ? self : this, function (Parser, Format) {
  'use strict';

  const STEP = 2;
  // Chữ mà YAML (1.1 hoặc 1.2) đọc thành null/boolean nếu để trần.
  const RESERVED_RE = /^(?:~|null|Null|NULL|true|True|TRUE|false|False|FALSE|y|Y|yes|Yes|YES|n|N|no|No|NO|on|On|ON|off|Off|OFF|=|<<)$/;
  // Bắt đầu giống số, ngày giờ, .inf/.nan: luôn đặt nháy để không bị đọc thành số.
  const NUMBERISH_RE = /^[-+]?(?:\d|\.\d|\.(?:inf|Inf|INF|nan|NaN|NAN)$)/;
  const INDICATOR_RE = /^[-?:,[\]{}#&*!|>'"%@`]/;
  // Ký tự YAML không cho viết trần: điều khiển, DEL, C1, BOM, U+FFFE/FFFF, surrogate lẻ.
  // U+2028/2029 cũng vào đây vì YAML 1.1 coi là xuống dòng.
  const NONPRINT_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?:^|[^\ud800-\udbff])[\udc00-\udfff]/;

  function hex4(c) { return '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'); }

  /** Chuỗi nháy kép: cú pháp chuỗi JSON cũng là chuỗi nháy kép hợp lệ của YAML. */
  function quote(s) {
    return JSON.stringify(s).replace(/[\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/g, hex4);
  }

  function isPlainSafe(s) {
    return s.length > 0 && s === s.trim() && !INDICATOR_RE.test(s) && !RESERVED_RE.test(s) && !NUMBERISH_RE.test(s) &&
      !/[\n\r\t]/.test(s) && !NONPRINT_RE.test(s) && s.indexOf(': ') === -1 && s.indexOf(' #') === -1 && !/:$/.test(s);
  }

  function writeKey(key) {
    return isPlainSafe(key) ? key : quote(key);
  }

  /**
   * Chuỗi nhiều dòng → khối `|` (giữ nguyên xuống dòng). Trả về null nếu không ghi được dạng khối an toàn.
   * @param {string} s
   * @param {number} contentIndent  số dấu cách trước mỗi dòng nội dung
   */
  function literalBlock(s, contentIndent) {
    if (s.indexOf('\n') === -1 || /[\r]/.test(s) || NONPRINT_RE.test(s) || !s.trim()) return null;
    const body = s.replace(/\n+$/, '');
    const trailing = s.length - body.length;
    // Dòng đầu trống hoặc bắt đầu bằng khoảng trắng cần chỉ số thụt lề: dùng nháy kép cho chắc.
    if (/^\s/.test(body)) return null;
    const head = trailing === 0 ? '|-' : trailing === 1 ? '|' : '|+';
    const pad = ' '.repeat(contentIndent);
    const lines = (trailing > 1 ? body + '\n'.repeat(trailing - 1) : body).split('\n');
    return head + '\n' + lines.map((l) => (l === '' ? '' : pad + l)).join('\n');
  }

  /** Số mũ ghi kèm dấu chấm và dấu của mũ (1e5 → 1.0e+5) để cả YAML 1.1 lẫn 1.2 đọc ra số; số khác giữ nguyên văn. */
  function yamlNumber(raw) {
    const m = /^(-?\d+)(\.\d+)?[eE]([+-]?)(\d+)$/.exec(raw);
    if (!m) return raw;
    return m[1] + (m[2] || '.0') + 'e' + (m[3] || '+') + m[4];
  }

  function writeScalar(node, contentIndent) {
    if (node === null) return 'null';
    if (node === true || node === false) return String(node);
    if (node instanceof Parser.RawNumber) return yamlNumber(node.raw);
    const s = String(node);
    if (isPlainSafe(s)) return s;
    return literalBlock(s, contentIndent) || quote(s);
  }

  function isCollection(node) {
    return node instanceof Parser.OrderedObject || Array.isArray(node);
  }
  function isEmpty(node) {
    return node instanceof Parser.OrderedObject ? node.entries.length === 0 : node.length === 0;
  }

  const countLines = (s) => { let n = 1; for (let k = s.indexOf('\n'); k !== -1; k = s.indexOf('\n', k + 1)) n++; return n; };

  /**
   * Giá trị đứng sau "key:" hoặc "- ": phần ghi cùng dòng (kể cả dấu cách đầu) và các dòng sau.
   * at: (tuỳ chọn) { map, path, line } — ghi lại dòng của từng giá trị con để xem đồng bộ với JSON.
   */
  function writeValue(node, indent, at) {
    if (isCollection(node)) {
      if (isEmpty(node)) return ' ' + (Array.isArray(node) ? '[]' : '{}');
      return '\n' + writeBlock(node, indent, at && { map: at.map, path: at.path, line: at.line + 1 });
    }
    return ' ' + writeScalar(node, indent);
  }

  /** Object/array khác rỗng, mỗi dòng thụt `indent` dấu cách. */
  function writeBlock(node, indent, at) {
    const pad = ' '.repeat(indent);
    let line = at ? at.line : 0;
    const child = (key, offset) => at && { map: at.map, path: at.path.concat(key), line: line + offset };
    const mark = (c, s) => {
      const n = countLines(s);
      if (c) c.map.set(JSON.stringify(c.path), { start: line, end: line + n - 1, path: c.path });
      line += n;
      return s;
    };
    if (Array.isArray(node)) {
      return node.map((item, k) => {
        const c = child(k, 0);
        if (isCollection(item) && !isEmpty(item)) {
          // Dạng gọn: "- key: v" / "- - v", các dòng sau thẳng hàng với phần sau "- ".
          return mark(c, pad + '- ' + writeBlock(item, indent + STEP, c).slice(indent + STEP));
        }
        return mark(c, pad + '-' + writeValue(item, indent + STEP, c));
      }).join('\n');
    }
    return node.entries.map((e) => {
      const key = writeKey(e[0]);
      // Key quá dài (hơn 1024 ký tự) phải viết dạng "? key".
      if (key.length > 1024) {
        const c = child(e[0], 1);
        return mark(c, pad + '? ' + quote(e[0]) + '\n' + pad + ':' + writeValue(e[1], indent + STEP, c));
      }
      const c = child(e[0], 0);
      // Mảng dưới key thụt thêm một bậc, cho dễ đọc.
      return mark(c, pad + key + ':' + writeValue(e[1], indent + STEP, c));
    }).join('\n');
  }

  /**
   * Cây đã parse (Parser.parseOrdered) → văn bản YAML, kết thúc bằng xuống dòng.
   * @param {Map} [paths]  nếu có: điền đường dẫn → { start, end, path } (chỉ số dòng, 0-based) của từng giá trị
   */
  function treeToYaml(tree, paths) {
    const at = paths ? { map: paths, path: [], line: 0 } : null;
    const out = isCollection(tree) ? (isEmpty(tree) ? (Array.isArray(tree) ? '[]' : '{}') : writeBlock(tree, 0, at)) : writeScalar(tree, STEP);
    if (paths) paths.set('[]', { start: 0, end: countLines(out) - 1, path: [] });
    return out + '\n';
  }

  /**
   * @param {string} text  JSON (có thể bị escape, lồng, cắt cụt như tab Format nhận)
   * @param {{sortKeys?: boolean, expandStrings?: boolean, decodeEscapes?: boolean, repairTruncated?: boolean}} [options]
   * @returns kết quả của JsonFormat.formatText, thêm `yaml` và `paths` (đường dẫn → dòng, xem treeToYaml) khi ok
   */
  function toYaml(text, options) {
    const opts = Object.assign({}, options, { indent: 2, minify: false, ascii: false });
    const r = Format.formatText(text, opts);
    if (!r.ok) return r;
    const paths = new Map();
    return Object.assign({}, r, { yaml: treeToYaml(Parser.parseOrdered(r.json), paths), paths: paths });
  }

  return { toYaml: toYaml, treeToYaml: treeToYaml };
}));
