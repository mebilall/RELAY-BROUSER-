const { net, session } = require('electron');
const { EventEmitter } = require('events');
const { JsonStore } = require('./store');
const { uid, hostOf, clampInt, stripUrl } = require('./util');

const MAIN_PARTITION = 'persist:main';
const ACCOUNT_COLORS = ['#8ab4f8', '#f28b82', '#fdd663', '#81c995', '#ff8bcb', '#c58af9', '#78d9ec', '#fcad70'];
const MAX_TABS_PER_LAUNCH = 20;
const HOUR = 3600000;

function account(label, index, partition) {
  return {
    id: uid(),
    label,
    partition: partition || `persist:acct-${uid(12)}`,
    color: ACCOUNT_COLORS[index % ACCOUNT_COLORS.length],
    limitedUntil: 0,
  };
}

function seedApp(name, url) {
  return {
    id: uid(),
    name,
    url,
    icon: '',
    tabCount: 1,
    resetHours: 5,
    activeAccount: 0,
    group: true,
    accounts: [account('Main', 0, MAIN_PARTITION)],
  };
}

const SEEDS = [
  ['Gmail', 'https://mail.google.com/'],
  ['ChatGPT', 'https://chatgpt.com/'],
  ['Claude', 'https://claude.ai/new'],
  ['Google AI Studio', 'https://aistudio.google.com/'],
  ['Gemini', 'https://gemini.google.com/app'],
  ['YouTube', 'https://www.youtube.com/'],
  ['Figma', 'https://www.figma.com/files'],
  ['Pinterest', 'https://www.pinterest.com/'],
];

/**
 * Apps are the tiles on the new tab page. Every app owns a list of accounts and
 * every account is an isolated Chromium session partition (its own cookies,
 * storage and logins), so several accounts of the same site can live side by
 * side in one window — no profile switching.
 */
class Apps extends EventEmitter {
  constructor() {
    super();
    this.store = new JsonStore('apps', { apps: SEEDS.map(([n, u]) => seedApp(n, u)), seeded: true });
    this.iconQueue = new Set();
    this.timer = setInterval(() => this.expireLimits(), 30000);
    this.timer.unref?.();
  }

  list() {
    const now = Date.now();
    return this.store.data.apps.map((app) => ({
      ...app,
      accounts: app.accounts.map((a) => ({ ...a, limited: a.limitedUntil > now })),
    }));
  }

  get(id) {
    return this.store.data.apps.find((a) => a.id === id) || null;
  }

  findByUrl(url) {
    const host = hostOf(url).replace(/^www\./, '');
    if (!host) return null;
    return this.store.data.apps.find((a) => hostOf(a.url).replace(/^www\./, '') === host) || null;
  }

  match(text) {
    const q = text.toLowerCase().trim();
    if (!q) return [];
    return this.store.data.apps.filter(
      (a) => a.name.toLowerCase().startsWith(q) || stripUrl(a.url).startsWith(q) || a.name.toLowerCase().includes(` ${q}`),
    );
  }

  add({ name, url, icon }) {
    const cleanUrl = normalizeAppUrl(url);
    if (!cleanUrl) return null;
    const app = seedApp(String(name || hostOf(cleanUrl)).slice(0, 60), cleanUrl);
    if (typeof icon === 'string' && icon.startsWith('data:image/') && icon.length < 400000) app.icon = icon;
    this.store.data.apps.push(app);
    this.changed();
    if (!app.icon) this.fetchIcon(app.id);
    return app;
  }

  update(id, patch) {
    const app = this.get(id);
    if (!app) return null;
    if (typeof patch.name === 'string' && patch.name.trim()) app.name = patch.name.trim().slice(0, 60);
    if (typeof patch.url === 'string') {
      const clean = normalizeAppUrl(patch.url);
      if (clean && clean !== app.url) {
        app.url = clean;
        if (!patch.icon) {
          app.icon = '';
          this.fetchIcon(app.id);
        }
      }
    }
    if (typeof patch.icon === 'string' && (patch.icon === '' || (patch.icon.startsWith('data:image/') && patch.icon.length < 400000))) {
      app.icon = patch.icon;
      if (!patch.icon) this.fetchIcon(app.id);
    }
    if (patch.tabCount !== undefined) app.tabCount = clampInt(patch.tabCount, 1, MAX_TABS_PER_LAUNCH, app.tabCount);
    if (patch.resetHours !== undefined) {
      const h = Number(patch.resetHours);
      if (Number.isFinite(h) && h >= 0 && h <= 24 * 31) app.resetHours = Math.round(h * 100) / 100;
    }
    if (typeof patch.group === 'boolean') app.group = patch.group;
    this.changed();
    return app;
  }

