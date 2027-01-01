const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const openStores = new Set();

/**
 * Tiny debounced JSON persistence. Writes go to a temp file and are renamed
 * so a crash mid-write never corrupts the previous copy.
 */
class JsonStore {
  constructor(name, defaults, { delay = 500 } = {}) {
    this.file = path.join(app.getPath('userData'), `${name}.json`);
    this.delay = delay;
    this.timer = null;
    this.data = structuredClone(defaults);
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (parsed && typeof parsed === 'object') Object.assign(this.data, parsed);
    } catch {
      // First run or unreadable file: keep defaults.
    }
    openStores.add(this);
  }

  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.delay);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const tmp = `${this.file}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('[store] failed to write', this.file, err);
    }
  }

  static flushAll() {
    for (const store of openStores) if (store.timer) store.flush();
  }
}

module.exports = { JsonStore };
