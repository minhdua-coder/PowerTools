/* JSON Compare — tích hợp từ minhdua-coder/JsonCompare, thêm phần nhận xét bằng Azure AI Foundry. */
(function () {
  'use strict';
  const { $, el, fragment, debounce, toast, copyText, store, markdown } = PT;
  const Parser = window.JsonParser;
  const Differ = window.JsonDiff;
  const K = 'json-compare.';

  const HTML = `
    <section class="toolbar" aria-label="Công cụ so sánh">
      <div class="btn-group">
        <button class="btn" data-id="sample" type="button">Sample</button>
        <button class="btn" data-id="clear" type="button">Clear</button>
        <button class="btn" data-id="swap" type="button" title="Đổi chỗ nội dung hai ô">Swap</button>
      </div>
      <label class="switch" title="Sắp xếp key theo chữ cái ở mọi cấp">
        <input type="checkbox" data-id="sort"><span class="track" aria-hidden="true"></span><span>Sort Keys</span>
      </label>
      <label class="switch" title="Coi [1,2,3] và [3,2,1] là giống nhau">
        <input type="checkbox" data-id="array"><span class="track" aria-hidden="true"></span><span>Ignore Array Order</span>
      </label>
    </section>
    <details class="advanced">
      <summary>Advanced Options</summary>
      <div class="advanced-body">
        <label class="field-label" for="ignore-paths">Ignore Paths <span class="muted">(mỗi dòng một path)</span></label>
        <textarea id="ignore-paths" class="field mono" rows="3" spellcheck="false" autocomplete="off" autocapitalize="off"
          placeholder="timestamp&#10;metadata.id&#10;items[*].updatedAt"></textarea>
        <div class="chips" role="group" aria-label="Gợi ý path">
          <span class="muted">Gợi ý:</span>
          <button class="chip" type="button">timestamp</button>
          <button class="chip" type="button">metadata.id</button>
          <button class="chip" type="button">items[*].updatedAt</button>
        </div>
        <p class="hint warn" data-id="ignore-warning" hidden></p>
        <p class="hint muted">Hỗ trợ <code>a.b.c</code>, <code>list[0]</code>, <code>list[*]</code>, <code>*.id</code>, <code>user*</code>
          và <code>["key.có.dấu.chấm"]</code>. Bỏ qua một path là bỏ qua luôn cả nhánh con bên dưới.</p>
      </div>
    </details>
    <section class="editors" aria-label="Hai tài liệu JSON"></section>
    <section class="panel ai" aria-label="Nhận xét bằng AI" hidden>
      <div class="panel-head">
        <h2 class="panel-title">Nhận xét thay đổi bằng AI</h2>
        <span class="muted" data-id="ai-model"></span>
        <div class="panel-actions">
          <button class="btn sm" data-id="ai-copy" type="button" hidden>Copy</button>
          <button class="btn sm" data-id="ai-stop" type="button" hidden>Dừng</button>
          <button class="btn sm primary" data-id="ai-run" type="button">Nhận xét</button>
        </div>
      </div>
      <div class="ai-body">
        <textarea class="field" data-id="ai-context" rows="2" aria-label="Ngữ cảnh cho AI"
          placeholder="Ngữ cảnh hoặc yêu cầu thêm (không bắt buộc), ví dụ: đây là response của API đơn hàng, chú ý tương thích ngược"></textarea>
        <p class="hint muted">Bấm Nhận xét sẽ gửi danh sách thay đổi (path, giá trị cũ/mới) tới endpoint Azure của bạn.</p>
        <p class="hint warn" data-id="ai-note" hidden></p>
        <div class="error" data-id="ai-error" role="alert" hidden></div>
        <div class="md" data-id="ai-output"></div>
      </div>
    </section>
    <section class="results" aria-live="polite" aria-label="Kết quả so sánh"></section>`;

  const SAMPLE_ORIGINAL = {
    name: 'John Doe', age: 30, email: 'john@example.com',
    address: { city: 'New York', country: 'USA' }, hobbies: ['reading', 'gaming', 'cooking']
  };
  const SAMPLE_MODIFIED = {
    name: 'John Doe', email: 'john.doe@example.com', age: 31,
    address: { city: 'Boston', country: 'USA' }, hobbies: ['reading', 'gaming', 'traveling'], phone: '+1-234-567-8900'
  };

  function mount(root) {
    root.append(fragment(HTML));
    const id = (name) => $('[data-id="' + name + '"]', root);
    const resultsEl = $('.results', root);
    const filter = { added: true, removed: true, modified: true };
    let visible = 100;
    let lastDiff = null;

    /* ---- hai ô soạn thảo ---- */
    function makeEditor(title, key) {
      const ed = PT.createEditor({ title, filename: key + '.json', placeholder: 'Dán hoặc gõ JSON vào đây…' });
      ed.addAction('Format', 'valid', () => ed.setText(Parser.format(ed.getText(), { sortKeys: id('sort').checked })));
      ed.addAction('From String', 'text', () => {
        const r = JsonFromString.fromString(ed.getText(), { sortKeys: id('sort').checked });
        if (r.ok) { ed.setText(r.json); toast(r.layers ? 'Đã gỡ ' + r.layers + ' lớp chuỗi' : 'Nội dung đã là JSON'); }
        else toast('Không chuyển được: ' + r.error.message);
      }, 'Gỡ escape: "{\\"a\\":1}" → {"a": 1}');
      ed.setText(store.get(K + key, ''));
      ed.onChange(() => { store.setLater(K + key, ed.getText()); scheduleCompare(); });
      $('.editors', root).append(ed.node);
      return ed;
    }
    const original = makeEditor('Original', 'original');
    const modified = makeEditor('Modified', 'modified');

    /* ---- kết quả ---- */
    function valueBox(kind, label, value) {
      const text = JSON.stringify(value, null, 2);
      const box = el('div', 'val ' + kind);
      box.append(el('span', 'lbl', label), el('pre', '', text.length > 4000 ? text.slice(0, 4000) + '\n… (rút gọn)' : text));
      return box;
    }

    function changeCard(c) {
      const card = el('article', 'change ' + c.type);
      const head = el('div', 'change-head');
      head.append(el('span', 'tag', c.type.toUpperCase()), el('code', 'path', c.pathString));
      const values = el('div', 'values');
      if (c.type !== 'added') values.append(valueBox('old', 'Original', c.oldValue));
      if (c.type !== 'removed') values.append(valueBox('new', 'Modified', c.newValue));
      card.append(head, values);
      return card;
    }

    function button(className, text, fn) {
      const b = el('button', className, text);
      b.type = 'button';
      b.addEventListener('click', fn);
      return b;
    }

    function renderDiff() {
      const out = document.createDocumentFragment();
      const summary = el('div', 'summary');
      [['added', '+'], ['removed', '−'], ['modified', '~']].forEach(([type, sign]) => {
        if (!lastDiff.counts[type]) return;
        const b = button('count ' + type, sign + lastDiff.counts[type] + ' ' + type.toUpperCase(), () => {
          filter[type] = !filter[type];
          visible = 100;
          renderDiff();
        });
        b.setAttribute('aria-pressed', String(filter[type]));
        b.title = 'Nhấn để ẩn/hiện nhóm này';
        summary.append(b);
      });
      summary.append(el('span', 'spacer'), button('btn', 'Copy as JSON Patch', () =>
        copyText(JSON.stringify(Differ.toJsonPatch(lastDiff.changes), null, 2), 'Đã copy JSON Patch')));
      out.append(summary);

      const shown = lastDiff.changes.filter((c) => filter[c.type]);
      const list = el('div', 'change-list');
      shown.slice(0, visible).forEach((c) => list.append(changeCard(c)));
      out.append(list);
      if (shown.length > visible) {
        const more = el('div', 'more');
        more.append(button('btn', 'Hiện thêm (' + (shown.length - visible) + ' thay đổi nữa)', () => { visible += 200; renderDiff(); }));
        out.append(more);
      }
      if (!shown.length) out.append(el('p', 'placeholder', 'Mọi nhóm thay đổi đang bị ẩn — nhấn huy hiệu phía trên để hiện lại.'));
      resultsEl.replaceChildren(out);
    }

    const ignoreBox = $('#ignore-paths', root);
    const ignoreLines = () => ignoreBox.value.split('\n');

    function compare() {
      const a = original.analysis;
      const b = modified.analysis;
      lastDiff = null;
      if (a.status === 'empty' || b.status === 'empty') {
        resultsEl.replaceChildren(el('p', 'placeholder', 'Nhập JSON vào cả hai ô (hoặc bấm Sample) để bắt đầu so sánh.'));
      } else if (a.status === 'invalid' || b.status === 'invalid') {
        resultsEl.replaceChildren(el('p', 'placeholder', 'JSON không hợp lệ. Sửa lỗi được báo dưới ô soạn thảo, hoặc bấm From String nếu nội dung là chuỗi đã escape.'));
      } else {
        lastDiff = Differ.diff(a.value, b.value, { ignoreArrayOrder: id('array').checked, ignorePaths: ignoreLines() });
        if (lastDiff.changes.length) renderDiff();
        else {
          const box = el('div', 'identical');
          box.append(el('strong', '', 'IDENTICAL — Perfect Match'), el('span', '', 'Hai tài liệu JSON giống nhau về mặt ngữ nghĩa.'));
          resultsEl.replaceChildren(box);
        }
      }
      syncReview();
    }
    function scheduleCompare() { visible = 100; compare(); }

    /* ---- nhận xét bằng AI ---- */
    const aiBox = $('.ai', root);
    let review = store.get(K + 'review', null); // { signature, text, note }
    let running = null;

    // Nhận diện bộ thay đổi mà nhận xét thuộc về, để báo khi nhận xét đã cũ.
    function signature() {
      const s = JSON.stringify(lastDiff.changes.map((c) => [c.type, c.pathString, c.oldValue, c.newValue]));
      let h = 5381;
      for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
      return s.length + ':' + h;
    }

    function showNote(text) { id('ai-note').hidden = !text; id('ai-note').textContent = text || ''; }
    function showAiError(text) { id('ai-error').hidden = !text; id('ai-error').textContent = text || ''; }

    function syncReview() {
      aiBox.hidden = !(lastDiff && lastDiff.changes.length);
      if (aiBox.hidden || running) return;
      const config = PT.foundryConfig();
      id('ai-model').textContent = config ? config.model : 'chưa cấu hình';
      id('ai-run').textContent = config ? (review ? 'Nhận xét lại' : 'Nhận xét') : 'Cấu hình Azure';
      id('ai-copy').hidden = !review;
      id('ai-output').replaceChildren(review ? markdown(review.text) : '');
      const stale = review && review.signature !== signature();
      showNote([stale ? 'JSON đã thay đổi kể từ lần nhận xét này.' : '', review ? review.note : ''].filter(Boolean).join(' '));
    }

    async function runReview() {
      const config = PT.foundryConfig();
      if (!config) { location.hash = '#/settings'; return; }
      const sig = signature();
      const req = Foundry.buildReview(lastDiff, { language: config.language, context: id('ai-context').value });
      const omitted = req.omitted ? 'Quá nhiều thay đổi: chỉ gửi ' + req.sent + '/' + (req.sent + req.omitted) + ' thay đổi đầu tiên.' : '';
      running = new AbortController();
      id('ai-run').disabled = true;
      id('ai-stop').hidden = false;
      id('ai-copy').hidden = true;
      showAiError('');
      showNote(omitted);
      id('ai-output').replaceChildren(el('p', 'muted', 'Đang chờ ' + config.model + '…'));
      let failure = '';
      try {
        const r = await Foundry.chat(config, req.messages, {
          signal: running.signal,
          onText: (text) => id('ai-output').replaceChildren(markdown(text))
        });
        const cut = r.finishReason === 'length' ? 'Câu trả lời bị cắt do giới hạn độ dài.'
          : r.finishReason === 'content_filter' ? 'Câu trả lời bị bộ lọc nội dung cắt ngang.' : '';
        review = { signature: sig, text: r.text, note: [omitted, cut].filter(Boolean).join(' ') };
        store.set(K + 'review', review);
      } catch (e) {
        if (e.name === 'AbortError') toast('Đã dừng');
        else failure = e.message;
      }
      running = null;
      id('ai-run').disabled = false;
      id('ai-stop').hidden = true;
      syncReview();
      showAiError(failure);
    }
    id('ai-run').addEventListener('click', runReview);
    id('ai-stop').addEventListener('click', () => { if (running) running.abort(); });
    id('ai-copy').addEventListener('click', () => copyText(review.text));
    id('ai-context').value = store.get(K + 'context', '');
    id('ai-context').addEventListener('input', () => store.setLater(K + 'context', id('ai-context').value));

    /* ---- điều khiển ---- */
    id('sample').addEventListener('click', () => {
      original.setText(JSON.stringify(SAMPLE_ORIGINAL, null, 2));
      modified.setText(JSON.stringify(SAMPLE_MODIFIED, null, 2));
    });
    id('clear').addEventListener('click', () => {
      if (running) running.abort();
      review = null;
      store.remove(K + 'review');
      showAiError('');
      original.setText('');
      modified.setText('');
    });
    id('swap').addEventListener('click', () => {
      const left = original.getText();
      original.setText(modified.getText());
      modified.setText(left);
    });

    id('sort').checked = store.get(K + 'sortKeys', false);
    id('sort').addEventListener('change', () => {
      store.set(K + 'sortKeys', id('sort').checked);
      if (!id('sort').checked) return;
      [original, modified].forEach((ed) => {
        if (ed.analysis.status === 'valid') ed.setText(Parser.format(ed.getText(), { sortKeys: true }));
      });
    });
    id('array').checked = store.get(K + 'ignoreArrayOrder', false);
    id('array').addEventListener('change', () => {
      store.set(K + 'ignoreArrayOrder', id('array').checked);
      scheduleCompare();
    });

    function updateIgnoreWarning() {
      const invalid = Differ.createIgnore(ignoreLines()).invalid;
      id('ignore-warning').hidden = !invalid.length;
      id('ignore-warning').textContent = 'Path chưa hoàn chỉnh nên tạm bị bỏ qua: ' + invalid.join(', ');
    }
    const compareLater = debounce(scheduleCompare, 120);
    ignoreBox.value = store.get(K + 'ignorePaths', '');
    $('.advanced', root).open = !!ignoreBox.value;
    ignoreBox.addEventListener('input', () => {
      store.setLater(K + 'ignorePaths', ignoreBox.value);
      updateIgnoreWarning();
      compareLater();
    });
    root.querySelectorAll('.chip').forEach((chip) => chip.addEventListener('click', () => {
      const path = chip.textContent;
      if (!ignoreLines().some((s) => s.trim() === path)) {
        ignoreBox.value += (ignoreBox.value && !ignoreBox.value.endsWith('\n') ? '\n' : '') + path;
        ignoreBox.dispatchEvent(new Event('input'));
      }
      ignoreBox.focus();
    }));

    updateIgnoreWarning();
    compare();

    return {
      show: syncReview, // cấu hình có thể vừa đổi ở trang Cài đặt
      receive(side, text) { (side === 'original' ? original : modified).setText(text); }
    };
  }

  PT.register({ id: 'json/compare', group: 'JSON', title: 'Compare', description: 'So sánh hai JSON theo cấu trúc dữ liệu', mount });
})();
