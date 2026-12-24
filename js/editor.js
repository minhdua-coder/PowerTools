/*
 * editor.js — ô soạn thảo có số dòng, tô màu JSON, báo lỗi. Tách từ JsonCompare để các tool dùng chung.
 */
(function () {
  'use strict';
  const { $, el, fragment, debounce, toast, copyText } = PT;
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
   */
  PT.createEditor = function (o) {
    const node = fragment(TEMPLATE).firstElementChild;
    const q = (sel) => $(sel, node);
    const act = (name) => q('[data-act="' + name + '"]');
    const ta = q('.input');
    const hl = q('.hl');
    const gutter = q('.gutter');
    const code = q('.code');
    const badge = q('.status');
    const errorBox = q('.error');
    const fileInput = q('input[type="file"]');
    const needText = [act('copy'), act('download')];
    const needValid = [];
    let onChange = () => {};

    q('.panel-title').textContent = o.title;
    ta.setAttribute('aria-label', o.title);
    ta.placeholder = o.placeholder || '';
    const yaml = o.lang === 'yaml';
    const textMode = o.lang === 'text';
    const limit = o.readOnly ? READONLY_LIMIT : PLAIN_LIMIT;
    if (o.plain) { ta.wrap = 'soft'; node.classList.add('is-plain'); badge.hidden = true; }
    if (yaml || textMode) badge.hidden = true;
    if (o.accept !== undefined) fileInput.accept = o.accept;
    if (o.readOnly) { ta.readOnly = true; act('upload').hidden = true; act('paste').hidden = true; }

    const editor = {
      node,
      analysis: { status: 'empty' },
      getText: () => ta.value,
      setText(text) { ta.value = text; refresh(); onChange(); },
      setTitle(text) { q('.panel-title').textContent = text; ta.setAttribute('aria-label', text); },
      onChange(fn) { onChange = fn; },
      showError(message) { errorBox.hidden = !message; errorBox.textContent = message || ''; },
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
      gutter.scrollTop = ta.scrollTop;
    }

    function paint() {
      const text = ta.value;
      const a = editor.analysis;
      const lines = text.split('\n');
      const errLine = a.status === 'invalid' ? a.error.line : 0;
      const plain = !!o.plain || textMode || text.length > limit;

      code.classList.toggle('plain', plain);
      if (plain) hl.innerHTML = '';
      else if (yaml) hl.innerHTML = YamlHighlight.highlight(lines).map((h) => '<div class="l">' + h + '</div>').join('');
      else {
        hl.innerHTML = lines.map((l, i) =>
          '<div class="l' + (i + 1 === errLine ? ' err' : '') + '">' + highlightLine(l) + '</div>').join('');
      }
      gutter.innerHTML = lines.map((_, i) => (i + 1 === errLine ? '<span class="err-n">' + (i + 1) + '</span>' : i + 1)).join('\n');

      badge.textContent = a.status.toUpperCase();
      badge.classList.toggle('valid', a.status === 'valid');
      badge.classList.toggle('invalid', a.status === 'invalid');
      editor.showError(a.status === 'invalid' ? a.error.message + ' (cột ' + a.error.column + ')' : '');

      needText.forEach((b) => { b.disabled = !text.trim(); });
      needValid.forEach((b) => { b.disabled = a.status !== 'valid'; });
      q('.stats').textContent = text ? lines.length + ' dòng · ' + formatBytes(new Blob([text]).size) : '';
      syncScroll();
    }

    function refresh() {
      editor.analysis = o.plain || yaml || textMode ? { status: ta.value.trim() ? 'text' : 'empty' } : analyzeJson(ta.value);
      paint();
    }

    const refreshLater = debounce(() => { refresh(); onChange(); }, 250);
    ta.addEventListener('input', () => {
      if (ta.value.length > limit) refreshLater();
      else { refresh(); onChange(); }
    });
    ta.addEventListener('scroll', syncScroll);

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

    refresh();
    return editor;
  };
})();
