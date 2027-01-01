const { EventEmitter } = require('events');
const { JsonStore } = require('./store');
const { stripUrl } = require('./util');

const MAX_VISITS = 25000;
const MAX_ENTRIES = 20000;
const DAY = 86400000;

function isRecordable(url) {
  return /^(https?|file):/i.test(url || '');
}

class History extends EventEmitter {
  constructor() {
    super();
    // entries: url -> { url, title, favicon, visitCount, typedCount, lastVisit }
    // visits: [{ url, title, time }] oldest first
    this.store = new JsonStore('history', { entries: {}, visits: [] }, { delay: 1500 });
  }

  get entries() {
    return this.store.data.entries;
  }

  addVisit(url, title, { typed = false, favicon } = {}) {
    if (!isRecordable(url)) return;
    const now = Date.now();
    const entry = this.entries[url] || { url, title: '', favicon: '', visitCount: 0, typedCount: 0, lastVisit: 0 };
    entry.visitCount += 1;
    if (typed) entry.typedCount += 1;
    entry.lastVisit = now;
    if (title) entry.title = title;
    if (favicon) entry.favicon = favicon;
    this.entries[url] = entry;

    const visits = this.store.data.visits;
    const last = visits[visits.length - 1];
    if (last && last.url === url && now - last.time < 3000) {
      last.time = now;
    } else {
      visits.push({ url, title: entry.title, time: now });
    }
    if (visits.length > MAX_VISITS) visits.splice(0, visits.length - MAX_VISITS);
    this.prune();
    this.store.save();
  }

  updateTitle(url, title) {
    const entry = this.entries[url];
    if (!entry || !title || entry.title === title) return;
    entry.title = title;
    const visits = this.store.data.visits;
    for (let i = visits.length - 1; i >= Math.max(0, visits.length - 20); i--) {
      if (visits[i].url === url) {
        visits[i].title = title;
        break;
      }
    }
    this.store.save();
  }

  updateFavicon(url, favicon) {
    const entry = this.entries[url];
    if (!entry || !favicon || entry.favicon === favicon) return;
    entry.favicon = favicon;
    this.store.save();
  }

  faviconFor(url) {
    return this.entries[url]?.favicon || '';
  }

  prune() {
    const keys = Object.keys(this.entries);
    if (keys.length <= MAX_ENTRIES) return;
    const sorted = keys.map((k) => this.entries[k]).sort((a, b) => this.frecency(a) - this.frecency(b));
    for (const e of sorted.slice(0, keys.length - MAX_ENTRIES)) delete this.entries[e.url];
  }

  frecency(entry, now = Date.now()) {
    const ageDays = (now - entry.lastVisit) / DAY;
    const recency = ageDays < 1 ? 100 : ageDays < 4 ? 70 : ageDays < 14 ? 50 : ageDays < 31 ? 30 : ageDays < 90 ? 10 : 4;
    return (entry.visitCount + entry.typedCount * 3) * recency;
  }

  /** Candidates for the omnibox, best first. */
  match(text, limit = 8) {
    const q = text.toLowerCase().trim();
    if (!q) return [];
    const words = q.split(/\s+/);
    const now = Date.now();
    const scored = [];
    for (const entry of Object.values(this.entries)) {
      const stripped = stripUrl(entry.url);
      const hay = `${stripped} ${(entry.title || '').toLowerCase()}`;
      if (!words.every((w) => hay.includes(w))) continue;
      let score = this.frecency(entry, now);
      if (stripped.startsWith(q)) score *= 8;
      else if (stripped.split(/[./]/).some((part) => part.startsWith(q))) score *= 3;
      scored.push({ entry, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((s) => ({ ...s.entry, score: s.score }));
  }

  /** Most visited sites, used as fallback suggestions. */
  top(limit = 8) {
    const now = Date.now();
    return Object.values(this.entries)
      .sort((a, b) => this.frecency(b, now) - this.frecency(a, now))
      .slice(0, limit);
  }

  search(query = '', { limit = 300, before = Infinity } = {}) {
    const q = String(query).toLowerCase().trim();
    const out = [];
    const visits = this.store.data.visits;
    for (let i = visits.length - 1; i >= 0 && out.length < limit; i--) {
      const v = visits[i];
      if (v.time >= before) continue;
      if (q && !`${v.url} ${v.title}`.toLowerCase().includes(q)) continue;
      out.push({ ...v, favicon: this.entries[v.url]?.favicon || '' });
    }
    return out;
  }

  deleteVisits(items) {
    const times = new Set(items.map((i) => `${i.url}|${i.time}`));
    const visits = this.store.data.visits;
    this.store.data.visits = visits.filter((v) => !times.has(`${v.url}|${v.time}`));
    const remaining = new Set(this.store.data.visits.map((v) => v.url));
    for (const item of items) if (!remaining.has(item.url)) delete this.entries[item.url];
    this.store.save();
    this.emit('changed');
  }

  deleteUrl(url) {
    delete this.entries[url];
    this.store.data.visits = this.store.data.visits.filter((v) => v.url !== url);
    this.store.save();
    this.emit('changed');
  }

  clear(sinceMs = 0) {
    if (!sinceMs) {
      this.store.data = { entries: {}, visits: [] };
    } else {
      const cutoff = Date.now() - sinceMs;
      this.store.data.visits = this.store.data.visits.filter((v) => v.time < cutoff);
      for (const [url, e] of Object.entries(this.entries)) if (e.lastVisit >= cutoff) delete this.entries[url];
    }
    this.store.save();
    this.emit('changed');
  }

  importEntries(list) {
    let added = 0;
    for (const item of list) {
      if (!isRecordable(item.url)) continue;
      const existing = this.entries[item.url];
      if (existing) {
        existing.visitCount = Math.max(existing.visitCount, item.visitCount || 1);
        existing.typedCount = Math.max(existing.typedCount, item.typedCount || 0);
        existing.lastVisit = Math.max(existing.lastVisit, item.lastVisit || 0);
        if (!existing.title) existing.title = item.title || '';
      } else {
        this.entries[item.url] = {
          url: item.url,
          title: item.title || '',
          favicon: '',
          visitCount: item.visitCount || 1,
          typedCount: item.typedCount || 0,
          lastVisit: item.lastVisit || Date.now(),
        };
        this.store.data.visits.push({ url: item.url, title: item.title || '', time: item.lastVisit || Date.now() });
        added++;
      }
    }
    this.store.data.visits.sort((a, b) => a.time - b.time);
    if (this.store.data.visits.length > MAX_VISITS) this.store.data.visits.splice(0, this.store.data.visits.length - MAX_VISITS);
    this.prune();
    this.store.save();
    this.emit('changed');
    return added;
  }
}

module.exports = { History };
