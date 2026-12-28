/*
 * ui.js — phần dùng chung cho mọi tool: lưu trữ, DOM, toast, clipboard, markdown, đăng ký tool.
 */
window.PT = (function () {
  'use strict';

  const PREFIX = 'powertools.';
  const tools = [];

  /* ---- lưu trữ: mọi thứ nằm trong localStorage, tiền tố "powertools." ---- */
  const pending = new Map();
  let timer = 0;
  let warned = false;

  function write(key, value) {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
      return true;
    } catch (e) {
      // Hết quota: bỏ bản cũ để lần mở sau không hiện dữ liệu lỗi thời.
      try { localStorage.removeItem(PREFIX + key); } catch (e2) { /* bị chặn lưu trữ */ }
      if (!warned) toast('Không lưu được vào trình duyệt (dữ liệu quá lớn hoặc bị chặn)');
      warned = true;
      return false;
    }
  }
  function flush() {
    clearTimeout(timer);
    pending.forEach((value, key) => write(key, value));
    pending.clear();
  }
  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(PREFIX + key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch (e) { return fallback; }
    },
    set(key, value) { pending.delete(key); return write(key, value); },
    /** Ghi trễ, dành cho nội dung đang gõ. */
    setLater(key, value) {
      pending.set(key, value);
      clearTimeout(timer);
      timer = setTimeout(flush, 300);
    },
    remove(key) { pending.delete(key); try { localStorage.removeItem(PREFIX + key); } catch (e) { /* bỏ qua */ } },
    clearAll() {
      clearTimeout(timer);
      pending.clear();
      Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).forEach((k) => localStorage.removeItem(k));
    }
  };
  window.addEventListener('pagehide', flush);

  /* ---- DOM ---- */
  const $ = (selector, root) => (root || document).querySelector(selector);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** Chỉ dùng cho HTML tĩnh viết sẵn trong mã nguồn, không bao giờ cho dữ liệu người dùng. */
  function fragment(html) {
    const t = document.createElement('template');
    t.innerHTML = html;
    return t.content;
  }

  function debounce(fn, ms) {
    let id = 0;
    return () => { clearTimeout(id); id = setTimeout(fn, ms); };
  }

  let toastTimer = 0;
  function toast(message) {
    const node = $('#toast');
    node.textContent = message;
    node.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('show'), 2600);
  }

  async function copyText(text, message) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
      // Không có navigator.clipboard (trang http, WebView) hoặc bị chặn quyền: copy kiểu cũ, rồi trả focus về chỗ cũ.
      const prev = document.activeElement;
      const ta = el('textarea');
      ta.value = text;
      ta.readOnly = true;
      ta.setAttribute('aria-hidden', 'true');
      ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0;width:1px;height:1px;';
      document.body.appendChild(ta);
      try { ta.focus({ preventScroll: true }); } catch (e3) { ta.focus(); }
      ta.select();
      ta.setSelectionRange(0, text.length);
      try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      ta.remove();
      if (prev && typeof prev.focus === 'function') { try { prev.focus({ preventScroll: true }); } catch (e4) { /* bỏ qua */ } }
    }
    toast(ok ? message || 'Đã copy' : 'Không copy được');
  }

  /* ---- Markdown rút gọn: dựng bằng DOM nên nội dung từ model không thể chèn HTML ---- */
  function inline(parent, text) {
    const re = /`([^`]+)`|\*\*(.+?)\*\*/g;
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      parent.append(text.slice(last, m.index));
      if (m[1] !== undefined) parent.append(el('code', '', m[1]));
      else { const b = el('strong'); inline(b, m[2]); parent.append(b); }
      last = re.lastIndex;
    }
    parent.append(text.slice(last));
  }

  function markdown(text) {
    const out = document.createDocumentFragment();
    let list = null;
    let code = null;
    text.split('\n').forEach((line) => {
      if (/^\s*```/.test(line)) {
        if (code) code = null;
        else { code = el('pre', 'md-code'); out.append(code); }
        list = null;
        return;
      }
      if (code) { code.append(line + '\n'); return; }
      if (!line.trim()) return;
      let m;
      if ((m = /^\s*#{1,6}\s+(.*)$/.exec(line))) {
        const h = el('h4'); inline(h, m[1]); out.append(h); list = null;
      } else if ((m = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(.*)$/.exec(line))) {
        const tag = m[2] ? 'OL' : 'UL';
        const nested = m[1].length >= 2 && list && list.lastElementChild;
        const li = el('li');
        inline(li, m[3]);
        if (nested) {
          let sub = list.lastElementChild.lastElementChild;
          if (!sub || sub.tagName !== tag) { sub = el(tag); list.lastElementChild.append(sub); }
          sub.append(li);
        } else {
          if (!list || list.tagName !== tag) { list = el(tag); if (m[2]) list.start = Number(m[2]); out.append(list); }
          list.append(li);
        }
      } else {
        const p = el('p'); inline(p, line); out.append(p); list = null;
      }
    });
    return out;
  }

  /** Thêm một tool (một mục trên menu). */
  function register(tool) { tools.push(Object.assign({ views: [] }, tool)); }

  /** Thêm một chức năng (tab) vào tool: { id, title, mount(root), remember? }. */
  function registerView(toolId, view) { tools.find((t) => t.id === toolId).views.push(view); }

  return { store, $, el, fragment, debounce, toast, copyText, markdown, tools, register, registerView };
})();
