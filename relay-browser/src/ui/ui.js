(() => {
  const $ = (sel) => document.querySelector(sel);
  const params = new URLSearchParams(location.search);
  const platform = params.get('platform') || 'win32';
  const incognito = params.get('incognito') === '1';
  document.body.classList.add(`platform-${platform}`);
  if (incognito) document.body.classList.add('incognito', 'dark');

  const PINNED_W = 48;
  const MAX_W = 240;
  const MIN_W = 40;

  const el = {
    strip: $('#tabstrip'),
    scroller: $('#tabs-scroller'),
    tabs: $('#tabs'),
    tabSearch: $('#tab-search-btn'),
    newTab: $('#new-tab-btn'),
    back: $('#back-btn'),
    forward: $('#forward-btn'),
    reload: $('#reload-btn'),
    home: $('#home-btn'),
    omnibox: $('#omnibox'),
    input: $('#omnibox-input'),
    siteInfo: $('#site-info'),
    zoom: $('#zoom-indicator'),
    star: $('#star-btn'),
    accountPill: $('#account-pill'),
    accountLabel: $('#account-label'),
    accountSwitch: $('#account-switch'),
    actions: $('#browser-actions'),
    extensions: $('#extensions-btn'),
    downloads: $('#downloads-btn'),
    menu: $('#menu-btn'),
    bookmarks: $('#bookmarks-bar'),
    top: $('#chrome-top'),
    sad: $('#sad-tab'),
  };

  el.tabSearch.innerHTML = icon('expand', 18);
  el.newTab.innerHTML = icon('add', 20);
  el.back.innerHTML = icon('back', 20);
  el.forward.innerHTML = icon('forward', 20);
  el.reload.innerHTML = icon('reload', 20);
  el.home.innerHTML = icon('home', 20);
  el.star.innerHTML = icon('star', 18);
  el.accountSwitch.innerHTML = icon('swap', 16);
  el.extensions.innerHTML = icon('extension', 20);
  el.downloads.insertAdjacentHTML('afterbegin', icon('download', 20));
  el.menu.innerHTML = icon('more', 20);
  $('#sad-icon').innerHTML = icon('sad', 72);
  if (incognito) {
    const badge = $('#incognito-badge');
    badge.hidden = false;
    badge.innerHTML = icon('incognito', 22);
    el.actions.hidden = true;
    el.extensions.hidden = true;
  }

  let state = { tabs: [], groups: [], activeId: null };
  let settings = {};
  let bookmarksTree = null;
  const tabEls = new Map();
  const chipEls = new Map();
  let lockedWidth = null;

  const rectOf = (node) => node.getBoundingClientRect();
  const activeTab = () => state.tabs.find((t) => t.id === state.activeId) || null;
  const groupById = (gid) => state.groups.find((g) => g.id === gid);

  // ================================================================ state

  function applyState(next) {
    state = next;
    document.body.classList.toggle('dark', incognito || !!next.isDark);
    renderTabs();
    renderToolbar();
    el.sad.hidden = !activeTab()?.crashed;
  }

  function applySettings(next) {
    settings = next;
    el.home.hidden = !settings.showHomeButton;
    el.bookmarks.classList.toggle('hidden', !settings.showBookmarksBar);
    const engine = settings.engines?.[settings.searchEngine] || 'Google';
    el.input.placeholder = `Search ${engine} or type a URL`;
    reportTop();
  }

  // ================================================================ tab strip

  function renderTabs() {
    const order = [];
    let prevGroup = null;
    const visibleTabs = [];
    for (const t of state.tabs) {
      if (t.groupId && t.groupId !== prevGroup) {
        const g = groupById(t.groupId);
        if (g) order.push(renderChip(g));
      }
      prevGroup = t.groupId;
      const node = renderTab(t);
      order.push(node);
      const collapsed = t.groupId && groupById(t.groupId)?.collapsed;
      node.classList.toggle('collapsed-hidden', !!collapsed);
      if (!collapsed) visibleTabs.push(node);
    }
    visibleTabs.forEach((n, i) => n.classList.toggle('first', i === 0));

    order.forEach((node, i) => {
      if (el.tabs.children[i] !== node) el.tabs.insertBefore(node, el.tabs.children[i] || null);
    });
    while (el.tabs.children.length > order.length) el.tabs.lastChild.remove();
    for (const [id, node] of tabEls) if (!node.isConnected) tabEls.delete(id);
    for (const [id, node] of chipEls) if (!node.isConnected) chipEls.delete(id);
    layoutTabWidths();
    const active = tabEls.get(state.activeId);
    if (active && !drag) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function renderChip(g) {
    let chip = chipEls.get(g.id);
    if (!chip) {
      chip = document.createElement('button');
      chip.className = 'group-chip';
      chip.dataset.gid = g.id;
      chip.addEventListener('click', () => shell.cmd('group-collapse', { gid: g.id }));
      chip.addEventListener('dblclick', () => openGroupEditor(g.id));
      chip.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        shell.cmd('group-menu', { gid: g.id, x: e.clientX, y: e.clientY });
      });
      chipEls.set(g.id, chip);
    }
    const count = state.tabs.filter((t) => t.groupId === g.id).length;
    chip.style.setProperty('--gc', `var(--${g.color})`);
    chip.classList.toggle('empty', !g.title && !g.collapsed);
    chip.innerHTML = g.title ? `<span>${escapeHtml(g.title)}</span>${g.collapsed ? `<span class="chip-count">${count}</span>` : ''}` : g.collapsed ? `<span class="chip-count">${count}</span>` : '';
    chip.title = `${g.title || 'Unnamed group'} — ${count} tab${count === 1 ? '' : 's'}. Click to ${g.collapsed ? 'expand' : 'collapse'}, right-click for options`;
    chip.setAttribute('aria-expanded', String(!g.collapsed));
    return chip;
  }

  function renderTab(t) {
    let node = tabEls.get(t.id);
    if (!node) {
      node = createTabEl(t.id);
      tabEls.set(t.id, node);
    }
    const active = t.id === state.activeId;
    node.classList.toggle('active', active);
    node.classList.toggle('pinned', !!t.pinned);
    node.classList.toggle('crashed', !!t.crashed);
    node.setAttribute('aria-selected', String(active));
    node.setAttribute('aria-label', t.title);

    const fav = node.querySelector('.favicon-wrap');
    const accountKey = t.account ? `${t.account.id}|${t.account.color}` : '';
    const favKey = `${t.loading}|${t.crashed}|${t.favicon}|${t.internal}|${accountKey}`;
    if (fav.dataset.key !== favKey) {
      fav.dataset.key = favKey;
      let inner;
      if (t.loading) inner = '<div class="spinner"></div>';
      else if (t.crashed) inner = icon('sad', 16);
      else if (t.favicon) inner = `<img src="${escapeAttr(t.favicon)}" alt="" draggable="false">`;
      else if (t.internal) inner = icon(t.url.startsWith('browser://newtab') ? 'apps' : 'settings', 16);
      else inner = icon('globe', 16);
      if (t.account) {
        const letter = (t.account.label.replace(/[^a-z0-9]/gi, '')[0] || '?').toUpperCase();
        inner += `<span class="acct-badge" style="background:${escapeAttr(t.account.color)}" title="${escapeAttr(t.account.label)}">${escapeHtml(letter)}</span>`;
      }
      fav.innerHTML = inner;
      const img = fav.querySelector('img');
      if (img) img.addEventListener('error', () => img.replaceWith(htmlToNode(icon('globe', 16))), { once: true });
    }

    const title = node.querySelector('.tab-title');
    if (title.textContent !== t.title) title.textContent = t.title;

    const audio = node.querySelector('.tab-audio');
    const showAudio = t.audible || t.muted;
    audio.hidden = !showAudio;
    if (showAudio) {
      const key = t.muted ? 'muted' : 'volume';
      if (audio.dataset.key !== key) {
        audio.dataset.key = key;
        audio.innerHTML = icon(key, 14);
        audio.title = t.muted ? 'Unmute site' : 'Mute site';
        audio.setAttribute('aria-label', audio.title);
      }
    }

    const line = node.querySelector('.group-line');
    const g = t.groupId && groupById(t.groupId);
    line.hidden = !g;
    if (g) line.style.setProperty('--gc', `var(--${g.color})`);
    node.dataset.group = t.groupId || '';
    return node;
  }

  function createTabEl(id) {
    const node = document.createElement('div');
    node.className = 'tab';
    node.dataset.id = id;
    node.setAttribute('role', 'tab');
    node.innerHTML = `<div class="tab-bg"></div>
      <div class="tab-inner">
        <div class="favicon-wrap"></div>
        <div class="tab-title"></div>
        <button class="tab-audio" hidden></button>
        <button class="tab-close" title="Close tab" aria-label="Close tab">${icon('close', 14)}</button>
      </div>
      <div class="group-line" hidden></div>`;

    const close = node.querySelector('.tab-close');
    close.addEventListener('pointerdown', (e) => e.stopPropagation());
    close.addEventListener('click', (e) => {
      e.stopPropagation();
      closeWithLock(id);
    });
    const audio = node.querySelector('.tab-audio');
    audio.addEventListener('pointerdown', (e) => e.stopPropagation());
    audio.addEventListener('click', (e) => {
      e.stopPropagation();
      shell.cmd('mute', { id });
    });

    node.addEventListener('pointerdown', (e) => onTabPointerDown(e, id, node));
    node.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        closeWithLock(id);
      }
    });
    node.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault();
    });
    node.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      hideHover();
      shell.cmd('tab-menu', { id, x: e.clientX, y: e.clientY });
    });
    node.addEventListener('mouseenter', () => scheduleHover(id, node));
    node.addEventListener('mouseleave', () => cancelHover());
    return node;
  }

  function closeWithLock(id) {
    const t = state.tabs.find((x) => x.id === id);
    const last = state.tabs.filter((x) => !x.pinned).slice(-1)[0];
    if (t && !t.pinned && last && last.id !== id) {
      const node = tabEls.get(id);
      if (node) lockedWidth = node.getBoundingClientRect().width;
    }
    hideHover();
    shell.cmd('close', { id });
  }

  el.strip.addEventListener('mouseleave', () => {
    if (lockedWidth !== null) {
      lockedWidth = null;
      layoutTabWidths();
    }
  });

  function layoutTabWidths() {
    const visible = state.tabs.filter((t) => !(t.groupId && groupById(t.groupId)?.collapsed));
    const pinned = visible.filter((t) => t.pinned).length;
    const normal = visible.length - pinned;
    let reserved = 0;
    for (const child of el.strip.children) {
      if (child === el.scroller || child.classList.contains('strip-drag') || child.hidden) continue;
      const cs = getComputedStyle(child);
      reserved += child.getBoundingClientRect().width + parseFloat(cs.marginLeft) + parseFloat(cs.marginRight);
    }
    reserved += 24 + parseFloat(getComputedStyle(el.strip).paddingLeft);
    let chipsW = 0;
    for (const chip of chipEls.values()) {
      if (!chip.isConnected) continue;
      const cs = getComputedStyle(chip);
      chipsW += chip.getBoundingClientRect().width + parseFloat(cs.marginLeft) + parseFloat(cs.marginRight);
    }
    const available = el.strip.clientWidth - reserved - chipsW - pinned * PINNED_W;
    let width = normal ? Math.floor(available / normal) : MAX_W;
    width = Math.max(MIN_W, Math.min(MAX_W, width));
    if (lockedWidth !== null) width = Math.min(Math.max(width, MIN_W), lockedWidth);
    for (const t of state.tabs) {
      const node = tabEls.get(t.id);
      if (!node) continue;
      const w = t.pinned ? PINNED_W : width;
      const px = `${w}px`;
      if (node.style.width !== px) node.style.width = px;
      node.classList.toggle('narrow', !t.pinned && w <= 76);
      node.classList.toggle('tiny', !t.pinned && w <= 48);
    }
  }

  new ResizeObserver(() => {
    layoutTabWidths();
    reportAnchors();
  }).observe(el.strip);

  // ---------------------------------------------------------------- drag to reorder / detach

  let drag = null;

  function onTabPointerDown(e, id, node) {
    if (e.button !== 0) return;
    hideHover();
    if (id !== state.activeId) shell.cmd('activate', { id });
    drag = { id, node, startX: e.clientX, startY: e.clientY, pointerId: e.pointerId, started: false, detach: false };
    node.setPointerCapture(e.pointerId);
    node.addEventListener('pointermove', onTabPointerMove);
    node.addEventListener('pointerup', onTabPointerUp, { once: true });
    node.addEventListener('pointercancel', onTabPointerUp, { once: true });
  }

  function startDrag() {
    const t = state.tabs.find((x) => x.id === drag.id);
    if (!t) return false;
    const zone = state.tabs.filter((x) => !!x.pinned === !!t.pinned && !(x.groupId && groupById(x.groupId)?.collapsed));
    drag.tab = t;
    drag.zone = zone.map((x) => {
      const n = tabEls.get(x.id);
      const r = n.getBoundingClientRect();
      return { t: x, node: n, left: r.left, width: r.width, center: r.left + r.width / 2 };
    });
    drag.self = drag.zone.find((z) => z.t.id === drag.id);
    drag.fromPos = drag.zone.indexOf(drag.self);
    drag.toPos = drag.fromPos;
    drag.minDx = drag.zone[0].left - drag.self.left;
    drag.maxDx = drag.zone[drag.zone.length - 1].left + drag.zone[drag.zone.length - 1].width - (drag.self.left + drag.self.width);
    drag.started = true;
    el.tabs.classList.add('tabs-dragging');
    drag.node.classList.add('dragging');
    for (const z of drag.zone) if (z !== drag.self) z.node.style.transition = 'transform 0.15s ease';
    return true;
  }

  function onTabPointerMove(e) {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.started) {
      if (Math.abs(dx) < 5 && Math.abs(dy) < 12) return;
      if (!startDrag()) return;
    }
    const clamped = Math.max(drag.minDx, Math.min(drag.maxDx, dx));
    drag.node.style.transform = `translateX(${clamped}px)`;
    const stripBottom = el.strip.getBoundingClientRect().bottom;
    drag.detach = state.tabs.length > 1 && (e.clientY > stripBottom + 60 || e.clientY < -40);
    drag.node.style.opacity = drag.detach ? '0.55' : '';

    const center = drag.self.center + clamped;
    let toPos = 0;
    for (const z of drag.zone) if (z !== drag.self && z.center < center) toPos++;
    drag.toPos = toPos;
    const others = drag.zone.filter((z) => z !== drag.self);
    others.forEach((z, i) => {
      const originalPos = drag.zone.indexOf(z);
      let shift = 0;
      if (drag.fromPos < toPos && originalPos > drag.fromPos && i < toPos) shift = -drag.self.width;
      if (drag.fromPos > toPos && originalPos < drag.fromPos && i >= toPos) shift = drag.self.width;
      z.node.style.transform = shift ? `translateX(${shift}px)` : '';
    });
  }

  function onTabPointerUp() {
    if (!drag) return;
    const d = drag;
    drag = null;
    d.node.removeEventListener('pointermove', onTabPointerMove);
    try {
      d.node.releasePointerCapture(d.pointerId);
    } catch {}
    if (!d.started) return;
    el.tabs.classList.remove('tabs-dragging');
    d.node.classList.remove('dragging');
    d.node.style.opacity = '';
    for (const z of d.zone) {
      z.node.style.transform = '';
      z.node.style.transition = '';
    }
    if (d.detach) {
      shell.cmd('detach', { id: d.id });
      return;
    }
    if (d.toPos === d.fromPos) return;
    const others = d.zone.filter((z) => z !== d.self).map((z) => z.t);
    const stateIndex = (t) => state.tabs.findIndex((x) => x.id === t.id);
    const selfIndex = stateIndex(d.tab);
    const afterRemoval = (t) => stateIndex(t) - (stateIndex(t) > selfIndex ? 1 : 0);
    const index = d.toPos < others.length ? afterRemoval(others[d.toPos]) : afterRemoval(others[others.length - 1]) + 1;
    const left = others[d.toPos - 1];
    const right = others[d.toPos];
    let groupId = null;
    if (left && right && left.groupId && left.groupId === right.groupId) groupId = left.groupId;
    else if (d.tab.groupId && (left?.groupId === d.tab.groupId || right?.groupId === d.tab.groupId)) groupId = d.tab.groupId;
    shell.cmd('move', { id: d.id, index, groupId });
  }

  // ---------------------------------------------------------------- hover cards

  let hoverTimer = null;
  let hoverShown = false;
  let hoverLeaveTimer = null;

  function scheduleHover(id, node) {
    if (drag) return;
    clearTimeout(hoverTimer);
    clearTimeout(hoverLeaveTimer);
    const show = () => {
      const r = rectOf(node);
      hoverShown = true;
      shell.cmd('hover', { id, rect: { x: Math.round(r.left), y: Math.round(r.bottom + 4) } });
    };
    if (hoverShown) show();
    else hoverTimer = setTimeout(show, 550);
  }

  function cancelHover() {
    clearTimeout(hoverTimer);
    clearTimeout(hoverLeaveTimer);
    hoverLeaveTimer = setTimeout(hideHover, 80);
  }

  function hideHover() {
    clearTimeout(hoverTimer);
    if (hoverShown) shell.cmd('hover-end');
    hoverShown = false;
  }

  // ---------------------------------------------------------------- strip buttons

  el.newTab.addEventListener('click', () => shell.cmd('new-tab'));
  el.tabSearch.addEventListener('click', openTabSearch);

  function openTabSearch() {
    const r = rectOf(el.tabSearch);
    shell.cmd('tab-search', { x: Math.round(r.left), y: Math.round(r.bottom + 6) });
  }

  function openGroupEditor(gid, attempt = 0) {
    const chip = chipEls.get(gid);
    if (!chip || !chip.isConnected) {
      if (attempt < 10) requestAnimationFrame(() => openGroupEditor(gid, attempt + 1));
      return;
    }
    const r = rectOf(chip);
    shell.cmd('group-editor', { gid, x: Math.round(r.left), y: Math.round(r.bottom + 6) });
  }

  // ================================================================ toolbar

  function renderToolbar() {
    const t = activeTab();
    el.back.disabled = !t?.canGoBack;
    el.forward.disabled = !t?.canGoForward;
    const loading = !!t?.loading;
    if (el.reload.dataset.loading !== String(loading)) {
      el.reload.dataset.loading = String(loading);
      el.reload.innerHTML = icon(loading ? 'close' : 'reload', 20);
      el.reload.title = loading ? 'Stop loading this page' : 'Reload this page (Ctrl+R)';
      el.reload.setAttribute('aria-label', loading ? 'Stop' : 'Reload');
    }
    if (!omni.editing) el.input.value = displayUrl(t?.url || '');

    // Site info chip
    let key = 'none';
    if (t) {
      if (t.url.startsWith('browser://')) key = 'internal';
      else if (t.failed || /^http:/.test(t.url)) key = 'insecure';
      else if (/^https:/.test(t.url)) key = 'secure';
      else key = 'info';
    }
    const isNewTab = !!t?.url.startsWith('browser://newtab');
    if (el.siteInfo.dataset.key !== key) {
      el.siteInfo.dataset.key = key;
      el.siteInfo.classList.toggle('insecure', key === 'insecure');
      el.siteInfo.innerHTML =
        key === 'secure'
          ? icon('tune', 18)
          : key === 'insecure'
            ? `${icon('warning', 16)}<span class="label">Not secure</span>`
            : key === 'internal'
              ? `${icon('apps', 16)}<span class="label">Relay</span>`
              : icon(key === 'none' ? 'search' : 'info', 18);
    }
    el.siteInfo.hidden = isNewTab && !omni.editing;

    el.star.hidden = !t || isNewTab;
    el.star.classList.toggle('on', !!state.bookmarked);
    el.star.innerHTML = icon(state.bookmarked ? 'starFilled' : 'star', 18);
    el.star.title = state.bookmarked ? 'Edit bookmark for this tab (Ctrl+D)' : 'Bookmark this tab (Ctrl+D)';

    el.zoom.hidden = !t || t.zoom === 100;
    if (t && t.zoom !== 100) {
      el.zoom.innerHTML = icon('zoomIn', 18);
      el.zoom.title = `Zoom: ${t.zoom}%`;
    }

    if (t?.account && !incognito) {
      el.accountPill.hidden = false;
      el.accountPill.style.setProperty('--acct', t.account.color);
      const letter = (t.account.label.replace(/[^a-z0-9]/gi, '')[0] || '?').toUpperCase();
      el.accountLabel.innerHTML = `<span class="dot">${escapeHtml(letter)}</span><span>${escapeHtml(t.account.label)}</span>`;
    } else {
      el.accountPill.hidden = true;
    }

    el.downloads.hidden = !state.hasDownloads;
    el.downloads.classList.toggle('active', state.downloadsActive > 0);
    el.downloads.style.setProperty('--p', state.downloadsActive > 0 ? 35 : 0);

    if (!incognito && state.partition && state.partition.startsWith('persist:')) {
      if (el.actions.getAttribute('partition') !== state.partition) el.actions.setAttribute('partition', state.partition);
    }
    reportAnchors();
  }

  function displayUrl(url) {
    if (!url || url.startsWith('browser://newtab')) return '';
    if (url.startsWith('browser://')) return url.replace(/\/$/, '');
    try {
      const u = new URL(url);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        let s = u.host + (u.pathname === '/' ? '' : u.pathname) + u.search + u.hash;
        try {
          s = decodeURI(s);
        } catch {}
        return s;
      }
    } catch {}
    return url;
  }

  function editUrl(url) {
    if (!url || url.startsWith('browser://newtab')) return '';
    return url;
  }

  // Back / forward with long-press history
  function navButton(button, direction) {
    let timer = null;
    let longPressed = false;
    const showHistory = () => {
      longPressed = true;
      const r = rectOf(button);
      shell.cmd('nav-history', { direction, x: Math.round(r.left), y: Math.round(r.bottom) });
    };
    button.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || button.disabled) return;
      longPressed = false;
      timer = setTimeout(showHistory, 500);
    });
    button.addEventListener('pointerup', () => clearTimeout(timer));
    button.addEventListener('pointerleave', () => clearTimeout(timer));
    button.addEventListener('click', () => {
      if (!longPressed) shell.cmd(direction);
    });
    button.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (!button.disabled) showHistory();
    });
  }
  navButton(el.back, 'back');
  navButton(el.forward, 'forward');

  el.reload.addEventListener('click', (e) => {
    if (activeTab()?.loading) shell.cmd('stop');
    else shell.cmd('reload', { hard: e.shiftKey || e.ctrlKey });
  });
  el.home.addEventListener('click', () => shell.cmd('home'));
  el.siteInfo.addEventListener('click', () => {
    const r = rectOf(el.siteInfo);
    shell.cmd('site-info', { x: Math.round(r.left), y: Math.round(r.bottom + 8) });
  });
  el.star.addEventListener('click', bookmarkCurrent);
  el.zoom.addEventListener('click', () => shell.cmd('zoom-bubble'));
  el.accountLabel.addEventListener('click', () => {
    const r = rectOf(el.accountLabel);
    shell.cmd('account-menu', { id: state.activeId, x: Math.round(r.left), y: Math.round(r.bottom + 6) });
  });
  el.accountSwitch.addEventListener('click', () => {
    const t = activeTab();
    if (t?.appId) shell.cmd('switch-account', { appId: t.appId, tabId: t.id });
  });
  el.extensions.addEventListener('click', () => {
    const r = rectOf(el.extensions);
    shell.cmd('extensions-menu', { x: Math.round(r.right - 300), y: Math.round(r.bottom + 4) });
  });
  el.downloads.addEventListener('click', openDownloads);
  el.menu.addEventListener('click', openAppMenu);

  function openDownloads() {
    const r = rectOf(el.downloads);
    shell.cmd('downloads', { x: Math.round(r.right), y: Math.round(r.bottom + 6) });
  }

  function openAppMenu() {
    const r = rectOf(el.menu);
    shell.cmd('app-menu', { x: Math.round(r.right - 300), y: Math.round(r.bottom + 2) });
  }

  function bookmarkCurrent() {
    const r = rectOf(el.star.hidden ? el.menu : el.star);
    shell.cmd('bookmark-toggle', { x: Math.round(r.right + 8), y: Math.round(r.bottom + 8) });
  }

  $('#sad-reload').addEventListener('click', () => shell.cmd('reload'));

  // ================================================================ omnibox

  const omni = {
    editing: false,
    userText: '',
    items: [],
    localItems: [],
    remoteItems: [],
    remoteFor: '',
    selected: 0,
    inline: null,
    open: false,
    queryId: 0,
    remoteTimer: null,
  };

  el.input.addEventListener('mousedown', (e) => {
    if (document.activeElement !== el.input) {
      e.preventDefault();
      el.input.focus();
    }
  });

  el.input.addEventListener('focus', () => {
    el.omnibox.classList.add('focused');
    hideHover();
    if (!omni.editing) el.input.value = editUrl(activeTab()?.url || '');
    el.siteInfo.hidden = false;
    requestAnimationFrame(() => el.input.select());
  });

  el.input.addEventListener('blur', () => {
    setTimeout(() => {
      if (document.activeElement === el.input) return;
      el.omnibox.classList.remove('focused');
      hideDropdown();
      omni.editing = false;
      omni.inline = null;
      renderToolbar();
    }, 160);
  });

  el.input.addEventListener('input', (e) => {
    omni.editing = true;
    const value = el.input.value;
    omni.userText = value;
    const deleting = typeof e.inputType === 'string' && e.inputType.startsWith('delete');
    runQuery(value, !deleting);
  });

  function runQuery(text, allowInline) {
    const id = ++omni.queryId;
    if (!text.trim()) {
      omni.inline = null;
      omni.items = [];
      hideDropdown();
      return;
    }
    shell.query(text).then((res) => {
      if (!res || id !== omni.queryId) return;
      omni.localItems = res.items || [];
      omni.inline = null;
      const inline = res.inline;
      if (allowInline && inline && inline.text.toLowerCase().startsWith(text.toLowerCase()) && inline.text.length > text.length) {
        const caretAtEnd = el.input.selectionStart === el.input.value.length;
        if (caretAtEnd && el.input.value === text) {
          el.input.value = text + inline.text.slice(text.length);
          el.input.setSelectionRange(text.length, el.input.value.length);
          omni.inline = inline;
        }
      } else if (inline && inline.text.toLowerCase() === text.toLowerCase()) {
        omni.inline = inline;
      }
      if (omni.remoteFor !== text) omni.remoteItems = omni.remoteItems.filter((r) => r.title.toLowerCase().startsWith(text.toLowerCase()));
      mergeItems();
      omni.selected = 0;
      showDropdown();
    });
    clearTimeout(omni.remoteTimer);
    omni.remoteTimer = setTimeout(() => {
      shell.remote(text).then((items) => {
        if (id !== omni.queryId) return;
        omni.remoteItems = items || [];
        omni.remoteFor = text;
        const keep = omni.selected;
        mergeItems();
        omni.selected = Math.min(keep, omni.items.length - 1);
        showDropdown();
      });
    }, 90);
  }

  function mergeItems() {
    const [first, ...rest] = omni.localItems;
    const apps = rest.filter((i) => i.type === 'app');
    const others = rest.filter((i) => i.type !== 'app');
    const seen = new Set(omni.localItems.map((i) => (i.type === 'search' ? i.title.toLowerCase() : '')));
    const remote = omni.remoteItems.filter((r) => !seen.has(r.title.toLowerCase())).slice(0, 4);
    omni.items = [first, ...apps, ...remote, ...others].filter(Boolean).slice(0, 8);
  }

  function showDropdown() {
    if (!omni.items.length || document.activeElement !== el.input) return hideDropdown();
    const r = rectOf(el.omnibox);
    omni.open = true;
    el.omnibox.setAttribute('aria-expanded', 'true');
    shell.cmd('omnibox-dropdown', {
      rect: { x: Math.round(r.left), y: Math.round(r.bottom + 4), width: Math.round(r.width) },
      data: { items: omni.items, selected: omni.selected, text: omni.userText, dark: document.body.classList.contains('dark') },
    });
  }

  function hideDropdown() {
    if (!omni.open) return;
    omni.open = false;
    el.omnibox.setAttribute('aria-expanded', 'false');
    shell.cmd('omnibox-hide');
  }

  function previewSelection() {
    const item = omni.items[omni.selected];
    if (!item) return;
    if (omni.selected === 0 && item.default) {
      el.input.value = omni.inline ? omni.userText + omni.inline.text.slice(omni.userText.length) : omni.userText;
      if (omni.inline) el.input.setSelectionRange(omni.userText.length, el.input.value.length);
    } else {
      el.input.value = item.type === 'search' ? item.title : item.url;
    }
  }

  function navigateItem(item, disposition) {
    if (!item) return;
    if (item.appId) shell.cmd('navigate', { input: item.url, disposition, inline: { url: item.url, appId: item.appId } });
    else shell.cmd('navigate', { input: item.url, disposition, inline: { url: item.url } });
    finishEditing();
  }

  function commit(disposition) {
    const item = omni.open ? omni.items[omni.selected] : null;
    if (item && !(omni.selected === 0 && item.default)) return navigateItem(item, disposition);
    const value = el.input.value;
    if (omni.inline) {
      const completed = omni.userText + omni.inline.text.slice(omni.userText.length);
      if (value.toLowerCase() === completed.toLowerCase()) {
        shell.cmd('navigate', { input: value, disposition, inline: omni.inline });
        return finishEditing();
      }
    }
    if (!value.trim()) return;
    shell.cmd('navigate', { input: value, disposition });
    finishEditing();
  }

  function finishEditing() {
    omni.editing = false;
    omni.inline = null;
    hideDropdown();
    el.input.blur();
  }

  el.input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (!omni.open || !omni.items.length) return;
        e.preventDefault();
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        omni.selected = (omni.selected + dir + omni.items.length) % omni.items.length;
        previewSelection();
        showDropdown();
        return;
      }
      case 'Enter': {
        e.preventDefault();
        if (e.ctrlKey && /^[a-z0-9-]+$/i.test(omni.userText.trim())) {
          el.input.value = `www.${omni.userText.trim()}.com`;
          omni.inline = null;
          omni.open = false;
          return commit('current');
        }
        return commit(e.altKey ? 'new-tab' : e.shiftKey ? 'new-tab' : 'current');
      }
      case 'Escape': {
        e.preventDefault();
        if (omni.open) {
          hideDropdown();
          el.input.value = omni.userText;
          omni.inline = null;
          return;
        }
        if (omni.editing) {
          omni.editing = false;
          el.input.value = editUrl(activeTab()?.url || '');
          el.input.select();
          return;
        }
        shell.cmd('focus-content');
        return;
      }
      case 'Tab': {
        if (omni.inline && el.input.selectionEnd === el.input.value.length && el.input.selectionStart !== el.input.selectionEnd) {
          e.preventDefault();
          el.input.setSelectionRange(el.input.value.length, el.input.value.length);
          omni.userText = el.input.value;
        }
        return;
      }
      case 'Delete': {
        const item = omni.items[omni.selected];
        if (e.shiftKey && omni.open && item?.type === 'history') {
          e.preventDefault();
          shell.cmd('omnibox-remove', { url: item.url });
          omni.localItems = omni.localItems.filter((i) => i !== item);
          mergeItems();
          omni.selected = Math.min(omni.selected, omni.items.length - 1);
          showDropdown();
        }
        return;
      }
      default:
    }
  });

  shell.on('ui:omnibox-select', ({ index, disposition }) => {
    const item = omni.items[index];
    if (!item) return;
    omni.selected = index;
    if (index === 0 && item.default) return commit(disposition || 'current');
    navigateItem(item, disposition || 'current');
  });
  shell.on('ui:omnibox-dropdown-hidden', () => {
    omni.open = false;
  });
  shell.on('ui:omnibox-refresh', () => runQuery(omni.userText, false));
  shell.on('ui:focus-omnibox', ({ select, text } = {}) => {
    el.input.focus();
    if (typeof text === 'string' && text) {
      el.input.value = text;
      omni.editing = true;
      omni.userText = text;
    }
    if (select !== false) requestAnimationFrame(() => el.input.select());
  });

  // ================================================================ bookmarks bar

  function renderBookmarks() {
    const bar = el.bookmarks;
    bar.textContent = '';
    if (!bookmarksTree) return;
    const items = bookmarksTree.bar.children;
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'bm-empty';
      empty.innerHTML = `<span>For quick access, place your bookmarks here on the bookmarks bar.</span><button type="button">Import bookmarks now\u2026</button>`;
      empty.querySelector('button').addEventListener('click', () => shell.cmd('open-internal', { url: 'browser://settings/?section=import' }));
      bar.appendChild(empty);
      return;
    }
    items.forEach((node, index) => {
      const b = document.createElement('button');
      b.className = 'bm';
      b.draggable = true;
      b.dataset.id = node.id;
      b.title = node.type === 'url' ? `${node.title}\n${node.url}` : node.title;
      if (node.type === 'folder') b.innerHTML = `${icon('folder', 16)}<span>${escapeHtml(node.title)}</span>`;
      else {
        const fav = node.favicon ? `<img src="${escapeAttr(node.favicon)}" alt="">` : icon('globe', 16);
        b.innerHTML = `${fav}${node.title ? `<span>${escapeHtml(node.title)}</span>` : ''}`;
        const img = b.querySelector('img');
        if (img) img.addEventListener('error', () => img.replaceWith(htmlToNode(icon('globe', 16))), { once: true });
      }
      b.addEventListener('click', (e) => {
        if (node.type === 'folder') {
          const r = rectOf(b);
          return shell.cmd('bookmark-folder', { bookmarkId: node.id, x: Math.round(r.left), y: Math.round(r.bottom + 2) });
        }
        shell.cmd('bookmark-open', { bookmarkId: node.id, disposition: e.ctrlKey || e.metaKey ? 'background' : e.shiftKey ? 'new-tab' : 'current' });
      });
      b.addEventListener('auxclick', (e) => {
        if (e.button === 1 && node.type === 'url') shell.cmd('bookmark-open', { bookmarkId: node.id, disposition: 'background' });
      });
      b.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        shell.cmd('bookmark-menu', { bookmarkId: node.id, x: e.clientX, y: e.clientY });
      });
      b.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('application/x-relay-bookmark', node.id);
        if (node.url) e.dataTransfer.setData('text/uri-list', node.url);
        e.dataTransfer.effectAllowed = 'move';
      });
      b.addEventListener('dragover', (e) => {
        e.preventDefault();
        bar.querySelectorAll('.drop-before').forEach((x) => x.classList.remove('drop-before'));
        b.classList.add('drop-before');
      });
      b.addEventListener('dragleave', () => b.classList.remove('drop-before'));
      b.addEventListener('drop', (e) => {
        e.preventDefault();
        b.classList.remove('drop-before');
        const id = e.dataTransfer.getData('application/x-relay-bookmark');
        if (id && id !== node.id) {
          const from = items.findIndex((x) => x.id === id);
          shell.cmd('bookmark-move', { bookmarkId: id, parentId: 'bar', index: from >= 0 && from < index ? index - 1 : index });
        } else if (!id) {
          const url = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
          if (url) shell.cmd('bookmark-drop-url', { url: url.split('\n')[0].trim(), index });
        }
      });
      bar.appendChild(b);
    });
    bar.addEventListener('dragover', (e) => e.preventDefault());
    bar.ondrop = (e) => {
      if (e.target !== bar) return;
      e.preventDefault();
      const id = e.dataTransfer.getData('application/x-relay-bookmark');
      if (id) shell.cmd('bookmark-move', { bookmarkId: id, parentId: 'bar', index: items.length });
      else {
        const url = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
        if (url) shell.cmd('bookmark-drop-url', { url: url.split('\n')[0].trim() });
      }
    };
  }

  // ================================================================ layout reporting

  function reportTop() {
    const h = Math.round(el.top.getBoundingClientRect().height);
    document.documentElement.style.setProperty('--content-top', `${h}px`);
    shell.cmd('top-height', { height: h });
  }
  new ResizeObserver(reportTop).observe(el.top);

  let anchorsKey = '';
  function reportAnchors() {
    const r = rectOf(el.omnibox);
    const anchors = { omniboxEnd: { x: Math.round(r.right), y: Math.round(r.bottom + 8) } };
    const key = JSON.stringify(anchors);
    if (key === anchorsKey) return;
    anchorsKey = key;
    shell.cmd('anchors', anchors);
  }

  // ================================================================ events from main

  shell.on('ui:state', applyState);
  shell.on('ui:window-state', ({ maximized, fullscreen }) => {
    document.body.classList.toggle('maximized', maximized);
    document.body.classList.toggle('fullscreen', fullscreen);
    requestAnimationFrame(() => {
      layoutTabWidths();
      reportTop();
    });
  });
  shell.on('evt:settings-changed', applySettings);
  shell.on('evt:bookmarks-changed', (tree) => {
    bookmarksTree = tree;
    renderBookmarks();
  });
  shell.on('ui:open-group-editor', (gid) => openGroupEditor(gid));
  shell.on('ui:open-tab-search', openTabSearch);
  shell.on('ui:open-app-menu', openAppMenu);
  shell.on('ui:bookmark-current', bookmarkCurrent);
  shell.on('ui:edit-bookmark', (id) => {
    const node = el.bookmarks.querySelector(`.bm[data-id="${CSS.escape(id)}"]`) || el.star;
    const r = rectOf(node);
    shell.cmd('edit-bookmark', { bookmarkId: id, x: Math.round(r.left), y: Math.round(r.bottom + 6) });
  });
  shell.on('ui:download-started', () => {
    el.downloads.hidden = false;
    el.downloads.classList.remove('pulse');
    void el.downloads.offsetWidth;
    el.downloads.classList.add('pulse');
    requestAnimationFrame(openDownloads);
  });

  // ================================================================ helpers

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  function escapeAttr(s) {
    return escapeHtml(s);
  }
  function htmlToNode(html) {
    const t = document.createElement('template');
    t.innerHTML = html;
    return t.content.firstChild;
  }

  // ================================================================ boot

  shell.init().then((data) => {
    if (!data) return;
    bookmarksTree = data.bookmarks;
    applySettings(data.settings);
    applyState(data.state);
    renderBookmarks();
    reportTop();
    reportAnchors();
  });
})();
