const crypto = require('crypto');

const SEARCH_ENGINES = {
  google: {
    name: 'Google',
    search: 'https://www.google.com/search?q=%s',
    suggest: 'https://www.google.com/complete/search?client=chrome&q=%s',
    home: 'https://www.google.com',
  },
  bing: {
    name: 'Bing',
    search: 'https://www.bing.com/search?q=%s',
    suggest: 'https://api.bing.com/osjson.aspx?query=%s',
    home: 'https://www.bing.com',
  },
  duckduckgo: {
    name: 'DuckDuckGo',
    search: 'https://duckduckgo.com/?q=%s',
    suggest: 'https://duckduckgo.com/ac/?type=list&q=%s',
    home: 'https://duckduckgo.com',
  },
  brave: {
    name: 'Brave Search',
    search: 'https://search.brave.com/search?q=%s',
    suggest: 'https://search.brave.com/api/suggest?q=%s',
    home: 'https://search.brave.com',
  },
  yahoo: {
    name: 'Yahoo',
    search: 'https://search.yahoo.com/search?p=%s',
    suggest: null,
    home: 'https://www.yahoo.com',
  },
};

const INTERNAL_PAGES = ['newtab', 'settings', 'history', 'downloads', 'bookmarks', 'extensions', 'apps', 'about'];

const KNOWN_SCHEMES = /^(https?|file|ftp|view-source|data|blob|about|chrome-extension|browser|mailto|devtools):/i;

function uid(len = 10) {
  return crypto.randomBytes(len).toString('base64url').slice(0, len);
}

function searchUrl(query, engineKey) {
  const engine = SEARCH_ENGINES[engineKey] || SEARCH_ENGINES.google;
  return engine.search.replace('%s', encodeURIComponent(query));
}

function looksLikeHost(text) {
  if (/\s/.test(text)) return false;
  const hostPart = text.split(/[/?#]/)[0];
  if (/^localhost(:\d+)?$/i.test(hostPart)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(hostPart)) return true;
  if (/^\[[0-9a-f:]+\](:\d+)?$/i.test(hostPart)) return true;
  return /^([a-z0-9-]+\.)+[a-z][a-z0-9-]{1,62}(:\d+)?$/i.test(hostPart);
}

/** Turns whatever the user typed into a URL to load. */
function resolveInput(raw, engineKey) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const chromeLike = text.match(/^(?:chrome|browser|edge):\/\/([a-z-]+)(.*)$/i);
  if (chromeLike) {
    const page = chromeLike[1].toLowerCase();
    return `browser://${page}${chromeLike[2] || '/'}`;
  }
  if (/^about:blank$/i.test(text)) return 'about:blank';
  if (KNOWN_SCHEMES.test(text) && !/^javascript:/i.test(text)) return text;
  if (/^[a-z]:\\/i.test(text)) return 'file:///' + text.replace(/\\/g, '/');
  if (looksLikeHost(text)) {
    const isLocal = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[)/i.test(text);
    return (isLocal ? 'http://' : 'https://') + text;
  }
  return searchUrl(text, engineKey);
}

function isInternal(url) {
  return typeof url === 'string' && url.startsWith('browser://');
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/** "https://www.example.com/a/" -> "example.com/a" — used for matching typed prefixes. */
function stripUrl(url) {
  return String(url || '')
    .replace(/^[a-z-]+:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/$/, '')
    .toLowerCase();
}

function originOf(url) {
  try {
    const u = new URL(url);
    return u.origin === 'null' ? url : u.origin;
  } catch {
    return url;
  }
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

module.exports = {
  SEARCH_ENGINES,
  INTERNAL_PAGES,
  uid,
  searchUrl,
  resolveInput,
  looksLikeHost,
  isInternal,
  hostOf,
  stripUrl,
  originOf,
  escapeHtml,
  clampInt,
};
