const { BrowserWindow, screen } = require('electron');
const { JsonStore } = require('./store');
const { isInternal } = require('./util');

class WindowManager {
  constructor(ctx) {
    this.ctx = ctx;
    this.shells = [];
    this.lastFocused = null;
    this.globalClosed = [];
    this.session = new JsonStore('session', { windows: [] }, { delay: 2000 });
    this.saveTimer = null;
    this.quitting = false;
  }

  create(opts = {}) {
    const { BrowserShell } = require('./shell');
    if (opts.empty) opts = { ...opts, urls: ['browser://newtab/'] };
    const shell = new BrowserShell(this.ctx, opts);
    this.shells.push(shell);
    this.lastFocused = shell;
    return shell;
  }

  count() {
    return this.shells.length;
  }

  remove(shell) {
    this.shells = this.shells.filter((s) => s !== shell);
    if (this.lastFocused === shell) this.lastFocused = this.shells[this.shells.length - 1] || null;
    // Remember the last window's tabs so "Continue where you left off" works after closing it.
    if (!this.quitting && !shell.incognito && this.shells.filter((s) => !s.incognito).length === 0) {
      this.saveNow([shell]);
    } else {
      this.sessionChanged();
    }
  }

  setLastFocused(shell) {
    this.lastFocused = shell;
  }

  focusedOrFirst() {
    const focused = BrowserWindow.getFocusedWindow();
    return this.fromWindow(focused) || this.lastFocused || this.shells[0] || null;
  }

  fromWindow(win) {
    return this.shells.find((s) => s.win === win) || null;
  }

  fromUi(wc) {
    return this.shells.find((s) => s.ui === wc) || null;
  }

  fromOverlay(wc) {
    for (const s of this.shells) {
      for (const o of [s.popup, s.findBar, s.status]) if (o.wc === wc) return { shell: s, overlay: o };
    }
    return null;
  }

  findTab(wc) {
    for (const shell of this.shells) {
      const tab = shell.tabs.find((t) => t.wc === wc);
      if (tab) return { shell, tab };
    }
    return null;
  }

  allTabs() {
    return this.shells.flatMap((s) => s.tabs);
  }

  /** Send to every browser UI and every open internal page. */
  broadcast(channel, payload) {
    for (const shell of this.shells) {
      if (!shell.closed) shell.ui.send(channel, payload);
      for (const tab of shell.tabs) {
        if (!tab.wc.isDestroyed() && isInternal(tab.wc.getURL())) tab.wc.send(channel, payload);
      }
    }
  }

  refreshAllStates() {
    for (const shell of this.shells) shell.scheduleState();
  }

  recordClosedTab(_shell, entry) {
    this.globalClosed.push(entry);
    if (this.globalClosed.length > 25) this.globalClosed.shift();
  }

  popClosedTab() {
    return this.globalClosed.pop();
  }

  sessionChanged() {
    if (this.quitting) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), 1500);
  }

  saveNow(extra = []) {
    clearTimeout(this.saveTimer);
    const shells = [...this.shells, ...extra].filter((s) => !s.incognito && s.tabs.length);
    if (!shells.length) return;
    this.session.data.windows = shells.map((s) => s.serialize());
    this.session.flush();
  }

  restoreOrCreate() {
    const startup = this.ctx.settings.get('startup');
    const saved = this.session.data.windows || [];
    if (startup === 'restore' && saved.length) {
      for (const state of saved) {
        const bounds = this.visibleBounds(state.bounds);
        this.create({ restore: state, bounds, maximized: state.maximized });
      }
      return;
    }
    if (startup === 'urls' && this.ctx.settings.get('startupUrls').length) {
      this.create({ urls: this.ctx.settings.get('startupUrls') });
      return;
    }
    this.create();
  }

  visibleBounds(bounds) {
    if (!bounds) return undefined;
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return bounds.x < a.x + a.width - 100 && bounds.x + bounds.width > a.x + 100 && bounds.y >= a.y - 20 && bounds.y < a.y + a.height - 100;
    });
    return visible ? bounds : undefined;
  }
}

module.exports = { WindowManager };
