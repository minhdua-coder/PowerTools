/* JSON → YAML — xem JSON dài dưới dạng YAML cho dễ đọc. Nhận cùng loại đầu vào với tab Format (escape, \uXXXX, JSON lồng, bị cắt cụt). */
(function () {
  'use strict';
  const { $, el, fragment, store, toast, copyText } = PT;
  const K = 'json-yaml.';

  const HTML = `
    <section class="toolbar" aria-label="Tuỳ chọn">
      <div class="btn-group">
        <button class="btn" data-id="sample" type="button">Sample</button>
        <button class="btn" data-id="clear" type="button">Clear</button>
      </div>
      <label class="switch" title="Giá trị chuỗi chứa object/array JSON (kể cả dấu nháy viết thành \\u0022) được mở ra thành cây YAML">
        <input type="checkbox" data-id="expandStrings"><span class="track" aria-hidden="true"></span><span>Mở JSON lồng trong chuỗi</span>
      </label>
      <label class="switch" title="Chuỗi còn chứa nguyên văn \\u00e0 (bị escape hai lần) cũng được đổi thành chữ">
        <input type="checkbox" data-id="decodeEscapes"><span class="track" aria-hidden="true"></span><span>Giải mã \\u còn sót trong chuỗi</span>
      </label>
      <label class="switch" title="JSON bị cắt mất phần cuối vẫn được mở để xem, phần thiếu không khôi phục được">
        <input type="checkbox" data-id="repairTruncated"><span class="track" aria-hidden="true"></span><span>Tự đóng JSON bị cắt cụt</span>
      </label>
      <label class="switch" title="Bấm vào một khối bên YAML thì phần tương ứng bên JSON được tô, và ngược lại (bấm hoặc di con trỏ bằng phím mũi tên trong ô JSON)">
        <input type="checkbox" data-id="sync"><span class="track" aria-hidden="true"></span><span>Xem đồng bộ</span>
      </label>
      <label class="switch">
        <input type="checkbox" data-id="sortKeys"><span class="track" aria-hidden="true"></span><span>Sort Keys</span>
      </label>
    </section>
    <section class="editors" aria-label="Đầu vào và kết quả"></section>
    <p class="hint warn" data-id="warn" role="status" hidden></p>
    <p class="hint muted note" data-id="info" role="status"></p>
    <p class="hint muted note" data-id="syncNote" role="status" hidden></p>`;

  // Ví dụ giả: object lồng, mảng, chuỗi nhiều dòng, chữ Việt viết bằng \uXXXX và một JSON lồng trong chuỗi.
  const SAMPLE = '{\n  "applicant": {\n    "name": "Nguy\\u1EC5n V\\u0103n A",\n    "age": 34,\n    "active": true,\n' +
    '    "note": "D\\u00F2ng 1: h\\u1ED3 s\\u01A1 \\u0111\\u1EE7\\nD\\u00F2ng 2: c\\u1EA7n b\\u1ED5 sung\\n",\n    "tags": ["vip", "2026-12-24", "yes"]\n  },\n' +
    '  "documents": [\n    { "type": "CCCD", "pages": [1, 2] },\n    { "type": "Payslip", "pages": [] }\n  ],\n' +
    '  "result": "{\\u0022status\\u0022: \\u0022Needs Review\\u0022, \\u0022score\\u0022: 0.82}",\n  "reviewer": null\n}';
  const DEFAULTS = { expandStrings: true, decodeEscapes: true, repairTruncated: true, sortKeys: false };

  /** Câu báo sau khi format trong ô: kèm cảnh báo nếu phải tự đóng JSON bị cắt hay bỏ mã \u dở. */
  function formatNote(r) {
    return ['Đã format JSON.'].concat(JsonFormat.notes(r).warn).join(' ');
  }

  function mount(root) {
    root.append(fragment(HTML));
    const id = (name) => $('[data-id="' + name + '"]', root);
    const input = PT.createEditor({ title: 'JSON', filename: 'input.json', loose: true, format: formatInput,
      placeholder: 'Dán JSON cần xem dạng YAML, kể cả JSON bị escape như {\\u0022a\\u0022: \\u0022\\u00e0\\u0022}' });
    const output = PT.createEditor({ title: 'YAML', filename: 'data.yaml', lang: 'yaml', readOnly: true });
    $('.editors', root).append(input.node, output.node);

    /** Nút Format trên ô JSON: làm đẹp ngay trong ô, gỡ escape như tab Format, thụt lề theo lựa chọn ở tab Format. */
    function formatInput(text) {
      const ind = store.get('json-format.indent', '2');
      const r = JsonFormat.formatText(text, Object.assign(options(), { indent: ind === 'tab' ? '\t' : ind === '4' ? 4 : 2 }));
      if (!r.ok) return { ok: false, message: r.error.message + ' (cột ' + r.error.column + ')' };
      return { ok: true, text: r.json, note: formatNote(r) };
    }

    function options() {
      const o = {};
      Object.keys(DEFAULTS).forEach((name) => { o[name] = id(name).checked; });
      return o;
    }

    // Xem đồng bộ: đường dẫn (["documents", 0, "type"]) nối dòng bên YAML với vị trí ký tự bên JSON.
    let yamlPaths = null; // Map đường dẫn → dòng YAML, từ lần chuyển gần nhất
    let yamlLines = null; // dòng YAML → đường dẫn sâu nhất
    let located; // vị trí bên JSON; undefined = chưa tính, null = không đọc được
    const syncOn = () => id('sync').checked;

    function jsonSide() {
      if (located === undefined) located = JsonSync.locate(input.getText(), options());
      id('syncNote').hidden = located !== null;
      id('syncNote').textContent = located === null ? 'Không dò được vị trí bên JSON cho đầu vào này, nên chỉ tô được bên YAML.' : '';
      return located;
    }

    function clearSync() {
      input.markRange(null);
      output.markLines(null);
    }

    /** Tô cùng một đường dẫn ở cả hai bên; from cho biết bên nào vừa được bấm (bên kia sẽ cuộn tới). */
    function show(path, from) {
      if (!path || !path.length || !yamlPaths) { clearSync(); return; }
      const y = JsonSync.find(yamlPaths, path);
      const loc = jsonSide();
      const p = y ? y.path : path;
      const j = loc && JsonSync.find(loc.byPath, p);
      if (y && y.path.length) output.markLines(y.range.start, y.range.end, from === 'json');
      else output.markLines(null);
      if (j && j.path.length) input.markRange(j.range.start, j.range.end, from === 'yaml');
      else input.markRange(null);
    }

    // Copy path: dòng đang chọn bên YAML (hoặc chỗ con trỏ bên JSON khi bật xem đồng bộ) → đường dẫn kiểu documents[0].type.
    let picked = null; // đường dẫn đang chọn, null = chưa chọn
    const foot = $('.extra', output.node);
    const pathLabel = el('code', 'path-label muted', '');
    pathLabel.title = 'Đường dẫn của dòng đang chọn';
    const styleSel = el('select', 'select sm path-style');
    styleSel.title = 'Kiểu đường dẫn khi copy';
    [['dot', 'a.b[0]'], ['jq', '.a.b[0]'], ['jsonpath', '$.a.b[0]'], ['pointer', '/a/b/0']].forEach(([v, t]) => {
      const op = el('option', '', t);
      op.value = v;
      styleSel.append(op);
    });
    styleSel.value = store.get(K + 'pathStyle', 'dot');
    const copyPathBtn = output.addAction('Copy path', 'text', copyPath, 'Copy đường dẫn của dòng đang chọn (bấm một dòng bên YAML trước)');
    foot.append(styleSel, pathLabel);
    const pathText = () => (picked ? JsonSync.formatPath(picked, styleSel.value) : '');
    // Nút copy nằm ngay trên dòng đang chọn (dòng đầu của khối), hiện đủ đường dẫn từ gốc.
    const chip = el('button', 'path-chip');
    chip.type = 'button';
    chip.title = 'Copy đường dẫn đầy đủ từ gốc (Ctrl+C khi không bôi đen chữ, hoặc Alt+C)';
    chip.addEventListener('mousedown', (e) => e.stopPropagation());
    chip.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); copyPath(); });

    function pick(path) {
      picked = path && path.length ? path : null;
      const text = pathText();
      pathLabel.textContent = text;
      copyPathBtn.classList.toggle('primary', !!picked);
      chip.remove();
      const y = picked && yamlPaths && JsonSync.find(yamlPaths, picked);
      const row = y && $('.fold-rows .fr[data-i="' + y.range.start + '"] .fc', output.node);
      if (row) {
        chip.textContent = '⧉ ' + text;
        row.append(chip);
      }
    }
    function copyPath() {
      if (!picked) { toast('Bấm vào một dòng bên YAML trước rồi copy path'); return; }
      copyText(pathText(), 'Đã copy path: ' + pathText());
    }
    styleSel.addEventListener('change', () => { store.set(K + 'pathStyle', styleSel.value); pick(picked); });
    pathLabel.addEventListener('click', () => { if (picked) copyPath(); });
    // Phím tắt khi đang ở ô YAML: Alt+C; Ctrl+C (Cmd+C) cũng copy path nếu không bôi đen chữ nào.
    const isC = (e) => e.code === 'KeyC' || e.key === 'c' || e.key === 'C';
    output.node.addEventListener('keydown', (e) => {
      if (!isC(e) || e.shiftKey) return;
      if (e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); copyPath(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && picked) {
        const sel = window.getSelection && window.getSelection();
        const t = e.target;
        const textSelected = t && t.tagName === 'TEXTAREA' ? t.selectionStart !== t.selectionEnd : !!sel && !sel.isCollapsed && output.node.contains(sel.anchorNode);
        if (!textSelected) { e.preventDefault(); copyPath(); }
      }
    });

    input.onCaret((offset) => {
      if (!syncOn() || !yamlPaths) return;
      const loc = jsonSide();
      const p = loc && JsonSync.pathAt(loc, offset);
      pick(p);
      show(p, 'json');
    });
    output.onLineClick((line) => {
      if (!yamlLines) return;
      const p = yamlLines[line];
      pick(p);
      if (syncOn()) { show(p, 'yaml'); return; }
      // Tắt xem đồng bộ: vẫn tô khối đang chọn bên YAML để biết path thuộc dòng nào.
      const y = p && p.length && JsonSync.find(yamlPaths, p);
      if (y && y.path.length) output.markLines(y.range.start, y.range.end, false);
      else output.markLines(null);
    });

    function convert() {
      located = undefined;
      pick(null);
      yamlPaths = null;
      yamlLines = null;
      id('syncNote').hidden = true;
      const text = input.getText();
      let info = [];
      let warn = [];
      input.showError('');
      if (!text.trim()) output.setText('');
      else {
        const r = JsonYaml.toYaml(text, options());
        output.setText(r.ok ? r.yaml : '');
        if (r.ok) {
          yamlPaths = r.paths;
          yamlLines = JsonSync.lineIndex(r.paths, r.yaml.split('\n').length);
        }
        if (!r.ok) {
          input.showError(r.error.message + ' (cột ' + r.error.column + (r.layers ? ', tính sau khi gỡ ' + r.layers + ' lớp chuỗi' : '') + ')');
        } else ({ info, warn } = JsonFormat.notes(r));
      }
      id('info').textContent = info.join(' ');
      id('warn').textContent = warn.join(' ');
      id('warn').hidden = !warn.length;
    }

    id('sync').checked = store.get(K + 'sync', true);
    root.classList.toggle('sync-on', id('sync').checked);
    root.classList.add('pick-lines');
    id('sync').addEventListener('change', () => {
      store.set(K + 'sync', id('sync').checked);
      root.classList.toggle('sync-on', id('sync').checked);
      if (!id('sync').checked) { clearSync(); pick(null); id('syncNote').hidden = true; }
    });

    Object.keys(DEFAULTS).forEach((name) => {
      id(name).checked = store.get(K + name, DEFAULTS[name]);
      id(name).addEventListener('change', () => { store.set(K + name, id(name).checked); convert(); });
    });
    id('sample').addEventListener('click', () => input.setText(SAMPLE));
    id('clear').addEventListener('click', () => input.setText(''));

    input.setText(store.get(K + 'input', ''));
    input.onChange(() => { store.setLater(K + 'input', input.getText()); convert(); });
    convert();
    return {
      receive(text) { input.setText(text); }
    };
  }

  PT.registerView('json', { id: 'yaml', title: 'YAML', mount });
})();
