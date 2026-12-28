/*
 * json-sync.js — chế độ xem đồng bộ JSON ↔ YAML: tìm vị trí của từng giá trị theo đường dẫn
 * (["documents", 0, "type"]) trong văn bản JSON gốc, để chọn một khối bên này thì tô khối tương ứng bên kia.
 * Đọc được JSON thường, JSON bị escape thành chuỗi (nhiều lớp, \" hoặc \u0022), JSON lồng trong chuỗi
 * và JSON bị cắt cụt — như tab Format/YAML nhận. Vị trí luôn tính trên văn bản người dùng dán vào.
 * Global `JsonSync` trong trình duyệt, hoặc require trong Node.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./json-parser'));
  else root.JsonSync = factory(root.JsonParser);
}(typeof self !== 'undefined' ? self : this, function (Parser) {
  'use strict';

  const MAX_LAYERS = 20;
  const ESC = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', "'": "'", '`': '`' };

  /** Khoá của một đường dẫn, dùng làm key cho Map. */
  const keyOf = (path) => JSON.stringify(path);

  class Fail extends Error {}

  /**
   * Gỡ escape kiểu JSON và giữ bản đồ vị trí: ký tự thứ k của chuỗi đã gỡ nằm ở [starts[k], ends[k]) của văn bản gốc.
   * Dấu " chưa escape được giữ nguyên (như from-string nhận). Trả về null nếu gặp escape sai.
   */
  function unescapeMapped(raw, base) {
    let text = '';
    const starts = [];
    const ends = [];
    for (let i = 0; i < raw.length; ) {
      const c = raw[i];
      if (c !== '\\') { text += c; starts.push(base + i); ends.push(base + i + 1); i++; continue; }
      const e = raw[i + 1];
      if (e === 'u') {
        const hex = raw.slice(i + 2, i + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
        text += String.fromCharCode(parseInt(hex, 16));
        starts.push(base + i); ends.push(base + i + 6); i += 6;
      } else if (e !== undefined && ESC[e] !== undefined) {
        text += ESC[e]; starts.push(base + i); ends.push(base + i + 2); i += 2;
      } else return null;
    }
    return { text, starts, ends };
  }

  /**
   * Quét JSON hợp lệ, ghi lại vị trí mỗi giá trị. Với thành viên của object, vị trí tính từ key tới hết giá trị.
   * @param {string} text  văn bản cần quét (có thể là chuỗi đã gỡ escape)
   * @param {(i: number) => number} toStart  đổi vị trí trong text → vị trí trong văn bản gốc (đầu ký tự)
   * @param {(i: number) => number} toEnd    như trên, cho cuối ký tự i-1 (vị trí kết thúc)
   */
  function scan(text, path, nodes, opts, toStart, toEnd, depth) {
    const n = text.length;
    let i = 0;
    const ws = () => { while (i < n && (text[i] === ' ' || text[i] === '\n' || text[i] === '\r' || text[i] === '\t')) i++; };
    const expect = (c) => { ws(); if (text[i] !== c) throw new Fail(); i++; };
    const record = (p, s, e) => nodes.push({ path: p, start: toStart(s), end: toEnd(e) });

    function str() {
      const s = i;
      i++;
      while (i < n && text[i] !== '"') {
        if (text[i] === '\\') i++;
        i++;
      }
      if (i >= n) throw new Fail();
      i++;
      return { s, e: i };
    }

    function value(p, d) {
      ws();
      if (d > 500) throw new Fail();
      const s = i;
      const c = text[i];
      if (c === '{') {
        i++; ws();
        if (text[i] === '}') { i++; return { s, e: i }; }
        for (;;) {
          ws();
          if (text[i] !== '"') throw new Fail();
          const k = str();
          const key = JSON.parse(text.slice(k.s, k.e));
          expect(':');
          const cp = p.concat(key);
          const v = value(cp, d + 1);
          record(cp, k.s, v.e);
          ws();
          if (text[i] === ',') { i++; continue; }
          if (text[i] === '}') { i++; break; }
          throw new Fail();
        }
        return { s, e: i };
      }
      if (c === '[') {
        i++; ws();
        if (text[i] === ']') { i++; return { s, e: i }; }
        for (let k = 0; ; k++) {
          const cp = p.concat(k);
          const v = value(cp, d + 1);
          record(cp, v.s, v.e);
          ws();
          if (text[i] === ',') { i++; continue; }
          if (text[i] === ']') { i++; break; }
          throw new Fail();
        }
        return { s, e: i };
      }
      if (c === '"') {
        const t = str();
        if (opts.expandStrings || d === 0) nested(text, t.s + 1, t.e - 1, p, d === 0);
        return { s: t.s, e: t.e };
      }
      const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i, i + 400));
      if (!m) throw new Fail();
      i += m[0].length;
      return { s, e: i };
    }

    /** Chuỗi chứa JSON (object/array, hoặc cả một lớp chuỗi ở gốc): quét bên trong, vị trí đổi về văn bản gốc. */
    function nested(src, from, to, p, isRoot) {
      const inner = unescapeMapped(src.slice(from, to), from);
      if (!inner) return;
      const looks = isRoot ? /^\s*[[{"\\]/ : /^\s*[[{]/;
      if (!looks.test(inner.text) || depth >= MAX_LAYERS) return;
      if (!Parser.tryParse(inner.text).ok) return;
      const sub = [];
      try {
        scan(inner.text, p, sub, opts, (k) => toStart(inner.starts[k]), (k) => toEnd(inner.ends[k - 1]), depth + 1);
      } catch (err) {
        if (err instanceof Fail) return;
        throw err;
      }
      sub.forEach((x) => nodes.push(x));
    }

    const v = value(path, 0);
    ws();
    if (i !== n) throw new Fail();
    return v;
  }

  function tryScan(text, opts, toStart, toEnd, depth) {
    const nodes = [];
    try {
      const v = scan(text, [], nodes, opts, toStart, toEnd, depth);
      nodes.push({ path: [], start: toStart(v.s), end: toEnd(v.e) });
      return nodes;
    } catch (err) {
      if (err instanceof Fail) return null;
      throw err;
    }
  }

  /** Không phải JSON trực tiếp: thử coi cả khối là nội dung một chuỗi bị escape (có hoặc không có nháy bọc). */
  function unwrap(text, opts, toStart, toEnd, depth) {
    if (depth >= MAX_LAYERS) return null;
    const lead = text.length - text.trimStart().length;
    const cur = text.trim();
    const q = cur[0];
    const quoted = cur.length > 1 && (q === "'" || q === '`' || q === '"') && cur[cur.length - 1] === q;
    const from = lead + (quoted ? 1 : 0);
    const inner = unescapeMapped(text.slice(from, lead + cur.length - (quoted ? 1 : 0)), from);
    if (!inner || inner.text === text) return null;
    const ts = (k) => toStart(inner.starts[k]);
    const te = (k) => toEnd(inner.ends[k - 1]);
    return tryScan(inner.text, opts, ts, te, depth + 1) || unwrap(inner.text, opts, ts, te, depth + 1);
  }

  /**
   * @param {string} text  nội dung ô JSON
   * @param {{expandStrings?: boolean, repairTruncated?: boolean}} [options]
   * @returns {{nodes: {path: (string|number)[], start: number, end: number}[], byPath: Map<string, {start: number, end: number}>} | null}
   *   null khi không đọc được cấu trúc (lúc đó không đồng bộ).
   */
  function locate(text, options) {
    const opts = Object.assign({}, options);
    const src = String(text);
    const id = (k) => k;
    let nodes = tryScan(src, opts, id, id, 0) || unwrap(src, opts, id, id, 0);
    if (!nodes && opts.repairTruncated) {
      // Bị cắt cụt: tự đóng ngoặc chỉ thêm (hoặc bớt) ở cuối, nên vị trí phần đầu vẫn đúng.
      const lead = src.length - src.trimStart().length;
      const fixed = Parser.closeTruncated(src.trim());
      if (fixed !== null) {
        const clamp = (k) => Math.min(lead + k, src.length);
        nodes = tryScan(fixed, opts, clamp, clamp, 0);
      }
    }
    if (!nodes) return null;
    nodes.sort((a, b) => a.start - b.start || b.end - a.end);
    const byPath = new Map();
    nodes.forEach((x) => { if (!byPath.has(keyOf(x.path))) byPath.set(keyOf(x.path), x); });
    return { nodes, byPath };
  }

  /** Giá trị sâu nhất chứa vị trí con trỏ (con trỏ ngay sau giá trị vẫn tính). */
  function pathAt(located, offset) {
    let best = null;
    for (const x of located.nodes) {
      if (x.start > offset) break;
      if (offset <= x.end && (!best || x.path.length > best.path.length || (x.path.length === best.path.length && x.end - x.start < best.end - best.start))) best = x;
    }
    return best ? best.path : null;
  }

  /** Tìm theo đường dẫn; không có thì lùi về cha gần nhất có mặt (ví dụ JSON lồng chưa mở bên này). */
  function find(map, path) {
    for (let p = path.slice(); ; p.pop()) {
      const hit = map.get(keyOf(p));
      if (hit) return { path: p, range: hit };
      if (!p.length) return null;
    }
  }

  /**
   * Bản đồ dòng YAML → đường dẫn sâu nhất có mặt trên dòng đó.
   * @param {Map<string, {start: number, end: number, path: Array}>} lines  từ JsonYaml.toYaml(...).paths
   */
  function lineIndex(lines, count) {
    const out = new Array(count).fill(null);
    const list = Array.from(lines.values()).sort((a, b) => a.path.length - b.path.length);
    list.forEach((r) => { for (let k = r.start; k <= r.end && k < count; k++) out[k] = r.path; });
    return out;
  }

  const IDENT_RE = /^[A-Za-z_$][\w$]*$/;

  /**
   * Đường dẫn (["documents", 0, "type"]) → chữ để copy.
   * style 'dot' (mặc định): documents[0].type; key có ký tự lạ ghi ["a b"].
   * style 'jsonpath': $.documents[0].type; key lạ ghi ['a b'].
   * style 'jq': .documents[0].type; key lạ ghi ["a b"].
   * style 'pointer': /documents/0/type (JSON Pointer, ~ → ~0, / → ~1).
   */
  function formatPath(path, style) {
    if (style === 'pointer') return path.map((k) => '/' + String(k).replace(/~/g, '~0').replace(/\//g, '~1')).join('');
    const jp = style === 'jsonpath';
    const jq = style === 'jq';
    let out = jp ? '$' : '';
    path.forEach((k) => {
      if (typeof k === 'number') out += (jq && !out ? '.' : '') + '[' + k + ']';
      else if (IDENT_RE.test(k)) out += (out || jq ? '.' : '') + k;
      else if (jq) out += (out ? '' : '.') + '[' + JSON.stringify(k) + ']';
      else out += jp ? "['" + k.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "']" : '[' + JSON.stringify(k) + ']';
    });
    return out;
  }

  return { locate, pathAt, find, lineIndex, keyOf, unescapeMapped, formatPath };
}));
