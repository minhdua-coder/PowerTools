/*
 * fold.js — tìm các khối thu gọn được trong JSON (object/array trải trên nhiều dòng) và YAML
 * (key có nội dung con, phần tử "- " nhiều dòng, khối chuỗi `|`), để ô kết quả cho bấm ▸/▾.
 * Global `Fold` trong trình duyệt, hoặc require trong Node.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Fold = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * @typedef {{start: number, end: number, kind: 'object'|'array'|'text', count: number,
   *   depth: number, id: string, closer?: string}} Range
   *   start/end: chỉ số dòng (0-based) của dòng mở và dòng cuối của khối.
   *   closer: (JSON) phần dòng cuối từ dấu đóng trở đi, ví dụ "}," — hiện sau dấu … khi thu gọn.
   *   depth: số khối bao ngoài (khối gốc của JSON là 0; key cấp trên cùng của YAML là 1, cho hai bên cùng nghĩa "cấp").
   */

  /** JSON nhiều dòng → các khối. Chịu được JSON lỗi: chỉ khối đóng đủ mới được tính. */
  function jsonRanges(lines) {
    const out = [];
    const stack = [];
    let inStr = false;
    let escNext = false;
    for (let li = 0; li < lines.length; li++) {
      const s = lines[li];
      for (let ci = 0; ci < s.length; ci++) {
        const c = s[ci];
        if (inStr) {
          if (escNext) escNext = false;
          else if (c === '\\') escNext = true;
          else if (c === '"') inStr = false;
          continue;
        }
        if (c === ' ' || c === '\t' || c === '\r') continue;
        const top = stack[stack.length - 1];
        if (c === '}' || c === ']') {
          if (!top) continue;
          stack.pop();
          if (li > top.line) {
            out.push({ start: top.line, end: li, kind: top.kind, count: top.hasItem ? top.commas + 1 : 0, closer: s.slice(ci).trimEnd() });
          }
          continue;
        }
        if (top) {
          if (c === ',') { top.commas++; continue; }
          top.hasItem = true;
        }
        if (c === '"') inStr = true;
        else if (c === '{' || c === '[') stack.push({ line: li, kind: c === '{' ? 'object' : 'array', commas: 0, hasItem: false });
      }
    }
    return finish(out, lines, false);
  }

  const indentOf = (s) => s.match(/^ */)[0].length;
  const blank = (s) => s.trim() === '';
  const BLOCK_RE = /(?:^|[:\s-])[|>][-+]?\d?\s*$/;

  /** Phần sau các dấu "- " ở đầu dòng: { col, rest, dashes }. */
  function afterDashes(s) {
    let col = indentOf(s);
    let rest = s.slice(col);
    let dashes = 0;
    for (let m; (m = /^-(?: +|$)/.exec(rest)); ) { col += m[0].length; rest = rest.slice(m[0].length); dashes++; }
    return { col, rest, dashes };
  }
  const hasKey = (rest) => /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#'"][^#]*?):(?:\s|$)/.test(rest) || /^\? /.test(rest);

  /** YAML (thụt bằng dấu cách) → các khối. */
  function yamlRanges(lines) {
    const out = [];
    const n = lines.length;
    let skipUntil = -1; // nội dung khối `|` không mở khối con
    for (let i = 0; i < n; i++) {
      if (i <= skipUntil || blank(lines[i]) || /^\s*#/.test(lines[i])) continue;
      const line = lines[i];
      const ind = indentOf(line);
      const head = afterDashes(line);
      const isBlock = BLOCK_RE.test(line.replace(/\s+#.*$/, ''));
      // Khối con: các dòng sau thụt sâu hơn (hoặc trống). Riêng "key:" có thể có "- " ngay cùng cột ngay dưới.
      let j = i + 1;
      let last = i;
      const sameColDash = /:\s*$/.test(line) && !isBlock && head.dashes === 0;
      while (j < n) {
        const l = lines[j];
        if (blank(l)) { j++; continue; }
        const li = indentOf(l);
        if (li > ind || (sameColDash && li === ind && /^-(?: |$)/.test(l.slice(li)))) { last = j; j++; continue; }
        break;
      }
      if (isBlock) skipUntil = last;
      if (last === i) continue;
      // Đếm phần tử con trực tiếp.
      let kind = 'object';
      let count = 0;
      if (isBlock) { kind = 'text'; count = last - i; }
      else {
        let childInd = -1;
        for (let k = i + 1; k <= last; k++) {
          if (blank(lines[k])) continue;
          const ki = indentOf(lines[k]);
          if (childInd < 0) childInd = ki;
          if (ki !== childInd) continue;
          const body = lines[k].slice(ki);
          if (/^-(?: |$)/.test(body)) { kind = 'array'; count++; }
          else if (hasKey(body) || /^: ?/.test(body)) count++;
        }
        // "- a: 1" + các key thẳng cột phía dưới: key trên dòng mở cũng là một key của phần tử.
        if (head.dashes > 0 && kind === 'object' && hasKey(head.rest)) count++;
        // "- - 1" + "  - 2": mảng lồng bắt đầu ngay dòng mở.
        if (head.dashes > 1 && kind === 'array') count++;
      }
      out.push({ start: i, end: last, kind, count });
    }
    return finish(out, lines, true);
  }

  /** Một dòng một khối (giữ khối lớn nhất), tính depth và id ổn định để giữ trạng thái khi nội dung đổi nhẹ. */
  function finish(list, lines, yaml) {
    const byStart = new Map();
    list.forEach((r) => { const o = byStart.get(r.start); if (!o || r.end > o.end) byStart.set(r.start, r); });
    const ranges = Array.from(byStart.values()).sort((a, b) => a.start - b.start || b.end - a.end);
    const stack = [];
    const seen = new Map();
    ranges.forEach((r) => {
      while (stack.length && stack[stack.length - 1].end < r.start) stack.pop();
      const parent = stack[stack.length - 1];
      r.depth = stack.length + (yaml ? 1 : 0);
      const base = (parent ? parent.id : '') + '/' + lines[r.start].trim();
      const k = seen.get(base) || 0;
      seen.set(base, k + 1);
      r.id = base + '#' + k;
      stack.push(r);
    });
    return ranges;
  }

  /** @param {string[]} lines @param {'json'|'yaml'} lang @returns {Range[]} */
  function ranges(lines, lang) {
    return lang === 'yaml' ? yamlRanges(lines) : jsonRanges(lines);
  }

  /** Nhãn số lượng: "3 keys", "1 item", "4 lines". */
  function label(r) {
    const word = r.kind === 'array' ? 'item' : r.kind === 'text' ? 'line' : 'key';
    return r.count + ' ' + word + (r.count === 1 ? '' : 's');
  }

  return { ranges: ranges, label: label };
}));
