/*
 * editor.js — ô soạn thảo có số dòng, tô màu JSON, báo lỗi. Tách từ JsonCompare để các tool dùng chung.
 */
(function () {
  'use strict';
  const { $, el, fragment, debounce, toast, copyText, store } = PT;
  const WRAP_KEY = 'editor.wrap';
  const Parser = window.JsonParser;

  const TEMPLATE = `
    <section class="panel">
      <div class="panel-head">
        <h2 class="panel-title"></h2>
        <span class="badge status">EMPTY</span>
        <div class="panel-actions">
          <button class="btn sm" type="button" data-act="upload">Upload</button>
          <button class="btn sm" type="button" data-act="paste">Paste</button>
          <button class="btn sm" type="button" data-act="download">Download</button>
        </div>
      </div>
      <div class="editor">
        <div class="gutter" aria-hidden="true"></div>
        <div class="code">
          <pre class="mk" aria-hidden="true"></pre>
          <pre class="hl" aria-hidden="true"></pre>
          <textarea class="input" spellcheck="false" wrap="off" autocomplete="off" autocapitalize="off" autocorrect="off"></textarea>
        </div>
      </div>
      <div class="error" role="alert" hidden></div>
      <div class="panel-foot">
        <button class="btn sm" type="button" data-act="copy">Copy</button>
        <span class="extra"></span>
        <span class="stats muted"></span>
      </div>
      <input type="file" hidden accept=".json,.txt,.log,application/json,text/plain">
    </section>`;

  const TOKEN_RE = /("(?:[^"\\]|\\.)*"?)(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  const PLAIN_LIMIT = 200000; // vượt ngưỡng này thì tắt tô màu để gõ vẫn mượt
  const READONLY_LIMIT = 2000000; // ô chỉ xem (kết quả) không gõ được, nên vẫn tô màu tới cỡ này

  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function highlightLine(line) {
    let out = '';
    let last = 0;
    let m;
    TOKEN_RE.lastIndex = 0;
    while ((m = TOKEN_RE.exec(line))) {
      out += esc(line.slice(last, m.index));
      if (m[1] !== undefined) {
        out += '<span class="' + (m[2] ? 'tk-key' : 'tk-str') + '">' + esc(m[1]) + '</span>' + (m[2] || '');
      } else {
        out += '<span class="' + (/^[tfn]/.test(m[0]) ? 'tk-lit' : 'tk-num') + '">' + m[0] + '</span>';
      }
      last = m.index + m[0].length;
    }
    return out + esc(line.slice(last));
  }

  function formatBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }

  /** Đọc file theo BOM: UTF-16 LE/BE (Notepad 'Unicode') hoặc UTF-8; không có BOM thì đoán UTF-16 qua byte 0. */
  function decodeFile(bytes) {
    let enc = 'utf-8';
    let start = 0;
    if (bytes[0] === 0xff && bytes[1] === 0xfe) { enc = 'utf-16le'; start = 2; }
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) { enc = 'utf-16be'; start = 2; }
    else if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) start = 3;
    else if (bytes.length > 3 && bytes[1] === 0 && bytes[3] === 0 && bytes[0] !== 0) enc = 'utf-16le';
    else if (bytes.length > 3 && bytes[0] === 0 && bytes[2] === 0 && bytes[1] !== 0) enc = 'utf-16be';
    return new TextDecoder(enc).decode(bytes.subarray(start));
  }

  function analyzeJson(text) {
    if (!text.trim()) return { status: 'empty' };
    const r = Parser.tryParse(text);
    return r.ok ? { status: 'valid', value: r.value } : { status: 'invalid', error: r.error };
  }

  /**
   * @param {{title: string, filename: string, placeholder?: string, plain?: boolean, readOnly?: boolean}} o
   *   plain: văn bản thường (tự xuống dòng, không tô màu, không kiểm tra JSON)
   *   lang: 'yaml' — tô màu YAML, không kiểm tra JSON (mặc định là JSON)
   *   lang: 'text' — văn bản thường có số dòng, không tự xuống dòng, không tô màu, không kiểm tra JSON
   *   accept: thuộc tính accept của ô chọn file ('' = mọi file)
   *   loose: tô màu JSON nhưng không kiểm tra JSON chặt (ô nhận cả JSON bị escape; tool tự báo lỗi qua showError)
   *   format: (text) => {ok: true, text, note?} | {ok: false, message} — thêm nút Format trên đầu ô và phím Shift+Alt+F
   */
  PT.createEditor = function (o) {
    const node = fragment(TEMPLATE).firstElementChild;
    const q = (sel) => $(sel, node);
    const act = (name) => q('[data-act="' + name + '"]');
    const ta = q('.input');
    const hl = q('.hl');
    const mk = q('.mk');
    const gutter = q('.gutter');
    const code = q('.code');
    const badge = q('.status');
    const errorBox = q('.error');
    const fileInput = q('input[type="file"]');
    const actions = q('.panel-actions');
    const needText = [act('copy'), act('download')];
    const needValid = [];
    let onChange = () => {};
    let onCaret = null;
    let onLine = null;
    let mark = null; // { start, end } — phần đang tô của chế độ xem đồng bộ

    q('.panel-title').textContent = o.title;
    ta.setAttribute('aria-label', o.title);
    ta.placeholder = o.placeholder || '';
    const yaml = o.lang === 'yaml';
    const textMode = o.lang === 'text';
    const limit = o.readOnly ? READONLY_LIMIT : PLAIN_LIMIT;
    if (o.plain) { ta.wrap = 'soft'; node.classList.add('is-plain'); badge.hidden = true; }
    if (yaml || textMode || o.loose) badge.hidden = true;
    if (o.accept !== undefined) fileInput.accept = o.accept;
    if (o.readOnly) { ta.readOnly = true; act('upload').hidden = true; act('paste').hidden = true; }
    // Ô kết quả JSON/YAML: hiển thị từng dòng có nút ▸/▾ để thu gọn object/array.
    const foldable = !!o.readOnly && !o.plain && !textMode;
    // Ô JSON/YAML có số dòng: cho chọn tự xuống dòng (ô văn bản thường vốn đã tự xuống dòng).
    const canWrap = !o.plain && !textMode;
    let wrap = canWrap && store.get(WRAP_KEY, false) === true;
    const fold = foldable ? createFold() : null;
    let wrapBtn = null;
    if (canWrap) {
      wrapBtn = el('button', 'btn sm', 'Wrap');
      wrapBtn.type = 'button';
      wrapBtn.title = 'Tự xuống dòng khi dòng dài hơn ô (áp dụng cho mọi ô JSON/YAML)';
      wrapBtn.addEventListener('click', () => {
        store.set(WRAP_KEY, !wrap);
        document.dispatchEvent(new CustomEvent('pt:wrap', { detail: !wrap }));
      });
      actions.prepend(wrapBtn);
      document.addEventListener('pt:wrap', (e) => { wrap = !!e.detail; applyWrap(); paint(); });
    }

    let formatBtn = null;
    if (o.format && !o.readOnly) {
      formatBtn = el('button', 'btn sm primary', 'Format');
      formatBtn.type = 'button';
      formatBtn.dataset.act = 'format';
      formatBtn.title = 'Làm đẹp JSON ngay trong ô này (Shift+Alt+F)';
      formatBtn.addEventListener('click', () => runFormat());
      actions.prepend(formatBtn);
      needText.push(formatBtn);
      ta.addEventListener('keydown', (e) => {
        if (e.shiftKey && e.altKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyF' || e.key === 'F' || e.key === 'f')) {
          e.preventDefault();
          runFormat();
        }
      });
    }

    /** Thay cả nội dung ô mà vẫn giữ được Ctrl+Z (trình duyệt nào không hỗ trợ thì thay thẳng). */
    function replaceAll(text) {
      ta.focus();
      ta.select();
      let done = false;
      try { done = typeof document.execCommand === 'function' && document.execCommand('insertText', false, text); } catch (e) { done = false; }
      if (!done || ta.value !== text) { ta.value = text; refresh(); onChange(); }
      ta.setSelectionRange(0, 0);
      ta.scrollTop = 0;
      ta.scrollLeft = 0;
      syncScroll();
    }

    function runFormat() {
      const text = ta.value;
      if (!text.trim()) return;
      let r;
      try { r = o.format(text); } catch (e) { r = { ok: false, message: e && e.message ? e.message : String(e) }; }
      if (!r || !r.ok) {
        editor.showError('Không format được: ' + (r && r.message ? r.message : 'JSON không hợp lệ'));
        toast('JSON chưa hợp lệ nên chưa format được');
        return;
      }
      if (r.text === text) { toast(r.note || 'JSON đã gọn sẵn'); return; }
      replaceAll(r.text);
      toast(r.note || 'Đã format JSON');
    }

    const editor = {
      node,
      analysis: { status: 'empty' },
      getText: () => ta.value,
      setText(text) { ta.value = text; refresh(); onChange(); },
      setTitle(text) { q('.panel-title').textContent = text; ta.setAttribute('aria-label', text); },
      onChange(fn) { onChange = fn; },
      /** Gọi fn(vị trí con trỏ) khi bấm chuột hoặc di con trỏ bằng phím trong ô (dùng cho xem đồng bộ). */
      onCaret(fn) { onCaret = fn; },
      /** Ô kết quả có thu gọn: gọi fn(chỉ số dòng, 0-based) khi bấm vào nội dung một dòng. */
      onLineClick(fn) { onLine = fn; },
      /** Tô phần [start, end) của văn bản (chỉ số ký tự); null để bỏ tô. scroll: cuộn tới nếu đang khuất. */
      markRange(start, end, scroll) {
        mark = start === null || start === undefined ? null : { start, end };
        paintMark(scroll);
      },
      /** Ô kết quả có thu gọn: tô các dòng start..end, mở các khối cha đang thu gọn; null để bỏ tô. */
      markLines(start, end, scroll) { if (fold) fold.markLines(start, end, scroll); },
      showError(message) { errorBox.hidden = !message; errorBox.textContent = message || ''; },
      /** Ô có tuỳ chọn format: làm đẹp nội dung ngay trong ô (như bấm nút Format). */
      format() { if (formatBtn) runFormat(); },
      /** Thêm nút dưới ô soạn thảo; when: 'text' (có nội dung) hoặc 'valid' (JSON hợp lệ). */
      addAction(label, when, fn, title) {
        const b = el('button', 'btn sm', label);
        b.type = 'button';
        if (title) b.title = title;
        b.addEventListener('click', fn);
        (when === 'valid' ? needValid : needText).push(b);
        q('.extra').append(b);
        paint();
        return b;
      }
    };

    function syncScroll() {
      hl.scrollTop = ta.scrollTop;
      hl.scrollLeft = ta.scrollLeft;
      mk.scrollTop = ta.scrollTop;
      mk.scrollLeft = ta.scrollLeft;
      gutter.scrollTop = ta.scrollTop;
    }

    function paint() {
      const text = ta.value;
      const a = editor.analysis;
      const lines = text.split('\n');
      const errLine = a.status === 'invalid' ? a.error.line : 0;
      const plain = !!o.plain || textMode || text.length > limit;
      const folding = !!fold && !plain && text.length > 0;

      code.classList.toggle('plain', plain);
      node.classList.toggle('is-fold', folding);
      node.classList.toggle('no-gutter', wrap && plain && !o.plain && !textMode);
      if (fold) fold.render(folding ? lines : null);
      if (plain || folding) hl.innerHTML = '';
      else if (yaml) hl.innerHTML = YamlHighlight.highlight(lines).map((h) => '<div class="l">' + h + '</div>').join('');
      else {
        hl.innerHTML = lines.map((l, i) =>
          '<div class="l' + (i + 1 === errLine ? ' err' : '') + '">' + highlightLine(l) + '</div>').join('');
      }
      if (folding) gutter.innerHTML = '';
      else if (wrap && !plain) {
        gutter.innerHTML = lines.map((_, i) => '<div class="gl' + (i + 1 === errLine ? ' err-n' : '') + '">' + (i + 1) + '</div>').join('');
        measureGutter();
      } else gutter.innerHTML = lines.map((_, i) => (i + 1 === errLine ? '<span class="err-n">' + (i + 1) + '</span>' : i + 1)).join('\n');

      badge.textContent = a.status.toUpperCase();
      badge.classList.toggle('valid', a.status === 'valid');
      badge.classList.toggle('invalid', a.status === 'invalid');
      editor.showError(a.status === 'invalid' ? a.error.message + ' (cột ' + a.error.column + ')' : '');

      paintMark(false);
      needText.forEach((b) => { b.disabled = !text.trim(); });
      needValid.forEach((b) => { b.disabled = a.status !== 'valid'; });
      q('.stats').textContent = text ? lines.length + ' dòng · ' + formatBytes(new Blob([text]).size) : '';
      syncScroll();
    }

    /** Lớp tô nằm dưới chữ: cùng nội dung (chữ trong suốt), chỉ phần được chọn có nền. */
    function paintMark(scroll) {
      const text = ta.value;
      if (!mark || node.classList.contains('is-fold') || mark.start >= text.length) {
        mk.hidden = true;
        mk.textContent = '';
        return;
      }
      const s = Math.max(0, mark.start);
      const e = Math.min(text.length, Math.max(s + 1, mark.end));
      // Xuống dòng giống hệt ô nhập để phần tô nằm đúng chỗ chữ.
      const cs = getComputedStyle(ta);
      mk.style.whiteSpace = cs.whiteSpace;
      mk.style.overflowWrap = cs.overflowWrap;
      mk.style.wordBreak = cs.wordBreak;
      mk.style.paddingRight = 'calc(var(--pad) + ' + Math.max(0, ta.offsetWidth - ta.clientWidth) + 'px)';
      mk.hidden = false;
      mk.innerHTML = esc(text.slice(0, s)) + '<mark class="sync-mark">' + esc(text.slice(s, e)) + '</mark>' + esc(text.slice(e)) + '\n';
      syncScroll();
      if (!scroll) return;
      const m = mk.firstElementChild;
      const top = m.offsetTop;
      const bottom = top + m.offsetHeight;
      if (top < ta.scrollTop + 8 || bottom > ta.scrollTop + ta.clientHeight - 8) {
        ta.scrollTop = Math.max(0, top - Math.max(16, Math.min(ta.clientHeight / 3, ta.clientHeight - (bottom - top) - 16)));
      }
      const left = m.offsetLeft;
      if (left < ta.scrollLeft || left > ta.scrollLeft + ta.clientWidth - 40) ta.scrollLeft = Math.max(0, left - 40);
      syncScroll();
    }

    /** Tự xuống dòng: mỗi dòng gốc giữ một số dòng, cao bằng phần đã xuống dòng của nó. */
    function measureGutter() {
      if (!wrap || code.classList.contains('plain') || node.classList.contains('is-fold')) return;
      hl.style.paddingRight = 'calc(var(--pad) + ' + Math.max(0, ta.offsetWidth - ta.clientWidth) + 'px)';
      const heights = Array.from(hl.children, (d) => d.offsetHeight);
      Array.from(gutter.children).forEach((g, i) => { g.style.height = (heights[i] || 0) + 'px'; });
      syncScroll();
    }

    function applyWrap() {
      node.classList.toggle('is-wrap', wrap);
      ta.wrap = wrap || o.plain ? 'soft' : 'off';
      if (!wrap) hl.style.paddingRight = '';
      if (wrapBtn) wrapBtn.setAttribute('aria-pressed', String(wrap));
    }

    if (canWrap && typeof ResizeObserver === 'function') {
      let frame = 0;
      new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => { measureGutter(); if (fold) fold.measure(); });
      }).observe(code);
    }

    /** Khung xem có thu gọn/mở rộng cho ô kết quả. Nội dung đầy đủ vẫn nằm trong textarea (Copy, Download lấy từ đó). */
    function createFold() {
      const view = el('div', 'fold-view');
      view.tabIndex = 0;
      view.setAttribute('role', 'region');
      view.setAttribute('aria-label', o.title);
      const rowsBox = el('div', 'fold-rows');
      view.append(rowsBox);
      code.append(view);

      const tools = el('span', 'fold-tools');
      const mk = (label, title, fn) => {
        const b = el('button', 'btn sm', label);
        b.type = 'button';
        b.title = title;
        b.addEventListener('click', fn);
        tools.append(b);
        return b;
      };
      let ranges = [];
      let byStart = new Map();
      let rows = [];
      let collapsed = new Set();
      const buttons = [
        mk('Collapse all', 'Thu gọn mọi object/array', () => { collapsed = new Set(ranges.map((r) => r.id)); apply(); }),
        mk('Expand all', 'Mở hết', () => { collapsed.clear(); apply(); })
      ];
      const levels = el('span', 'fold-levels');
      levels.title = 'Mở tới cấp: 1 = chỉ thấy key cấp trên cùng';
      levels.append(el('span', 'muted', 'Level'));
      [1, 2, 3].forEach((n) => {
        const b = el('button', 'btn sm', String(n));
        b.type = 'button';
        b.title = 'Mở tới cấp ' + n + ', thu gọn các cấp sâu hơn';
        b.addEventListener('click', () => { collapsed = new Set(ranges.filter((r) => r.depth >= n).map((r) => r.id)); apply(); });
        levels.append(b);
        buttons.push(b);
      });
      tools.append(levels);
      actions.prepend(tools);

      function apply() {
        let hideUntil = -1;
        for (let i = 0; i < rows.length; i++) {
          rows[i].hidden = i <= hideUntil;
          const r = byStart.get(i);
          const folded = !!r && collapsed.has(r.id);
          rows[i].classList.toggle('folded', folded);
          if (folded && i > hideUntil) hideUntil = r.end;
        }
      }

      function summary(r) {
        const ph = '<span class="fold-ph" title="Bấm để mở">…</span>';
        return '<span class="fold-sum">' + (r.closer !== undefined ? ph + esc(r.closer) : ' ' + ph) +
          '<span class="fold-count">' + Fold.label(r) + '</span></span>';
      }

      let marked = null; // [start, end]

      rowsBox.addEventListener('click', (e) => {
        const t = e.target.closest('.tg, .fold-ph');
        if (!t) {
          const row = e.target.closest('.fr');
          const sel = window.getSelection && window.getSelection();
          // Kéo chọn chữ để copy thì không tính là bấm chọn khối.
          if (row && onLine && (!sel || sel.isCollapsed || !rowsBox.contains(sel.anchorNode))) onLine(Number(row.dataset.i));
          return;
        }
        const r = byStart.get(Number(t.closest('.fr').dataset.i));
        if (!r) return;
        const close = !collapsed.has(r.id);
        // Alt+bấm: áp dụng cho cả các khối con bên trong.
        const targets = e.altKey ? ranges.filter((x) => x.start >= r.start && x.end <= r.end) : [r];
        targets.forEach((x) => (close ? collapsed.add(x.id) : collapsed.delete(x.id)));
        apply();
      });

      function paintMarked() {
        rows.forEach((row, i) => {
          const on = !!marked && i >= marked[0] && i <= marked[1];
          row.classList.toggle('sync', on);
          row.classList.toggle('sync-first', on && i === marked[0]);
          row.classList.toggle('sync-last', on && i === marked[1]);
        });
      }

      return {
        markLines(start, end, scroll) {
          marked = start === null || start === undefined || !rows.length ? null : [start, Math.min(end, rows.length - 1)];
          if (marked) {
            // Mở các khối cha đang thu gọn che mất dòng đầu của khối được chọn.
            let opened = false;
            ranges.forEach((r) => {
              if (r.start < marked[0] && r.end >= marked[0] && collapsed.has(r.id)) { collapsed.delete(r.id); opened = true; }
            });
            if (opened) apply();
          }
          paintMarked();
          if (!marked || !scroll) return;
          const row = rows[marked[0]];
          const vr = view.getBoundingClientRect();
          const rr = row.getBoundingClientRect();
          const top = rr.top - vr.top + view.scrollTop;
          let last = row;
          for (let k = marked[1]; k > marked[0]; k--) if (!rows[k].hidden) { last = rows[k]; break; }
          const bottom = last.getBoundingClientRect().bottom - vr.top + view.scrollTop;
          if (top < view.scrollTop + 8 || bottom > view.scrollTop + view.clientHeight - 8) {
            view.scrollTop = Math.max(0, top - Math.max(16, Math.min(view.clientHeight / 3, view.clientHeight - (bottom - top) - 16)));
          }
        },
        render(lines) {
          marked = null;
          if (!lines) { rowsBox.innerHTML = ''; rows = []; ranges = []; byStart = new Map(); buttons.forEach((b) => { b.disabled = true; }); return; }
          const html = yaml ? YamlHighlight.highlight(lines) : lines.map(highlightLine);
          ranges = Fold.ranges(lines, yaml ? 'yaml' : 'json');
          byStart = new Map(ranges.map((r) => [r.start, r]));
          collapsed = new Set(ranges.filter((r) => collapsed.has(r.id)).map((r) => r.id));
          rowsBox.style.setProperty('--nw', String(lines.length).length + 'ch');
          rowsBox.innerHTML = html.map((h, i) => {
            const r = byStart.get(i);
            return '<div class="fr" data-i="' + i + '"><span class="fg"><span class="fn">' + (i + 1) + '</span><span class="tg' +
              (r ? '" title="Thu gọn / mở (Alt+bấm: cả các khối con)"' : ' none"') + '></span></span><span class="fc">' + h +
              (r ? summary(r) : '') + '</span></div>';
          }).join('');
          rows = Array.from(rowsBox.children);
          buttons.forEach((b) => { b.disabled = !ranges.length; });
          apply();
          this.measure();
        },
        /** Nền cột số dòng kéo dài hết khung, kể cả khi nội dung ngắn hơn khung. */
        measure() {
          const g = rows.length ? rows[0].firstElementChild.offsetWidth : 0;
          view.style.setProperty('--gw', g + 'px');
        }
      };
    }

    function refresh() {
      mark = null;
      editor.analysis = o.plain || yaml || textMode || o.loose ? { status: ta.value.trim() ? 'text' : 'empty' } : analyzeJson(ta.value);
      paint();
    }

    const refreshLater = debounce(() => { refresh(); onChange(); }, 250);
    ta.addEventListener('input', () => {
      if (ta.value.length > limit) refreshLater();
      else { refresh(); onChange(); }
    });
    ta.addEventListener('scroll', syncScroll);
    const CARET_KEYS = /^(?:Arrow\w+|Home|End|PageUp|PageDown)$/;
    const caret = () => { if (onCaret) onCaret(ta.selectionStart); };
    ta.addEventListener('mouseup', () => setTimeout(caret));
    ta.addEventListener('keyup', (e) => { if (CARET_KEYS.test(e.key)) caret(); });

    act('upload').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0];
      if (!file) return;
      try {
        editor.setText(decodeFile(new Uint8Array(await file.arrayBuffer())));
        toast('Đã nạp ' + file.name);
      } catch (e) { toast('Không đọc được file này'); }
      fileInput.value = '';
    });
    act('paste').addEventListener('click', async () => {
      try { editor.setText(await navigator.clipboard.readText()); } catch (e) {
        toast('Không đọc được clipboard — hãy dùng Ctrl+V');
        ta.focus();
      }
    });
    act('download').addEventListener('click', () => {
      const url = URL.createObjectURL(new Blob([ta.value], { type: yaml ? 'application/yaml' : o.plain || textMode ? 'text/plain' : 'application/json' }));
      const link = el('a');
      link.href = url;
      link.download = o.filename;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    act('copy').addEventListener('click', () => copyText(ta.value));

    applyWrap();
    refresh();
    return editor;
  };
})();