  remove(id) {
    const before = this.store.data.apps.length;
    this.store.data.apps = this.store.data.apps.filter((a) => a.id !== id);
    if (this.store.data.apps.length !== before) this.changed();
  }

  reorder(ids) {
    if (!Array.isArray(ids)) return;
    const byId = new Map(this.store.data.apps.map((a) => [a.id, a]));
    const ordered = ids.map((id) => byId.get(id)).filter(Boolean);
    for (const a of this.store.data.apps) if (!ordered.includes(a)) ordered.push(a);
    this.store.data.apps = ordered;
    this.changed();
  }

  addAccount(appId, label, { reusePartitionOf } = {}) {
    const app = this.get(appId);
    if (!app || app.accounts.length >= 50) return null;
    let partition;
    if (reusePartitionOf) partition = this.partitionByAccountLabel(reusePartitionOf);
    const acct = account(String(label || `Account ${app.accounts.length + 1}`).slice(0, 80), app.accounts.length, partition);
    app.accounts.push(acct);
    this.changed();
    return acct;
  }

  /** Accounts are per-app, but the same login (e.g. a Google account) can be shared across apps by label. */
  partitionByAccountLabel(label) {
    for (const app of this.store.data.apps) {
      const found = app.accounts.find((a) => a.label === label);
      if (found) return found.partition;
    }
    return undefined;
  }

  knownAccountLabels() {
    const labels = new Map();
    for (const app of this.store.data.apps) for (const a of app.accounts) if (!labels.has(a.label)) labels.set(a.label, a.partition);
    return [...labels.keys()];
  }

  renameAccount(appId, accountId, label) {
    const acct = this.get(appId)?.accounts.find((a) => a.id === accountId);
    if (!acct || typeof label !== 'string' || !label.trim()) return false;
    acct.label = label.trim().slice(0, 80);
    this.changed();
    return true;
  }

  async removeAccount(appId, accountId, { clearData = false } = {}) {
    const app = this.get(appId);
    if (!app || app.accounts.length <= 1) return false;
    const idx = app.accounts.findIndex((a) => a.id === accountId);
    if (idx < 0) return false;
    const [removed] = app.accounts.splice(idx, 1);
    if (app.activeAccount >= app.accounts.length) app.activeAccount = 0;
    this.changed();
    const stillUsed = this.store.data.apps.some((a) => a.accounts.some((x) => x.partition === removed.partition));
    if (clearData && !stillUsed && removed.partition !== MAIN_PARTITION) {
      await session.fromPartition(removed.partition).clearStorageData();
    }
    return true;
  }

  moveAccount(appId, accountId, direction) {
    const app = this.get(appId);
    if (!app) return;
    const i = app.accounts.findIndex((a) => a.id === accountId);
    const j = i + (direction < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= app.accounts.length) return;
    const activeId = app.accounts[app.activeAccount]?.id;
    [app.accounts[i], app.accounts[j]] = [app.accounts[j], app.accounts[i]];
    app.activeAccount = Math.max(0, app.accounts.findIndex((a) => a.id === activeId));
    this.changed();
  }

  setActiveAccount(appId, accountId) {
    const app = this.get(appId);
    const idx = app ? app.accounts.findIndex((a) => a.id === accountId) : -1;
    if (idx < 0) return null;
    app.activeAccount = idx;
    this.changed();
    return app.accounts[idx];
  }

  clearLimit(appId, accountId) {
    const acct = this.get(appId)?.accounts.find((a) => a.id === accountId);
    if (!acct) return;
    acct.limitedUntil = 0;
    this.changed();
  }

