(function () {
  $('#search-icon').innerHTML = icon('search', 20);
  $('#nav').innerHTML = sideNav('history');
  $('#sel-clear').innerHTML = icon('close', 20);
  const list = $('#list');
  const more = $('#more');
  const PAGE = 300;
  let items = [];
  const selected = new Set();

  const keyOf = (v) => `${v.url}|${v.time}`;

  function dayLabel(t) {
    const d = new Date(t);
    const today = new Date();
    const y = new Date(Date.now() - 86400000);
    const same = (a, b) => a.toDateString() === b.toDateString();
    const full = d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    if (same(d, today)) return `Today - ${full}`;
    if (same(d, y)) return `Yesterday - ${full}`;
    return full;
  }

  function render() {
    if (!items.length) {
      list.innerHTML = `<div class="card"><p class="empty">${$('#search').value ? 'No search results found' : 'Your browsing history appears here'}</p></div>`;
      return updateSelection();
    }
    const groups = new Map();
    for (const v of items) {
      const label = dayLabel(v.time);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(v);
    }
    list.innerHTML = [...groups.entries()]
      .map(
        ([label, visits]) => `
        <section class="card">
          <h2 class="day-title">${esc(label)}</h2>
          ${visits
            .map((v) => {
              const k = keyOf(v);
              return `<div class="list-item" data-key="${esc(k)}">
                <input type="checkbox" aria-label="Select ${esc(v.title || v.url)}" ${selected.has(k) ? 'checked' : ''}>
                <span class="time">${new Date(v.time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
                ${favicon(v.url, v.favicon)}
                <span class="title"><a href="${esc(v.url)}" data-url="${esc(v.url)}">${esc(v.title || v.url)}</a><span class="host">${esc(hostOf(v.url))}</span></span>
                <button class="icon-btn" type="button" data-remove aria-label="Remove from history">${icon('close', 18)}</button>
              </div>`;
            })
            .join('')}
        </section>`,
      )
      .join('');
    updateSelection();
  }

  function updateSelection() {
    const bar = $('#select-bar');
    bar.hidden = !selected.size;
    $('#sel-count').textContent = `${selected.size} selected`;
  }

  async function load({ append = false } = {}) {
    const before = append && items.length ? items[items.length - 1].time : Infinity;
    const next = await call('history:search', { query: $('#search').value, limit: PAGE, before: before === Infinity ? undefined : before });
    items = append ? items.concat(next) : next;
    more.hidden = next.length < PAGE;
    render();
  }

  const byKey = (k) => items.find((v) => keyOf(v) === k);

  list.addEventListener('change', (e) => {
    if (e.target.type !== 'checkbox') return;
    const k = e.target.closest('[data-key]').dataset.key;
    if (e.target.checked) selected.add(k);
    else selected.delete(k);
    updateSelection();
  });

  list.addEventListener('click', async (e) => {
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      const v = byKey(rm.closest('[data-key]').dataset.key);
      if (v) await call('history:delete', { items: [{ url: v.url, time: v.time }] });
      return;
    }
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

  $('#sel-clear').addEventListener('click', () => {
    selected.clear();
    render();
  });

  $('#sel-delete').addEventListener('click', async () => {
    const chosen = [...selected].map(byKey).filter(Boolean).map((v) => ({ url: v.url, time: v.time }));
    if (!chosen.length || !confirm(`Remove ${chosen.length} item${chosen.length > 1 ? 's' : ''} from history?`)) return;
    selected.clear();
    await call('history:delete', { items: chosen });
  });

  more.addEventListener('click', () => load({ append: true }));
  $('#search').addEventListener('input', debounce(() => load(), 150));
  on('evt:history-changed', debounce(() => load(), 300));

  const q = new URLSearchParams(location.search).get('q');
  if (q) $('#search').value = q;
  load();
})();
