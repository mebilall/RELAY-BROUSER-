(function () {
  $('#search-icon').innerHTML = icon('search', 20);
  $('#nav').innerHTML = sideNav('extensions');
  const list = $('#list');
  let items = [];

  function render() {
    const q = $('#search').value.trim().toLowerCase();
    const shown = items.filter((x) => !q || `${x.name} ${x.description}`.toLowerCase().includes(q));
    if (!shown.length) {
      list.innerHTML = `<div class="card" style="grid-column:1/-1"><p class="empty">${q ? 'No extensions match your search' : 'No extensions yet. Find some in the Chrome Web Store.'}</p></div>`;
      return;
    }
    list.innerHTML = shown
      .map(
        (x) => `<article class="ext-card" data-id="${esc(x.id)}">
          <div class="head">
            ${x.icon ? `<img src="${esc(x.icon)}" alt="">` : `<span class="ph">${icon('extension', 24)}</span>`}
            <div style="min-width:0">
              <h2 style="font-size:15px;font-weight:500;margin:0">${esc(x.name)} <span class="muted" style="font-weight:400;font-size:13px">${esc(x.version)}</span></h2>
              <p class="desc" style="margin:4px 0 0">${esc(x.description)}</p>
              <p class="muted" style="margin:6px 0 0;font-size:12px">ID: ${esc(x.id)}${x.unpacked ? ' · Unpacked' : ''}</p>
            </div>
          </div>
          <div class="foot">
            ${x.optionsUrl ? `<button class="btn small" type="button" data-a="options">Options</button>` : ''}
            <button class="btn small danger" type="button" data-a="remove">Remove</button>
          </div>
        </article>`,
      )
      .join('');
  }

  async function load() {
    items = await call('extensions:list');
    render();
  }

  list.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const ext = items.find((x) => x.id === b.closest('[data-id]').dataset.id);
    if (!ext) return;
    if (b.dataset.a === 'options') return call('tab:open', { url: ext.optionsUrl });
    if (b.dataset.a === 'remove' && confirm(`Remove "${ext.name}"?`)) {
      await call('extensions:remove', { id: ext.id });
      toast(`Removed ${ext.name}`);
    }
  });

  $('#unpacked').addEventListener('click', async () => {
    try {
      const res = await call('extensions:load-unpacked');
      if (res?.error) toast(res.error);
    } catch (err) {
      toast(err.message);
    }
  });

  $('#by-id').addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = $('#ext-id').value.trim();
    const id = (raw.match(/[a-p]{32}/) || [])[0];
    if (!id) return toast('Paste a Chrome Web Store link or a 32-letter extension ID');
    toast('Installing…');
    const res = await call('extensions:install', { id });
    if (res.ok) {
      $('#ext-id').value = '';
      toast('Extension installed');
    } else toast(`Could not install: ${res.error}`);
  });

  $('#search').addEventListener('input', debounce(render, 80));
  on('evt:extensions-changed', load);
  load();
})();
