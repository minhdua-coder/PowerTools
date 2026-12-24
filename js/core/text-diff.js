/*
 * text-diff.js — so sánh hai văn bản theo dòng, giống git diff.
 *
 *  - Thuật toán dòng: Histogram (như `git diff --diff-algorithm=histogram`): khớp trước các dòng hiếm
 *    nhất ở hai bên rồi chia đôi vùng, vùng nào không còn dòng hiếm thì dùng Myers (O(ND), bộ nhớ tuyến tính).
 *    Kết quả dễ đọc hơn Myers thuần khi có dòng lặp lại như `}` hay dòng trống.
 *  - Trượt khối thêm/xoá đến vị trí dễ đọc (gần với heuristic của git: ưu tiên kết thúc trước dòng trống).
 *  - Ghép dòng xoá với dòng thêm giống nhau nhất trong cùng một chỗ sửa, rồi so trong dòng theo từ hoặc
 *    theo ký tự (Myers + gộp mảnh nhỏ kiểu semantic cleanup của diff-match-patch).
 *  - Đánh dấu khối dòng bị di chuyển (giống `git diff --color-moved`).
 *
 * Chạy được trong trình duyệt (global `TextDiff`) lẫn Node (require).
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TextDiff = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAX_CHAIN = 64;          // dòng xuất hiện nhiều hơn số này trong vùng thì không dùng làm mốc (như git)
  var MYERS_BUDGET = 4e7;      // giới hạn số bước Myers cho một vùng; vượt thì coi cả vùng là khác
  var PAIR_DP_LIMIT = 40000;   // số cặp (xoá × thêm) tối đa để ghép dòng bằng quy hoạch động
  var PAIR_MIN_SIMILARITY = 0.4;
  var MOVED_MIN_CHARS = 20;    // khối di chuyển phải có ít nhất chừng này chữ/số (git dùng 20)
  var INLINE_MAX_TOKENS = 4000;

  var RE_ALNUM = /[\p{L}\p{N}]/gu;
  var RE_TOKEN = /[\p{L}\p{N}\p{M}_]+|\s+|[^\s\p{L}\p{N}\p{M}_]/gu;

  /* ------------------------------------------------------------ dòng & khoá so sánh */

  /** Tách dòng, chấp nhận \r\n, \r, \n. Ghi nhận kiểu xuống dòng và việc thiếu xuống dòng ở cuối. */
  function splitLines(text) {
    if (text === '') return { lines: [], eol: '', noFinalNewline: false };
    var crlf = (text.match(/\r\n/g) || []).length;
    var lf = (text.match(/\n/g) || []).length - crlf;
    var cr = (text.match(/\r(?!\n)/g) || []).length;
    var eol = crlf && !lf && !cr ? 'CRLF' : lf && !crlf && !cr ? 'LF' : cr && !crlf && !lf ? 'CR' : crlf || lf || cr ? 'mixed' : '';
    var lines = text.split(/\r\n|\r|\n/);
    var noFinalNewline = lines[lines.length - 1] !== '';
    if (!noFinalNewline) lines.pop();
    return { lines: lines, eol: eol, noFinalNewline: noFinalNewline };
  }

  /** Khoá dùng để so hai dòng, theo tuỳ chọn bỏ qua. Văn bản hiển thị vẫn là bản gốc. */
  function keyFn(o) {
    var nfc = o.normalizeUnicode !== false && typeof ''.normalize === 'function';
    var ws = o.ignoreWhitespace || 'none';
    var lower = !!o.ignoreCase;
    return function (s) {
      if (nfc) s = s.normalize('NFC');
      if (ws === 'all') s = s.replace(/\s+/g, '');
      else if (ws === 'change') s = s.replace(/\s+/g, ' ').trim();
      else if (ws === 'trailing') s = s.replace(/\s+$/, '');
      if (lower) s = s.toLowerCase();
      return s;
    };
  }

  function intern(list, key, ids) {
    var out = new Int32Array(list.length);
    for (var i = 0; i < list.length; i++) {
      var k = key(list[i], i);
      var id = ids.get(k);
      if (id === undefined) { id = ids.size; ids.set(k, id); }
      out[i] = id;
    }
    return out;
  }

  /* ------------------------------------------------------------ Myers (bộ nhớ tuyến tính) */

  /**
   * Tìm "middle snake" của vùng a[a0,a1) × b[b0,b1). Trả về [x0, y0, x1, y1] (toạ độ tuyệt đối) hoặc null nếu vượt ngân sách.
   */
  function middleSnake(a, a0, a1, b, b0, b1, vf, vb, budget) {
    var N = a1 - a0, M = b1 - b0, delta = N - M, odd = (delta & 1) !== 0;
    var off = N + M + 1;
    var max = Math.ceil((N + M) / 2);
    vf[off + 1] = 0; vb[off + 1] = 0;
    var steps = 0;
    for (var d = 0; d <= max; d++) {
      steps += 2 * d + 1;
      if (steps * 2 > budget.left) return null;
      var k, x, y, x0;
      for (k = -d; k <= d; k += 2) {
        x = (k === -d || (k !== d && vf[off + k - 1] < vf[off + k + 1])) ? vf[off + k + 1] : vf[off + k - 1] + 1;
        y = x - k;
        x0 = x;
        while (x < N && y < M && a[a0 + x] === b[b0 + y]) { x++; y++; }
        vf[off + k] = x;
        var kb = delta - k;
        if (odd && kb >= -(d - 1) && kb <= d - 1 && x + vb[off + kb] >= N) {
          budget.left -= steps * 2;
          return [a0 + x0, b0 + x0 - k, a0 + x, b0 + y];
        }
      }
      for (k = -d; k <= d; k += 2) {
        x = (k === -d || (k !== d && vb[off + k - 1] < vb[off + k + 1])) ? vb[off + k + 1] : vb[off + k - 1] + 1;
        y = x - k;
        x0 = x;
        while (x < N && y < M && a[a1 - 1 - x] === b[b1 - 1 - y]) { x++; y++; }
        vb[off + k] = x;
        var kf = delta - k;
        if (!odd && kf >= -d && kf <= d && x + vf[off + kf] >= N) {
          budget.left -= steps * 2;
          return [a1 - x, b1 - y, a1 - x0, b1 - x0 + k];
        }
      }
    }
    return null;
  }

  /** Myers cho một vùng, ghi kết quả vào matchA. Trả về false nếu phải bỏ cuộc (vùng coi như khác hết). */
  function myers(a, b, matchA, a0, a1, b0, b1) {
    var size = 2 * ((a1 - a0) + (b1 - b0)) + 4;
    var vf = new Int32Array(size), vb = new Int32Array(size);
    var budget = { left: MYERS_BUDGET };
    var exact = true;
    var stack = [a0, a1, b0, b1];
    while (stack.length) {
      b1 = stack.pop(); b0 = stack.pop(); a1 = stack.pop(); a0 = stack.pop();
      while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) { matchA[a0++] = b0++; }
      while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) { matchA[--a1] = --b1; }
      if (a0 === a1 || b0 === b1) continue;
      var s = middleSnake(a, a0, a1, b, b0, b1, vf, vb, budget);
      if (!s || (s[0] === a0 && s[1] === b0 && s[2] === a0) || (s[2] === a1 && s[3] === b1 && s[0] === a1)) { exact = false; continue; }
      for (var x = s[0], y = s[1]; x < s[2]; x++, y++) matchA[x] = y;
      stack.push(a0, s[0], b0, s[1], s[2], a1, s[3], b1);
    }
    return exact;
  }

  /* ------------------------------------------------------------ Histogram */

  function histogram(a, b, idCount) {
    var n = a.length, m = b.length;
    var matchA = new Int32Array(n).fill(-1);
    var head = new Int32Array(idCount), cnt = new Int32Array(idCount), stamp = new Int32Array(idCount);
    var next = new Int32Array(n);
    var cur = 0;
    var exact = true;
    var stack = [0, n, 0, m];
    while (stack.length) {
      var b1 = stack.pop(), b0 = stack.pop(), a1 = stack.pop(), a0 = stack.pop();
      // Như git, histogram không cắt trước phần đầu/cuối giống nhau: cắt vậy dễ ghép nhầm đuôi "return; }"
      // của khối này với khối khác. Dòng hiếm nhất mới là mốc.
      if (a0 === a1 || b0 === b1) continue;

      cur++;
      for (var i = a1 - 1; i >= a0; i--) {
        var id = a[i];
        if (stamp[id] !== cur) { stamp[id] = cur; head[id] = -1; cnt[id] = 0; }
        next[i] = head[id]; head[id] = i; cnt[id]++;
      }

      var bestLen = 0, bestA = -1, bestB = -1, bestCnt = MAX_CHAIN + 1, common = false;
      for (var bi = b0; bi < b1;) {
        var bid = b[bi], np = bi + 1;
        if (stamp[bid] === cur) {
          common = true;
          var c0 = cnt[bid];
          if (c0 <= MAX_CHAIN && c0 <= bestCnt) {
            for (var ai = head[bid]; ai !== -1; ai = next[ai]) {
              var as = ai, bs = bi, ae = ai + 1, be = bi + 1, rc = c0, c;
              while (as > a0 && bs > b0 && a[as - 1] === b[bs - 1]) { as--; bs--; c = cnt[a[as]]; if (c < rc) rc = c; }
              while (ae < a1 && be < b1 && a[ae] === b[be]) { c = cnt[a[ae]]; if (c < rc) rc = c; ae++; be++; }
              if (bestLen < ae - as || rc < bestCnt) { bestLen = ae - as; bestA = as; bestB = bs; bestCnt = rc; }
              if (np < be) np = be;
            }
          }
        }
        bi = np;
      }

      if (bestLen > 0) {
        for (var t = 0; t < bestLen; t++) matchA[bestA + t] = bestB + t;
        stack.push(a0, bestA, b0, bestB, bestA + bestLen, a1, bestB + bestLen, b1);
      } else if (common) {
        // Chỉ còn các dòng quá phổ biến: dùng Myers cho vùng này.
        if (!myers(a, b, matchA, a0, a1, b0, b1)) exact = false;
      }
    }
    return { matchA: matchA, exact: exact };
  }

  /* ------------------------------------------------------------ dựng các khối */

  /** matchA → dãy khối luân phiên: eq, change, eq, …, eq (eq có thể dài 0). */
  function toBlocks(matchA, n, m) {
    var blocks = [];
    var i = 0, j = 0;
    while (true) {
      var eq = { type: 'eq', a: i, b: j, len: 0 };
      while (i < n && j < m && matchA[i] === j) { i++; j++; eq.len++; }
      blocks.push(eq);
      if (i >= n && j >= m) break;
      var ch = { type: 'change', a: i, b: j, delLen: 0, insLen: 0 };
      while (i < n && matchA[i] === -1) { i++; ch.delLen++; }
      while (j < m && (i >= n || matchA[i] !== j)) { j++; ch.insLen++; }
      // các dòng xoá có thể nằm sau dòng thêm (matchA[i] > j), gom tiếp cho đủ
      while (i < n && matchA[i] === -1) { i++; ch.delLen++; }
      blocks.push(ch);
    }
    return blocks;
  }

  function isBlank(s) { return !s || /^\s*$/.test(s); }
  function indentOf(s) { var m = /^[ \t]*/.exec(s); return m[0].replace(/\t/g, '    ').length; }

  /** Điểm cho vị trí khối p..p+len-1: đẹp khi khối bắt đầu ngay sau dòng trống, ở dòng thụt lề ít, và kết thúc bằng dòng trống. */
  var CLOSER = /^\s*[)\]}]/;
  function splitScore(lines, p, len) {
    var first = lines[p], last = lines[p + len - 1], after = lines[p + len];
    var top = (p === 0 || isBlank(lines[p - 1]) ? 2 : 0) +
      (isBlank(first) ? -0.5 : 1 - indentOf(first) * 0.05 - (CLOSER.test(first) ? 1 : 0));
    var bottom = (isBlank(last) ? 2 : 0) +
      (p + len >= lines.length ? 1 : isBlank(after) ? -1 : 1 - indentOf(after) * 0.05 - (CLOSER.test(after) ? 1 : 0));
    return top + bottom;
  }

  /** Trượt khối chỉ thêm hoặc chỉ xoá đến chỗ dễ đọc nhất (ưu tiên kết thúc trước dòng trống, thấp nhất có thể). */
  function slide(blocks, a, b, linesA, linesB) {
    for (var r = 1; r < blocks.length - 1; r += 2) {
      var ch = blocks[r];
      if (ch.delLen && ch.insLen) continue;
      var prev = blocks[r - 1], next = blocks[r + 1];
      var ids = ch.delLen ? a : b, lines = ch.delLen ? linesA : linesB;
      var s = ch.delLen ? ch.a : ch.b, len = ch.delLen || ch.insLen;
      var up = 0, down = 0;
      while (up < prev.len && ids[s - 1 - up] === ids[s + len - 1 - up]) up++;
      while (down < next.len && ids[s + down] === ids[s + len + down]) down++;
      if (!up && !down) continue;
      var best = 0, bestScore = -Infinity;
      for (var k = -up; k <= down; k++) {
        var score = splitScore(lines, s + k, len) + k * 0.0001; // hoà điểm thì lấy vị trí thấp hơn, như git
        if (score > bestScore) { bestScore = score; best = k; }
      }
      if (!best) continue;
      prev.len += best; next.a += best; next.b += best; next.len -= best; ch.a += best; ch.b += best;
    }
    // khối eq dài 0 ở giữa hai chỗ sửa: gộp hai chỗ sửa làm một
    var out = [blocks[0]];
    for (var q = 1; q < blocks.length; q += 2) {
      var c = blocks[q], e = blocks[q + 1];
      var last = out[out.length - 1];
      if (last.len === 0 && out.length > 1) {
        var pc = out[out.length - 2];
        if (pc.a + pc.delLen === c.a && pc.b + pc.insLen === c.b) {
          out.pop();
          pc.delLen += c.delLen; pc.insLen += c.insLen;
          out.push(e);
          continue;
        }
      }
      out.push(c, e);
    }
    return out;
  }

  /* ------------------------------------------------------------ khối di chuyển */

  function alnumCount(s) { var m = s.match(RE_ALNUM); return m ? m.length : 0; }

  function detectMoves(blocks, a, b, linesA) {
    var movedA = new Int32Array(a.length).fill(-1);  // dòng xoá → dòng thêm tương ứng
    var movedB = new Int32Array(b.length).fill(-1);
    var groupA = new Int32Array(a.length).fill(-1), groupB = new Int32Array(b.length).fill(-1);
    var byKey = new Map();
    var blockId = new Int32Array(a.length).fill(-1);
    var nBlocks = 0;
    blocks.forEach(function (ch, r) {
      if (ch.type !== 'change') return;
      for (var i = 0; i < ch.delLen; i++) groupA[ch.a + i] = r;
      for (var j = 0; j < ch.insLen; j++) {
        groupB[ch.b + j] = r;
        var list = byKey.get(b[ch.b + j]);
        if (!list) byKey.set(b[ch.b + j], list = []);
        list.push(ch.b + j);
      }
    });
    blocks.forEach(function (ch) {
      if (ch.type !== 'change' || !ch.delLen) return;
      var i = ch.a, end = ch.a + ch.delLen;
      while (i < end) {
        var cands = isBlank(linesA[i]) ? null : byKey.get(a[i]);
        var bestJ = -1, bestLen = 0;
        if (cands) {
          for (var c = 0, tried = 0; c < cands.length && tried < 50; c++) {
            var j = cands[c];
            if (movedB[j] !== -1) continue;
            tried++;
            var len = 0;
            while (i + len < end && j + len < b.length && groupB[j + len] === groupB[j] && movedB[j + len] === -1 &&
              a[i + len] === b[j + len]) len++;
            if (len > bestLen) { bestLen = len; bestJ = j; }
          }
        }
        if (bestLen) {
          var chars = 0;
          for (var t = 0; t < bestLen; t++) chars += alnumCount(linesA[i + t]);
          if (chars >= MOVED_MIN_CHARS) {
            for (var u = 0; u < bestLen; u++) { movedA[i + u] = bestJ + u; movedB[bestJ + u] = i + u; blockId[i + u] = nBlocks; }
            nBlocks++;
            i += bestLen;
            continue;
          }
        }
        i++;
      }
    });
    return { movedA: movedA, movedB: movedB, blockA: blockId, count: nBlocks };
  }

  /* ------------------------------------------------------------ ghép dòng trong một chỗ sửa */

  function bigrams(s) {
    var map = new Map();
    s = s.normalize ? s.normalize('NFC').toLowerCase() : s.toLowerCase();
    s = s.replace(/\s+/g, ' ').trim();
    for (var i = 0; i < s.length - 1; i++) {
      var g = s.substr(i, 2);
      map.set(g, (map.get(g) || 0) + 1);
    }
    map.total = Math.max(0, s.length - 1);
    map.text = s;
    return map;
  }

  function similarity(x, y) {
    if (x.text === y.text) return 1;
    if (!x.total || !y.total) return x.text === y.text ? 1 : 0;
    var small = x.size < y.size ? x : y, big = small === x ? y : x, inter = 0;
    small.forEach(function (v, k) { var w = big.get(k); if (w) inter += Math.min(v, w); });
    return (2 * inter) / (x.total + y.total);
  }

  /** Trả về danh sách cặp [i, j] (chỉ số trong dels, ins), tăng dần, chỉ gồm cặp đủ giống. */
  function pairLines(dels, ins) {
    var D = dels.length, I = ins.length;
    if (!D || !I) return [];
    var bd = dels.map(bigrams), bi = ins.map(bigrams);
    var pairs = [];
    if (D * I > PAIR_DP_LIMIT) {
      for (var p = 0; p < Math.min(D, I); p++) if (similarity(bd[p], bi[p]) >= PAIR_MIN_SIMILARITY) pairs.push([p, p]);
      return pairs;
    }
    // Quy hoạch động kiểu LCS có trọng số: tổng độ giống của các cặp được ghép là lớn nhất.
    var W = I + 1;
    var score = new Float64Array((D + 1) * W), choice = new Uint8Array((D + 1) * W);
    for (var i = D - 1; i >= 0; i--) {
      for (var j = I - 1; j >= 0; j--) {
        var best = score[(i + 1) * W + j], ch = 1;
        if (score[i * W + j + 1] > best) { best = score[i * W + j + 1]; ch = 2; }
        var s = similarity(bd[i], bi[j]);
        if (s >= PAIR_MIN_SIMILARITY && s + score[(i + 1) * W + j + 1] > best) { best = s + score[(i + 1) * W + j + 1]; ch = 3; }
        score[i * W + j] = best; choice[i * W + j] = ch;
      }
    }
    for (var x = 0, y = 0; x < D && y < I;) {
      var c = choice[x * W + y];
      if (c === 3) { pairs.push([x, y]); x++; y++; } else if (c === 1) x++; else y++;
    }
    return pairs;
  }

  /* ------------------------------------------------------------ so trong dòng */

  var segmenter = null;
  function graphemes(s) {
    if (segmenter === null) {
      segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : false;
    }
    if (!segmenter) return Array.from(s);
    var out = [];
    var it = segmenter.segment(s)[Symbol.iterator]();
    for (var r = it.next(); !r.done; r = it.next()) out.push(r.value.segment);
    return out;
  }

  function tokenize(s, mode) { return mode === 'char' ? graphemes(s) : (s.match(RE_TOKEN) || []); }

  function pushSeg(list, op, text) {
    if (!text) return;
    var last = list[list.length - 1];
    if (last && last.op === op) last.text += text; else list.push({ op: op, text: text });
  }

  /**
   * So hai dòng theo từ ('word') hoặc ký tự ('char').
   * Trả về { left: [{op:'eq'|'del', text}], right: [{op:'eq'|'ins', text}], ratio } — ratio = phần giống nhau (0–1).
   */
  function inlineDiff(x, y, mode, o) {
    var tx = tokenize(x, mode), ty = tokenize(y, mode);
    if (tx.length + ty.length > INLINE_MAX_TOKENS) return null;
    var ids = new Map();
    var key = keyFn({ normalizeUnicode: o && o.normalizeUnicode, ignoreCase: o && o.ignoreCase });
    var wsAll = o && o.ignoreWhitespace && o.ignoreWhitespace !== 'none';
    var k = function (t) { return wsAll && /^\s+$/.test(t) ? ' ' : key(t); };
    var ax = intern(tx, k, ids), ay = intern(ty, k, ids);
    var match = new Int32Array(ax.length).fill(-1);
    myers(ax, ay, match, 0, ax.length, 0, ay.length);
    // ops: {op:0 giống, 1 xoá, 2 thêm, text, right} — với đoạn giống, right là chữ bên phải (có thể khác hoa/thường)
    var ops = [];
    var i = 0, j = 0;
    while (i < tx.length || j < ty.length) {
      if (i < tx.length && match[i] === -1) pushOp(ops, 1, tx[i++], '');
      else if (j < ty.length && (i >= tx.length || match[i] !== j)) pushOp(ops, 2, ty[j++], '');
      else pushOp(ops, 0, tx[i++], ty[j++]);
    }
    cleanup(ops);
    var merged = factorCommon(ops, mode);
    var left = [], right = [], same = 0;
    merged.forEach(function (p) {
      if (p.op === 0) { pushSeg(left, 'eq', p.text); pushSeg(right, 'eq', p.right); same += p.text.length; }
      else if (p.op === 1) pushSeg(left, 'del', p.text);
      else pushSeg(right, 'ins', p.text);
    });
    return { left: left, right: right, ratio: (2 * same) / Math.max(1, x.length + y.length) };
  }

  function pushOp(ops, op, text, right) {
    var last = ops[ops.length - 1];
    if (last && last.op === op) { last.text += text; last.right += right; } else ops.push({ op: op, text: text, right: right });
  }

  /** Cụm xoá + thêm có phần đầu/cuối giống nhau (vd. xoá " ", thêm " lao động ") thì đưa phần chung ra ngoài. */
  function factorCommon(ops, mode) {
    var out = [];
    for (var i = 0; i < ops.length; i++) {
      var p = ops[i], q = ops[i + 1];
      if (p.op === 1 && q && q.op === 2) {
        // so theo token để chế độ từ không cắt đôi một từ
        var d = tokenize(p.text, mode), n = tokenize(q.text, mode), pre = 0, suf = 0;
        while (pre < d.length && pre < n.length && d[pre] === n[pre]) pre++;
        while (suf < d.length - pre && suf < n.length - pre && d[d.length - 1 - suf] === n[n.length - 1 - suf]) suf++;
        var j = function (list, s, e) { return list.slice(s, e).join(''); };
        if (pre) pushOp(out, 0, j(d, 0, pre), j(n, 0, pre));
        if (d.length - pre - suf) pushOp(out, 1, j(d, pre, d.length - suf), '');
        if (n.length - pre - suf) pushOp(out, 2, j(n, pre, n.length - suf), '');
        if (suf) pushOp(out, 0, j(d, d.length - suf), j(n, n.length - suf));
        i++;
      } else pushOp(out, p.op, p.text, p.right);
    }
    return out;
  }

  function cleanup(ops) {
    // cleanupSemantic làm việc trên text bên trái cho đoạn eq; khi tách eq thì bên phải dùng right
    var changed = true;
    while (changed) {
      changed = false;
      for (var i = 1; i < ops.length - 1; i++) {
        if (ops[i].op !== 0) continue;
        var before = [0, 0], after = [0, 0], k;
        for (k = i - 1; k >= 0 && ops[k].op !== 0; k--) before[ops[k].op - 1] += ops[k].text.length;
        for (k = i + 1; k < ops.length && ops[k].op !== 0; k++) after[ops[k].op - 1] += ops[k].text.length;
        if (!(before[0] + before[1]) || !(after[0] + after[1])) continue;
        var len = ops[i].text.length;
        if (len <= Math.max(before[0], before[1]) && len <= Math.max(after[0], after[1])) {
          var s = i, e = i;
          while (s > 0 && ops[s - 1].op !== 0) s--;
          while (e < ops.length - 1 && ops[e + 1].op !== 0) e++;
          var del = '', ins = '';
          for (k = s; k <= e; k++) {
            if (ops[k].op === 0) { del += ops[k].text; ins += ops[k].right; }
            else if (ops[k].op === 1) del += ops[k].text;
            else ins += ops[k].text;
          }
          var repl = [];
          if (del) repl.push({ op: 1, text: del });
          if (ins) repl.push({ op: 2, text: ins });
          ops.splice.apply(ops, [s, e - s + 1].concat(repl));
          changed = true;
          break;
        }
      }
    }
  }

  /* ------------------------------------------------------------ hàm chính */

  /**
   * @param {string} oldText
   * @param {string} newText
   * @param {{ignoreWhitespace?: 'none'|'trailing'|'change'|'all', ignoreCase?: boolean, normalizeUnicode?: boolean,
   *          inline?: 'word'|'char'|'none', detectMoves?: boolean}} [opts]
   */
  function diff(oldText, newText, opts) {
    var o = opts || {};
    var A = splitLines(oldText), B = splitLines(newText);
    var la = A.lines, lb = B.lines;
    var ids = new Map();
    var key = keyFn(o);
    // Dòng cuối thiếu ký tự xuống dòng khác với dòng cuối có xuống dòng (như git), trừ khi đang bỏ qua khoảng trắng.
    var eolMark = (o.ignoreWhitespace || 'none') === 'none' ? '\u0000' : '';
    var keyA = function (s, i) { return key(s) + (eolMark && A.noFinalNewline && i === la.length - 1 ? eolMark : ''); };
    var keyB = function (s, i) { return key(s) + (eolMark && B.noFinalNewline && i === lb.length - 1 ? eolMark : ''); };
    var a = intern(la, keyA, ids), b = intern(lb, keyB, ids);
    var h = histogram(a, b, ids.size);
    var blocks = slide(toBlocks(h.matchA, a.length, b.length), a, b, la, lb);
    var moves = o.detectMoves === false ? null : detectMoves(blocks, a, b, la);
    var inlineMode = o.inline || 'word';

    var stats = { added: 0, removed: 0, modified: 0, moved: 0, unchanged: 0, insertions: 0, deletions: 0 };
    var hunks = [];
    blocks.forEach(function (blk) {
      if (blk.type === 'eq') { stats.unchanged += blk.len; hunks.push(blk); return; }
      stats.deletions += blk.delLen; stats.insertions += blk.insLen;
      // các dòng bị di chuyển không ghép với dòng khác
      var dIdx = [], iIdx = [];
      for (var i = 0; i < blk.delLen; i++) if (!moves || moves.movedA[blk.a + i] === -1) dIdx.push(blk.a + i);
      for (var j = 0; j < blk.insLen; j++) if (!moves || moves.movedB[blk.b + j] === -1) iIdx.push(blk.b + j);
      var pairs = pairLines(dIdx.map(function (x) { return la[x]; }), iIdx.map(function (y) { return lb[y]; }))
        .map(function (p) { return [dIdx[p[0]], iIdx[p[1]]]; });
      var inline = {};
      if (inlineMode !== 'none') {
        pairs.forEach(function (p) {
          var r = inlineDiff(la[p[0]], lb[p[1]], inlineMode, o);
          if (r && r.ratio >= 0.2) inline[p[0]] = r;
        });
      }
      stats.modified += pairs.length;
      stats.moved += blk.delLen - dIdx.length;
      stats.removed += dIdx.length - pairs.length;
      stats.added += iIdx.length - pairs.length;
      hunks.push({ type: 'change', a: blk.a, b: blk.b, delLen: blk.delLen, insLen: blk.insLen, pairs: pairs, inline: inline });
    });

    return {
      oldLines: la, newLines: lb, blocks: hunks, stats: stats, moves: moves,
      identical: stats.insertions === 0 && stats.deletions === 0,
      exact: h.exact,
      eol: { old: A.eol, new: B.eol },
      noFinalNewline: { old: A.noFinalNewline, new: B.noFinalNewline },
      textIdentical: oldText === newText
    };
  }

  /* ------------------------------------------------------------ hàng hiển thị */

  /**
   * Dòng cho chế độ hai cột. Mỗi hàng: {kind:'eq'|'chg'|'fold', left:{n,i}|null, right:{n,j}|null, fold?:{a,b,len}}.
   * context: số dòng giống giữ quanh chỗ sửa (Infinity = hiện hết).
   */
  function sideRows(res, context) {
    var rows = [];
    res.blocks.forEach(function (blk, idx) {
      if (blk.type === 'eq') { eqRows(rows, blk, idx, res.blocks.length, context, function (i, j) { rows.push({ kind: 'eq', left: { i: i }, right: { j: j } }); }); return; }
      var pairs = blk.pairs, d = blk.a, ins = blk.b, dEnd = blk.a + blk.delLen, iEnd = blk.b + blk.insLen;
      var first = true;
      var push = function (row) { if (first) { row.first = true; first = false; } rows.push(row); };
      var flush = function (dTo, iTo) {
        while (d < dTo || ins < iTo) {
          push({ kind: 'chg', left: d < dTo ? { i: d++ } : null, right: ins < iTo ? { j: ins++ } : null });
        }
      };
      pairs.forEach(function (p) { flush(p[0], p[1]); push({ kind: 'chg', pair: true, left: { i: d++ }, right: { j: ins++ } }); });
      flush(dEnd, iEnd);
    });
    return rows;
  }

  /** Dòng cho chế độ một cột (unified): mọi dòng xoá rồi tới dòng thêm của mỗi chỗ sửa. */
  function unifiedRows(res, context) {
    var rows = [];
    res.blocks.forEach(function (blk, idx) {
      if (blk.type === 'eq') { eqRows(rows, blk, idx, res.blocks.length, context, function (i, j) { rows.push({ kind: 'eq', i: i, j: j }); }); return; }
      var k;
      for (k = 0; k < blk.delLen; k++) rows.push({ kind: 'del', i: blk.a + k, first: k === 0 });
      for (k = 0; k < blk.insLen; k++) rows.push({ kind: 'ins', j: blk.b + k, first: !blk.delLen && k === 0 });
    });
    return rows;
  }

  function eqRows(rows, blk, idx, total, context, emit) {
    var len = blk.len;
    var headKeep = idx === 0 ? 0 : context, tailKeep = idx === total - 1 ? 0 : context;
    if (total === 1) { headKeep = len; tailKeep = 0; }
    if (headKeep + tailKeep >= len || context === Infinity) { for (var t = 0; t < len; t++) emit(blk.a + t, blk.b + t); return; }
    var k;
    for (k = 0; k < headKeep; k++) emit(blk.a + k, blk.b + k);
    rows.push({ kind: 'fold', fold: { a: blk.a + headKeep, b: blk.b + headKeep, len: len - headKeep - tailKeep } });
    for (k = len - tailKeep; k < len; k++) emit(blk.a + k, blk.b + k);
  }

  /* ------------------------------------------------------------ patch kiểu git */

  function unifiedPatch(res, o) {
    o = o || {};
    var C = o.context === undefined ? 3 : o.context;
    var la = res.oldLines, lb = res.newLines;
    var out = ['--- ' + (o.oldName || 'a/old.txt'), '+++ ' + (o.newName || 'b/new.txt')];
    var changes = res.blocks.filter(function (x) { return x.type === 'change'; });
    var g = 0;
    while (g < changes.length) {
      // gom các chỗ sửa cách nhau không quá 2*C dòng vào một hunk
      var start = g;
      while (g + 1 < changes.length && changes[g + 1].a - (changes[g].a + changes[g].delLen) <= 2 * C) g++;
      var first = changes[start], last = changes[g];
      var aS = Math.max(0, first.a - C), bS = Math.max(0, first.b - C);
      var aE = Math.min(la.length, last.a + last.delLen + C), bE = Math.min(lb.length, last.b + last.insLen + C);
      var body = [];
      var i = aS, j = bS;
      for (var c = start; c <= g; c++) {
        var ch = changes[c];
        while (i < ch.a) { body.push(' ' + la[i]); i++; j++; }
        for (var k = 0; k < ch.delLen; k++) { body.push('-' + la[i++]); if (i === la.length && res.noFinalNewline.old) body.push('\\ No newline at end of file'); }
        for (k = 0; k < ch.insLen; k++) { body.push('+' + lb[j++]); if (j === lb.length && res.noFinalNewline.new) body.push('\\ No newline at end of file'); }
      }
      while (i < aE) {
        body.push(' ' + la[i]); i++; j++;
        if (i === la.length && res.noFinalNewline.old) body.push('\\ No newline at end of file');
      }
      var range = function (s, n) { return (n === 0 ? s : s + 1) + (n === 1 ? '' : ',' + n); };
      out.push('@@ -' + range(aS, aE - aS) + ' +' + range(bS, bE - bS) + ' @@');
      out.push.apply(out, body);
      g++;
    }
    return out.join('\n') + '\n';
  }

  return {
    diff: diff, sideRows: sideRows, unifiedRows: unifiedRows, unifiedPatch: unifiedPatch,
    inlineDiff: inlineDiff, splitLines: splitLines, _internal: { histogram: histogram, myers: myers, pairLines: pairLines }
  };
}));
