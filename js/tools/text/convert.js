/* TextTools → Convert: bấm một phép để đổi văn bản; bật "Nối nhiều bước" để chạy nhiều phép theo thứ tự. */
(function () {
  'use strict';
  const { $, el, fragment, store, copyText, debounce } = PT;
  const { OPS, GROUPS } = TextOps;
  const K = 'text-convert.';
  const PREVIEW_LIMIT = 20000; // Input dài hơn thì không hiện bảng xem nhanh

  const HTML = `
    <section class="toolbar ops-bar" aria-label="Phép xử lý">
      <div class="op-groups"></div>
      <div class="op-options">
        <label class="switch" title="Tắt: bấm phép mới sẽ thay phép đang chọn. Bật: phép mới được thêm vào cuối, chạy lần lượt.">
          <input type="checkbox" data-id="chain"><span class="track" aria-hidden="true"></span><span>Nối nhiều bước</span>
        </label>
        <label class="switch" title="camelCase, snake_case… sẽ bỏ dấu tiếng Việt: Số hợp đồng → soHopDong">
          <input type="checkbox" data-id="strip"><span class="track" aria-hidden="true"></span><span>Bỏ dấu khi đổi sang kiểu tên biến</span>
        </label>
        <div class="btn-group">
          <button class="btn" data-id="sample" type="button">Sample</button>
          <button class="btn" data-id="clear" type="button">Clear</button>
        </div>
      </div>
    </section>
    <section class="op-chain" data-id="chain-box" aria-label="Các bước đang áp dụng"></section>
    <section class="editors" aria-label="Đầu vào và kết quả"></section>
    <section class="op-preview" data-id="preview" aria-label="Xem nhanh mọi kiểu"></section>`;

  const SAMPLE = 'Số hợp đồng bảo hiểm\npolicy number\nXMLHttpRequest\nAPPLICATION_NUMBER\nngày ký   hợp đồng';
  const PREVIEW_OPS = ['upper', 'lower', 'title', 'sentence', 'camel', 'pascal', 'snake', 'kebab', 'constant', 'dot', 'train'];

  function mount(root) {
    root.append(fragment(HTML));
    const id = (name) => $('[data-id="' + name + '"]', root);
    const input = PT.createEditor({ title: 'Input', filename: 'input.txt', lang: 'text', accept: '', placeholder: 'Dán văn bản cần đổi, mỗi dòng một tên nếu đổi sang kiểu tên biến' });
    const output = PT.createEditor({ title: 'Kết quả', filename: 'output.txt', lang: 'text', readOnly: true });
    $('.editors', root).append(input.node, output.node);
    output.addAction('↑ Dùng làm Input', 'text', () => input.setText(output.getText()), 'Đưa kết quả lên ô Input để xử lý tiếp');

    let steps = (store.get(K + 'steps', []) || []).filter((s) => s && OPS[s.op]).map((s) => TextOps.step(s.op, s));
    id('chain').checked = store.get(K + 'chain', false);
    id('strip').checked = store.get(K + 'strip', true);
    const opts = () => ({ strip: id('strip').checked });

    /* ---- nút các phép ---- */
    const groups = $('.op-groups', root);
    Object.keys(GROUPS).forEach((g) => {
      const row = el('div', 'op-group');
      row.append(el('span', 'op-label muted', GROUPS[g]));
      Object.keys(OPS).filter((k) => OPS[k].group === g).forEach((k) => {
        const b = el('button', 'chip op-btn', OPS[k].label);
        b.type = 'button';
        b.dataset.op = k;
        b.title = OPS[k].title;
        b.addEventListener('click', () => add(k));
        row.append(b);
      });
      groups.append(row);
    });

    function add(op) {
      if (id('chain').checked) steps.push(TextOps.step(op));
      else if (!(steps.length === 1 && steps[0].op === op)) steps = [TextOps.step(op)];
      changed(true);
    }

    function save() { store.set(K + 'steps', steps); }
    function changed(redraw) {
      save();
      if (redraw) drawChain();
      run();
    }

    /* ---- các bước đang áp dụng ---- */
    function field(label, value, onInput, cls) {
      const wrap = el('label', 'op-field' + (cls ? ' ' + cls : ''));
      wrap.append(el('span', 'muted', label));
      const inp = el('input', 'op-input');
      inp.type = 'text';
      inp.value = value;
      inp.spellcheck = false;
      inp.addEventListener('input', () => onInput(inp.value));
      wrap.append(inp);
      return wrap;
    }
    function check(label, value, onChange, title) {
      const wrap = el('label', 'op-check');
      const c = el('input');
      c.type = 'checkbox';
      c.checked = !!value;
      c.addEventListener('change', () => onChange(c.checked));
      wrap.append(c, ' ' + label);
      if (title) wrap.title = title;
      return wrap;
    }

    function paramsFor(s) {
      const box = el('span', 'op-params');
      const set = (k) => (v) => { s[k] = v; save(); runLater(); };
      if (s.op === 'separator') {
        const sel = el('select', 'select sm');
        [['space', 'Khoảng trắng'], ['all', 'Mọi dấu phân cách'], ['custom', 'Ký tự tự nhập']].forEach(([v, t]) => {
          const o = el('option', '', t);
          o.value = v;
          sel.append(o);
        });
        sel.value = s.from;
        sel.title = 'Mọi dấu phân cách: khoảng trắng, tab và - _ . / \\ | , ; :';
        const custom = field('Ký tự', s.fromText, set('fromText'), 'narrow');
        custom.hidden = s.from !== 'custom';
        sel.addEventListener('change', () => { s.from = sel.value; custom.hidden = s.from !== 'custom'; save(); run(); });
        box.append(sel, custom, field('Thay bằng', s.to, set('to'), 'narrow'),
          check('Gộp liền nhau', s.collapse, set('collapse'), 'Nhiều dấu phân cách liền nhau chỉ thành một'),
          check('Bỏ ở đầu/cuối', s.trimEnds, set('trimEnds'), 'Bỏ dấu phân cách thừa ở đầu và cuối mỗi dòng'));
      } else if (s.op === 'replace') {
        box.append(field('Tìm', s.find, set('find')), field('Thay bằng', s.replace, set('replace')),
          check('Regex', s.regex, set('regex'), 'Dùng biểu thức chính quy; phần thay có thể dùng $1, $2…'),
          check('Phân biệt hoa/thường', s.caseSensitive, set('caseSensitive')));
      }
      return box;
    }

    function drawChain() {
      const box = id('chain-box');
      root.querySelectorAll('.op-btn').forEach((b) => b.setAttribute('aria-pressed', String(steps.some((s) => s.op === b.dataset.op))));
      if (!steps.length) {
        box.replaceChildren(el('p', 'muted hint', 'Bấm một phép ở trên để đổi văn bản. Bật "Nối nhiều bước" để chạy nhiều phép lần lượt, ví dụ Thay phân cách rồi lowercase.'));
        return;
      }
      const list = el('ol', 'op-steps');
      steps.forEach((s, i) => {
        const li = el('li', 'op-step');
        li.append(el('strong', '', OPS[s.op].label));
        if (OPS[s.op].params) li.append(paramsFor(s));
        const tools = el('span', 'op-step-tools');
        const mk = (txt, title, fn, disabled) => {
          const b = el('button', 'icon-btn sm', txt);
          b.type = 'button';
          b.title = title;
          b.setAttribute('aria-label', title);
          b.disabled = !!disabled;
          b.addEventListener('click', fn);
          tools.append(b);
        };
        if (steps.length > 1) {
          mk('↑', 'Chuyển bước lên trước', () => { [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]]; changed(true); }, i === 0);
          mk('↓', 'Chuyển bước ra sau', () => { [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]]; changed(true); }, i === steps.length - 1);
        }
        mk('×', 'Bỏ bước này', () => { steps.splice(i, 1); changed(true); });
        li.append(tools);
        list.append(li);
      });
      const clear = el('button', 'btn sm', 'Bỏ hết bước');
      clear.type = 'button';
      clear.addEventListener('click', () => { steps = []; changed(true); });
      box.replaceChildren(list, clear);
    }

    /* ---- chạy ---- */
    function run() {
      const text = input.getText();
      output.showError('');
      try {
        output.setText(steps.length ? TextOps.apply(text, steps, opts()) : text);
      } catch (e) {
        output.setText('');
        output.showError(e.message);
      }
      preview(text);
    }
    const runLater = debounce(run, 150);

    function preview(text) {
      const box = id('preview');
      if (!text.trim() || text.length > PREVIEW_LIMIT) { box.replaceChildren(); return; }
      const head = el('div', 'op-preview-head');
      head.append(el('h3', '', 'Xem nhanh mọi kiểu'), el('span', 'muted small', 'tính từ Input, bấm tên để chọn phép đó'));
      const table = el('div', 'op-preview-list');
      PREVIEW_OPS.forEach((op) => {
        const value = TextOps.apply(text, [TextOps.step(op)], opts());
        const row = el('div', 'op-preview-row');
        const name = el('button', 'op-preview-name', OPS[op].label);
        name.type = 'button';
        name.title = 'Chọn phép ' + OPS[op].label;
        name.addEventListener('click', () => add(op));
        const val = el('pre', 'op-preview-val', value);
        const copy = el('button', 'btn sm', 'Copy');
        copy.type = 'button';
        copy.addEventListener('click', () => copyText(value, 'Đã copy ' + OPS[op].label));
        row.append(name, val, copy);
        table.append(row);
      });
      box.replaceChildren(head, table);
    }

    id('chain').addEventListener('change', () => store.set(K + 'chain', id('chain').checked));
    id('strip').addEventListener('change', () => { store.set(K + 'strip', id('strip').checked); run(); });
    id('sample').addEventListener('click', () => input.setText(SAMPLE));
    id('clear').addEventListener('click', () => input.setText(''));

    drawChain();
    input.setText(store.get(K + 'input', ''));
    input.onChange(() => { store.setLater(K + 'input', input.getText()); runLater(); });
    run();
    return {};
  }

  PT.registerView('text', { id: 'convert', title: 'Convert', mount });
})();
