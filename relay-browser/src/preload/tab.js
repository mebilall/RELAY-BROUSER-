const { contextBridge, ipcRenderer } = require('electron');

// ---------------------------------------------------------------------------
// browser:// pages get a small, allow-listed API. Regular websites get nothing.
// ---------------------------------------------------------------------------
if (location.protocol === 'browser:') {
  const EVENTS = new Set(['evt:apps-changed', 'evt:history-changed', 'evt:bookmarks-changed', 'evt:downloads-changed', 'evt:extensions-changed', 'evt:settings-changed']);
  contextBridge.exposeInMainWorld('browser', {
    call: (name, data) => ipcRenderer.invoke('internal', String(name), data ?? {}),
    on: (channel, callback) => {
      if (!EVENTS.has(channel)) throw new Error(`Unknown channel ${channel}`);
      const listener = (_e, payload) => callback(payload);
      ipcRenderer.on(channel, listener);
      return () => ipcRenderer.removeListener(channel, listener);
    },
  });
}

// ---------------------------------------------------------------------------
// Two-finger swipe (precision touchpad) to go back / forward, with Chrome's
// arrow bubble that follows your fingers.
// ---------------------------------------------------------------------------
(function swipeNavigation() {
  if (window.top !== window) return;
  let enabled = true;
  ipcRenderer
    .invoke('tab:config')
    .then((cfg) => {
      enabled = !!cfg?.swipe;
    })
    .catch(() => {});

  const THRESHOLD = 180;
  let dx = 0;
  let endTimer = null;
  let bubble = null;
  let arrow = null;

  function canScroll(el, direction) {
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      if (!(node instanceof Element)) continue;
      const style = getComputedStyle(node);
      if (!/(auto|scroll)/.test(style.overflowX) || node.scrollWidth <= node.clientWidth) continue;
      if (direction < 0 ? node.scrollLeft > 0 : node.scrollLeft + node.clientWidth < node.scrollWidth - 1) return true;
    }
    const root = document.scrollingElement || document.documentElement;
    if (!root) return false;
    return direction < 0 ? root.scrollLeft > 0 : root.scrollLeft + root.clientWidth < root.scrollWidth - 1;
  }

  function ensureBubble() {
    if (bubble) return;
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>
      .b{position:fixed;top:50%;width:48px;height:48px;margin-top:-24px;border-radius:50%;display:flex;align-items:center;justify-content:center;
        background:#e8f0fe;color:#1a73e8;box-shadow:0 1px 3px rgba(0,0,0,.3);transition:background .12s,color .12s;opacity:0}
      .b.ready{background:#1a73e8;color:#fff}
      svg{width:24px;height:24px}
    </style><div class="b"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"/></svg></div>`;
    bubble = host;
    arrow = root.querySelector('.b');
    (document.body || document.documentElement).appendChild(host);
  }

  function render() {
    ensureBubble();
    const progress = Math.min(1, Math.abs(dx) / THRESHOLD);
    const back = dx < 0;
    arrow.style.opacity = String(Math.min(1, progress * 1.4));
    arrow.style.left = back ? `${-48 + progress * 72}px` : '';
    arrow.style.right = back ? '' : `${-48 + progress * 72}px`;
    arrow.style.transform = back ? '' : 'scaleX(-1)';
    arrow.classList.toggle('ready', progress >= 1);
  }

  function finish() {
    if (Math.abs(dx) >= THRESHOLD) ipcRenderer.send('tab:swipe', dx < 0 ? 'back' : 'forward');
    dx = 0;
    if (bubble) {
      bubble.remove();
      bubble = null;
      arrow = null;
    }
  }

  window.addEventListener(
    'wheel',
    (e) => {
      if (!enabled || e.ctrlKey || e.deltaMode !== 0) return;
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.5 || Math.abs(e.deltaX) < 1) {
        if (dx === 0) return;
      }
      if (dx === 0 && canScroll(e.target, Math.sign(e.deltaX))) return;
      dx += e.deltaX;
      dx = Math.max(-THRESHOLD * 1.3, Math.min(THRESHOLD * 1.3, dx));
      render();
      clearTimeout(endTimer);
      endTimer = setTimeout(finish, 140);
    },
    { passive: true, capture: true },
  );
})();
