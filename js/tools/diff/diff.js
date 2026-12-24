/* DiffTools → Compare: so sánh hai văn bản hoặc code như git diff (histogram), hai cột hoặc một cột, tô màu chữ khác trong dòng sửa. */
(function () {
  'use strict';
  const { $, el, fragment, store, debounce, copyText, toast } = PT;
  const K = 'text-diff.';
  const AUTO_LIMIT = 3000000;   // tổng số ký tự hai bên; lớn hơn thì bấm So sánh mới chạy
  const PAGE_ROWS = 4000;       // số hàng vẽ mỗi lần, phần còn lại bấm Hiện thêm

  const HTML = `
    <section class="toolbar" aria-label="Tuỳ chọn">
      <div class="btn-group">
        <button class="btn" data-id="sample" type="button">Sample</button>
        <button class="btn" data-id="swap" type="button" title="Đổi chỗ bản gốc và bản mới">⇄ Đổi bên</button>
        <button class="btn" data-id="clear" type="button">Clear</button>
      </div>
      <div class="segmented" role="group" aria-label="Kiểu xem" data-id="view">
        <button type="button" data-v="side" aria-pressed="true">Hai cột</button>
        <button type="button" data-v="unified" aria-pressed="false">Một cột</button>
      </div>
      <div class="segmented" role="group" aria-label="So trong dòng" data-id="inline" title="Cách tô chỗ khác bên trong một dòng bị sửa">
        <button type="button" data-v="word" aria-pressed="true">Theo từ</button>
        <button type="button" data-v="char" aria-pressed="false">Theo ký tự</button>
      </div>
      <label class="select-label">Khoảng trắng
        <select class="select" data-id="ignoreWhitespace">
          <option value="none">Không bỏ qua</option>
          <option value="trailing">Bỏ qua ở cuối dòng</option>
          <option value="change">Bỏ qua đầu/cuối và số lượng</option>
          <option value="all">Bỏ qua tất cả</option>
        </select>
      </label>
      <label class="select-label">Ngữ cảnh
        <select class="select" data-id="context" title="Số dòng giống nhau giữ lại quanh mỗi chỗ khác">
          <option value="3">3 dòng</option>
          <option value="10">10 dòng</option>
          <option value="all">Tất cả</option>
        </select>
      </label>
      <label class="switch">
        <input type="checkbox" data-id="ignoreCase"><span class="track" aria-hidden="true"></span><span>Bỏ qua hoa/thường</span>
      </label>
      <label class="switch" title="Chữ có dấu gõ kiểu dựng sẵn (NFC) và tổ hợp (NFD) trông giống nhau nhưng khác mã; bật để coi là một">
        <input type="checkbox" data-id="normalizeUnicode"><span class="track" aria-hidden="true"></span><span>Coi dấu dựng sẵn và tổ hợp là một</span>
      </label>
      <label class="switch" title="Khối dòng bị xoá ở một chỗ và thêm y nguyên ở chỗ khác được tô màu tím">
        <input type="checkbox" data-id="detectMoves"><span class="track" aria-hidden="true"></span><span>Đánh dấu khối di chuyển</span>
      </label>
    </section>
    <section class="editors" aria-label="Hai văn bản"></section>
    <p class="hint muted note" data-id="big" hidden>Văn bản lớn: bấm <button class="btn sm primary" data-id="run" type="button">So sánh</button> để chạy.</p>
    <section class="results" data-id="results" aria-live="polite"></section>`;

  // Ví dụ giả: sửa chữ trong dòng, thêm/xoá dòng, một đoạn chuyển chỗ, khoảng trắng thay đổi và một hàm bị sửa.
  const SAMPLE_OLD = [
    '# Biên bản họp dự án',
    'Ngày: 15/12/2026',
    'Người tham dự: anh An, chị Bình, anh Cường',
    '',
    '## Việc đã làm',
    '- Hoàn thành màn hình đăng nhập',
    '- Sửa lỗi xuất báo cáo PDF',
    '- Cập nhật thư viện bảo mật',
    '- Viết tài liệu hướng dẫn cài đặt',
    '',
    '## Việc tiếp theo',
    '- Kiểm thử màn hình thanh toán',
    '- Chuẩn bị bản phát hành 21/12',
    '- Họp với khách hàng ngày 23/12',
    '',
    '## Ghi chú',
    'Khách hàng yêu cầu gửi báo cáo trước thứ Sáu.',
    '',
    'function tinhTong(gia, soLuong) {',
    '  return gia * soLuong;',
    '}',
    ''
  ].join('\n');
  const SAMPLE_NEW = [
    '# Biên bản họp dự án',
    'Ngày: 22/12/2026',
    'Người tham dự: anh An, chị Bình, anh Dũng',
    '',
    '## Ghi chú',
    'Khách hàng yêu cầu gửi báo cáo trước thứ Sáu.',
    '',
    '## Việc đã làm',
    '- Hoàn thành màn hình đăng nhập',
    '- Sửa lỗi xuất báo cáo PDF',
    '- Cập nhật thư viện bảo mật',
    '-   Viết tài liệu hướng dẫn cài đặt và cấu hình ',
    '- Tối ưu tốc độ tải trang',
    '',
    '## Việc tiếp theo',
    '- Kiểm thử màn hình thanh toán',
    '- Họp với khách hàng ngày 23/12',
    '',
    'function tinhTong(gia, soLuong, thue) {',
    '    return gia * soLuong * (1 + thue);',
    '}',
    ''
  ].join('\n');

  const DEFAULTS = { view: 'side', inline: 'word', ignoreWhitespace: 'none', context: '3', ignoreCase: false, normalizeUnicode: true, detectMoves: true };

  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function mount(root) {
    root.append(fragment(HTML));
    const id = (name) => $('[data-id="' + name + '"]', root);
    const left = PT.createEditor({ title: 'Bản gốc', filename: 'old.txt', lang: 'text', accept: '', placeholder: 'Dán văn bản hoặc code gốc' });
    const right = PT.createEditor({ title: 'Bản mới', filename: 'new.txt', lang: 'text', accept: '', placeholder: 'Dán văn bản hoặc code mới' });
    $('.editors', root).append(left.node, right.node);
    const results = id('results');

    const opt = {};
    Object.keys(DEFAULTS).forEach((k) => { opt[k] = store.get(K + k, DEFAULTS[k]); });

    let res = null;          // kết quả diff gần nhất
    let rows = [];           // hàng hiển thị
    let limit = PAGE_ROWS;
    let expanded = new Set(); // các đoạn giống đã mở (theo chỉ số dòng bản gốc)
    let hunkIndex = -1;
    let elapsed = 0;

    /* ---- tuỳ chọn ---- */
    function setOpt(k, v) { opt[k] = v; store.set(K + k, v); }
    ['view', 'inline'].forEach((k) => {
      const group = id(k);
      const paint = () => group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === opt[k])));
      paint();
      group.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b || b.dataset.v === opt[k]) return;
        setOpt(k, b.dataset.v);
        paint();
        if (k === 'view') { buildRows(); render(); } else run();
      });
    });
    ['ignoreWhitespace', 'context'].forEach((k) => {
      id(k).value = opt[k];
      id(k).addEventListener('change', () => {
        setOpt(k, id(k).value);
        if (k === 'context') { expanded = new Set(); buildRows(); render(); } else run();
      });
    });
    ['ignoreCase', 'normalizeUnicode', 'detectMoves'].forEach((k) => {
      id(k).checked = !!opt[k];
      id(k).addEventListener('change', () => { setOpt(k, id(k).checked); run(); });
    });

    /* ---- chạy diff ---- */
    function run() {
      const a = left.getText(), b = right.getText();
      id('big').hidden = true;
      if (!a && !b) { res = null; results.replaceChildren(el('div', 'placeholder', 'Dán hai văn bản vào hai ô trên để xem chỗ khác nhau.')); return; }
      const t0 = performance.now();
      res = TextDiff.diff(a, b, {
        ignoreWhitespace: opt.ignoreWhitespace, ignoreCase: opt.ignoreCase, normalizeUnicode: opt.normalizeUnicode,
        inline: opt.inline, detectMoves: opt.detectMoves
      });
      elapsed = performance.now() - t0;
      expanded = new Set();
      limit = PAGE_ROWS;
      hunkIndex = -1;
      buildRows();
      render();
    }
    const runLater = debounce(() => {
      if (left.getText().length + right.getText().length > AUTO_LIMIT) { id('big').hidden = false; return; }
      run();
    }, 300);
    id('run').addEventListener('click', run);

    function context() { return opt.context === 'all' ? Infinity : Number(opt.context); }
    function buildRows() {
      if (!res) return;
      rows = opt.view === 'side' ? TextDiff.sideRows(res, context()) : TextDiff.unifiedRows(res, context());
    }

    /* ---- vẽ ---- */
    function segHtml(segs, mark) {
      return segs.map((s) => (s.op === 'eq' ? esc(s.text) : '<span class="' + mark + '">' + esc(s.text) + '</span>')).join('');
    }

    /** Lớp và nội dung cho một dòng bên trái (i) hoặc bên phải (j). */
    function cellOld(i, changed) {
      const text = res.oldLines[i];
      if (!changed) return { cls: '', html: esc(text) + eolMark('old', i) };
      const mv = res.moves && res.moves.movedA[i] !== -1;
      if (mv) {
        return { cls: 'del mv' + (res.moves.blockA[i] % 2 ? ' alt' : ''), html: esc(text) + eolMark('old', i),
          title: 'Khối này được chuyển tới dòng ' + (res.moves.movedA[i] + 1) + ' của bản mới' };
      }
      const inl = inlineFor(i);
      return { cls: 'del', html: (inl ? segHtml(inl.left, 'xd') : esc(text)) + eolMark('old', i) };
    }
    function cellNew(j, changed) {
      const text = res.newLines[j];
      if (!changed) return { cls: '', html: esc(text) + eolMark('new', j) };
      const mv = res.moves && res.moves.movedB[j] !== -1;
      if (mv) {
        const from = res.moves.movedB[j];
        return { cls: 'ins mv' + (res.moves.blockA[from] % 2 ? ' alt' : ''), html: esc(text) + eolMark('new', j),
          title: 'Khối này được chuyển từ dòng ' + (from + 1) + ' của bản gốc' };
      }
      const inl = inlineForNew(j);
      return { cls: 'ins', html: (inl ? segHtml(inl.right, 'xi') : esc(text)) + eolMark('new', j) };
    }

    let inlineByOld = new Map(), inlineByNew = new Map();
    function indexInline() {
      inlineByOld = new Map(); inlineByNew = new Map();
      res.blocks.forEach((b) => {
        if (b.type !== 'change') return;
        b.pairs.forEach(([i, j]) => { const r = b.inline[i]; if (r) { inlineByOld.set(i, r); inlineByNew.set(j, r); } });
      });
    }
    const inlineFor = (i) => inlineByOld.get(i);
    const inlineForNew = (j) => inlineByNew.get(j);

    function eolMark(side, idx) {
      const lines = side === 'old' ? res.oldLines : res.newLines;
      if (idx !== lines.length - 1 || res.noFinalNewline.old === res.noFinalNewline.new || !res.noFinalNewline[side]) return '';
      return '<span class="noeol" title="Không có ký tự xuống dòng ở cuối file">⏎ thiếu</span>';
    }

    function lnHtml(n) { return '<span class="ln">' + (n === null ? '' : n + 1) + '</span>'; }
    function txHtml(c, extra) {
      return '<span class="tx' + (c.cls ? ' ' + c.cls : '') + (extra || '') + '"' + (c.title ? ' title="' + esc(c.title) + '"' : '') + '>' + c.html + '</span>';
    }

    function foldHtml(f, cols) {
      return '<button type="button" class="fold" data-fold="' + f.a + '" style="grid-column: span ' + cols + '">⋯ ' +
        f.len + ' dòng giống nhau · bấm để hiện</button>';
    }

    function rowsHtml() {
      const out = [];
      let count = 0;
      const side = opt.view === 'side';
      const emitEq = (i, j) => {
        if (side) out.push('<div class="tr">' + lnHtml(i) + txHtml(cellOld(i, false)) + lnHtml(j) + txHtml(cellNew(j, false)) + '</div>');
        else out.push('<div class="tr">' + lnHtml(i) + lnHtml(j) + '<span class="sg"> </span>' + txHtml(cellOld(i, false)) + '</div>');
      };
      for (let r = 0; r < rows.length && count < limit; r++) {
        const row = rows[r];
        if (row.kind === 'fold') {
          if (expanded.has(row.fold.a)) {
            for (let t = 0; t < row.fold.len && count < limit; t++, count++) emitEq(row.fold.a + t, row.fold.b + t);
          } else { out.push(foldHtml(row.fold, side ? 4 : 4)); count++; }
          continue;
        }
        count++;
        const start = row.first ? ' hunk' : '';
        if (side) {
          if (row.kind === 'eq') { emitEq(row.left.i, row.right.j); continue; }
          const l = row.left ? cellOld(row.left.i, true) : { cls: 'empty', html: '' };
          const rr = row.right ? cellNew(row.right.j, true) : { cls: 'empty', html: '' };
          out.push('<div class="tr chg' + start + '">' + lnHtml(row.left ? row.left.i : null) + txHtml(l) +
            lnHtml(row.right ? row.right.j : null) + txHtml(rr) + '</div>');
        } else if (row.kind === 'eq') emitEq(row.i, row.j);
        else if (row.kind === 'del') {
          const c = cellOld(row.i, true);
          out.push('<div class="tr chg' + start + '">' + lnHtml(row.i) + lnHtml(null) + '<span class="sg ' + c.cls + '">−</span>' + txHtml(c) + '</div>');
        } else {
          const c = cellNew(row.j, true);
          out.push('<div class="tr chg' + start + '">' + lnHtml(null) + lnHtml(row.j) + '<span class="sg ' + c.cls + '">+</span>' + txHtml(c) + '</div>');
        }
      }
      return { html: out.join(''), more: count >= limit };
    }

    function chip(cls, n, label, title) {
      const c = el('span', 'count static ' + cls, n + ' ' + label);
      if (title) c.title = title;
      return c;
    }

    function render() {
      if (!res) return;
      const s = res.stats;
      const nodes = [];
      const summary = el('div', 'summary');
      if (res.identical) {
        const box = el('div', 'identical');
        box.append(el('strong', '', 'GIỐNG NHAU'));
        box.append(res.textIdentical ? 'Hai văn bản giống hệt nhau.' : 'Chỉ khác ở phần đang được bỏ qua (khoảng trắng, hoa/thường hoặc kiểu dấu).');
        nodes.push(box);
      } else {
        summary.append(
          chip('added', s.added, 'dòng thêm'),
          chip('removed', s.removed, 'dòng xoá'),
          chip('modified', s.modified, 'dòng sửa', 'Dòng bị xoá và dòng thêm giống nhau nhiều, được ghép thành một cặp'));
        if (s.moved) summary.append(chip('moved', s.moved, 'dòng di chuyển', res.moves.count + ' khối'));
        summary.append(el('span', 'muted small', '+' + s.insertions + ' −' + s.deletions + ' · ' + Math.round(elapsed) + ' ms'));
        summary.append(el('span', 'spacer'));
        const nav = el('div', 'btn-group');
        const prev = el('button', 'btn sm', '↑ Chỗ trước');
        const next = el('button', 'btn sm', '↓ Chỗ sau');
        prev.type = next.type = 'button';
        prev.addEventListener('click', () => jump(-1));
        next.addEventListener('click', () => jump(1));
        const copy = el('button', 'btn sm', 'Copy patch');
        copy.type = 'button';
        copy.title = 'Copy dạng unified diff như git diff';
        copy.addEventListener('click', () => copyText(patch(), 'Đã copy patch'));
        const dl = el('button', 'btn sm', 'Tải .diff');
        dl.type = 'button';
        dl.addEventListener('click', download);
        nav.append(prev, next, copy, dl);
        summary.append(nav);
        nodes.push(summary);

        indexInline();
        const table = el('div', 'tdiff ' + (opt.view === 'side' ? 'side' : 'unified'));
        const digits = String(Math.max(res.oldLines.length, res.newLines.length)).length;
        table.style.setProperty('--lnw', (digits + 1.6) + 'ch');
        if (opt.view === 'side') {
          table.append(fragment('<div class="th"><span></span><span>Bản gốc</span><span></span><span>Bản mới</span></div>'));
        }
        const { html, more } = rowsHtml();
        table.append(fragment(html));
        table.addEventListener('click', (e) => {
          const f = e.target.closest('.fold');
          if (!f) return;
          expanded.add(Number(f.dataset.fold));
          render();
        });
        nodes.push(table);
        if (more) {
          const wrap = el('div', 'more');
          const b = el('button', 'btn', 'Hiện thêm ' + PAGE_ROWS + ' dòng');
          b.type = 'button';
          b.addEventListener('click', () => { limit += PAGE_ROWS; render(); });
          wrap.append(b);
          nodes.push(wrap);
        }
      }
      const notes = [];
      if (res.eol.old && res.eol.new && res.eol.old !== res.eol.new) {
        notes.push('Bản gốc xuống dòng kiểu ' + res.eol.old + ', bản mới kiểu ' + res.eol.new + ' (không tính là khác).');
      }
      if (!res.exact) notes.push('Có đoạn khác nhau quá nhiều nên được so gần đúng: kết quả đúng nhưng có thể chưa ngắn nhất.');
      if (notes.length) nodes.push(el('p', 'hint muted note', notes.join(' ')));
      results.replaceChildren(...nodes);
    }

    function jump(dir) {
      const hunks = results.querySelectorAll('.tr.hunk');
      if (!hunks.length) { toast('Không còn chỗ khác nào'); return; }
      hunkIndex = Math.max(0, Math.min(hunks.length - 1, hunkIndex + dir));
      hunks.forEach((h) => h.classList.remove('focus'));
      hunks[hunkIndex].classList.add('focus');
      hunks[hunkIndex].scrollIntoView({ block: 'center', behavior: 'smooth' });
    }

    function patch() {
      return TextDiff.unifiedPatch(res, { oldName: 'a/old.txt', newName: 'b/new.txt', context: opt.context === 'all' ? 3 : Number(opt.context) });
    }
    function download() {
      const url = URL.createObjectURL(new Blob([patch()], { type: 'text/x-diff' }));
      const a = el('a');
      a.href = url;
      a.download = 'changes.diff';
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    /* ---- nút và lưu ---- */
    id('sample').addEventListener('click', () => { left.setText(SAMPLE_OLD); right.setText(SAMPLE_NEW); });
    id('clear').addEventListener('click', () => { left.setText(''); right.setText(''); });
    id('swap').addEventListener('click', () => { const a = left.getText(); left.setText(right.getText()); right.setText(a); });

    left.setText(store.get(K + 'old', ''));
    right.setText(store.get(K + 'new', ''));
    left.onChange(() => { store.setLater(K + 'old', left.getText()); runLater(); });
    right.onChange(() => { store.setLater(K + 'new', right.getText()); runLater(); });
    run();
    return {
      receive(oldText, newText) { left.setText(oldText); right.setText(newText); }
    };
  }

  PT.registerView('diff', { id: 'compare', title: 'Compare', mount });
})();
