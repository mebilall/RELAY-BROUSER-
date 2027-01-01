const { WebContentsView, dialog } = require('electron');
const path = require('path');
const { isInternal, escapeHtml, hostOf } = require('./util');
const { buildContextMenu } = require('./context-menu');

const TAB_PRELOAD = path.join(__dirname, '..', 'preload', 'tab.js');
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
let nextTabId = 1;

class Tab {
  constructor(shell, opts) {
    this.id = nextTabId++;
    this.shell = shell;
    this.ctx = shell.ctx;
    this.partition = opts.partition;
    this.appId = opts.appId || null;
    this.accountId = opts.accountId || null;
    this.pinned = !!opts.pinned;
    this.groupId = opts.groupId || null;
    this.openerId = opts.openerId || null;
    this.title = opts.title || '';
    this.url = opts.url || 'browser://newtab/';
    this.favicon = opts.favicon || '';
    this.loading = false;
    this.audible = false;
    this.crashed = false;
    this.failed = null;
    this.typedPending = false;
    this.lazyUrl = opts.lazy ? this.url : null;
    this.lastActive = Date.now();
    this.destroyed = false;

    const webPreferences = { ...(opts.webPreferences || {}) };
    delete webPreferences.partition;
    this.view = new WebContentsView({
      webPreferences: {
        ...webPreferences,
        session: this.ctx.sessions.get(this.partition),
        preload: TAB_PRELOAD,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: this.ctx.settings.get('spellcheck'),
        plugins: true,
        scrollBounce: true,
        backgroundThrottling: true,
      },
    });
    this.view.setBackgroundColor(this.ctx.settings.isDark() ? '#202124' : '#ffffff');
    this.wc = this.view.webContents;
    this.wire();
    if (!this.shell.incognito) this.ctx.extensions.addTab(this, this.shell.win);
    if (!opts.lazy && !opts.skipLoad) this.load(this.url);
  }

  get account() {
    return this.appId ? this.ctx.apps.accountFor(this.appId, this.accountId) : null;
  }

