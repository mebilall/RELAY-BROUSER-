const { app, nativeTheme } = require('electron');
const { EventEmitter } = require('events');
const { JsonStore } = require('./store');
const { SEARCH_ENGINES } = require('./util');

const DEFAULTS = {
  searchEngine: 'google',
  homepage: 'browser://newtab/',
  showHomeButton: false,
  startup: 'restore', // 'newtab' | 'restore' | 'urls'
  startupUrls: [],
  theme: 'dark', // 'system' | 'light' | 'dark'
  showBookmarksBar: true,
  downloadPath: '',
  askWhereToSave: false,
  defaultZoom: 1,
  swipeNavigation: true,
  spellcheck: true,
  tabHoverCards: true,
  doNotTrack: false,
  searchSuggestions: true,
  confirmCloseMultipleTabs: false,
  newTabColumns: 0, // 0 = auto
  tileSize: 'medium', // 'small' | 'medium' | 'large'
  unpackedExtensions: [],
  sitePermissions: {},
};

/** Validators for fields internal pages may change. Anything not listed is read-only. */
const WRITABLE = {
  searchEngine: (v) => (typeof v === 'string' && SEARCH_ENGINES[v] ? v : undefined),
  homepage: (v) => (typeof v === 'string' && v.length < 2048 ? v : undefined),
  showHomeButton: (v) => (typeof v === 'boolean' ? v : undefined),
  startup: (v) => (['newtab', 'restore', 'urls'].includes(v) ? v : undefined),
  startupUrls: (v) =>
    Array.isArray(v) ? v.filter((u) => typeof u === 'string' && u.length < 2048).slice(0, 50) : undefined,
  theme: (v) => (['system', 'light', 'dark'].includes(v) ? v : undefined),
  showBookmarksBar: (v) => (typeof v === 'boolean' ? v : undefined),
  downloadPath: (v) => (typeof v === 'string' && v.length < 1024 ? v : undefined),
  askWhereToSave: (v) => (typeof v === 'boolean' ? v : undefined),
  defaultZoom: (v) => (typeof v === 'number' && v >= 0.25 && v <= 5 ? v : undefined),
  swipeNavigation: (v) => (typeof v === 'boolean' ? v : undefined),
  spellcheck: (v) => (typeof v === 'boolean' ? v : undefined),
  tabHoverCards: (v) => (typeof v === 'boolean' ? v : undefined),
  doNotTrack: (v) => (typeof v === 'boolean' ? v : undefined),
  searchSuggestions: (v) => (typeof v === 'boolean' ? v : undefined),
  confirmCloseMultipleTabs: (v) => (typeof v === 'boolean' ? v : undefined),
  newTabColumns: (v) => (Number.isInteger(v) && v >= 0 && v <= 12 ? v : undefined),
  tileSize: (v) => (['small', 'medium', 'large'].includes(v) ? v : undefined),
};

class Settings extends EventEmitter {
  constructor() {
    super();
    this.store = new JsonStore('settings', DEFAULTS);
    if (!this.store.data.downloadPath) this.store.data.downloadPath = app.getPath('downloads');
    this.applyTheme();
  }

  get(key) {
    return this.store.data[key];
  }

  all() {
    const { sitePermissions, ...rest } = this.store.data;
    return { ...rest, engines: Object.fromEntries(Object.entries(SEARCH_ENGINES).map(([k, e]) => [k, e.name])) };
  }

  /** Validated write used by internal pages. Returns false for unknown / invalid fields. */
  setFromUser(key, value) {
    const validate = WRITABLE[key];
    if (!validate) return false;
    const clean = validate(value);
    if (clean === undefined) return false;
    this.setInternal(key, clean);
    return true;
  }

  setInternal(key, value) {
    this.store.data[key] = value;
    this.store.save();
    if (key === 'theme') this.applyTheme();
    this.emit('changed', key, value);
  }

  applyTheme() {
    nativeTheme.themeSource = this.store.data.theme;
  }

  isDark() {
    return nativeTheme.shouldUseDarkColors;
  }

  getSitePermission(origin, permission) {
    return this.store.data.sitePermissions[origin]?.[permission];
  }

  setSitePermission(origin, permission, decision) {
    const all = this.store.data.sitePermissions;
    all[origin] = { ...(all[origin] || {}), [permission]: decision };
    this.store.save();
  }

  clearSitePermissions() {
    this.store.data.sitePermissions = {};
    this.store.save();
  }
}

module.exports = { Settings };
