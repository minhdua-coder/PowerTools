/* JSON From String — gỡ chuỗi đã escape thành JSON, và chiều ngược lại. */
(function () {
  'use strict';
  const { $, fragment, store } = PT;
  const K = 'json-from-string.';

  const HTML = `
    <section class="toolbar" aria-label="Tuỳ chọn">
      <div class="segmented" role="group" aria-label="Chiều chuyển đổi">
        <button type="button" data-mode="parse">String → JSON</button>
        <button type="button" data-mode="stringify">JSON → String</button>
      </div>
      <div class="btn-group">
        <button class="btn" data-id="sample" type="button">Sample</button>
        <button class="btn" data-id="clear" type="button">Clear</button>
      </div>
      <label class="switch" data-for="parse" title="Giá trị chuỗi chứa object/array JSON cũng được mở ra">
        <input type="checkbox" data-id="expandStrings"><span class="track" aria-hidden="true"></span><span>Mở JSON lồng trong chuỗi</span>
      </label>
      <label class="switch" data-for="parse">
        <input type="checkbox" data-id="sortKeys"><span class="track" aria-hidden="true"></span><span>Sort Keys</span>
      </label>
      <label class="switch" data-for="stringify">
        <input type="checkbox" data-id="minify"><span class="track" aria-hidden="true"></span><span>Minify</span>
      </label>
    </section>
    <section class="editors" aria-label="Chuỗi và kết quả"></section>
    <p class="hint muted note" data-id="info" role="status"></p>`;

  const SAMPLES = {
    parse: JSON.stringify(JSON.stringify({ orderId: 'SO-1001', status: 'paid', payload: JSON.stringify({ sku: 'A-1', qty: 2 }) })),
    stringify: '{\n  "message": "Xin chào \\"bạn\\"",\n  "ok": true\n}'
  };
  const DEFAULTS = { expandStrings: true, sortKeys: false, minify: true };

  function mount(root) {
    root.append(fragment(HTML));
    const id = (name) => $('[data-id="' + name + '"]', root);
    const input = PT.createEditor({ title: 'Input', filename: 'input.txt', plain: true });
    const jsonOut = PT.createEditor({ title: 'JSON', filename: 'output.json', readOnly: true });
    const textOut = PT.createEditor({ title: 'String', filename: 'output.txt', readOnly: true, plain: true });
    $('.editors', root).append(input.node, jsonOut.node, textOut.node);
    let mode = store.get(K + 'mode', 'parse') === 'stringify' ? 'stringify' : 'parse';

    [['→ Original', 'original'], ['→ Modified', 'modified']].forEach(([label, side]) =>
      jsonOut.addAction(label, 'valid', () => PT.open('json/compare').receive(side, jsonOut.getText()), 'Đưa sang JSON Compare'));

    function convert() {
      const text = input.getText();
      const out = mode === 'parse' ? jsonOut : textOut;
      let info = '';
      input.showError('');
      if (!text.trim()) out.setText('');
      else if (mode === 'parse') {
        const r = JsonFromString.fromString(text, { expandStrings: id('expandStrings').checked, sortKeys: id('sortKeys').checked });
        out.setText(r.ok ? r.json : '');
        if (r.ok) info = r.layers ? 'Đã gỡ ' + r.layers + ' lớp chuỗi.' : 'Nội dung vốn đã là JSON, chỉ format lại.';
        else input.showError(r.error.message + ' (cột ' + r.error.column + (r.layers ? ', tính sau khi gỡ ' + r.layers + ' lớp chuỗi' : '') + ')');
      } else {
        const r = JsonFromString.toStringLiteral(text, { minify: id('minify').checked });
        out.setText(r.ok ? r.text : '');
        if (!r.ok) input.showError(r.error.message + ' (cột ' + r.error.column + ')');
      }
      id('info').textContent = info;
    }

    function setMode(next) {
      mode = next;
      store.set(K + 'mode', mode);
      root.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
      root.querySelectorAll('[data-for]').forEach((n) => { n.hidden = n.dataset.for !== mode; });
      input.setTitle(mode === 'parse' ? 'String' : 'JSON');
      $('.input', input.node).placeholder = mode === 'parse' ? 'Dán chuỗi, ví dụ "{\\"a\\":1}" hoặc {\\"a\\":1}' : 'Dán JSON cần chuyển thành chuỗi';
      jsonOut.node.hidden = mode !== 'parse';
      textOut.node.hidden = mode === 'parse';
      convert();
    }

    root.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.mode === mode) return;
      // Đổi chiều thì lấy luôn kết quả hiện tại làm đầu vào mới.
      const result = (mode === 'parse' ? jsonOut : textOut).getText();
      setMode(b.dataset.mode);
      if (result) input.setText(result);
    }));
    Object.keys(DEFAULTS).forEach((name) => {
      id(name).checked = store.get(K + name, DEFAULTS[name]);
      id(name).addEventListener('change', () => { store.set(K + name, id(name).checked); convert(); });
    });
    id('sample').addEventListener('click', () => input.setText(SAMPLES[mode]));
    id('clear').addEventListener('click', () => input.setText(''));

    input.setText(store.get(K + 'input', ''));
    input.onChange(() => { store.setLater(K + 'input', input.getText()); convert(); });
    setMode(mode);
    return {};
  }

  PT.register({ id: 'json/from-string', group: 'JSON', title: 'From String', description: 'Chuyển chuỗi đã escape thành JSON và ngược lại', mount });
})();