  wire() {
    const wc = this.wc;
    const update = () => this.shell.tabChanged(this);

    wc.on('page-title-updated', (_e, title) => {
      this.title = title;
      this.ctx.history.updateTitle(wc.getURL(), title);
      update();
    });
    wc.on('page-favicon-updated', (_e, favicons) => {
      this.favicon = favicons[0] || '';
      if (!this.shell.incognito) this.ctx.history.updateFavicon(wc.getURL(), this.favicon);
      update();
    });
    wc.on('did-start-loading', () => {
      this.loading = true;
      update();
    });
    wc.on('did-stop-loading', () => {
      this.loading = false;
      update();
    });
    wc.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) {
        this.failed = null;
        this.crashed = false;
        if (hostOf(details.url) !== hostOf(this.url)) this.favicon = '';
        this.url = details.url;
        update();
      }
    });
    wc.on('did-navigate', (_e, url) => {
      this.url = url;
      if (!this.shell.incognito) this.ctx.history.addVisit(url, wc.getTitle(), { typed: this.typedPending, favicon: this.favicon });
      this.typedPending = false;
      update();
    });
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (!isMainFrame) return;
      this.url = url;
      if (!this.shell.incognito) this.ctx.history.addVisit(url, wc.getTitle(), { favicon: this.favicon });
      update();
    });
    wc.on('did-fail-load', (_e, code, description, validatedURL, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // -3 = aborted (user navigated away)
      this.failed = { code, description, url: validatedURL };
      this.url = validatedURL;
      this.title = hostOf(validatedURL) || validatedURL;
      this.showErrorPage();
      update();
    });
    wc.on('render-process-gone', (_e, details) => {
      if (details.reason === 'clean-exit') return;
      this.crashed = true;
      this.loading = false;
      update();
      this.shell.tabCrashed(this);
    });
    wc.on('audio-state-changed', (e) => {
      this.audible = e.audible;
      update();
    });
    wc.on('update-target-url', (_e, url) => this.shell.setStatus(this, url));
    wc.on('found-in-page', (_e, result) => this.shell.findResult(this, result));
    wc.on('context-menu', (_e, params) => buildContextMenu(this, params).popup({ window: this.shell.win }));
    wc.on('enter-html-full-screen', () => this.shell.setHtmlFullscreen(true));
    wc.on('leave-html-full-screen', () => this.shell.setHtmlFullscreen(false));
    wc.on('before-input-event', (event, input) => this.shell.handleKey(event, input, this));
    wc.on('zoom-changed', (_e, direction) => this.zoom(direction === 'in' ? 1 : -1));
    wc.on('will-prevent-unload', (event) => {
      const choice = dialog.showMessageBoxSync(this.shell.win, {
        type: 'question',
        buttons: ['Leave', 'Cancel'],
        defaultId: 0,
        cancelId: 1,
        title: 'Leave site?',
        message: 'Leave site?',
        detail: 'Changes you made may not be saved.',
      });
      if (choice === 0) event.preventDefault();
    });

    wc.setWindowOpenHandler(({ url, disposition }) => {
      // Real popups (OAuth, payment windows) stay attached to the opener.
      if (disposition === 'new-window') {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            autoHideMenuBar: true,
            backgroundColor: '#ffffff',
            webPreferences: { session: this.ctx.sessions.get(this.partition), sandbox: true, contextIsolation: true },
          },
        };
      }
      // Links that open "in a new tab" stay in the same account.
      return {
        action: 'allow',
        createWindow: (options) => {
          const tab = this.shell.createTab({
            url,
            partition: this.partition,
            appId: this.appId,
            accountId: this.accountId,
            openerId: this.id,
            groupId: this.groupId,
            active: disposition !== 'background-tab',
            webPreferences: options.webPreferences,
            skipLoad: true,
          });
          return tab.wc;
        },
      };
    });
  }

  load(url) {
    this.lazyUrl = null;
    this.failed = null;
    this.url = url;
    this.wc.loadURL(url).catch(() => {
      // Failures are surfaced through did-fail-load.
    });
  }

  ensureLoaded() {
    if (this.lazyUrl) this.load(this.lazyUrl);
  }

  navigate(url, { typed = false } = {}) {
    this.typedPending = typed;
    this.load(url);
  }

  displayUrl() {
    return this.lazyUrl || this.url || this.wc.getURL();
  }

  isNewTab() {
    const url = this.displayUrl();
    return url.startsWith('browser://newtab');
  }

  goBack() {
    if (this.wc.navigationHistory.canGoBack()) this.wc.navigationHistory.goBack();
  }

  goForward() {
    if (this.wc.navigationHistory.canGoForward()) this.wc.navigationHistory.goForward();
  }

  reload(hard = false) {
    if (this.lazyUrl) return this.ensureLoaded();
    if (this.crashed) return this.load(this.url);
    if (hard) this.wc.reloadIgnoringCache();
    else this.wc.reload();
  }

  zoom(direction) {
    const current = this.wc.getZoomFactor();
    let next;
    if (direction === 0) next = this.ctx.settings.get('defaultZoom') || 1;
    else if (direction > 0) next = ZOOM_STEPS.find((z) => z > current + 0.001) || ZOOM_STEPS[ZOOM_STEPS.length - 1];
    else next = [...ZOOM_STEPS].reverse().find((z) => z < current - 0.001) || ZOOM_STEPS[0];
    this.wc.setZoomFactor(next);
    this.shell.tabChanged(this);
    this.shell.showZoomBubble(this);
  }

  snapshot() {
    const account = this.account;
    const nav = this.wc.navigationHistory;
    return {
      id: this.id,
      title: this.title || (this.isNewTab() ? 'New Tab' : this.displayUrl()),
      url: this.displayUrl(),
      favicon: this.favicon,
      loading: this.loading,
      audible: this.audible,
      muted: this.wc.isAudioMuted(),
      pinned: this.pinned,
      groupId: this.groupId,
      crashed: this.crashed,
      failed: !!this.failed,
      canGoBack: !this.lazyUrl && nav.canGoBack(),
      canGoForward: !this.lazyUrl && nav.canGoForward(),
      zoom: Math.round(this.wc.getZoomFactor() * 100),
      appId: this.appId,
      account: account ? { id: account.id, label: account.label, color: account.color } : null,
      internal: isInternal(this.displayUrl()),
      secure: /^https:/.test(this.displayUrl()) && !this.failed,
    };
  }

  serialize() {
    return {
      url: this.displayUrl(),
      title: this.title,
      favicon: this.favicon,
      partition: this.partition,
      appId: this.appId,
      accountId: this.accountId,
      pinned: this.pinned,
      groupId: this.groupId,
    };
  }

  showErrorPage() {
    const f = this.failed;
    if (!f) return;
    const host = escapeHtml(hostOf(f.url) || f.url);
    const code = escapeHtml(f.description || `ERR_${f.code}`);
    const offline = /INTERNET_DISCONNECTED/.test(code);
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${host}</title>
<style>
:root{color-scheme:light dark}
body{font:15px/1.6 "Segoe UI",system-ui,sans-serif;margin:0;display:flex;justify-content:center;background:Canvas;color:CanvasText}
main{max-width:560px;margin:14vh 24px 0}
.icon{width:72px;height:72px;margin-bottom:28px;opacity:.7}
h1{font-size:24px;font-weight:500;margin:0 0 12px}
p{margin:0 0 8px;opacity:.75}
code{font-size:12px;opacity:.6;display:block;margin-top:20px;letter-spacing:.02em}
button{margin-top:32px;background:#1a73e8;color:#fff;border:0;border-radius:18px;padding:9px 24px;font:500 14px "Segoe UI",system-ui,sans-serif;cursor:pointer}
@media (prefers-color-scheme:dark){button{background:#8ab4f8;color:#202124}}
</style></head><body><main>
<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm1 15h-2v-2h2v2Zm0-4h-2V7h2v6Z"/></svg>
<h1>${offline ? 'No internet' : 'This site can\u2019t be reached'}</h1>
<p>${offline ? 'Check your network connection and try again.' : `<strong>${host}</strong> took too long to respond or could not be found.`}</p>
<p>Try checking the connection, the address, or the proxy and firewall settings.</p>
<code>${code}</code>
<button onclick="location.reload()">Reload</button>
</main></body></html>`;
    this.wc
      .executeJavaScript(`document.open();document.write(${JSON.stringify(html)});document.close();`)
      .catch(() => {});
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (!this.wc.isDestroyed()) this.wc.close({ waitForBeforeUnload: false });
  }
}

module.exports = { Tab, ZOOM_STEPS };