  markLimited(appId, accountId) {
    const app = this.get(appId);
    const acct = app?.accounts.find((a) => a.id === accountId);
    if (!acct) return;
    acct.limitedUntil = app.resetHours > 0 ? Date.now() + app.resetHours * HOUR : 0;
    this.changed();
  }

  /**
   * The "left button": the current account hit its limit, so mark it (it
   * comes back automatically after `resetHours`) and move to the next
   * account that is not resting.
   */
  switchToNext(appId, { markCurrentLimited = true } = {}) {
    const app = this.get(appId);
    if (!app) return null;
    const now = Date.now();
    const current = app.accounts[app.activeAccount];
    if (markCurrentLimited && current && app.accounts.length > 1 && app.resetHours > 0) {
      current.limitedUntil = now + app.resetHours * HOUR;
    }
    const n = app.accounts.length;
    let next = -1;
    for (let step = 1; step <= n; step++) {
      const idx = (app.activeAccount + step) % n;
      if (app.accounts[idx].limitedUntil <= now) {
        next = idx;
        break;
      }
    }
    if (next < 0) {
      // Everything is resting: pick the one that frees up soonest.
      next = app.accounts.reduce((best, a, i) => (a.limitedUntil < app.accounts[best].limitedUntil ? i : best), 0);
    }
    app.activeAccount = next;
    this.changed();
    return app.accounts[next];
  }

  /**
   * Which accounts to use when launching `count` tabs: starts at the active
   * account, skips accounts that are resting, and wraps around.
   */
  planLaunch(appId, count) {
    const app = this.get(appId);
    if (!app) return [];
    const n = clampInt(count ?? app.tabCount, 1, MAX_TABS_PER_LAUNCH, 1);
    const now = Date.now();
    const order = app.accounts.map((_, i) => app.accounts[(app.activeAccount + i) % app.accounts.length]);
    const ready = order.filter((a) => a.limitedUntil <= now);
    const pool = ready.length ? ready : order;
    const out = [];
    for (let i = 0; i < n; i++) out.push(pool[i % pool.length]);
    return out;
  }

  expireLimits() {
    const now = Date.now();
    let changed = false;
    for (const app of this.store.data.apps) {
      for (const a of app.accounts) {
        if (a.limitedUntil && a.limitedUntil <= now) {
          a.limitedUntil = 0;
          changed = true;
        }
      }
    }
    if (changed) this.changed();
  }

  accountFor(appId, accountId) {
    const app = this.get(appId);
    return app?.accounts.find((a) => a.id === accountId) || null;
  }

  /** Every partition used by any account, so sessions can be prepared up-front. */
  allPartitions() {
    const set = new Set([MAIN_PARTITION]);
    for (const app of this.store.data.apps) for (const a of app.accounts) set.add(a.partition);
    return [...set];
  }

  async fetchIcon(appId) {
    const app = this.get(appId);
    if (!app || this.iconQueue.has(appId)) return;
    this.iconQueue.add(appId);
    try {
      const host = hostOf(app.url);
      const res = await net.fetch(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
      if (res.ok) {
        const type = res.headers.get('content-type') || 'image/png';
        const buf = Buffer.from(await res.arrayBuffer());
        const fresh = this.get(appId);
        if (fresh && !fresh.icon && buf.length < 300000) {
          fresh.icon = `data:${type};base64,${buf.toString('base64')}`;
          this.changed();
        }
      }
    } catch (err) {
      console.warn('[apps] icon fetch failed', err.message);
    } finally {
      this.iconQueue.delete(appId);
    }
  }

  fetchMissingIcons() {
    for (const app of this.store.data.apps) if (!app.icon) this.fetchIcon(app.id);
  }

  changed() {
    this.store.save();
    this.emit('changed');
  }
}

function normalizeAppUrl(url) {
  let text = String(url || '').trim();
  if (!text) return null;
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  try {
    const u = new URL(text);
    if (!/^https?:$/.test(u.protocol)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

module.exports = { Apps, MAIN_PARTITION, ACCOUNT_COLORS };
