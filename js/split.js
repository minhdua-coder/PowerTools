/*
 * split.js — chia hai ô cạnh nhau trong mọi khung .editors:
 *   - thanh kéo ở giữa (con trỏ mũi tên hai chiều), kéo để bên này rộng ra, bên kia hẹp lại;
 *     bấm đúp để chia đều; dùng phím ← → khi thanh đang được chọn.
 *   - nút phóng to trên đầu mỗi ô, bấm lại (hoặc Esc) để trở về hai bên.
 * Tỉ lệ được nhớ theo từng tab trong localStorage ("powertools.split.<tool>/<tab>").
 * Chỉ tính các ô đang hiện (From String ẩn/hiện ô kết quả theo chiều chuyển đổi).
 */
(function () {
  'use strict';
  const { el, store } = PT;

  const GAP = 16;        // khớp với gap của .editors trong styles.css
  const MIN_PX = 220;    // mỗi bên hẹp nhất chừng này (nếu khung đủ rộng)
  const STEP = 0.02;     // một lần bấm phím mũi tên

  const ICON_MAX = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
  const ICON_RESTORE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>';

  const clamp01 = (r) => (typeof r === 'number' && isFinite(r) ? Math.min(0.9, Math.max(0.1, r)) : 0.5);

  /** Gắn thanh kéo + nút phóng to cho một khung .editors. key: tên để nhớ tỉ lệ. */
  PT.split = function (box, key) {
    if (!box || box.dataset.split) return null;
    box.dataset.split = '1';
    const K = 'split.' + key;
    let ratio = clamp01(store.get(K, 0.5));
    let maxed = null;

    box.classList.add('split');
    const bar = el('div', 'splitter');
    bar.tabIndex = 0;
    bar.setAttribute('role', 'separator');
    bar.setAttribute('aria-orientation', 'vertical');
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    bar.setAttribute('aria-label', 'Độ rộng hai bên');
    bar.title = 'Kéo để chỉnh độ rộng hai bên · bấm đúp để chia đều';
    bar.append(el('span', 'splitter-grip'));
    box.append(bar);

    const allPanels = () => [...box.children].filter((n) => n.classList.contains('panel'));
    const shown = () => allPanels().filter((n) => !n.hidden);

    function minRatio() {
      const w = box.clientWidth - GAP;
      return w > 0 ? Math.min(0.45, MIN_PX / w) : 0.1;
    }

    function setRatio(r, save) {
      const m = minRatio();
      ratio = Math.min(1 - m, Math.max(m, clamp01(r)));
      paint();
      if (save) store.set(K, ratio);
    }

    function addMaxButton(panel) {
      if (panel.querySelector(':scope > .panel-head > .split-max-btn')) return;
      const head = panel.querySelector(':scope > .panel-head');
      if (!head) return;
      const b = el('button', 'icon-btn split-max-btn');
      b.type = 'button';
      b.addEventListener('click', () => { maxed = maxed === panel ? null : panel; paint(); b.focus(); });
      head.append(b);
    }

    function paint() {
      const ps = shown();
      if (maxed && !ps.includes(maxed)) maxed = null;
      const two = ps.length >= 2;
      box.classList.toggle('is-max', !!maxed);
      allPanels().forEach((p) => {
        addMaxButton(p);
        p.classList.toggle('split-max', p === maxed);
        const b = p.querySelector(':scope > .panel-head > .split-max-btn');
        if (!b) return;
        const on = p === maxed;
        b.hidden = !two && !on;
        b.parentElement.classList.toggle('has-max', !b.hidden);
        b.setAttribute('aria-pressed', String(on));
        b.title = on ? 'Trở về hai bên (Esc)' : 'Phóng to bên này';
        b.setAttribute('aria-label', b.title);
        b.innerHTML = on ? ICON_RESTORE : ICON_MAX;
      });
      bar.hidden = !two || !!maxed;
      box.style.setProperty('--split-a', (ratio * 1000).toFixed(1) + 'fr');
      box.style.setProperty('--split-b', ((1 - ratio) * 1000).toFixed(1) + 'fr');
      box.style.setProperty('--split-r', ratio.toFixed(4));
      bar.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    }

    /* ---- kéo bằng chuột / bút / ngón tay ---- */
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      bar.focus({ preventScroll: true });
      try { bar.setPointerCapture(e.pointerId); } catch (err) { /* trình duyệt cũ */ }
      const rect = box.getBoundingClientRect();
      bar.classList.add('dragging');
      document.body.classList.add('split-dragging');
      const move = (ev) => setRatio((ev.clientX - rect.left - GAP / 2) / (rect.width - GAP), false);
      const up = () => {
        bar.classList.remove('dragging');
        document.body.classList.remove('split-dragging');
        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', up);
        bar.removeEventListener('pointercancel', up);
        store.set(K, ratio);
      };
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', up);
      bar.addEventListener('pointercancel', up);
    });
    bar.addEventListener('dblclick', () => setRatio(0.5, true));
    bar.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? STEP * 5 : STEP;
      const next = { ArrowLeft: ratio - step, ArrowRight: ratio + step, Home: 0, End: 1, Enter: 0.5 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      setRatio(next, true);
    });

    /* Esc trong khung đang phóng to → trở về hai bên */
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !maxed || e.defaultPrevented) return;
      const b = maxed.querySelector(':scope > .panel-head > .split-max-btn');
      maxed = null;
      paint();
      if (b) b.focus();
    });

    // Ô được thêm/ẩn sau khi dựng (From String đổi chiều) → vẽ lại.
    new MutationObserver(paint).observe(box, { childList: true });
    allPanels().forEach((p) => new MutationObserver(paint).observe(p, { attributes: true, attributeFilter: ['hidden'] }));

    paint();
    return {
      setRatio: (r) => setRatio(r, true),
      maximize(index) { maxed = index === null || index === undefined ? null : shown()[index] || null; paint(); },
      get ratio() { return ratio; },
      get maximized() { return maxed ? shown().indexOf(maxed) : -1; }
    };
  };
})();
