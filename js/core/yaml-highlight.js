/*
 * yaml-highlight.js — tô màu YAML theo dòng cho ô xem kết quả: key, chuỗi, số, true/false/null,
 * và nội dung khối `|` (chuỗi nhiều dòng). Trả về HTML đã escape, mỗi phần tử một dòng.
 * Global `YamlHighlight` trong trình duyệt, hoặc require trong Node.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.YamlHighlight = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const span = (cls, s) => '<span class="' + cls + '">' + esc(s) + '</span>';
  const QUOTED_RE = /^"(?:[^"\\]|\\.)*"?|^'(?:[^']|'')*'?/;
  const LIT_RE = /^(?:~|null|Null|NULL|true|True|TRUE|false|False|FALSE)$/;
  const NUM_RE = /^[-+]?(?:\d[\d_]*(?:\.\d*)?(?:[eE][-+]?\d+)?|\.\d+(?:[eE][-+]?\d+)?|\.(?:inf|Inf|INF|nan|NaN|NAN)|0x[0-9a-fA-F]+|0o[0-7]+)$/;
  const BLOCK_RE = /^[|>][-+]?\d?$/;

  function value(s) {
    if (!s) return '';
    const lead = s.match(/^\s*/)[0];
    const v = s.slice(lead.length);
    if (!v) return esc(s);
    const q = QUOTED_RE.exec(v);
    if (q && q[0].length === v.length) return esc(lead) + span('tk-str', v);
    if (v === '[]' || v === '{}') return esc(s);
    if (LIT_RE.test(v)) return esc(lead) + span('tk-lit', v);
    if (NUM_RE.test(v)) return esc(lead) + span('tk-num', v);
    if (BLOCK_RE.test(v)) return esc(lead) + span('tk-lit', v);
    return esc(lead) + span('tk-str', v);
  }

  /** Vị trí dấu ':' kết thúc key (sau nó là khoảng trắng hoặc hết dòng), -1 nếu dòng không có key. */
  function keyEnd(s) {
    const q = QUOTED_RE.exec(s);
    if (q && (s[0] === '"' || s[0] === "'")) return s[q[0].length] === ':' && /^(?:\s|$)/.test(s.slice(q[0].length + 1)) ? q[0].length : -1;
    const m = /:(?=\s|$)/.exec(s);
    return m ? m.index : -1;
  }

  /** @param {string[]} lines @returns {string[]} HTML từng dòng */
  function highlight(lines) {
    let blockIndent = -1; // đang ở trong khối `|`: dòng thụt sâu hơn mức này là nội dung chuỗi
    return lines.map((line) => {
      const indent = line.match(/^ */)[0].length;
      if (blockIndent >= 0) {
        if (line.trim() === '' || indent > blockIndent) return span('tk-str', line);
        blockIndent = -1;
      }
      let out = esc(line.slice(0, indent));
      let rest = line.slice(indent);
      let col = indent;
      // Dấu "- " của mảng, có thể lồng: "- - a".
      for (let m; (m = /^-(?: +|$)/.exec(rest)); ) {
        out += esc(m[0]);
        col += m[0].length;
        rest = rest.slice(m[0].length);
      }
      if (/^\? /.test(rest)) return out + esc('? ') + span('tk-key', rest.slice(2));
      const k = keyEnd(rest);
      let val = rest;
      let owner = indent; // mức thụt của node sở hữu khối `|`
      if (k >= 0) {
        out += span('tk-key', rest.slice(0, k)) + ':';
        val = rest.slice(k + 1);
        owner = col;
      } else if (/^: ?/.test(rest)) {
        out += ':';
        val = rest.slice(1);
      } else if (col > indent) {
        owner = col - 2;
      }
      if (BLOCK_RE.test(val.trim())) blockIndent = owner;
      return out + value(val);
    });
  }

  return { highlight: highlight };
}));
