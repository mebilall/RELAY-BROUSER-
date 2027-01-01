(function () {
  $('#search-icon').innerHTML = icon('search', 20);
  $('#nav').innerHTML = sideNav('downloads');
  const list = $('#list');
  let items = [];

  function status(d) {
    if (d.state === 'progressing') {
      const pct = d.total ? Math.floor((d.received / d.total) * 100) : 0;
      const left = d.speed && d.total ? Math.ceil((d.total - d.received) / d.speed) : 0;
      const eta = left ? (left > 90 ? `${Math.ceil(left / 60)} mins left` : `${left} secs left`) : '';
      if (d.paused) return { text: `Paused · ${fmtBytes(d.received)} of ${fmtBytes(d.total)}`, pct };
      return { text: `${fmtBytes(d.speed)}/s · ${fmtBytes(d.received)} of ${d.total ? fmtBytes(d.total) : '?'}${eta ? ` · ${eta}` : ''}`, pct };
    }
    if (d.state === 'cancelled') return { text: 'Canceled' };
    if (d.state === 'interrupted') return { text: 'Failed - Network error' };
    if (d.exists === false) return { text: 'Deleted' };
    return { text: fmtBytes(d.total || d.received) };
  }

  function render() {
    const q = $('#search').value.trim().toLowerCase();
    const shown = items.filter((d) => !q || `${d.filename} ${d.url}`.toLowerCase().includes(q));
    if (!shown.length) {
      list.innerHTML = `<div class="card"><p class="empty">${q ? 'No search results found' : 'Files you download appear here'}</p></div>`;
      return;
    }
    list.innerHTML = `<div class="card">${shown
      .map((d) => {
        const st = status(d);
        const done = d.state === 'completed';
        const gone = done && d.exists === false;
        const actions = [];
        if (done && !gone) actions.push(['show', 'Show in folder']);
        if (d.state === 'progressing') {
          actions.push(d.paused ? ['resume', 'Resume'] : ['pause', 'Pause']);
          actions.push(['cancel', 'Cancel']);
        }
        if (d.state === 'interrupted' || d.state === 'cancelled') actions.push(['retry', 'Retry']);
        return `<div class="dl-item" data-id="${esc(d.id)}">
          <span class="icon" style="color:var(--muted)">${icon(done ? 'download' : d.state === 'progressing' ? 'download' : 'warning', 32)}</span>
          <div class="meta">
            <button class="name ${gone || !done ? 'gone' : ''}" type="button" data-a="open" ${gone || !done ? 'disabled' : ''} style="${!done && !gone ? 'text-decoration:none;color:var(--text)' : ''}">${esc(d.filename)}</button>
            <span class="src">${esc(d.url)}</span>
            ${d.state === 'progressing' ? `<div class="progress" role="progressbar" aria-valuenow="${st.pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${st.pct}%"></span></div>` : ''}
            <span class="sub muted" style="font-size:13px">${esc(st.text)}</span>
            ${actions.length ? `<div class="dl-actions">${actions.map(([a, l]) => `<button class="btn small" type="button" data-a="${a}">${l}</button>`).join('')}</div>` : ''}
          </div>
          <button class="icon-btn" type="button" data-a="remove" aria-label="Remove from list">${icon('close', 18)}</button>
        </div>`;
      })
      .join('')}</div>`;
  }

  async function load() {
    items = await call('downloads:list');
    render();
  }

  list.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b || b.disabled) return;
    const id = b.closest('[data-id]').dataset.id;
    const a = b.dataset.a;
    if (a === 'retry') {
      const d = items.find((x) => x.id === id);
      if (d) call('tab:open', { url: d.url, background: true });
      return;
    }
    await call('downloads:action', { id, action: a });
  });

  $('#clear').addEventListener('click', () => call('downloads:clear'));
  $('#open-folder').addEventListener('click', () => call('downloads:open-folder'));
  $('#search').addEventListener('input', debounce(render, 80));
  on('evt:downloads-changed', load);
  load();
})();
