const { BrowserWindow, Menu, dialog, screen, app } = require('electron');
const path = require('path');
const { Tab } = require('./tab');
const { Overlay } = require('./overlay');
const { MAIN_PARTITION } = require('./apps');
const { resolveInput, hostOf, uid, isInternal } = require('./util');
const { handleShortcut } = require('./shortcuts');

const UI_HTML = path.join(__dirname, '..', 'ui', 'index.html');
const UI_PRELOAD = path.join(__dirname, '..', 'preload', 'ui.js');
const GROUP_COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];
const TITLEBAR_HEIGHT = 40;
let nextWindowId = 1;

const PALETTE = {
  dark: { frame: '#202124', symbol: '#e8eaed' },
  light: { frame: '#dee1e6', symbol: '#202124' },
};

/** One browser window: the Chrome-style UI plus a stack of tab views. */
class BrowserShell {
  constructor(ctx, opts = {}) {
    this.ctx = ctx;
    this.id = nextWindowId++;
    this.incognito = !!opts.incognito;
    this.defaultPartition = this.incognito ? `incognito-${this.id}-${uid(6)}` : opts.partition || MAIN_PARTITION;
    this.tabs = [];
    this.groups = new Map();
    this.activeId = null;
    this.closedTabs = [];
    this.topHeight = 116;
    this.htmlFullscreen = false;
    this.closed = false;
    this.stateQueued = false;
    this.pendingPermissions = [];
    this.lockedTabWidths = false;

    const palette = this.palette();
    const bounds = opts.bounds || this.defaultBounds();
    this.win = new BrowserWindow({
      ...bounds,
      minWidth: 500,
      minHeight: 320,
      show: false,
      title: 'Relay Browser',
      backgroundColor: palette.frame,
      icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
      titleBarStyle: 'hidden',
      titleBarOverlay: process.platform === 'darwin' ? true : { color: palette.frame, symbolColor: palette.symbol, height: TITLEBAR_HEIGHT },
      trafficLightPosition: { x: 12, y: 13 },
      webPreferences: {
        preload: UI_PRELOAD,
        sandbox: false, // the UI preload requires electron-chrome-extensions' <browser-action-list>
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    });
    if (opts.maximized) this.win.maximize();
    this.ui = this.win.webContents;
    this.ui.loadFile(UI_HTML, { query: { windowId: String(this.id), incognito: this.incognito ? '1' : '0', platform: process.platform } });
    this.ui.on('before-input-event', (event, input) => this.handleKey(event, input, null));

    this.popup = new Overlay(this, 'popup');
    this.findBar = new Overlay(this, 'find');
    this.status = new Overlay(this, 'status');

    this.win.once('ready-to-show', () => this.win.show());
    this.win.on('resize', () => this.layout());
    this.win.on('maximize', () => this.sendWindowState());
    this.win.on('unmaximize', () => this.sendWindowState());
    this.win.on('enter-full-screen', () => {
      this.sendWindowState();
      this.layout();
    });
    this.win.on('leave-full-screen', () => {
      this.htmlFullscreen = false;
      this.sendWindowState();
      this.layout();
    });
    this.win.on('focus', () => ctx.windows.setLastFocused(this));
    this.win.on('app-command', (_e, cmd) => {
      if (cmd === 'browser-backward') this.activeTab?.goBack();
      if (cmd === 'browser-forward') this.activeTab?.goForward();
    });
    this.win.on('close', (event) => {
      if (this.forceClose || !ctx.settings.get('confirmCloseMultipleTabs') || this.tabs.length < 2) return;
      const choice = dialog.showMessageBoxSync(this.win, {
        type: 'question',
        buttons: ['Close', 'Cancel'],
        defaultId: 0,
        cancelId: 1,
        message: `Close ${this.tabs.length} tabs?`,
      });
      if (choice === 1) event.preventDefault();
    });
    this.win.on('closed', () => this.dispose());

    const initial = opts.restore;
    if (initial?.tabs?.length) {
      this.restoreState(initial);
    } else {
      const urls = opts.urls?.length ? opts.urls : [opts.url || 'browser://newtab/'];
      urls.forEach((url, i) => this.createTab({ url, partition: opts.partition, active: i === 0 }));
    }
  }

  palette() {
    return this.incognito || this.ctx.settings.isDark() ? PALETTE.dark : PALETTE.light;
  }

  applyTheme() {
    const p = this.palette();
    this.win.setBackgroundColor(p.frame);
    if (process.platform !== 'darwin') this.win.setTitleBarOverlay({ color: p.frame, symbolColor: p.symbol, height: TITLEBAR_HEIGHT });
  }

  defaultBounds() {
    const { workArea } = screen.getPrimaryDisplay();
    const width = Math.min(1400, Math.round(workArea.width * 0.85));
    const height = Math.min(900, Math.round(workArea.height * 0.88));
    const offset = (this.ctx.windows.count() % 6) * 24;
    return {
      width,
      height,
      x: workArea.x + Math.round((workArea.width - width) / 2) + offset,
      y: workArea.y + Math.round((workArea.height - height) / 2) + offset,
    };
  }

  get activeTab() {
    return this.tabs.find((t) => t.id === this.activeId) || null;
  }

  getTab(id) {
    return this.tabs.find((t) => t.id === id) || null;
  }

  indexOf(id) {
    return this.tabs.findIndex((t) => t.id === id);
  }

  // ---------------------------------------------------------------- tabs

  createTab(opts = {}) {
    let partition = this.incognito ? this.defaultPartition : opts.partition || this.defaultPartition;
    let { appId = null, accountId = null } = opts;
    if (this.incognito) {
      appId = null;
      accountId = null;
    }
    // The Web Store install button only works in the main session.
    if (!this.incognito && hostOf(opts.url || '') === 'chromewebstore.google.com') partition = MAIN_PARTITION;

    const tab = new Tab(this, { ...opts, partition, appId, accountId });
    let index;
    if (Number.isInteger(opts.index)) {
      index = Math.max(0, Math.min(opts.index, this.tabs.length));
    } else if (opts.openerId && this.getTab(opts.openerId)) {
      // Like Chrome: after the opener and any tabs it already opened.
      index = this.indexOf(opts.openerId) + 1;
      while (index < this.tabs.length && this.tabs[index].openerId === opts.openerId) index++;
    } else {
      index = this.tabs.length;
    }
    if (!tab.pinned) index = Math.max(index, this.pinnedCount());
    this.tabs.splice(index, 0, tab);
    if (tab.groupId && !this.groups.has(tab.groupId)) tab.groupId = null;
    this.normalizeGroups();
    if (opts.active !== false || !this.activeId) this.activateTab(tab.id);
    this.scheduleState();
    this.ctx.windows.sessionChanged();
    return tab;
  }

  pinnedCount() {
    return this.tabs.filter((t) => t.pinned).length;
  }

  activateTab(id) {
    const tab = this.getTab(id);
    if (!tab || this.closed) return;
    const previous = this.activeTab;
    if (previous && previous !== tab) {
      this.win.contentView.removeChildView(previous.view);
      previous.lastActive = Date.now();
      if (this.findBar.visible) {
        previous.wc.stopFindInPage('keepSelection');
        this.findBar.hide();
      }
    }
    this.activeId = id;
    tab.lastActive = Date.now();
    tab.ensureLoaded();
    if (tab.groupId && this.groups.get(tab.groupId)?.collapsed) this.groups.get(tab.groupId).collapsed = false;
    if (!tab.crashed) this.win.contentView.addChildView(tab.view, 0);
    this.layout();
    this.status.hide();
    if (this.popup.type === 'hovercard') this.popup.hide();
    if (tab.isNewTab()) this.focusOmnibox();
    else if (!tab.crashed) tab.wc.focus();
    if (!this.incognito) this.ctx.extensions.selectTab(tab);
    this.win.setTitle(`${tab.title || 'New Tab'} - Relay Browser`);
    this.scheduleState();
  }

  closeTab(id, { record = true } = {}) {
    const index = this.indexOf(id);
    if (index < 0) return;
    const tab = this.tabs[index];
    if (record && !this.incognito && !tab.isNewTab()) {
      let history = null;
      try {
        history = { entries: tab.wc.navigationHistory.getAllEntries(), index: tab.wc.navigationHistory.getActiveIndex() };
      } catch {}
      this.closedTabs.push({ ...tab.serialize(), index, history });
      if (this.closedTabs.length > 25) this.closedTabs.shift();
      this.ctx.windows.recordClosedTab(this, this.closedTabs[this.closedTabs.length - 1]);
    }
    const wasActive = this.activeId === id;
    this.tabs.splice(index, 1);
    if (wasActive) {
      this.win.contentView.removeChildView(tab.view);
      this.activeId = null;
    }
    tab.destroy();
    this.cleanupGroups();
    if (!this.tabs.length) {
      this.forceClose = true;
      this.win.close();
      return;
    }
    if (wasActive) {
      const opener = tab.openerId && this.getTab(tab.openerId);
      const next = opener && !this.tabs[index]?.openerId ? opener : this.tabs[Math.min(index, this.tabs.length - 1)];
      this.activateTab(next.id);
    }
    this.scheduleState();
    this.ctx.windows.sessionChanged();
  }

  closeOtherTabs(id) {
    for (const t of this.tabs.filter((x) => x.id !== id && !x.pinned)) this.closeTab(t.id);
  }

  closeTabsToRight(id) {
    const i = this.indexOf(id);
    for (const t of this.tabs.slice(i + 1)) this.closeTab(t.id);
  }

  reopenClosedTab() {
    const entry = this.closedTabs.pop() || this.ctx.windows.popClosedTab();
    if (!entry) return;
    const tab = this.createTab({
      url: entry.url,
      partition: entry.partition,
      appId: entry.appId,
      accountId: entry.accountId,
      pinned: entry.pinned,
      groupId: this.groups.has(entry.groupId) ? entry.groupId : null,
      index: entry.index,
      skipLoad: !!entry.history?.entries?.length,
    });
    if (entry.history?.entries?.length) {
      tab.wc.navigationHistory.restore(entry.history).catch(() => tab.load(entry.url));
    }
  }

  duplicateTab(id) {
    const src = this.getTab(id);
    if (!src) return;
    const tab = this.createTab({ ...src.serialize(), index: this.indexOf(id) + 1, skipLoad: true, openerId: src.id });
    try {
      tab.wc.navigationHistory
        .restore({ entries: src.wc.navigationHistory.getAllEntries(), index: src.wc.navigationHistory.getActiveIndex() })
        .catch(() => tab.load(src.displayUrl()));
    } catch {
      tab.load(src.displayUrl());
    }
  }

  moveTab(id, toIndex, groupId) {
    const from = this.indexOf(id);
    if (from < 0) return;
    const [tab] = this.tabs.splice(from, 1);
    let index = Math.max(0, Math.min(toIndex, this.tabs.length));
    const pinned = this.pinnedCount();
    index = tab.pinned ? Math.min(index, pinned) : Math.max(index, pinned);
    this.tabs.splice(index, 0, tab);
    if (groupId !== undefined) tab.groupId = groupId && this.groups.has(groupId) && !tab.pinned ? groupId : null;
    this.normalizeGroups();
    this.cleanupGroups();
    this.scheduleState();
    this.ctx.windows.sessionChanged();
  }

  togglePin(id) {
    const tab = this.getTab(id);
    if (!tab) return;
    tab.pinned = !tab.pinned;
    if (tab.pinned) tab.groupId = null;
    const [t] = this.tabs.splice(this.indexOf(id), 1);
    this.tabs.splice(tab.pinned ? this.pinnedCount() : this.pinnedCount(), 0, t);
    this.cleanupGroups();
    this.scheduleState();
  }

  toggleMute(id) {
    const tab = this.getTab(id);
    if (!tab) return;
    tab.wc.setAudioMuted(!tab.wc.isAudioMuted());
    this.scheduleState();
  }

  moveTabToNewWindow(id) {
    const tab = this.getTab(id);
    if (!tab || this.tabs.length === 1) return;
    const target = this.ctx.windows.create({ empty: true, incognito: this.incognito, partition: this.defaultPartition });
    this.adoptOut(tab);
    target.adoptIn(tab);
  }

  /** Detach a tab without destroying its page (for moving between windows). */
  adoptOut(tab) {
    const index = this.indexOf(tab.id);
    const wasActive = this.activeId === tab.id;
    this.tabs.splice(index, 1);
    if (wasActive) {
      this.win.contentView.removeChildView(tab.view);
      this.activeId = null;
      const next = this.tabs[Math.min(index, this.tabs.length - 1)];
      if (next) this.activateTab(next.id);
    }
    tab.groupId = null;
    this.cleanupGroups();
    this.scheduleState();
  }

  adoptIn(tab) {
    tab.shell = this;
    tab.openerId = null;
    this.tabs.push(tab);
    if (!this.incognito) this.ctx.extensions.addTab(tab, this.win);
    const placeholder = this.tabs.find((t) => t !== tab && t.isNewTab() && this.tabs.length === 2);
    this.activateTab(tab.id);
    if (placeholder) this.closeTab(placeholder.id, { record: false });
    this.scheduleState();
  }

  // ---------------------------------------------------------------- groups

  createGroup(tabIds, { title = '', color, openEditor = false } = {}) {
    const gid = uid(8);
    const used = new Set([...this.groups.values()].map((g) => g.color));
    const pick = color || GROUP_COLORS.find((c) => !used.has(c)) || GROUP_COLORS[this.groups.size % GROUP_COLORS.length];
    this.groups.set(gid, { id: gid, title, color: pick, collapsed: false, appId: null });
    for (const id of tabIds) {
      const tab = this.getTab(id);
      if (tab && !tab.pinned) tab.groupId = gid;
    }
    this.normalizeGroups();
    this.scheduleState();
    if (openEditor) setTimeout(() => this.ui.send('ui:open-group-editor', gid), 60);
    return gid;
  }

  addTabsToGroup(tabIds, gid) {
    if (!this.groups.has(gid)) return;
    for (const id of tabIds) {
      const tab = this.getTab(id);
      if (tab && !tab.pinned) tab.groupId = gid;
    }
    this.normalizeGroups();
    this.cleanupGroups();
    this.scheduleState();
  }

  removeFromGroup(tabIds) {
    for (const id of tabIds) {
      const tab = this.getTab(id);
      if (!tab?.groupId) continue;
      // Move it just past the end of its group so groups stay contiguous.
      const members = this.tabs.filter((t) => t.groupId === tab.groupId);
      const last = members[members.length - 1];
      tab.groupId = null;
      if (last !== tab) this.moveTab(tab.id, this.indexOf(last.id));
    }
    this.cleanupGroups();
    this.scheduleState();
  }

  updateGroup(gid, patch) {
    const group = this.groups.get(gid);
    if (!group) return;
    if (typeof patch.title === 'string') group.title = patch.title.slice(0, 80);
    if (GROUP_COLORS.includes(patch.color)) group.color = patch.color;
    if (typeof patch.collapsed === 'boolean') this.setGroupCollapsed(gid, patch.collapsed);
    this.scheduleState();
  }

  setGroupCollapsed(gid, collapsed) {
    const group = this.groups.get(gid);
    if (!group) return;
    group.collapsed = collapsed;
    if (collapsed && this.activeTab?.groupId === gid) {
      const members = this.tabs.filter((t) => t.groupId === gid);
      const lastIdx = this.indexOf(members[members.length - 1].id);
      const next = this.tabs.slice(lastIdx + 1).find((t) => t.groupId !== gid) || [...this.tabs.slice(0, this.indexOf(members[0].id))].reverse().find((t) => t.groupId !== gid);
      if (next) this.activateTab(next.id);
      else this.createTab({ url: 'browser://newtab/' });
    }
    this.scheduleState();
  }

  ungroup(gid) {
    for (const t of this.tabs) if (t.groupId === gid) t.groupId = null;
    this.groups.delete(gid);
    this.scheduleState();
  }

  closeGroup(gid) {
    for (const t of this.tabs.filter((x) => x.groupId === gid)) this.closeTab(t.id);
    this.groups.delete(gid);
    this.scheduleState();
  }

  /** Keep every group's tabs next to each other (anchored at the group's first tab). */
  normalizeGroups() {
    const seen = new Set();
    const result = [];
    for (const tab of this.tabs) {
      if (!tab.groupId) {
        result.push(tab);
      } else if (!seen.has(tab.groupId)) {
        seen.add(tab.groupId);
        result.push(...this.tabs.filter((t) => t.groupId === tab.groupId));
      }
    }
    this.tabs = result;
  }

  cleanupGroups() {
    const used = new Set(this.tabs.map((t) => t.groupId).filter(Boolean));
    for (const gid of [...this.groups.keys()]) if (!used.has(gid)) this.groups.delete(gid);
  }

  // ---------------------------------------------------------------- multi-account apps

  /**
   * Launch an app: opens `count` tabs, each signed in with a different
   * account (skipping accounts that are resting after hitting a limit),
   * grouped together as one segment of the tab strip.
   */
  openApp(appId, { count, accountId, background = false, newTab = false } = {}) {
    const apps = this.ctx.apps;
    const appDef = apps.get(appId);
    if (!appDef) return [];
    if (this.incognito) {
      return [this.createTab({ url: appDef.url })];
    }
    const accounts = accountId ? [apps.accountFor(appId, accountId)].filter(Boolean) : apps.planLaunch(appId, count ?? appDef.tabCount);
    if (!accounts.length) return [];

    const active = this.activeTab;
    const reuse = !newTab && active && active.isNewTab() && !active.wc.navigationHistory.canGoBack() ? active : null;
    const existingGroup = [...this.groups.values()].find((g) => g.appId === appId);
    let index = reuse ? this.indexOf(reuse.id) : this.tabs.length;
    if (existingGroup) {
      const members = this.tabs.filter((t) => t.groupId === existingGroup.id);
      index = this.indexOf(members[members.length - 1].id) + 1;
    }

    const created = accounts.map((acct, i) =>
      this.createTab({
        url: appDef.url,
        partition: acct.partition,
        appId,
        accountId: acct.id,
        index: index + i,
        active: !background && i === 0,
        groupId: existingGroup?.id || null,
      }),
    );
    if (reuse && this.getTab(reuse.id)) this.closeTab(reuse.id, { record: false });
    if (!existingGroup && appDef.group && created.length > 1) {
      const gid = this.createGroup(
        created.map((t) => t.id),
        { title: appDef.name },
      );
      this.groups.get(gid).appId = appId;
    } else if (existingGroup) {
      existingGroup.collapsed = false;
    }
    this.scheduleState();
    return created;
  }

  /**
   * The quick "switch account" button: rest the current account (its limit
   * resets after the app's reset time) and continue with the next one.
   */
  switchAppAccount(appId, { tabId } = {}) {
    const apps = this.ctx.apps;
    const appDef = apps.get(appId);
    if (!appDef) return null;
    if (appDef.accounts.length < 2) {
      this.toast(`Add another account to ${appDef.name} to switch`, { action: 'manage-app', appId });
      return null;
    }
    const tab = tabId ? this.getTab(tabId) : null;
    if (tab?.accountId) apps.setActiveAccount(appId, tab.accountId);
    const next = apps.switchToNext(appId);
    if (!next) return null;
    if (tab) {
      const index = this.indexOf(tab.id);
      this.createTab({ url: appDef.url, partition: next.partition, appId, accountId: next.id, index: index + 1, groupId: tab.groupId, active: true });
      this.closeTab(tab.id, { record: false });
    } else {
      this.openApp(appId, { accountId: next.id });
    }
    this.toast(`${appDef.name}: switched to ${next.label}`);
    return next;
  }

  switchTabToAccount(tabId, accountId) {
    const tab = this.getTab(tabId);
    if (!tab?.appId) return;
    const appDef = this.ctx.apps.get(tab.appId);
    const acct = this.ctx.apps.setActiveAccount(tab.appId, accountId);
    if (!appDef || !acct) return;
    const index = this.indexOf(tab.id);
    const url = hostOf(tab.displayUrl()) === hostOf(appDef.url) ? tab.displayUrl() : appDef.url;
    this.createTab({ url, partition: acct.partition, appId: tab.appId, accountId: acct.id, index: index + 1, groupId: tab.groupId, active: true });
    this.closeTab(tab.id, { record: false });
  }

  accountMenu(tabId, pos) {
    const tab = this.getTab(tabId);
    const appDef = tab?.appId && this.ctx.apps.get(tab.appId);
    if (!appDef) return;
    const now = Date.now();
    const menu = Menu.buildFromTemplate([
      { label: `${appDef.name} accounts`, enabled: false },
      ...appDef.accounts.map((a) => ({
        label: a.limitedUntil > now ? `${a.label}  (resting, back ${formatUntil(a.limitedUntil)})` : a.label,
        type: 'radio',
        checked: a.id === tab.accountId,
        click: () => a.id !== tab.accountId && this.switchTabToAccount(tab.id, a.id),
      })),
      { type: 'separator' },
      { label: 'Limit reached \u2014 switch to next account', click: () => this.switchAppAccount(appDef.id, { tabId: tab.id }) },
      { label: 'Open in every account', click: () => this.openApp(appDef.id, { count: appDef.accounts.length, newTab: true }) },
      { type: 'separator' },
      { label: 'Manage accounts\u2026', click: () => this.openInternal(`browser://newtab/?manage=${appDef.id}`) },
    ]);
    menu.popup({ window: this.win, x: Math.round(pos?.x ?? 0), y: Math.round(pos?.y ?? 0) });
  }

  // ---------------------------------------------------------------- navigation

  navigate(input, { disposition = 'current', inline = null } = {}) {
    if (inline?.appId) {
      const appDef = this.ctx.apps.get(inline.appId);
      if (appDef && hostOf(inline.url) === hostOf(appDef.url)) {
        this.openApp(inline.appId, { count: 1, newTab: disposition !== 'current' });
        return;
      }
    }
    const url = inline?.url || resolveInput(input, this.ctx.settings.get('searchEngine'));
    if (!url) return;
    const tab = this.activeTab;
    if (disposition === 'current' && tab) {
      tab.navigate(url, { typed: true });
      tab.wc.focus();
    } else {
      const t = this.createTab({ url, partition: tab?.partition, appId: tab?.appId, accountId: tab?.accountId, active: disposition !== 'background' });
      t.typedPending = true;
    }
  }

  openInternal(url, { newTab = true } = {}) {
    const existing = this.tabs.find((t) => t.displayUrl().split(/[?#]/)[0] === url.split(/[?#]/)[0] && !url.includes('?'));
    if (existing) return this.activateTab(existing.id);
    const active = this.activeTab;
    if (!newTab || (active && active.isNewTab() && !url.startsWith('browser://newtab'))) {
      if (active && active.isNewTab()) return active.navigate(url);
    }
    this.createTab({ url });
  }

  goHome() {
    this.activeTab?.navigate(this.ctx.settings.get('homepage') || 'browser://newtab/');
  }

  navHistoryMenu(direction, pos) {
    const tab = this.activeTab;
    if (!tab) return;
    const nav = tab.wc.navigationHistory;
    const entries = nav.getAllEntries();
    const current = nav.getActiveIndex();
    const indices = [];
    if (direction === 'back') for (let i = current - 1; i >= 0 && indices.length < 15; i--) indices.push(i);
    else for (let i = current + 1; i < entries.length && indices.length < 15; i++) indices.push(i);
    if (!indices.length) return;
    const menu = Menu.buildFromTemplate([
      ...indices.map((i) => ({ label: (entries[i].title || entries[i].url).slice(0, 60), click: () => nav.goToIndex(i) })),
      { type: 'separator' },
      { label: 'Show full history', click: () => this.openInternal('browser://history/') },
    ]);
    menu.popup({ window: this.win, x: Math.round(pos.x), y: Math.round(pos.y) });
  }

  // ---------------------------------------------------------------- layout & UI

  layout() {
    if (this.closed) return;
    const { width, height } = this.win.getContentBounds();
    const hideUi = this.htmlFullscreen || this.win.isFullScreen();
    const top = hideUi ? 0 : this.topHeight;
    const tab = this.activeTab;
    if (tab && !tab.crashed) tab.view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
    if (this.findBar.visible) this.findBar.anchor = { ...this.findBar.anchor, x: width - 16, y: top };
    if (this.findBar.visible) this.findBar.applyBounds(this.findBar.anchor.width, 64);
    if (this.popup.visible && this.popup.type !== 'omnibox') this.popup.hide();
  }

  contentTop() {
    return this.htmlFullscreen || this.win.isFullScreen() ? 0 : this.topHeight;
  }

  setTopHeight(height) {
    const h = Math.max(0, Math.min(300, Math.round(height)));
    if (h === this.topHeight) return;
    this.topHeight = h;
    this.layout();
  }

  setHtmlFullscreen(on) {
    this.htmlFullscreen = on;
    this.win.setFullScreen(on);
    this.sendWindowState();
    this.layout();
  }

  sendWindowState() {
    if (this.closed) return;
    this.ui.send('ui:window-state', {
      maximized: this.win.isMaximized(),
      fullscreen: this.win.isFullScreen() || this.htmlFullscreen,
    });
  }

  focusOmnibox(select = true) {
    this.ui.focus();
    this.ui.send('ui:focus-omnibox', { select });
  }

  tabChanged(tab) {
    if (tab.id === this.activeId) this.win.setTitle(`${tab.title || 'New Tab'} - Relay Browser`);
    this.scheduleState();
    this.ctx.windows.sessionChanged();
  }

  tabCrashed(tab) {
    if (tab.id === this.activeId) this.win.contentView.removeChildView(tab.view);
    this.scheduleState();
  }

  scheduleState() {
    if (this.stateQueued || this.closed) return;
    this.stateQueued = true;
    setImmediate(() => {
      this.stateQueued = false;
      if (!this.closed) this.ui.send('ui:state', this.snapshot());
    });
  }

  snapshot() {
    const active = this.activeTab;
    return {
      tabs: this.tabs.map((t) => t.snapshot()),
      groups: [...this.groups.values()],
      activeId: this.activeId,
      bookmarked: active ? this.ctx.bookmarks.isBookmarked(active.displayUrl()) : false,
      canReopen: this.closedTabs.length > 0,
      downloadsActive: this.ctx.downloads.activeCount(),
      hasDownloads: this.ctx.downloads.list().some((d) => Date.now() - d.start < 3600000 * 6),
      partition: active?.partition || this.defaultPartition,
      isDark: this.incognito || this.ctx.settings.isDark(),
    };
  }

  toast(message, extra = {}) {
    if (this.closed) return;
    const { width, height } = this.win.getContentBounds();
    const w = Math.min(520, width - 32);
    const anchor = { x: Math.round((width - w) / 2), y: height - 20, above: true, width: w, height: 52 };
    this.status.show({ type: 'toast', data: { message, ...extra } }, anchor);
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.status.type === 'toast' && this.status.hide(), 4000);
  }

  setStatus(tab, url) {
    if (tab.id !== this.activeId) return;
    if (this.status.type === 'toast') return;
    if (!url) return this.status.hide();
    const { height } = this.win.getContentBounds();
    const text = url.length > 300 ? `${url.slice(0, 300)}\u2026` : url;
    const anchor = { x: 0, y: height, above: true, width: Math.min(560, Math.round(this.win.getContentBounds().width / 2)), height: 26 };
    if (this.status.visible) {
      this.status.anchor = anchor;
      this.status.update({ type: 'status', data: { text } });
    } else {
      this.status.show({ type: 'status', data: { text } }, anchor);
    }
  }

  // ---------------------------------------------------------------- overlays

  showOmniboxDropdown(rect, data) {
    const anchor = { x: rect.x, y: rect.y, width: rect.width, height: rect.height || 60, maxHeight: 520 };
    if (this.popup.visible && this.popup.type === 'omnibox') {
      this.popup.anchor = anchor;
      this.popup.update({ type: 'omnibox', data });
    } else {
      this.popup.show({ type: 'omnibox', data }, anchor, { focus: false, autoHideOnBlur: false });
    }
  }

  hideOmniboxDropdown() {
    if (this.popup.type === 'omnibox') this.popup.hide();
  }

  showPopup(type, data, anchor, opts = { focus: true }) {
    this.popup.show({ type, data }, anchor, opts);
  }

  showHoverCard(tabId, rect) {
    const tab = this.getTab(tabId);
    if (!tab || !this.ctx.settings.get('tabHoverCards')) return;
    if (this.popup.visible && this.popup.type !== 'hovercard') return;
    const s = tab.snapshot();
    const data = { title: s.title, host: isInternal(s.url) ? 'Relay Browser' : hostOf(s.url) || s.url, account: s.account, muted: s.muted, audible: s.audible };
    const anchor = { x: rect.x, y: rect.y, width: 280, height: 90 };
    if (this.popup.visible) {
      this.popup.anchor = anchor;
      this.popup.applyBounds(280, 90);
      this.popup.update({ type: 'hovercard', data });
    } else {
      this.popup.show({ type: 'hovercard', data }, anchor, { focus: false, autoHideOnBlur: false });
    }
  }

  hideHoverCard() {
    if (this.popup.type === 'hovercard') this.popup.hide();
  }

  openFind() {
    const tab = this.activeTab;
    if (!tab) return;
    const { width } = this.win.getContentBounds();
    const anchor = { x: width - 16, y: this.contentTop(), width: 392, height: 64, align: 'right' };
    if (this.findBar.visible) {
      this.findBar.wc.focus();
      this.findBar.wc.send('overlay:focus-input');
      return;
    }
    this.findBar.show({ type: 'find', data: { text: this.lastFind || '' } }, anchor, { focus: true, autoHideOnBlur: false });
  }

  find(text, { forward = true, findNext = false } = {}) {
    const tab = this.activeTab;
    if (!tab) return;
    this.lastFind = text;
    if (!text) {
      tab.wc.stopFindInPage('clearSelection');
      this.findBar.update({ type: 'find', data: { text, matches: 0, active: 0 } });
      return;
    }
    tab.wc.findInPage(text, { forward, findNext });
  }

  findResult(tab, result) {
    if (tab.id !== this.activeId || !this.findBar.visible) return;
    if (!result.finalUpdate) return;
    this.findBar.update({ type: 'find', data: { text: this.lastFind, matches: result.matches, active: result.activeMatchOrdinal } });
  }

  closeFind() {
    this.activeTab?.wc.stopFindInPage('keepSelection');
    this.findBar.hide();
    this.activeTab?.wc.focus();
  }

  showZoomBubble(tab) {
    if (tab.id !== this.activeId) return;
    const anchor = this.anchors?.omniboxEnd || { x: this.win.getContentBounds().width - 200, y: this.topHeight - 6 };
    const data = { zoom: Math.round(tab.wc.getZoomFactor() * 100) };
    if (this.popup.visible && this.popup.type === 'zoom') this.popup.update({ type: 'zoom', data });
    else this.showPopup('zoom', data, { x: anchor.x, y: anchor.y, width: 300, height: 64, align: 'right' }, { focus: false, autoHideOnBlur: false });
    clearTimeout(this.zoomTimer);
    this.zoomTimer = setTimeout(() => this.popup.type === 'zoom' && this.popup.hide(), 2500);
  }

  overlayHidden(kind, type) {
    if (kind === 'popup' && type === 'omnibox') this.ui.send('ui:omnibox-dropdown-hidden');
    if (kind === 'popup' && type === 'permission') this.resolvePermission(false, false);
  }

  // ---------------------------------------------------------------- permissions

  requestPermission(wc, origin, permission, details) {
    return new Promise((resolve) => {
      this.pendingPermissions.push({ wc, origin, permission, details, resolve });
      if (this.pendingPermissions.length === 1) this.showNextPermission();
    });
  }

  showNextPermission() {
    const next = this.pendingPermissions[0];
    if (!next) return;
    const found = this.ctx.windows.findTab(next.wc);
    if (found && found.tab.id !== this.activeId) this.activateTab(found.tab.id);
    const kind =
      next.permission === 'media'
        ? (next.details.mediaTypes || []).includes('video')
          ? 'camera'
          : 'microphone'
        : next.permission;
    const data = { origin: next.origin, permission: kind, externalUrl: next.details.externalURL || '' };
    this.showPopup('permission', data, { x: 72, y: this.topHeight - 8, width: 340, height: 170 }, { focus: true, autoHideOnBlur: false });
  }

  resolvePermission(allow, remember) {
    const current = this.pendingPermissions.shift();
    if (!current) return;
    if (remember && current.permission !== 'openExternal') {
      this.ctx.settings.setSitePermission(current.origin, current.permission, allow ? 'allow' : 'deny');
    }
    current.resolve(!!allow);
    if (this.popup.type === 'permission') {
      this.popup.type = null;
      this.popup.hide();
    }
    if (this.pendingPermissions.length) setTimeout(() => this.showNextPermission(), 150);
  }

  // ---------------------------------------------------------------- misc actions

  async savePage(tab = this.activeTab) {
    if (!tab) return;
    const name = (tab.title || 'page').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 120) || 'page';
    const result = await dialog.showSaveDialog(this.win, {
      defaultPath: path.join(this.ctx.settings.get('downloadPath'), `${name}.html`),
      filters: [
        { name: 'Webpage, Complete', extensions: ['html', 'htm'] },
        { name: 'Webpage, HTML Only', extensions: ['html', 'htm'] },
      ],
    });
    if (result.canceled || !result.filePath) return;
    tab.wc.savePage(result.filePath, 'HTMLComplete').catch((err) => this.toast(`Could not save page: ${err.message}`));
  }

  toggleDevTools(tab = this.activeTab) {
    if (!tab) return;
    if (tab.wc.isDevToolsOpened()) tab.wc.closeDevTools();
    else tab.wc.openDevTools({ mode: 'undocked' });
  }

  handleKey(event, input, tab, overlay) {
    handleShortcut(this, event, input, { tab, overlay });
  }

  serialize() {
    const bounds = this.win.isMaximized() || this.win.isFullScreen() ? this.win.getNormalBounds() : this.win.getBounds();
    return {
      bounds,
      maximized: this.win.isMaximized(),
      activeIndex: Math.max(0, this.indexOf(this.activeId)),
      groups: [...this.groups.values()],
      tabs: this.tabs.map((t) => t.serialize()).filter((t) => !t.url.startsWith('view-source:')),
    };
  }

  restoreState(state) {
    for (const g of state.groups || []) this.groups.set(g.id, { ...g, collapsed: !!g.collapsed });
    const activeIndex = Math.min(state.activeIndex || 0, state.tabs.length - 1);
    state.tabs.forEach((t, i) => {
      const validAccount = !t.appId || this.ctx.apps.accountFor(t.appId, t.accountId);
      this.createTab({
        url: t.url,
        title: t.title,
        favicon: t.favicon,
        partition: validAccount ? t.partition : MAIN_PARTITION,
        appId: validAccount ? t.appId : null,
        accountId: validAccount ? t.accountId : null,
        pinned: t.pinned,
        groupId: t.groupId,
        lazy: i !== activeIndex,
        active: i === activeIndex,
      });
    });
    this.cleanupGroups();
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.pendingPermissions) p.resolve(false);
    this.pendingPermissions = [];
    for (const tab of this.tabs) tab.destroy();
    this.popup.destroy();
    this.findBar.destroy();
    this.status.destroy();
    this.ctx.windows.remove(this);
  }
}

function formatUntil(ts) {
  const mins = Math.max(1, Math.round((ts - Date.now()) / 60000));
  if (mins < 60) return `in ${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `in ${h}h${m ? ` ${m}m` : ''}`;
}

module.exports = { BrowserShell, GROUP_COLORS, formatUntil };
