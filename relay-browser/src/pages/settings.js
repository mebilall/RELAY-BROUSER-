(function () {
  $('#search-icon').innerHTML = icon('search', 20);
  const content = $('#content');
  const nav = $('#nav');
  const dlg = $('#dlg');
  let s = {};

  const SECTIONS = [
    ['you', 'You and Relay', 'person'],
    ['appearance', 'Appearance', 'tune'],
    ['search', 'Search engine', 'search'],
    ['default', 'Default browser', 'globe'],
    ['startup', 'On startup', 'home'],
    ['privacy', 'Privacy and security', 'info'],
    ['downloads', 'Downloads', 'download'],
    ['system', 'System', 'settings'],
    ['shortcuts', 'Keyboard shortcuts', 'apps'],
  ];

  const SHORTCUTS = [
    ['Ctrl+T', 'New tab'],
    ['Ctrl+N', 'New window'],
    ['Ctrl+Shift+N', 'New incognito window'],
    ['Ctrl+W / Ctrl+F4', 'Close tab'],
    ['Ctrl+Shift+T', 'Reopen closed tab'],
    ['Ctrl+Tab / Ctrl+Shift+Tab', 'Next / previous tab'],
    ['Ctrl+1 … Ctrl+8, Ctrl+9', 'Go to tab / last tab'],
    ['Ctrl+L / Alt+D / F6', 'Focus address bar'],
    ['Ctrl+K / Ctrl+E', 'Search from address bar'],
    ['Alt+Left / Alt+Right', 'Back / forward'],
    ['F5 / Ctrl+R', 'Reload'],
    ['Ctrl+F5 / Shift+F5', 'Hard reload'],
    ['Ctrl+F / F3', 'Find in page'],
    ['Ctrl+D', 'Bookmark this tab'],
    ['Ctrl+Shift+B', 'Show / hide bookmarks bar'],
    ['Ctrl+Shift+O', 'Bookmark manager'],
    ['Ctrl+H', 'History'],
    ['Ctrl+J', 'Downloads'],
    ['Ctrl+Shift+A', 'Search tabs'],
    ['Ctrl+P', 'Print'],
    ['Ctrl+S', 'Save page as'],
    ['Ctrl+Plus / Minus / 0', 'Zoom in / out / reset'],
    ['F11', 'Full screen'],
    ['F12 / Ctrl+Shift+I', 'Developer tools'],
    ['Ctrl+U', 'View source'],
    ['Shift+Esc', 'Task manager'],
    ['Ctrl+Shift+Delete', 'Clear browsing data'],
    ['Alt+Shift+S', 'Switch the current app to its next account'],
  ];

  const toggle = (key, label, sub = '') => `
    <div class="row" data-search="${esc((label + ' ' + sub).toLowerCase())}">
      <div class="grow"><div class="label">${esc(label)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>
      <label class="switch"><input type="checkbox" data-key="${key}" ${s[key] ? 'checked' : ''} aria-label="${esc(label)}"><span></span></label>
    </div>`;

  const select = (key, label, options, sub = '') => `
    <div class="row" data-search="${esc((label + ' ' + sub).toLowerCase())}">
      <div class="grow"><div class="label">${esc(label)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>
      <select data-key="${key}" aria-label="${esc(label)}">${options.map(([v, l]) => `<option value="${esc(v)}" ${String(s[key]) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
    </div>`;

  const action = (id, label, sub, btn, cls = '') => `
    <div class="row" data-search="${esc((label + ' ' + sub).toLowerCase())}">
      <div class="grow"><div class="label">${esc(label)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>
      <button class="btn small ${cls}" type="button" data-action="${id}">${esc(btn)}</button>
    </div>`;

  function section(id, title, body) {
    return `<section id="sec-${id}" data-section="${id}"><h2 class="section-title">${esc(title)}</h2><div class="card">${body}</div></section>`;
  }

  function render() {
    nav.innerHTML =
      SECTIONS.map(([id, label, ic]) => `<a href="#${id}" data-nav="${id}">${icon(ic, 20)}${esc(label)}</a>`).join('') +
      '<div class="menu-sep" style="margin:8px 0"></div>' +
      sideNav('settings')
        .replace(/<a href="browser:\/\/settings\/"[^>]*>.*?<\/a>/, '');

    const zooms = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
    const engines = Object.entries(s.engines || {});

    content.innerHTML = [
      section(
        'you',
        'You and Relay',
        action('import', 'Import from Chrome', 'Bookmarks, history, extensions, and one account per Chrome profile on every app', 'Import') +
          action('apps', 'Apps & accounts', 'Add apps, accounts, tab counts and limit reset times', 'Manage'),
      ),
      section(
        'appearance',
        'Appearance',
        select('theme', 'Theme', [
          ['system', 'Device'],
          ['light', 'Light'],
          ['dark', 'Dark'],
        ]) +
          toggle('showHomeButton', 'Show home button') +
          `<div class="row" data-search="home page address">
            <div class="grow"><div class="label">Home page</div><div class="sub">Leave empty to use the new tab page</div></div>
            <input type="url" data-key="homepage" value="${esc(s.homepage === 'browser://newtab/' ? '' : s.homepage)}" placeholder="New tab page" style="width:260px" aria-label="Home page address">
          </div>` +
          toggle('showBookmarksBar', 'Show bookmarks bar') +
          toggle('tabHoverCards', 'Show tab preview cards on hover') +
          select('tileSize', 'App icon size on new tab page', [
            ['small', 'Small'],
            ['medium', 'Medium'],
            ['large', 'Large'],
          ]) +
          select(
            'defaultZoom',
            'Page zoom',
            zooms.map((z) => [z, `${Math.round(z * 100)}%`]),
          ),
      ),
      section(
        'search',
        'Search engine',
        select('searchEngine', 'Search engine used in the address bar', engines) +
          toggle('searchSuggestions', 'Show search suggestions', 'Sends what you type in the address bar to your search engine'),
      ),
      section('default', 'Default browser', action('default-browser', 'Default browser', 'Make Relay the default browser on this computer', 'Make default')),
      section(
        'startup',
        'On startup',
        `<div class="row" role="radiogroup" aria-label="On startup" data-search="startup open restore continue">
          <div class="grow" style="display:flex;flex-direction:column;gap:10px;padding:6px 0">
            ${[
              ['newtab', 'Open the New Tab page'],
              ['restore', 'Continue where you left off'],
              ['urls', 'Open a specific page or set of pages'],
            ]
              .map(([v, l]) => `<label style="display:flex;gap:12px;align-items:center"><input type="radio" name="startup" value="${v}" ${s.startup === v ? 'checked' : ''}>${l}</label>`)
              .join('')}
          </div>
        </div>` +
          (s.startup === 'urls'
            ? (s.startupUrls || [])
                .map(
                  (u, i) => `<div class="row"><span class="grow" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(u)}</span><button class="icon-btn" type="button" data-remove-url="${i}" aria-label="Remove ${esc(u)}">${icon('delete', 18)}</button></div>`,
                )
                .join('') +
              `<form class="row" id="add-url"><input type="url" id="new-url" placeholder="https://example.com" class="grow" aria-label="Page to open on startup" style="flex:1"><button class="btn small" type="submit">Add a new page</button></form>`
            : ''),
      ),
      section(
        'privacy',
        'Privacy and security',
        action('clear-data', 'Delete browsing data', 'Delete history, cookies, cache, and more', 'Delete…') +
          toggle('doNotTrack', 'Send a "Do Not Track" request with your browsing traffic') +
          action('clear-permissions', 'Site settings', 'Reset every saved camera, microphone, location and notification decision', 'Reset all', 'danger'),
      ),
      section(
        'downloads',
        'Downloads',
        `<div class="row" data-search="download location folder">
          <div class="grow"><div class="label">Location</div><div class="sub">${esc(s.downloadPath)}</div></div>
          <button class="btn small" type="button" data-action="pick-folder">Change</button>
        </div>` + toggle('askWhereToSave', 'Ask where to save each file before downloading'),
      ),
      section(
        'system',
        'System',
        toggle('swipeNavigation', 'Swipe between pages', 'Two-finger swipe on a touchpad goes back and forward') +
          toggle('spellcheck', 'Check for spelling errors when you type text on web pages') +
          toggle('confirmCloseMultipleTabs', 'Warn before closing a window with multiple tabs') +
          action('about', 'About Relay', 'Version, processes and task manager', 'Open'),
      ),
      section(
        'shortcuts',
        'Keyboard shortcuts',
        SHORTCUTS.map(([k, l]) => `<div class="row" data-search="${esc((k + ' ' + l).toLowerCase())}"><span class="grow">${esc(l)}</span><kbd class="muted">${esc(k)}</kbd></div>`).join(''),
      ),
    ].join('');
    applySearch();
  }

  async function set(key, value) {
    const res = await call('settings:set', { key, value });
    if (!res.ok) toast('That value is not valid');
    s = res.settings;
  }

  content.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.name === 'startup') {
      await set('startup', el.value);
      return render();
    }
    const key = el.dataset.key;
    if (!key) return;
    let value = el.type === 'checkbox' ? el.checked : el.value;
    if (key === 'defaultZoom') value = Number(value);
    if (key === 'homepage') value = value.trim() || 'browser://newtab/';
    await set(key, value);
    if (key === 'homepage') toast('Home page saved');
  });

  content.addEventListener('submit', async (e) => {
    if (e.target.id !== 'add-url') return;
    e.preventDefault();
    let url = $('#new-url').value.trim();
    if (!url) return;
    if (!/^[a-z]+:\/\//i.test(url)) url = `https://${url}`;
    await set('startupUrls', [...(s.startupUrls || []), url]);
    render();
  });

  content.addEventListener('click', async (e) => {
    const rm = e.target.closest('[data-remove-url]');
    if (rm) {
      const list = [...(s.startupUrls || [])];
      list.splice(Number(rm.dataset.removeUrl), 1);
      await set('startupUrls', list);
      return render();
    }
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    switch (btn.dataset.action) {
      case 'import':
        return (location.href = 'browser://newtab/?import=1');
      case 'apps':
        return (location.href = 'browser://newtab/');
      case 'about':
        return (location.href = 'browser://about/');
      case 'default-browser': {
        const r = await call('settings:set-default-browser');
        return toast(r.ok ? 'Relay is registered. Pick it in Windows Default apps.' : 'Windows did not allow the change. Pick Relay in Default apps.');
      }
      case 'clear-permissions':
        if (!confirm('Reset every site permission?')) return;
        await call('settings:clear-site-permissions');
        return toast('Site permissions reset');
      case 'pick-folder':
        s = await call('settings:pick-download-folder');
        return render();
      case 'clear-data':
        return clearDataDialog();
    }
  });

  function clearDataDialog() {
    const ranges = [
      [3600000, 'Last hour'],
      [86400000, 'Last 24 hours'],
      [7 * 86400000, 'Last 7 days'],
      [28 * 86400000, 'Last 4 weeks'],
      [0, 'All time'],
    ];
    dlg.innerHTML = `
      <form method="dialog" id="cd-form">
        <div class="dialog-head" id="dlg-title">Delete browsing data</div>
        <div class="dialog-body">
          <div class="field"><label for="cd-range">Time range</label><select id="cd-range">${ranges.map(([v, l]) => `<option value="${v}" ${v === 0 ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          ${[
            ['history', 'Browsing history', true],
            ['cookies', 'Cookies and other site data', true],
            ['cache', 'Cached images and files', true],
            ['downloads', 'Download history', false],
            ['allAccounts', 'Include every app account (signs you out of all accounts)', false],
          ]
            .map(([k, l, c]) => `<label class="row" style="padding:6px 0;min-height:40px"><input type="checkbox" name="${k}" ${c ? 'checked' : ''}><span>${l}</span></label>`)
            .join('')}
        </div>
        <div class="dialog-foot"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit">Delete data</button></div>
      </form>`;
    dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
    dlg.querySelector('#cd-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const range = Number(f.querySelector('#cd-range').value);
      const btn = f.querySelector('[type=submit]');
      btn.disabled = true;
      await call('browsing-data:clear', {
        sinceMs: range ? Date.now() - range : 0,
        history: f.history.checked,
        cookies: f.cookies.checked,
        cache: f.cache.checked,
        downloads: f.downloads.checked,
        allAccounts: f.allAccounts.checked,
      });
      dlg.close();
      toast('Browsing data deleted');
    });
    dlg.showModal();
  }

  // search + nav highlighting
  function applySearch() {
    const q = $('#search').value.trim().toLowerCase();
    $$('section[data-section]', content).forEach((sec) => {
      let any = false;
      $$('.row', sec).forEach((row) => {
        const hit = !q || (row.dataset.search || row.textContent.toLowerCase()).includes(q) || sec.querySelector('h2').textContent.toLowerCase().includes(q);
        row.hidden = !hit;
        any = any || hit;
      });
      sec.hidden = !any;
    });
  }
  $('#search').addEventListener('input', debounce(applySearch, 80));

  function highlight() {
    const secs = $$('section[data-section]', content).filter((x) => !x.hidden);
    let current = secs[0]?.dataset.section;
    for (const sec of secs) if (sec.getBoundingClientRect().top < 140) current = sec.dataset.section;
    $$('[data-nav]', nav).forEach((a) => a.classList.toggle('active', a.dataset.nav === current));
  }
  window.addEventListener('scroll', highlight, { passive: true });
  nav.addEventListener('click', (e) => {
    const a = e.target.closest('[data-nav]');
    if (!a) return;
    e.preventDefault();
    $(`#sec-${a.dataset.nav}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  on('evt:settings-changed', (next) => {
    s = next;
    if (!document.activeElement || document.activeElement === document.body) render();
  });

  call('settings:get').then((data) => {
    s = data;
    render();
    const want = new URLSearchParams(location.search).get('section') || location.hash.slice(1);
    if (want === 'import') location.replace('browser://newtab/?import=1');
    else if (want === 'clear') clearDataDialog();
    else if (want) setTimeout(() => $(`#sec-${want}`)?.scrollIntoView({ block: 'start' }), 0);
    highlight();
  });
})();
