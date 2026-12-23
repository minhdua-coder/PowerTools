/* Tab Cấu hình của tool JSON: cấu hình Azure AI Foundry và dữ liệu lưu trên trình duyệt. */
(function () {
  'use strict';
  const { $, fragment, store, toast } = PT;

  const HTML = `
    <form class="panel settings" novalidate>
      <div class="panel-head"><h2 class="panel-title">Azure AI Foundry — model nhận xét thay đổi</h2></div>
      <div class="settings-body">
        <fieldset class="choices">
          <legend class="field-label">Cách gọi</legend>
          <label><input type="radio" name="az-mode" value="service"> <span><b>Qua service local</b> (khuyên dùng) <span class="muted">— key nằm trong file cấu hình trên máy bạn, trình duyệt không giữ key</span></span></label>
          <label><input type="radio" name="az-mode" value="direct"> <span><b>Gọi thẳng Azure</b> <span class="muted">— không cần cài gì, key lưu trên trình duyệt</span></span></label>
        </fieldset>
        <div class="mode" data-mode="service">
          <label class="field-label" for="az-service">Địa chỉ service</label>
          <input class="field mono" id="az-service" type="url" autocomplete="off" spellcheck="false">
          <p class="hint muted">Chỉ cần sửa nếu bạn đổi cổng của service. Khi lưu cách gọi này, key cũ trên trình duyệt sẽ bị xoá.</p>
          <div class="download" id="az-download">
            <a class="btn" href="downloads/powertools-service.zip" download>Tải service cho Windows (.zip)</a>
            <ol class="hint">
              <li>Giải nén, điền endpoint, key và model vào <code>config.env</code>.</li>
              <li>Bấm đúp <code>start.bat</code> và giữ cửa sổ đó mở. Cần Node.js 20.12 trở lên.</li>
              <li>Quay lại đây, bấm Kiểm tra kết nối.</li>
            </ol>
          </div>
        </div>
        <div class="mode" data-mode="direct">
        <label class="field-label" for="az-endpoint">Endpoint</label>
        <input class="field mono" id="az-endpoint" type="url" autocomplete="off" spellcheck="false" placeholder="https://ten-resource.openai.azure.com">
        <p class="hint muted" id="az-url"></p>
        <label class="field-label" for="az-key">API key</label>
        <div class="with-btn">
          <input class="field mono" id="az-key" type="password" autocomplete="off" spellcheck="false">
          <button class="btn" id="az-show" type="button" aria-pressed="false">Hiện</button>
        </div>
        <label class="field-label" for="az-model">Model <span class="muted">(tên deployment)</span></label>
        <input class="field mono" id="az-model" type="text" autocomplete="off" spellcheck="false" placeholder="gpt-5-mini">
        <p class="hint muted">Key được lưu dạng văn bản thường trong localStorage và chỉ gửi tới endpoint ở trên. Mọi trang cùng
          tên miền (kể cả các GitHub Pages khác của cùng tài khoản) đều đọc được localStorage này.</p>
        </div>
        <label class="field-label" for="az-language">Ngôn ngữ nhận xét</label>
        <select class="field" id="az-language"><option value="vi">Tiếng Việt</option><option value="en">English</option></select>
        <div class="btn-group">
          <button class="btn primary" type="submit">Lưu</button>
          <button class="btn" id="az-test" type="button">Kiểm tra kết nối</button>
          <button class="btn" id="az-remove" type="button">Xoá cấu hình</button>
        </div>
        <p class="hint" id="az-status" role="status" hidden></p>
      </div>
    </form>
    <section class="panel settings">
      <div class="panel-head"><h2 class="panel-title">Dữ liệu trên trình duyệt</h2></div>
      <div class="settings-body">
        <p>Nội dung các ô, tuỳ chọn, nhận xét gần nhất và cấu hình Azure đều chỉ nằm trên trình duyệt này.</p>
        <div class="btn-group"><button class="btn danger" id="clear-all" type="button">Xoá toàn bộ dữ liệu</button></div>
      </div>
    </section>`;

  const local = location.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const DEFAULT_SERVICE = local ? location.origin : 'http://localhost:47821';

  /** Cấu hình đang dùng; chưa lưu gì thì mặc định là service local. Null nếu gọi thẳng mà thiếu thông tin. */
  PT.foundryConfig = function () {
    const c = store.get('foundry', null);
    if (!c) return { mode: 'service', serviceUrl: DEFAULT_SERVICE, language: 'vi' };
    return (c.mode === 'service' ? c.serviceUrl : c.endpoint && c.apiKey && c.model) ? c : null;
  };
  PT.modelLabel = (c) => (c.mode === 'service' ? 'service local' : c.model);

  function mount(root) {
    root.append(fragment(HTML));
    const f = (name) => $('#az-' + name, root);

    const mode = () => $('[name="az-mode"]:checked', root).value;
    function setMode(value) {
      $('[name="az-mode"][value="' + value + '"]', root).checked = true;
      root.querySelectorAll('.mode').forEach((n) => { n.hidden = n.dataset.mode !== value; });
    }

    function load() {
      const c = store.get('foundry', {});
      // Cấu hình lưu từ bản cũ chưa có mode: là gọi thẳng.
      setMode(c.mode || (c.endpoint ? 'direct' : 'service'));
      f('service').value = c.serviceUrl || DEFAULT_SERVICE;
      f('endpoint').value = c.endpoint || '';
      f('key').value = c.apiKey || '';
      f('model').value = c.model || '';
      f('language').value = c.language || 'vi';
      preview();
    }
    function preview() {
      let text = 'Dán endpoint từ Azure AI Foundry, hoặc URL chat/completions đầy đủ.';
      if (f('endpoint').value.trim()) {
        try { text = 'Sẽ gọi: ' + Foundry.resolveUrl(f('endpoint').value); } catch (e) { text = e.message; }
      }
      f('url').textContent = text;
    }
    function status(kind, text) {
      f('status').hidden = !text;
      f('status').className = 'hint ' + kind;
      f('status').textContent = text;
    }
    /** Đọc form; trả về null và báo lỗi nếu chưa hợp lệ. */
    function read() {
      if (mode() === 'service') {
        const s = { mode: 'service', serviceUrl: f('service').value.trim(), language: f('language').value };
        try { Foundry.resolveServiceUrl(s.serviceUrl); return s; } catch (e) { status('warn', e.message); f('service').focus(); return null; }
      }
      const c = { mode: 'direct', endpoint: f('endpoint').value.trim(), apiKey: f('key').value.trim(), model: f('model').value.trim(), language: f('language').value };
      let problem = '';
      let field = 'endpoint';
      try { Foundry.resolveUrl(c.endpoint); } catch (e) { problem = e.message; }
      if (!problem && !/^[\x21-\x7e]+$/.test(c.apiKey)) { problem = c.apiKey ? 'API key chứa ký tự không hợp lệ' : 'Chưa nhập API key'; field = 'key'; }
      if (!problem && !c.model) { problem = 'Chưa nhập model'; field = 'model'; }
      if (!problem) return c;
      status('warn', problem);
      f(field).focus();
      return null;
    }

    root.querySelectorAll('[name="az-mode"]').forEach((r) => r.addEventListener('change', () => { setMode(r.value); status('', ''); }));
    f('endpoint').addEventListener('input', preview);
    f('show').addEventListener('click', () => {
      const show = f('key').type === 'password';
      f('key').type = show ? 'text' : 'password';
      f('show').textContent = show ? 'Ẩn' : 'Hiện';
      f('show').setAttribute('aria-pressed', String(show));
    });
    $('form', root).addEventListener('submit', (e) => {
      e.preventDefault();
      const c = read();
      if (!c || !store.set('foundry', c)) return;
      load();
      status('ok', 'Đã lưu trên trình duyệt này.');
    });
    f('test').addEventListener('click', async () => {
      const c = read();
      if (!c) return;
      f('test').disabled = true;
      status('muted', 'Đang gọi ' + PT.modelLabel(c) + '…');
      try {
        await Foundry.chat(c, [{ role: 'user', content: 'Reply with OK.' }]);
        status('ok', 'Kết nối thành công. Nhớ bấm Lưu nếu vừa sửa.');
      } catch (e) { status('warn', e.message); }
      f('test').disabled = false;
    });
    f('remove').addEventListener('click', () => { store.remove('foundry'); load(); status('ok', 'Đã xoá, trở về mặc định.'); });
    $('#clear-all', root).addEventListener('click', () => {
      if (!confirm('Xoá toàn bộ dữ liệu và cấu hình của PowerTools trên trình duyệt này?')) return;
      store.clearAll();
      location.reload();
    });
    $('#az-download', root).hidden = local; // đang mở từ chính service thì không cần tải
    load();
    return {};
  }

  PT.registerView('json', { id: 'config', title: 'Cấu hình', remember: false, mount });
})();
