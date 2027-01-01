const { shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { JsonStore } = require('./store');
const { uid } = require('./util');

function uniquePath(dir, filename) {
  const ext = path.extname(filename);
  const base = path.basename(filename, ext);
  let candidate = path.join(dir, filename);
  for (let i = 1; fs.existsSync(candidate) && i < 1000; i++) candidate = path.join(dir, `${base} (${i})${ext}`);
  return candidate;
}

class Downloads extends EventEmitter {
  constructor(settings) {
    super();
    this.settings = settings;
    this.store = new JsonStore('downloads', { items: [] });
    this.live = new Map(); // id -> DownloadItem
    for (const item of this.store.data.items) if (item.state === 'progressing') item.state = 'interrupted';
  }

  attach(ses, { incognito = false } = {}) {
    ses.on('will-download', (_event, item) => this.track(item, incognito));
  }

  track(item, incognito) {
    const id = uid();
    const filename = item.getFilename();
    if (!this.settings.get('askWhereToSave')) {
      const dir = this.settings.get('downloadPath');
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch {}
      item.setSavePath(uniquePath(dir, filename));
    } else {
      item.setSaveDialogOptions({ defaultPath: path.join(this.settings.get('downloadPath'), filename) });
    }
    const record = {
      id,
      filename,
      url: item.getURL(),
      path: item.getSavePath(),
      total: item.getTotalBytes(),
      received: 0,
      state: 'progressing',
      paused: false,
      start: Date.now(),
      speed: 0,
      incognito,
    };
    this.live.set(id, item);
    this.store.data.items.unshift(record);
    if (this.store.data.items.length > 500) this.store.data.items.length = 500;
    this.emit('started', record);

    let lastBytes = 0;
    let lastTime = Date.now();
    item.on('updated', (_e, state) => {
      const now = Date.now();
      record.path = item.getSavePath() || record.path;
      record.filename = path.basename(record.path || filename);
      record.received = item.getReceivedBytes();
      record.total = item.getTotalBytes();
      record.state = state === 'interrupted' ? 'interrupted' : 'progressing';
      record.paused = item.isPaused();
      if (now - lastTime >= 500) {
        record.speed = Math.max(0, ((record.received - lastBytes) * 1000) / (now - lastTime));
        lastBytes = record.received;
        lastTime = now;
      }
      this.changed(false);
    });
    item.once('done', (_e, state) => {
      record.state = state; // completed | cancelled | interrupted
      record.received = item.getReceivedBytes();
      record.path = item.getSavePath() || record.path;
      record.filename = path.basename(record.path || filename);
      record.paused = false;
      record.speed = 0;
      this.live.delete(id);
      if (incognito) this.store.data.items = this.store.data.items.filter((r) => r.id !== id);
      this.changed(true);
      this.emit('done', record);
    });
    this.changed(true);
  }

  list() {
    return this.store.data.items.map((r) => ({ ...r, exists: r.state === 'completed' ? fs.existsSync(r.path) : undefined }));
  }

  activeCount() {
    return this.store.data.items.filter((r) => r.state === 'progressing').length;
  }

  get(id) {
    return this.store.data.items.find((r) => r.id === id);
  }

  action(id, action) {
    const record = this.get(id);
    if (!record) return false;
    const item = this.live.get(id);
    switch (action) {
      case 'pause':
        item?.pause();
        break;
      case 'resume':
        if (item?.canResume()) item.resume();
        break;
      case 'cancel':
        item?.cancel();
        break;
      case 'open':
        if (record.state === 'completed') shell.openPath(record.path);
        break;
      case 'show':
        if (record.path) shell.showItemInFolder(record.path);
        break;
      case 'remove':
        if (item) item.cancel();
        this.store.data.items = this.store.data.items.filter((r) => r.id !== id);
        break;
      default:
        return false;
    }
    this.changed(true);
    return true;
  }

  clear() {
    this.store.data.items = this.store.data.items.filter((r) => r.state === 'progressing');
    this.changed(true);
  }

  changed(persist) {
    if (persist) this.store.save();
    this.emit('changed');
  }
}

module.exports = { Downloads };
