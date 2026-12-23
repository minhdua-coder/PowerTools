/* app.js — khung trang: menu, định tuyến theo hash (#/json/compare), theme, full width. */
(function () {
  'use strict';
  const { $, el, store, tools } = PT;
  const main = $('#main');
  const nav = $('#nav');
  const mounted = new Map();

  let group = null;
  tools.forEach((t) => {
    if (!group || group.dataset.name !== t.group) {
      group = el('div', 'nav-group');
      group.dataset.name = t.group;
      group.append(el('span', 'nav-title', t.group));
      nav.append(group);
    }
    const a = el('a', 'nav-link', t.title);
    a.href = '#/' + t.id;
    a.title = t.description;
    group.append(a);
  });

  /** Hiện một tool (dựng lần đầu khi cần) và trả về API của nó. */
  function show(tool) {
    if (!mounted.has(tool.id)) {
      const root = el('div', 'tool');
      main.append(root);
      mounted.set(tool.id, { root, api: tool.mount(root) });
    }
    mounted.forEach((m, id) => { m.root.hidden = id !== tool.id; });
    const { api } = mounted.get(tool.id);
    if (api.show) api.show();
    nav.querySelectorAll('.nav-link').forEach((a) => {
      if (a.hash === '#/' + tool.id) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    $('#tool-title').textContent = tool.group === 'JSON' ? 'JSON ' + tool.title : tool.title;
    $('#tool-desc').textContent = tool.description;
    document.title = $('#tool-title').textContent + ' · PowerTools';
    if (tool.id !== 'settings') store.set('lastTool', tool.id);
    return api;
  }
  const find = (id) => tools.find((t) => t.id === id);
  PT.open = (id) => { location.hash = '#/' + id; return show(find(id)); };

  function route() {
    show(find(location.hash.replace(/^#\/?/, '')) || find(store.get('lastTool', '')) || tools[0]);
  }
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
