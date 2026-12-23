/*
 * diff.js
 * So sánh hai giá trị JSON theo cấu trúc dữ liệu (không so theo dòng chữ):
 *  - bỏ qua thứ tự key (luôn luôn)
 *  - tuỳ chọn bỏ qua thứ tự phần tử trong mảng
 *  - tuỳ chọn bỏ qua một số path (hỗ trợ wildcard, không dùng RegExp do người dùng nhập)
 *  - xuất kết quả thành JSON Patch (RFC 6902)
 *
 * Chạy được cả trong trình duyệt (global `JsonDiff`) lẫn Node (require).
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.JsonDiff = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var hasOwn = Object.prototype.hasOwnProperty;

  function kindOf(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    return typeof v;
  }

  /* ------------------------------------------------------------------ path */

  var PLAIN_KEY = /^[^.\[\]"'*\s]+$/;

  /** ['address','city'] → "address.city"; ['hobbies',2] → "hobbies[2]"; [] → "$" */
  function formatPath(path) {
    if (path.length === 0) return '$';
    var out = '';
    for (var k = 0; k < path.length; k++) {
      var seg = path[k];
      if (typeof seg === 'number') out += '[' + seg + ']';
      else if (PLAIN_KEY.test(seg)) out += (k === 0 ? '' : '.') + seg;
      else out += '[' + JSON.stringify(seg) + ']';
    }
    return out;
  }

  /** Con trỏ JSON (RFC 6901): ['a/b',0] → "/a~1b/0" */
  function toPointer(path) {
    var out = '';
    for (var k = 0; k < path.length; k++) {
      out += '/' + String(path[k]).replace(/~/g, '~0').replace(/\//g, '~1');
    }
    return out;
  }

  /* ------------------------------------------------------- ignore patterns */

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function keySegment(key) {
    if (key === '*') return { t: 'any' };
    if (key.indexOf('*') !== -1) {
      var source = '^' + key.split('*').map(escapeRegExp).join('.*') + '$';
      return { t: 'glob', re: new RegExp(source) };
    }
    return { t: 'key', v: key };
  }

  /**
   * Phân tích một pattern thành danh sách segment. Trả về null nếu pattern chưa hoàn chỉnh/không hợp lệ
   * (ví dụ "items[" hay "a..b"): nơi gọi bỏ qua pattern đó chứ không bao giờ ném lỗi.
   * Cú pháp: a.b.c · a[0] · a[*] · a.* · a.user*  · ["key.có.dấu.chấm"] · tiền tố $ tuỳ chọn.
   */
  function parsePattern(input) {
    var s = String(input).trim();
    if (s.charAt(0) === '$') s = s.slice(1).replace(/^\./, '');
    if (!s) return null;

    var segs = [];
    var i = 0;
    var expectKey = true; // đang ở đầu hoặc ngay sau dấu chấm
    while (i < s.length) {
      var c = s.charAt(i);
      if (c === '[') {
        var q = s.charAt(i + 1);
        var inner;
        var end;
        if (q === '"' || q === "'") {
          var j = i + 2;
          while (j < s.length && s.charAt(j) !== q) j += s.charAt(j) === '\\' ? 2 : 1;
          if (j >= s.length || s.charAt(j + 1) !== ']') return null;
          var quoted = s.slice(i + 1, j + 1);
          try {
            inner = q === '"' ? JSON.parse(quoted) : quoted.slice(1, -1).replace(/\\(.)/g, '$1');
          } catch (e) { return null; }
          segs.push({ t: 'key', v: inner });
          end = j + 1;
        } else {
          end = s.indexOf(']', i + 1);
          if (end === -1) return null;
          inner = s.slice(i + 1, end).trim();
          if (inner === '*') segs.push({ t: 'any' });
          else if (/^\d+$/.test(inner)) segs.push({ t: 'key', v: inner });
          else return null;
        }
        i = end + 1;
        expectKey = false;
      } else if (c === '.') {
        if (expectKey) return null;
        i++;
        expectKey = true;
        if (i >= s.length || s.charAt(i) === '.' || s.charAt(i) === '[') return null;
      } else {
        if (!expectKey) return null;
        var stop = i;
        while (stop < s.length && s.charAt(stop) !== '.' && s.charAt(stop) !== '[') stop++;
        var key = s.slice(i, stop);
        if (key.indexOf(']') !== -1 || key.indexOf('"') !== -1) return null;
        segs.push(keySegment(key));
        i = stop;
        expectKey = false;
      }
    }
    return segs.length ? segs : null;
  }

  function segmentMatches(pat, seg) {
    switch (pat.t) {
      case 'any': return true;
      case 'key': return String(seg) === pat.v;
      case 'glob': return pat.re.test(String(seg));
      default: return false;
    }
  }

  /**
   * @param {string[]} patterns  mỗi phần tử là một path cần bỏ qua
   * @returns {{test: function(Array): boolean, invalid: string[], count: number}}
   */
  function createIgnore(patterns) {
    var compiled = [];
    var invalid = [];
    (patterns || []).forEach(function (raw) {
      var text = String(raw).trim();
      if (!text) return;
      var segs = parsePattern(text);
      if (segs) compiled.push(segs);
      else invalid.push(text);
    });
    return {
      invalid: invalid,
      count: compiled.length,
      // Path bị bỏ qua nếu khớp pattern, hoặc nằm bên dưới một path khớp pattern.
      test: function (path) {
        if (compiled.length === 0) return false;
        for (var p = 0; p < compiled.length; p++) {
          var segs = compiled[p];
          if (segs.length > path.length) continue;
          var ok = true;
          for (var k = 0; k < segs.length; k++) {
            if (!segmentMatches(segs[k], path[k])) { ok = false; break; }
          }
          if (ok) return true;
        }
        return false;
      }
    };
  }

  /* ------------------------------------------------------------------ diff */

  // Field dùng để nhận ra "cùng một phần tử" trong mảng object, như jsondiffpatch dùng objectHash.
  var ID_KEYS = ['id', '_id', 'uuid', 'key', 'code', 'name'];
  // Mảng quá lớn thì không căn theo nội dung (tốn bộ nhớ), quay về so theo vị trí.
  var MAX_ALIGN_CELLS = 4000000;
  var MAX_PAIR_CELLS = 250000; // ghép theo độ giống nhau tốn hơn, giới hạn chặt hơn

  /**
   * @param {*} a  JSON gốc (Original)
   * @param {*} b  JSON mới (Modified)
   * @param {{ignoreArrayOrder?: boolean, ignorePaths?: string[]}} [options]
   * @returns {{changes: Array, counts: {added:number, removed:number, modified:number}, invalidPatterns: string[]}}
   *
   * Mỗi thay đổi có: type, path (path hiển thị), pathString, oldValue, newValue,
   *  oldPath (vị trí trong bản gốc) và newPath (vị trí trong bản mới; với removed là chỗ phần tử sẽ nằm nếu giữ lại).
   * Mảng được căn theo nội dung giống Git: chèn một phần tử chỉ báo một ADDED, không làm lệch các phần tử phía sau.
   */
  function diff(a, b, options) {
    var opts = options || {};
    var unordered = !!opts.ignoreArrayOrder;
    var ignore = createIgnore(opts.ignorePaths);
    var trackPath = ignore.count > 0;
    var changes = [];

    function isIgnored(path) { return trackPath && ignore.test(path); }
    function child(path, seg) { return path.concat([seg]); }

    function emit(type, oldPath, newPath, oldValue, newValue) {
      var path = type === 'removed' ? oldPath : newPath;
      changes.push({
        type: type,
        path: path,
        pathString: formatPath(path),
        oldPath: oldPath,
        newPath: newPath,
        oldValue: oldValue,
        newValue: newValue
      });
    }

    // Chuỗi chuẩn hoá của một giá trị: hai giá trị bằng nhau (bỏ qua thứ tự key, path bị bỏ qua) có cùng chuỗi.
    function canon(v, path) {
      var kind = kindOf(v);
      var i;
      if (kind === 'array') {
        var items = [];
        for (i = 0; i < v.length; i++) {
          var cp = trackPath ? child(path, i) : path;
          if (!isIgnored(cp)) items.push(canon(v[i], cp));
        }
        if (unordered) items.sort();
        return '[' + items.join(',') + ']';
      }
      if (kind === 'object') {
        var keys = Object.keys(v).sort();
        var props = [];
        for (i = 0; i < keys.length; i++) {
          var kp = trackPath ? child(path, keys[i]) : path;
          if (!isIgnored(kp)) props.push(JSON.stringify(keys[i]) + ':' + canon(v[keys[i]], kp));
        }
        return '{' + props.join(',') + '}';
      }
      return JSON.stringify(v);
    }

    function identity(v) {
      if (kindOf(v) !== 'object') return null;
      for (var k = 0; k < ID_KEYS.length; k++) {
        var val = v[ID_KEYS[k]];
        if (hasOwn.call(v, ID_KEYS[k]) && val !== null && typeof val !== 'object') return ID_KEYS[k] + '=' + JSON.stringify(val);
      }
      return null;
    }

    /** Điểm ghép hai phần tử không bằng nhau thành một cặp MODIFIED; 0 = không ghép (coi là xoá + thêm). */
    function pairScore(x, y, px, py) {
      var kx = kindOf(x);
      var ky = kindOf(y);
      var ix = identity(x);
      var iy = identity(y);
      if (ix || iy) return ix === iy ? 3 : 0;
      if (kx === 'object' && ky === 'object') {
        var keys = Object.keys(x);
        var union = keys.length;
        var common = 0;
        var same = 0;
        Object.keys(y).forEach(function (key) { if (!hasOwn.call(x, key)) union++; });
        keys.forEach(function (key) {
          if (!hasOwn.call(y, key)) return;
          common++;
          if (canon(x[key], child(px, key)) === canon(y[key], child(py, key))) same++;
        });
        if (!union) return 1;
        var s = (common + same) / (2 * union);
        return s >= 0.3 ? s : 0;
      }
      if (kx === 'array' && ky === 'array') return 0.5;
      if (kx === 'object' || ky === 'object' || kx === 'array' || ky === 'array') return 0;
      return kx === ky ? 0.5 : 0.4;
    }

    /**
     * Ghép các phần tử còn lẻ của hai bên, giữ thứ tự (không bắt chéo) và tối đa tổng điểm.
     * @returns {Array<[number, number]>} các cặp [vị trí trong xs, vị trí trong ys]
     */
    function pairUp(x, y, xs, ys, pa, pb) {
      var n = xs.length;
      var m = ys.length;
      if (!n || !m) return [];
      if (n * m > MAX_PAIR_CELLS) {
        var simple = [];
        for (var s = 0; s < Math.min(n, m); s++) {
          if (pairScore(x[xs[s]], y[ys[s]], child(pa, xs[s]), child(pb, ys[s])) > 0) simple.push([s, s]);
        }
        return simple;
      }
      var score = [];
      var best = [];
      var i;
      var j;
      for (i = 0; i <= n; i++) best.push(new Float64Array(m + 1));
      for (i = 0; i < n; i++) {
        score.push(new Float64Array(m));
        for (j = 0; j < m; j++) score[i][j] = pairScore(x[xs[i]], y[ys[j]], child(pa, xs[i]), child(pb, ys[j]));
      }
      for (i = n - 1; i >= 0; i--) {
        for (j = m - 1; j >= 0; j--) {
          var take = score[i][j] > 0 ? score[i][j] + best[i + 1][j + 1] : 0;
          best[i][j] = Math.max(take, best[i + 1][j], best[i][j + 1]);
        }
      }
      var pairs = [];
      i = 0;
      j = 0;
      while (i < n && j < m) {
        if (score[i][j] > 0 && best[i][j] === score[i][j] + best[i + 1][j + 1]) { pairs.push([i, j]); i++; j++; }
        else if (best[i][j] === best[i + 1][j]) i++;
        else j++;
      }
      return pairs;
    }

    function walkObject(x, y, pa, pb) {
      var key;
      for (key in x) {
        if (!hasOwn.call(x, key)) continue;
        var cpa = child(pa, key);
        var cpb = child(pb, key);
        if (hasOwn.call(y, key)) { if (!isIgnored(cpb)) walk(x[key], y[key], cpa, cpb); }
        else if (!isIgnored(cpa)) emit('removed', cpa, cpb, x[key], undefined);
      }
      for (key in y) {
        if (!hasOwn.call(y, key) || hasOwn.call(x, key)) continue;
        var np = child(pb, key);
        if (!isIgnored(np)) emit('added', child(pa, key), np, undefined, y[key]);
      }
    }

    /** Một đoạn lệch giữa hai phần tử khớp nhau: ghép cặp phần tử giống nhất, còn lại là xoá / thêm. */
    // nextX / nextY: vị trí (trong bản gốc / bản mới) của phần tử ngay sau đoạn lệch.
    function walkGap(x, y, xs, ys, nextX, nextY, pa, pb) {
      var pairs = pairUp(x, y, xs, ys, pa, pb);
      var i = 0;
      var j = 0;
      function flush(toI, toJ) {
        // Phần tử bị xoá, nếu giữ lại, sẽ nằm ngay trước phần tử bản mới kế tiếp.
        for (; i < toI; i++) emit('removed', child(pa, xs[i]), child(pb, j < ys.length ? ys[j] : nextY), x[xs[i]], undefined);
        for (; j < toJ; j++) emit('added', child(pa, i < xs.length ? xs[i] : nextX), child(pb, ys[j]), undefined, y[ys[j]]);
      }
      pairs.forEach(function (p) {
        flush(p[0], p[1]);
        walk(x[xs[i]], y[ys[j]], child(pa, xs[i]), child(pb, ys[j]));
        i++;
        j++;
      });
      flush(xs.length, ys.length);
    }

    function walkArrayOrdered(x, y, pa, pb) {
      var xs = [];
      var ys = [];
      var i;
      var j;
      for (i = 0; i < x.length; i++) if (!isIgnored(child(pa, i))) xs.push(i);
      for (j = 0; j < y.length; j++) if (!isIgnored(child(pb, j))) ys.push(j);
      var cx = xs.map(function (k) { return canon(x[k], child(pa, k)); });
      var cy = ys.map(function (k) { return canon(y[k], child(pb, k)); });

      // Bỏ phần đầu và phần cuối giống nhau, chỉ căn LCS phần giữa.
      var start = 0;
      while (start < cx.length && start < cy.length && cx[start] === cy[start]) start++;
      var endX = cx.length;
      var endY = cy.length;
      while (endX > start && endY > start && cx[endX - 1] === cy[endY - 1]) { endX--; endY--; }
      var n = endX - start;
      var m = endY - start;
      var matches = []; // [vị trí trong xs, vị trí trong ys]
      if (n && m && n * m <= MAX_ALIGN_CELLS) {
        var lcs = [];
        for (i = 0; i <= n; i++) lcs.push(new Uint32Array(m + 1));
        for (i = n - 1; i >= 0; i--) {
          for (j = m - 1; j >= 0; j--) {
            lcs[i][j] = cx[start + i] === cy[start + j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
          }
        }
        i = 0;
        j = 0;
        while (i < n && j < m) {
          if (cx[start + i] === cy[start + j]) { matches.push([start + i, start + j]); i++; j++; }
          else if (lcs[i + 1][j] >= lcs[i][j + 1]) i++;
          else j++;
        }
      }
      matches.push([endX, endY]); // chốt: phần cuối giống nhau
      var lastX = start;
      var lastY = start;
      matches.forEach(function (mt) {
        var nextX = mt[0] < xs.length ? xs[mt[0]] : x.length;
        var nextY = mt[1] < ys.length ? ys[mt[1]] : y.length;
        if (mt[0] > lastX || mt[1] > lastY) walkGap(x, y, xs.slice(lastX, mt[0]), ys.slice(lastY, mt[1]), nextX, nextY, pa, pb);
        lastX = mt[0] + 1;
        lastY = mt[1] + 1;
      });
    }

    function walkArrayUnordered(x, y, pa, pb) {
      var i;
      var j;
      // 1) ghép các phần tử giống hệt nhau (bất kể vị trí)
      var buckets = new Map();
      for (j = 0; j < y.length; j++) {
        var jp = child(pb, j);
        if (isIgnored(jp)) continue;
        var cj = canon(y[j], jp);
        if (!buckets.has(cj)) buckets.set(cj, []);
        buckets.get(cj).push(j);
      }
      var matchedB = new Set();
      var leftA = [];
      for (i = 0; i < x.length; i++) {
        var ip = child(pa, i);
        if (isIgnored(ip)) continue;
        var queue = buckets.get(canon(x[i], ip));
        if (queue && queue.length) matchedB.add(queue.shift());
        else leftA.push(i);
      }
      var leftB = [];
      for (j = 0; j < y.length; j++) if (!matchedB.has(j) && !isIgnored(child(pb, j))) leftB.push(j);
      // 2) phần còn lại: ghép theo id/key hoặc độ giống nhau rồi so sâu; phần tử bị xoá nếu giữ lại thì nối vào cuối
      var pairs = pairUp(x, y, leftA, leftB, pa, pb);
      var pairedA = new Set();
      var pairedB = new Set();
      pairs.forEach(function (p) {
        pairedA.add(p[0]);
        pairedB.add(p[1]);
        walk(x[leftA[p[0]]], y[leftB[p[1]]], child(pa, leftA[p[0]]), child(pb, leftB[p[1]]));
      });
      leftA.forEach(function (k, n) { if (!pairedA.has(n)) emit('removed', child(pa, k), child(pb, y.length), x[k], undefined); });
      leftB.forEach(function (k, n) { if (!pairedB.has(n)) emit('added', child(pa, x.length), child(pb, k), undefined, y[k]); });
    }

    function walk(x, y, pa, pb) {
      var kx = kindOf(x);
      var ky = kindOf(y);
      if (kx !== ky) { emit('modified', pa, pb, x, y); return; }
      if (kx === 'object') { walkObject(x, y, pa, pb); return; }
      if (kx === 'array') {
        if (unordered) walkArrayUnordered(x, y, pa, pb);
        else walkArrayOrdered(x, y, pa, pb);
        return;
      }
      if (x !== y) emit('modified', pa, pb, x, y);
    }

    walk(a, b, [], []);

    var counts = { added: 0, removed: 0, modified: 0 };
    changes.forEach(function (c) { counts[c.type]++; });
    return { changes: changes, counts: counts, invalidPatterns: ignore.invalid };
  }

  /* ----------------------------------------------------------- JSON Patch */

  function comparePaths(p, q, numbersDescending) {
    var len = Math.min(p.length, q.length);
    for (var k = 0; k < len; k++) {
      var s = p[k];
      var t = q[k];
      if (s === t) continue;
      if (typeof s === 'number' && typeof t === 'number') return numbersDescending ? t - s : s - t;
      if (typeof s === 'number') return -1;
      if (typeof t === 'number') return 1;
      return s < t ? -1 : 1;
    }
    return p.length - q.length;
  }

  /**
   * Chuyển danh sách thay đổi thành JSON Patch (RFC 6902).
   * Thứ tự: remove (theo vị trí bản gốc, chỉ số giảm dần) → add (theo vị trí bản mới, tăng dần) → replace (vị trí bản mới),
   * nên áp dụng lần lượt lên JSON gốc sẽ ra JSON mới (khi không dùng tuỳ chọn bỏ qua).
   */
  function toJsonPatch(changes) {
    var replaces = [];
    var removes = [];
    var adds = [];
    changes.forEach(function (c) {
      var oldPath = c.oldPath || c.path;
      var newPath = c.newPath || c.path;
      if (c.type === 'modified') replaces.push({ path: newPath, op: { op: 'replace', path: toPointer(newPath), value: c.newValue } });
      else if (c.type === 'added') adds.push({ path: newPath, op: { op: 'add', path: toPointer(newPath), value: c.newValue } });
      else removes.push({ path: oldPath, op: { op: 'remove', path: toPointer(oldPath) } });
    });
    removes.sort(function (x, y) { return comparePaths(x.path, y.path, true); });
    adds.sort(function (x, y) { return comparePaths(x.path, y.path, false); });
    return removes.concat(adds, replaces).map(function (e) { return e.op; });
  }

  return {
    diff: diff,
    toJsonPatch: toJsonPatch,
    createIgnore: createIgnore,
    parsePattern: parsePattern,
    formatPath: formatPath,
    toPointer: toPointer
  };
}));
