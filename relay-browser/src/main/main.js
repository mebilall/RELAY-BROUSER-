const { app, protocol, Menu } = require('electron');
const { Settings } = require('./settings');
const { History } = require('./history');
const { Bookmarks } = require('./bookmarks');
const { Apps, MAIN_PARTITION } = require('./apps');
const { Downloads } = require('./downloads');
const { SessionManager } = require('./sessions');
const { ExtensionsManager } = require('./extensions');
const { WindowManager } = require('./windows');
const { Suggest } = require('./suggest');
const { registerIpc } = require('./ipc');
const { JsonStore } = require('./store');
const { resolveInput } = require('./util');

app.setName('Relay Browser');
if (process.platform === 'win32') app.setAppUserModelId('com.relay.browser');

protocol.registerSchemesAsPrivileged([
  { scheme: 'browser', privileges: { standard: true, secure: true, supportFetchAPI: true, allowServiceWorkers: false, codeCache: true } },
]);

// Smooth, Chrome-like scrolling and overlay scrollbars.
app.commandLine.appendSwitch('enable-smooth-scrolling');
app.commandLine.appendSwitch('enable-features', 'OverlayScrollbar,ParallelDownloading');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let ctx = null;

  const urlsFromArgv = (argv) =>
    argv
      .slice(1)
      .filter((a) => !a.startsWith('-') && a !== '.' && !a.endsWith('.js') && !/electron(\.exe)?$/i.test(a) && a !== process.execPath)
      .filter((a) => /^(https?|file|browser):|\.(html?|pdf)$/i.test(a))
      .map((a) => resolveInput(a, 'google'));

  app.on('second-instance', (_e, argv) => {
    if (!ctx) return;
    const urls = urlsFromArgv(argv);
    const shell = ctx.windows.focusedOrFirst();
    if (!shell) return ctx.windows.create({ urls });
    for (const url of urls) shell.createTab({ url });
    if (!urls.length) ctx.windows.create();
    else {
      if (shell.win.isMinimized()) shell.win.restore();
      shell.win.focus();
    }
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    if (!ctx) return app.once('ready', () => setTimeout(() => ctx?.windows.focusedOrFirst()?.createTab({ url }), 800));
    const shell = ctx.windows.focusedOrFirst() || ctx.windows.create();
    shell.createTab({ url });
  });

  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    const settings = new Settings();
    ctx = {
      settings,
      history: new History(),
      bookmarks: new Bookmarks(),
      apps: new Apps(),
      downloads: new Downloads(settings),
    };
    ctx.extensions = new ExtensionsManager(ctx);
    ctx.sessions = new SessionManager(ctx);
    ctx.windows = new WindowManager(ctx);
    ctx.suggest = new Suggest(ctx);
    ctx.promptPermission = (wc, origin, permission, details) => {
      const found = wc && ctx.windows.findTab(wc);
      const shell = found?.shell || ctx.windows.focusedOrFirst();
      return shell ? shell.requestPermission(wc, origin, permission, details) : Promise.resolve(false);
    };

    registerIpc(ctx);
    ctx.sessions.get(MAIN_PARTITION);
    ctx.extensions.init().catch((err) => console.error('[extensions] init failed', err));

    ctx.windows.restoreOrCreate();
    const startupUrls = urlsFromArgv(process.argv);
    if (startupUrls.length) {
      const shell = ctx.windows.focusedOrFirst();
      for (const url of startupUrls) shell.createTab({ url });
    }
    ctx.apps.fetchMissingIcons();
    // Prepare every account session early so switching accounts is instant.
    setTimeout(() => {
      for (const partition of ctx.apps.allPartitions()) ctx.sessions.get(partition);
    }, 1500);

    app.on('activate', () => {
      if (!ctx.windows.count()) ctx.windows.create();
    });
  });

  app.on('before-quit', () => {
    if (!ctx) return;
    ctx.windows.saveNow();
    ctx.windows.quitting = true;
    JsonStore.flushAll();
  });

  app.on('window-all-closed', () => {
    JsonStore.flushAll();
    if (process.platform !== 'darwin') app.quit();
  });
}
