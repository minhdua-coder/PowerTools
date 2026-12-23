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

  /**
   * @param {*} a  JSON gốc (Original)
   * @param {*} b  JSON mới (Modified)
   * @param {{ignoreArrayOrder?: boolean, ignorePaths?: string[]}} [options]
   * @returns {{changes: Array, counts: {added:number, removed:number, modified:number}, invalidPatterns: string[]}}
   */
  function diff(a, b, options) {
    var opts = options || {};
    var unordered = !!opts.ignoreArrayOrder;
    var ignore = createIgnore(opts.ignorePaths);
    var trackPath = ignore.count > 0;
    var changes = [];

    function isIgnored(path) { return trackPath && ignore.test(path); }
    function child(path, seg) { return path.concat([seg]); }

    function emit(type, path, oldValue, newValue) {
      changes.push({
        type: type,
        path: path,
        pathString: formatPath(path),
        oldValue: oldValue,
        newValue: newValue
      });
    }

    // Chuỗi chuẩn hoá của một giá trị: dùng để ghép phần tử giống nhau khi bỏ qua thứ tự mảng.
    function canon(v, path) {
      var kind = kindOf(v);
      var i;
      if (kind === 'array') {
        var items = [];
        for (i = 0; i < v.length; i++) {
          var cp = trackPath ? child(path, i) : path;
          if (!isIgnored(cp)) items.push(canon(v[i], cp));
        }
        items.sort();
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

    function walkObject(x, y, path) {
      var key;
      var p;
      for (key in x) {
        if (!hasOwn.call(x, key)) continue;
        p = child(path, key);
        if (isIgnored(p)) continue;
        if (hasOwn.call(y, key)) walk(x[key], y[key], p);
        else emit('removed', p, x[key], undefined);
      }
      for (key in y) {
        if (!hasOwn.call(y, key) || hasOwn.call(x, key)) continue;
        p = child(path, key);
        if (!isIgnored(p)) emit('added', p, undefined, y[key]);
      }
    }

    function walkArrayPositional(x, y, path) {
      var common = Math.min(x.length, y.length);
      var i;
      for (i = 0; i < common; i++) {
        var p = child(path, i);
        if (!isIgnored(p)) walk(x[i], y[i], p);
      }
      for (i = common; i < x.length; i++) {
        var rp = child(path, i);
        if (!isIgnored(rp)) emit('removed', rp, x[i], undefined);
      }
      for (i = common; i < y.length; i++) {
        var ap = child(path, i);
        if (!isIgnored(ap)) emit('added', ap, undefined, y[i]);
      }
    }

    function walkArrayUnordered(x, y, path) {
      var i;
      var j;
      // 1) ghép các phần tử giống hệt nhau (bất kể vị trí)
      var buckets = new Map();
      for (j = 0; j < y.length; j++) {
        if (isIgnored(child(path, j))) continue;
        var cj = canon(y[j], trackPath ? child(path, j) : path);
        if (!buckets.has(cj)) buckets.set(cj, []);
        buckets.get(cj).push(j);
      }
      var matchedB = new Set();
      var leftoverA = [];
      for (i = 0; i < x.length; i++) {
        var ip = child(path, i);
        if (isIgnored(ip)) continue;
        var queue = buckets.get(canon(x[i], trackPath ? ip : path));
        if (queue && queue.length) matchedB.add(queue.shift());
        else leftoverA.push(i);
      }
      // 2) phần tử còn lại: ghép theo thứ tự với phần tử cùng kiểu của bên kia → so sánh sâu hơn
      var queues = new Map();
      for (j = 0; j < y.length; j++) {
        if (matchedB.has(j) || isIgnored(child(path, j))) continue;
        var kind = kindOf(y[j]);
        if (!queues.has(kind)) queues.set(kind, []);
        queues.get(kind).push(j);
      }
      var pairedB = new Set();
      for (var n = 0; n < leftoverA.length; n++) {
        i = leftoverA[n];
        var q = queues.get(kindOf(x[i]));
        if (q && q.length) {
          j = q.shift();
          pairedB.add(j);
          walk(x[i], y[j], child(path, i));
        } else {
          emit('removed', child(path, i), x[i], undefined);
        }
      }
      for (j = 0; j < y.length; j++) {
        if (matchedB.has(j) || pairedB.has(j) || isIgnored(child(path, j))) continue;
        emit('added', child(path, j), undefined, y[j]);
      }
    }

    function walk(x, y, path) {
      var kx = kindOf(x);
      var ky = kindOf(y);
      if (kx !== ky) { emit('modified', path, x, y); return; }
      if (kx === 'object') { walkObject(x, y, path); return; }
      if (kx === 'array') {
        if (unordered) walkArrayUnordered(x, y, path);
        else walkArrayPositional(x, y, path);
        return;
      }
      if (x !== y) emit('modified', path, x, y);
    }

    walk(a, b, []);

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
   * Thứ tự: replace → remove (chỉ số mảng giảm dần) → add (chỉ số mảng tăng dần), nên áp dụng lần lượt
   * lên JSON gốc sẽ ra JSON mới (khi không dùng tuỳ chọn bỏ qua).
   */
  function toJsonPatch(changes) {
    var replaces = [];
    var removes = [];
    var adds = [];
    changes.forEach(function (c) {
      if (c.type === 'modified') replaces.push({ path: c.path, op: { op: 'replace', path: toPointer(c.path), value: c.newValue } });
      else if (c.type === 'added') adds.push({ path: c.path, op: { op: 'add', path: toPointer(c.path), value: c.newValue } });
      else removes.push({ path: c.path, op: { op: 'remove', path: toPointer(c.path) } });
    });
    removes.sort(function (x, y) { return comparePaths(x.path, y.path, true); });
    adds.sort(function (x, y) { return comparePaths(x.path, y.path, false); });
    return replaces.concat(removes, adds).map(function (e) { return e.op; });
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
