const { app, session, dialog, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { ElectronChromeExtensions } = require('electron-chrome-extensions');
const { installChromeWebStore, installExtension, uninstallExtension, loadAllExtensions } = require('electron-chrome-web-store');
const { MAIN_PARTITION } = require('./apps');

function sessionExtensions(ses) {
  return ses.extensions || ses;
}

/**
 * Chrome extension support for every account session:
 *  - Chrome Web Store "Add to Chrome" works in the main session.
 *  - Whatever gets installed is mirrored into every account partition, so
 *    your password manager / ad blocker works in all accounts at once.
 *  - chrome.tabs / action popups are wired to our own tab model.
 */
class ExtensionsManager extends EventEmitter {
  constructor(ctx) {
    super();
    this.ctx = ctx;
    this.extensionsPath = path.join(app.getPath('userData'), 'Extensions');
    this.byPartition = new Map(); // partition -> ElectronChromeExtensions
    this.ready = null;
  }

  async init() {
    fs.mkdirSync(this.extensionsPath, { recursive: true });
    ElectronChromeExtensions.handleCRXProtocol(session.defaultSession);
    const mainSession = this.ctx.sessions.get(MAIN_PARTITION);
    this.ready = installChromeWebStore({
      session: mainSession,
      extensionsPath: this.extensionsPath,
      allowUnpackedExtensions: true,
      autoUpdate: true,
    }).catch((err) => console.error('[extensions] web store init failed', err));
    await this.ready;
    await this.loadUnpacked(mainSession);
    sessionExtensions(mainSession).on('extension-loaded', (_e, ext) => this.mirror(ext, mainSession));
    sessionExtensions(mainSession).on('extension-unloaded', (_e, ext) => this.unmirror(ext.id, mainSession));
    this.emit('changed');
  }

  attachSession(ses, partition) {
    if (this.byPartition.has(partition)) return;
    const ctx = this.ctx;
    const extensions = new ElectronChromeExtensions({
      session: ses,
      async createTab(details) {
        const shell = ctx.windows.focusedOrFirst() || ctx.windows.create();
        const tab = shell.createTab({ url: details.url || 'browser://newtab/', partition, active: details.active !== false });
        return [tab.wc, shell.win];
      },
      selectTab(wc) {
        const found = ctx.windows.findTab(wc);
        if (found) {
          found.shell.activateTab(found.tab.id);
          found.shell.win.focus();
        }
      },
      removeTab(wc) {
        const found = ctx.windows.findTab(wc);
        if (found) found.shell.closeTab(found.tab.id);
      },
      async createWindow(details) {
        const url = Array.isArray(details.url) ? details.url[0] : details.url;
        const shell = ctx.windows.create({ url: url || 'browser://newtab/', incognito: !!details.incognito });
        return shell.win;
      },
      removeWindow(win) {
        ctx.windows.fromWindow(win)?.win.close();
      },
      assignTabDetails(details, wc) {
        const found = ctx.windows.findTab(wc);
        if (found) {
          details.pinned = found.tab.pinned;
          details.groupId = found.tab.groupId ? Number.parseInt(found.tab.groupId, 36) || -1 : -1;
          details.audible = found.tab.audible;
          details.mutedInfo = { muted: found.tab.wc.isAudioMuted() };
        }
      },
    });
    this.byPartition.set(partition, extensions);
    extensions.on('browser-action-popup-created', () => this.emit('popup'));
    if (partition !== MAIN_PARTITION) {
      // Load everything the main session has into this account too.
      Promise.resolve(this.ready)
        .then(() => loadAllExtensions(ses, this.extensionsPath, { allowUnpacked: true }))
        .then(() => this.loadUnpacked(ses))
        .catch((err) => console.warn('[extensions] load into', partition, 'failed:', err.message));
    }
  }

  forPartition(partition) {
    return this.byPartition.get(partition);
  }

  addTab(tab, win) {
    this.forPartition(tab.partition)?.addTab(tab.wc, win);
  }

  selectTab(tab) {
    this.forPartition(tab.partition)?.selectTab(tab.wc);
  }

  contextMenuItems(tab, params) {
    try {
      return this.forPartition(tab.partition)?.getContextMenuItems(tab.wc, params) || [];
    } catch {
      return [];
    }
  }

  otherSessions(except) {
    return [...this.byPartition.keys()]
      .map((p) => this.ctx.sessions.get(p))
      .filter((s) => s !== except);
  }

  async mirror(ext, source) {
    for (const ses of this.otherSessions(source)) {
      const api = sessionExtensions(ses);
      if (api.getExtension(ext.id)) continue;
      try {
        await api.loadExtension(ext.path, { allowFileAccess: true });
      } catch (err) {
        console.warn('[extensions] mirror failed', ext.name, err.message);
      }
    }
    this.emit('changed');
  }

  unmirror(id, source) {
    for (const ses of this.otherSessions(source)) {
      const api = sessionExtensions(ses);
      if (api.getExtension(id)) api.removeExtension(id);
    }
    this.emit('changed');
  }

  async loadUnpacked(ses) {
    const api = sessionExtensions(ses);
    for (const dir of this.ctx.settings.get('unpackedExtensions')) {
      if (!fs.existsSync(path.join(dir, 'manifest.json'))) continue;
      try {
        const loaded = api.getAllExtensions().some((e) => path.resolve(e.path) === path.resolve(dir));
        if (!loaded) await api.loadExtension(dir, { allowFileAccess: true });
      } catch (err) {
        console.warn('[extensions] unpacked load failed', dir, err.message);
      }
    }
  }

  list() {
    const main = sessionExtensions(this.ctx.sessions.get(MAIN_PARTITION));
    const unpacked = new Set(this.ctx.settings.get('unpackedExtensions').map((p) => path.resolve(p)));
    return main.getAllExtensions().map((e) => ({
      id: e.id,
      name: e.name,
      version: e.version,
      description: e.manifest?.description || '',
      icon: pickIcon(e),
      unpacked: unpacked.has(path.resolve(e.path)),
      path: e.path,
      optionsUrl: e.manifest?.options_page || e.manifest?.options_ui?.page ? `${e.url}${e.manifest.options_page || e.manifest.options_ui.page}` : '',
    }));
  }

  async install(id) {
    const main = this.ctx.sessions.get(MAIN_PARTITION);
    await installExtension(id, { session: main, extensionsPath: this.extensionsPath });
  }

  async remove(id) {
    const main = this.ctx.sessions.get(MAIN_PARTITION);
    const ext = sessionExtensions(main).getExtension(id);
    if (!ext) return false;
    const unpacked = this.ctx.settings.get('unpackedExtensions');
    const resolved = path.resolve(ext.path);
    if (unpacked.some((p) => path.resolve(p) === resolved)) {
      this.ctx.settings.setInternal('unpackedExtensions', unpacked.filter((p) => path.resolve(p) !== resolved));
      sessionExtensions(main).removeExtension(id);
    } else {
      await uninstallExtension(id, { session: main, extensionsPath: this.extensionsPath });
    }
    this.unmirror(id, main);
    return true;
  }

  async loadUnpackedFromDialog(win) {
    const result = await dialog.showOpenDialog(win, { title: 'Select extension directory', properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return { ok: false };
    const dir = result.filePaths[0];
    if (!fs.existsSync(path.join(dir, 'manifest.json'))) return { ok: false, error: 'That folder has no manifest.json' };
    const list = this.ctx.settings.get('unpackedExtensions');
    if (!list.includes(dir)) this.ctx.settings.setInternal('unpackedExtensions', [...list, dir]);
    const main = this.ctx.sessions.get(MAIN_PARTITION);
    try {
      const ext = await sessionExtensions(main).loadExtension(dir, { allowFileAccess: true });
      return { ok: true, name: ext.name };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }
}

function pickIcon(ext) {
  const icons = ext.manifest?.icons || {};
  const sizes = Object.keys(icons)
    .map(Number)
    .sort((a, b) => b - a);
  const best = sizes.find((s) => s <= 128) || sizes[0];
  if (!best) return '';
  try {
    const file = path.join(ext.path, String(icons[best]).replace(/^\//, ''));
    if (!file.startsWith(path.resolve(ext.path))) return '';
    const image = nativeImage.createFromPath(file);
    return image.isEmpty() ? '' : image.resize({ width: 48, height: 48 }).toDataURL();
  } catch {
    return '';
  }
}

module.exports = { ExtensionsManager };
