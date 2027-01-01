const { app, session, net, desktopCapturer, Menu } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const { originOf } = require('./util');

const PAGES_DIR = path.join(__dirname, '..', 'pages');

const ALWAYS_ALLOW = new Set([
  'fullscreen',
  'clipboard-sanitized-write',
  'pointerLock',
  'keyboardLock',
  'speaker-selection',
  'storage-access',
  'top-level-storage-access',
  'window-management',
  'fileSystem',
]);
const PROMPTABLE = new Set([
  'media',
  'geolocation',
  'notifications',
  'midi',
  'midiSysex',
  'clipboard-read',
  'idle-detection',
  'display-capture',
  'openExternal',
  'hid',
  'serial',
  'usb',
]);

/** A plain Chrome user agent: many sites (Google sign-in in particular) refuse "Electron" UAs. */
function chromeUserAgent() {
  const chrome = process.versions.chrome || '140.0.0.0';
  const major = chrome.split('.')[0];
  const platform =
    process.platform === 'win32'
      ? 'Windows NT 10.0; Win64; x64'
      : process.platform === 'darwin'
        ? 'Macintosh; Intel Mac OS X 10_15_7'
        : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

function handleInternalProtocol(ses) {
  ses.protocol.handle('browser', (request) => {
    const url = new URL(request.url);
    const page = url.hostname || 'newtab';
    let rel = decodeURIComponent(url.pathname || '/').replace(/^\/+/, '');
    if (!rel) rel = `${page}.html`;
    const file = path.normalize(path.join(PAGES_DIR, rel));
    if (!file.startsWith(PAGES_DIR + path.sep)) return new Response('Forbidden', { status: 403 });
    if (!rel.includes('.') && !rel.includes('/')) {
      return net.fetch(pathToFileURL(path.join(PAGES_DIR, `${page}.html`)).toString());
    }
    return net.fetch(pathToFileURL(file).toString()).catch(
      () => new Response(`<h1>Page not found</h1>`, { status: 404, headers: { 'content-type': 'text/html' } }),
    );
  });
}

class SessionManager {
  constructor(ctx) {
    this.ctx = ctx;
    this.prepared = new Map();
    this.userAgent = chromeUserAgent();
    app.userAgentFallback = this.userAgent;
  }

  get(partition) {
    const existing = this.prepared.get(partition);
    if (existing) return existing;
    const ses = session.fromPartition(partition);
    this.prepared.set(partition, ses);
    this.prepare(ses, partition);
    return ses;
  }

  isIncognito(partition) {
    return !partition.startsWith('persist:');
  }

  prepare(ses, partition) {
    const incognito = this.isIncognito(partition);
    ses.setUserAgent(this.userAgent);
    handleInternalProtocol(ses);
    this.ctx.downloads.attach(ses, { incognito });
    ses.setSpellCheckerEnabled(this.ctx.settings.get('spellcheck'));

    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      const headers = details.requestHeaders;
      if (this.ctx.settings.get('doNotTrack')) headers.DNT = '1';
      callback({ requestHeaders: headers });
    });

    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
      const origin = originOf(details.requestingUrl || wc?.getURL() || '');
      if (origin.startsWith('browser://')) return callback(true);
      if (ALWAYS_ALLOW.has(permission)) return callback(true);
      if (!PROMPTABLE.has(permission)) return callback(false);
      if (permission === 'openExternal') {
        return this.ctx.promptPermission(wc, origin, permission, details).then(callback, () => callback(false));
      }
      const saved = this.ctx.settings.getSitePermission(origin, permission);
      if (saved === 'allow') return callback(true);
      if (saved === 'deny') return callback(false);
      this.ctx.promptPermission(wc, origin, permission, details).then(callback, () => callback(false));
    });

    ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
      const origin = originOf(requestingOrigin || '');
      if (origin.startsWith('browser://')) return true;
      if (ALWAYS_ALLOW.has(permission)) return true;
      return this.ctx.settings.getSitePermission(origin, permission) === 'allow';
    });

    ses.setDisplayMediaRequestHandler(async (request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
        if (!sources.length) return callback({});
        const picked = await new Promise((resolve) => {
          const menu = Menu.buildFromTemplate([
            { label: 'Choose what to share', enabled: false },
            { type: 'separator' },
            ...sources.slice(0, 30).map((s) => ({ label: s.name.slice(0, 80), click: () => resolve(s) })),
            { type: 'separator' },
            { label: 'Cancel', click: () => resolve(null) },
          ]);
          menu.popup({ callback: () => setTimeout(() => resolve(null), 50) });
        });
        if (!picked) return callback({});
        callback({ video: picked, audio: request.audioRequested && process.platform === 'win32' ? 'loopback' : undefined });
      } catch {
        callback({});
      }
    });

    if (!incognito) this.ctx.extensions?.attachSession(ses, partition);
  }

  setSpellcheck(enabled) {
    for (const ses of this.prepared.values()) ses.setSpellCheckerEnabled(enabled);
  }

  all() {
    return [...this.prepared.entries()];
  }
}

module.exports = { SessionManager, handleInternalProtocol, chromeUserAgent };
