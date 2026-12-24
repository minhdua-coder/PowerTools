/* app.js — khung trang: menu tool, tab trong tool, định tuyến theo hash (#/json/compare), theme, full width. */
(function () {
  'use strict';
  const { $, el, store, tools } = PT;
  const main = $('#main');
  const nav = $('#nav');
  const tabs = $('#tabs');
  const mounted = new Map(); // 'json/compare' → { root, api }
  let currentTool = null;

  function link(className, title, href) {
    const a = el('a', className, title);
    a.href = href;
    return a;
  }
  function markCurrent(parent, href) {
    parent.querySelectorAll('a').forEach((a) => {
      if (a.hash === href) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  tools.forEach((t) => {
    const a = link('nav-link', t.title, '#/' + t.id);
    a.title = t.description;
    nav.append(a);
  });

  /** Hiện một chức năng của tool (dựng lần đầu khi cần) và trả về API của nó. */
  function show(tool, view) {
    const key = tool.id + '/' + view.id;
    if (currentTool !== tool) {
      currentTool = tool;
      $('#tool-title').textContent = tool.title;
      $('#tool-desc').textContent = tool.description;
      tabs.replaceChildren(...tool.views.map((v) => link('tab', v.title, '#/' + tool.id + '/' + v.id)));
      markCurrent(nav, '#/' + tool.id);
    }
    markCurrent(tabs, '#/' + key);
    if (!mounted.has(key)) {
      const root = el('div', 'view');
      main.append(root);
      mounted.set(key, { root, api: view.mount(root) });
      // Mọi khung hai ô (.editors) đều có thanh kéo và nút phóng to.
      root.querySelectorAll('.editors').forEach((box) => PT.split(box, key));
    }
    mounted.forEach((m, k) => { m.root.hidden = k !== key; });
    document.title = view.title + ' · ' + tool.title + ' · PowerTools';
    if (view.remember !== false) {
      store.set('lastTool', tool.id);
      store.set('lastView.' + tool.id, view.id);
    }
    const { api } = mounted.get(key);
    if (api.show) api.show();
    return api;
  }

  /** '#/json/compare' → tool và tab; thiếu phần nào thì mở lại phần dùng gần nhất. */
  function resolve(path) {
    const [toolId, viewId] = path.split('/');
    const byId = (list, id) => list.find((x) => x.id === id);
    const tool = byId(tools, toolId) || byId(tools, store.get('lastTool', '')) || tools[0];
    const view = byId(tool.views, viewId) || byId(tool.views, store.get('lastView.' + tool.id, '')) || tool.views[0];
    return [tool, view];
  }
  PT.open = (path) => { location.hash = '#/' + path; return show(...resolve(path)); };

  const route = () => show(...resolve(location.hash.replace(/^#\/?/, '')));
  window.addEventListener('hashchange', route);

  const root = document.documentElement;
  $('#btn-theme').addEventListener('click', () => {
    const current = root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    root.dataset.theme = current === 'dark' ? 'light' : 'dark';
    store.set('theme', root.dataset.theme);
  });
  function setFull(on) {
    document.body.classList.toggle('full', on);
    $('#btn-width').setAttribute('aria-pressed', String(on));
  }
  $('#btn-width').addEventListener('click', () => {
    setFull(!document.body.classList.contains('full'));
    store.set('fullWidth', document.body.classList.contains('full'));
  });
  setFull(store.get('fullWidth', false));
  route();
})();
