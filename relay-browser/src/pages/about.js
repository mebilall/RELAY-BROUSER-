(function () {
  if (new URLSearchParams(location.search).get('section') === 'shortcuts') {
    location.replace('browser://settings/?section=shortcuts');
    return;
  }
  $('#nav').innerHTML = sideNav('about');

  async function refresh() {
    const info = await call('about:info');
    $('#version').textContent = `Version ${info.version} (Chromium ${info.chrome})`;
    $('#info').innerHTML = [
      ['Chromium', info.chrome],
      ['Electron', info.electron],
      ['V8', info.v8],
      ['Platform', info.platform],
      ['Profile path', info.userData],
    ]
      .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`)
      .join('');

    const tabByPid = new Map();
    for (const t of info.tabs) {
      if (!tabByPid.has(t.pid)) tabByPid.set(t.pid, []);
      tabByPid.get(t.pid).push(t);
    }
    const rows = info.metrics
      .map((m) => {
        const tabs = tabByPid.get(m.pid) || [];
        const name = tabs.length ? tabs.map((t) => `Tab: ${t.title || 'Untitled'}`).join(', ') : m.name || m.type;
        return { ...m, name, tabs };
      })
      .sort((a, b) => b.memory - a.memory);
    $('#tm').innerHTML = rows
      .map(
        (r) => `<tr>
          <td style="max-width:420px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.name)}">${esc(r.name)}</td>
          <td class="num">${fmtBytes(r.memory * 1024)}</td>
          <td class="num">${r.cpu.toFixed(1)}</td>
          <td class="num">${r.pid}</td>
          <td>${r.tabs.length ? `<button class="btn small" type="button" data-end="${r.tabs[0].id}">End process</button>` : ''}</td>
        </tr>`,
      )
      .join('');
  }

  $('#tm').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-end]');
    if (!b) return;
    await call('about:end-process', { tabId: Number(b.dataset.end) });
    setTimeout(refresh, 300);
  });

  refresh();
  const timer = setInterval(() => !document.hidden && refresh(), 2000);
  window.addEventListener('pagehide', () => clearInterval(timer));
})();
