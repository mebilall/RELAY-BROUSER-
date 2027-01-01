/* Tiny helpers shared by every browser:// page. */
(function () {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function call(name, data) {
    if (!window.browser) return Promise.reject(new Error('Browser API unavailable'));
    return window.browser.call(name, data);
  }

  function on(channel, cb) {
    return window.browser?.on(channel, cb);
  }

  let toastTimer = null;
  function toast(message) {
    let el = document.querySelector('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), 3200);
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname;
    } catch {
      return url;
    }
  }

  function fmtBytes(n) {
    if (!n) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
  }

  function favicon(url, fav) {
    if (fav) return `<img class="fav" src="${esc(fav)}" alt="" width="16" height="16">`;
    return icon('globe', 16);
  }

  // Broken favicons fall back to the globe icon (no inline handlers: pages run under a strict CSP).
  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (img instanceof HTMLImageElement && img.classList.contains('fav')) {
        img.replaceWith(document.createRange().createContextualFragment(window.icon('globe', 16)));
      }
    },
    true,
  );

  function debounce(fn, ms) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  function sideNav(active) {
    const items = [
      ['settings', 'Settings', 'settings'],
      ['history', 'History', 'history'],
      ['downloads', 'Downloads', 'download'],
      ['bookmarks', 'Bookmarks', 'bookmark'],
      ['extensions', 'Extensions', 'extension'],
      ['newtab', 'Apps & accounts', 'apps'],
      ['about', 'About Relay', 'info'],
    ];
    return items.map(([page, label, ic]) => `<a href="browser://${page}/" class="${page === active ? 'active' : ''}">${icon(ic, 20)}${label}</a>`).join('');
  }

  Object.assign(window, { $, $$, esc, call, on, toast, hostOf, fmtBytes, favicon, debounce, sideNav });
})();
