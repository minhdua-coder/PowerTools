/* JSON Format — làm đẹp JSON, kể cả khi bị escape (\" hoặc \u0022), chữ mã \uXXXX, JSON lồng trong chuỗi hoặc bị cắt cụt. */
(function () {
  'use strict';
  const { $, fragment, store } = PT;
  const K = 'json-format.';

  const HTML = `
    <section class="toolbar" aria-label="Tuỳ chọn">
      <div class="segmented" role="group" aria-label="Thụt lề">
        <button type="button" data-indent="2">2 spaces</button>
        <button type="button" data-indent="4">4 spaces</button>
        <button type="button" data-indent="tab">Tab</button>
        <button type="button" data-indent="min">Minify</button>
      </div>
      <div class="segmented" role="group" aria-label="Chữ ngoài ASCII">
        <button type="button" data-unicode="text" title="\\u00e0 → à">Hiện chữ có dấu</button>
        <button type="button" data-unicode="ascii" title="à → \\u00e0">Giữ dạng \\uXXXX</button>
      </div>
      <div class="btn-group">
        <button class="btn" data-id="sample" type="button">Sample</button>
        <button class="btn" data-id="clear" type="button">Clear</button>
      </div>
      <label class="switch" title="Giá trị chuỗi chứa object/array JSON (kể cả dấu nháy viết thành \\u0022) được mở ra thành cây">
        <input type="checkbox" data-id="expandStrings"><span class="track" aria-hidden="true"></span><span>Mở JSON lồng trong chuỗi</span>
      </label>
      <label class="switch" title="Chuỗi còn chứa nguyên văn \\u00e0 (bị escape hai lần) cũng được đổi thành chữ">
        <input type="checkbox" data-id="decodeEscapes"><span class="track" aria-hidden="true"></span><span>Giải mã \\u còn sót trong chuỗi</span>
      </label>
      <label class="switch" title="JSON bị cắt mất phần cuối (ví dụ log bị giới hạn độ dài) vẫn được mở để xem, phần thiếu không khôi phục được">
        <input type="checkbox" data-id="repairTruncated"><span class="track" aria-hidden="true"></span><span>Tự đóng JSON bị cắt cụt</span>
      </label>
      <label class="switch">
        <input type="checkbox" data-id="sortKeys"><span class="track" aria-hidden="true"></span><span>Sort Keys</span>
      </label>
    </section>
    <section class="editors" aria-label="Đầu vào và kết quả"></section>
    <p class="hint warn" data-id="warn" role="status" hidden></p>
    <p class="hint muted note" data-id="info" role="status"></p>`;

  // Ví dụ giả: JSON ngoài có field "output" là cả một JSON bị escape bằng \u0022, \n và chữ Việt \uXXXX.
  const SAMPLE = '{"output":"{\\n  \\u0022overview\\u0022: {\\n    \\u0022status\\u0022: \\u0022Needs Review\\u0022,\\n' +
    '    \\u0022summary\\u0022: \\u0022\\u0110\\u00E3 ki\\u1EC3m tra h\\u1ED3 s\\u01A1 c\\u1EE7a Nguy\\u1EC5n V\\u0103n A\\u0022\\n  },\\n' +
    '  \\u0022issues\\u0022: [\\n    {\\n      \\u0022type\\u0022: \\u0022MissingDocument\\u0022,\\n' +
    '      \\u0022message\\u0022: \\u0022Thi\\u1EBFu \\u1EA3nh m\\u1EB7t sau CCCD\\u0022\\n    }\\n  ]\\n}",' +
    '"model":"demo-model","usage":{"inputTokens":1200,"outputTokens":350}}';
  const DEFAULTS = { expandStrings: true, decodeEscapes: true, repairTruncated: true, sortKeys: false };

  /** Câu báo sau khi format trong ô: kèm cảnh báo nếu phải tự đóng JSON bị cắt hay bỏ mã \u dở. */
  function formatNote(r) {
    return ['Đã format JSON.'].concat(JsonFormat.notes(r).warn).join(' ');
  }

  function mount(root) {
    root.append(fragment(HTML));
    const id = (name) => $('[data-id="' + name + '"]', root);
    const input = PT.createEditor({ title: 'Input', filename: 'input.json', loose: true, format: formatInput,
      placeholder: 'Dán JSON cần format, kể cả JSON bị escape như {\\u0022a\\u0022: \\u0022\\u00e0\\u0022}' });
    const output = PT.createEditor({ title: 'Formatted', filename: 'formatted.json', readOnly: true });
    $('.editors', root).append(input.node, output.node);
    let indent = store.get(K + 'indent', '2');
    let unicode = store.get(K + 'unicode', 'text');

    [['→ Original', 'original'], ['→ Modified', 'modified']].forEach(([label, side]) =>
      output.addAction(label, 'valid', () => PT.open('json/compare').receive(side, output.getText()), 'Đưa sang JSON Compare'));
    output.addAction('→ YAML', 'valid', () => PT.open('json/yaml').receive(output.getText()), 'Xem kết quả dạng YAML');

    /** Nút Format trên ô Input: làm đẹp ngay trong ô theo đúng tuỳ chọn của tab (Minify thì vẫn dùng 2 spaces). */
    function formatInput(text) {
      const o = options();
      if (o.minify) { delete o.minify; o.indent = 2; }
      const r = JsonFormat.formatText(text, o);
      if (!r.ok) return { ok: false, message: r.error.message + ' (cột ' + r.error.column + ')' };
      return { ok: true, text: r.json, note: formatNote(r) };
    }

    function options() {
      const o = { ascii: unicode === 'ascii' };
      Object.keys(DEFAULTS).forEach((name) => { o[name] = id(name).checked; });
      if (indent === 'min') o.minify = true;
      else o.indent = indent === 'tab' ? '\t' : Number(indent);
      return o;
    }

    function convert() {
      const text = input.getText();
      let info = [];
      let warn = [];
      input.showError('');
      if (!text.trim()) output.setText('');
      else {
        const r = JsonFormat.formatText(text, options());
        output.setText(r.ok ? r.json : '');
        if (!r.ok) {
          input.showError(r.error.message + ' (cột ' + r.error.column + (r.layers ? ', tính sau khi gỡ ' + r.layers + ' lớp chuỗi' : '') + ')');
        } else ({ info, warn } = JsonFormat.notes(r));
      }
      id('info').textContent = info.join(' ');
      id('warn').textContent = warn.join(' ');
      id('warn').hidden = !warn.length;
    }

    function press(attr, value) {
      root.querySelectorAll('[data-' + attr + ']').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[attr] === value)));
    }
    root.querySelectorAll('[data-indent]').forEach((b) => b.addEventListener('click', () => {
      indent = b.dataset.indent;
      store.set(K + 'indent', indent);
      press('indent', indent);
      convert();
    }));
    root.querySelectorAll('[data-unicode]').forEach((b) => b.addEventListener('click', () => {
      unicode = b.dataset.unicode;
      store.set(K + 'unicode', unicode);
      press('unicode', unicode);
      convert();
    }));
    Object.keys(DEFAULTS).forEach((name) => {
      id(name).checked = store.get(K + name, DEFAULTS[name]);
      id(name).addEventListener('change', () => { store.set(K + name, id(name).checked); convert(); });
    });
    id('sample').addEventListener('click', () => input.setText(SAMPLE));
    id('clear').addEventListener('click', () => input.setText(''));

    press('indent', indent);
    press('unicode', unicode);
    input.setText(store.get(K + 'input', ''));
    input.onChange(() => { store.setLater(K + 'input', input.getText()); convert(); });
    convert();
    return {};
  }

  PT.registerView('json', { id: 'format', title: 'Format', mount });
})();
