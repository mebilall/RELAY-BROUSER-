(function () {
  $('#search-icon').innerHTML = icon('search', 20);
  $('#org').innerHTML = icon('more', 20);
  const tree = $('#tree');
  const list = $('#list');
  const dlg = $('#dlg');
  let roots = null;
  let current = 'bar';
  let dragId = null;

  function* walk(node, path = []) {
    yield { node, path };
    if (node.type === 'folder') for (const c of node.children) yield* walk(c, [...path, node]);
  }
  const all = () => (roots ? [...walk(roots.bar), ...walk(roots.other)] : []);
  const find = (id) => all().find((x) => x.node.id === id);

  function renderTree() {
    const folderBtns = (node, depth) =>
      node.type !== 'folder'
        ? ''
        : `<button type="button" data-folder="${esc(node.id)}" class="${node.id === current ? 'active' : ''}" style="padding-left:${20 + depth * 20}px">${icon('folder', 20)}<span>${esc(node.title)}</span></button>` +
          node.children.map((c) => folderBtns(c, depth + 1)).join('');
    tree.innerHTML = folderBtns(roots.bar, 0) + folderBtns(roots.other, 0) + '<div class="menu-sep" style="margin:8px 0"></div>' + sideNav('bookmarks').replace(/<a href="browser:\/\/bookmarks\/"[^>]*>.*?<\/a>/, '');
  }

  function row(node) {
    const isFolder = node.type === 'folder';
    return `<div class="list-item" draggable="true" data-id="${esc(node.id)}" ${isFolder ? 'data-is-folder="1"' : ''}>
      ${isFolder ? icon('folder', 16) : favicon(node.url, `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostOf(node.url))}&sz=32`)}
      <span class="title">${isFolder ? `<button type="button" class="name" data-open-folder style="border:0;background:none;padding:0;text-align:left">${esc(node.title)}</button>` : `<a href="${esc(node.url)}" data-url="${esc(node.url)}">${esc(node.title || node.url)}</a><span class="host">${esc(hostOf(node.url))}</span>`}</span>
      <button class="icon-btn" type="button" data-edit aria-label="Edit ${esc(node.title)}">${icon('edit', 18)}</button>
      <button class="icon-btn" type="button" data-del aria-label="Delete ${esc(node.title)}">${icon('delete', 18)}</button>
    </div>`;
  }

  function render() {
    if (!roots) return;
    if (!find(current)) current = 'bar';
    renderTree();
    const q = $('#search').value.trim().toLowerCase();
    if (q) {
      $('#crumbs').innerHTML = `<button type="button">Search results</button>`;
      const hits = all()
        .map((x) => x.node)
        .filter((n) => n.type === 'url' && `${n.title} ${n.url}`.toLowerCase().includes(q));
      list.innerHTML = `<div class="card">${hits.length ? hits.map(row).join('') : '<p class="empty">No bookmarks found</p>'}</div>`;
      return;
    }
    const { node, path } = find(current);
    $('#crumbs').innerHTML = [...path, node].map((n) => `<button type="button" data-folder="${esc(n.id)}">${esc(n.title)}</button>`).join(icon('forward', 16));
    list.innerHTML = `<div class="card">${node.children.length ? node.children.map(row).join('') : '<p class="empty">This folder is empty</p>'}</div>`;
  }

  async function load() {
    roots = await call('bookmarks:tree');
    render();
  }

  tree.addEventListener('click', (e) => {
    const b = e.target.closest('[data-folder]');
    if (!b) return;
    current = b.dataset.folder;
    $('#search').value = '';
    render();
  });
  $('#crumbs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-folder]');
    if (b) {
      current = b.dataset.folder;
      render();
    }
  });

  list.addEventListener('click', async (e) => {
    const item = e.target.closest('[data-id]');
    if (!item) return;
    const id = item.dataset.id;
    if (e.target.closest('[data-open-folder]')) {
      current = id;
      $('#search').value = '';
      return render();
    }
    if (e.target.closest('[data-del]')) return call('bookmarks:remove', { id });
    if (e.target.closest('[data-edit]')) return editDialog(find(id).node);
    const a = e.target.closest('a[data-url]');
    if (a && (e.ctrlKey || e.metaKey || e.shiftKey)) {
      e.preventDefault();
      call('tab:open', { url: a.dataset.url, background: e.ctrlKey || e.metaKey });
    }
  });
  list.addEventListener('auxclick', (e) => {
    const a = e.target.closest('a[data-url]');
    if (a && e.button === 1) {
      e.preventDefault();
      call('tab:open', { url: a.dataset.url, background: true });
    }
  });

  // drag to reorder / drop into folders
  list.addEventListener('dragstart', (e) => {
    const item = e.target.closest('[data-id]');
    if (!item) return;
    dragId = item.dataset.id;
    e.dataTransfer.effectAllowed = 'move';
  });
  list.addEventListener('dragover', (e) => {
    const item = e.target.closest('[data-id]');
    if (!dragId || !item || item.dataset.id === dragId) return;
    e.preventDefault();
    $$('.drag-over', list).forEach((x) => x.classList.remove('drag-over'));
    item.classList.add('drag-over');
  });
  list.addEventListener('drop', async (e) => {
    const item = e.target.closest('[data-id]');
    if (!dragId || !item) return;
    e.preventDefault();
    const target = find(item.dataset.id);
    if (item.dataset.isFolder && e.offsetY > item.offsetHeight / 3) {
      await call('bookmarks:move', { id: dragId, parentId: target.node.id, index: target.node.children.length });
    } else {
      const parent = target.path[target.path.length - 1];
      await call('bookmarks:move', { id: dragId, parentId: parent.id, index: parent.children.findIndex((c) => c.id === target.node.id) });
    }
  });
  list.addEventListener('dragend', () => {
    dragId = null;
    $$('.drag-over', list).forEach((x) => x.classList.remove('drag-over'));
  });

  function editDialog(node, { isNew = false, type = 'url' } = {}) {
    const folder = (node?.type || type) === 'folder';
    dlg.innerHTML = `
      <form method="dialog" id="bm-form">
        <div class="dialog-head" id="dlg-title">${isNew ? (folder ? 'Add folder' : 'Add bookmark') : folder ? 'Rename folder' : 'Edit bookmark'}</div>
        <div class="dialog-body">
          <div class="field"><label for="bm-title">Name</label><input id="bm-title" type="text" value="${esc(node?.title || '')}" required></div>
          ${folder ? '' : `<div class="field"><label for="bm-url">URL</label><input id="bm-url" type="url" value="${esc(node?.url || '')}" required></div>`}
        </div>
        <div class="dialog-foot"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div>
      </form>`;
    dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
    dlg.querySelector('#bm-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = $('#bm-title', dlg).value.trim();
      let url = $('#bm-url', dlg)?.value.trim();
      if (url && !/^[a-z-]+:/i.test(url)) url = `https://${url}`;
      if (isNew) await call('bookmarks:add', { parentId: current, title: title || url, url, type: folder ? 'folder' : 'url' });
      else await call('bookmarks:update', { id: node.id, title, url: folder ? undefined : url });
      dlg.close();
    });
    dlg.showModal();
    $('#bm-title', dlg).focus();
  }

  $('#org').addEventListener('click', (e) => {
    const existing = $('#org-menu');
    if (existing) return existing.remove();
    const menu = document.createElement('div');
    menu.id = 'org-menu';
    menu.className = 'card';
    menu.setAttribute('role', 'menu');
    menu.style.cssText = 'position:fixed;right:16px;top:52px;z-index:10;padding:8px 0;min-width:200px';
    menu.innerHTML = [
      ['bm', 'Add new bookmark'],
      ['folder', 'Add new folder'],
      ['import', 'Import from Chrome'],
    ]
      .map(([k, l]) => `<button type="button" role="menuitem" data-k="${k}" style="display:block;width:100%;height:36px;border:0;background:none;text-align:left;padding:0 20px">${l}</button>`)
      .join('');
    document.body.appendChild(menu);
    menu.querySelector('button').focus();
    menu.addEventListener('click', (ev) => {
      const k = ev.target.closest('[data-k]')?.dataset.k;
      menu.remove();
      if (k === 'bm') editDialog(null, { isNew: true });
      if (k === 'folder') editDialog(null, { isNew: true, type: 'folder' });
      if (k === 'import') location.href = 'browser://newtab/?import=1';
    });
    setTimeout(() => document.addEventListener('click', () => menu.remove(), { once: true }), 0);
    e.stopPropagation();
  });

  $('#search').addEventListener('input', debounce(render, 80));
  on('evt:bookmarks-changed', load);
  load();
})();
