const { net } = require('electron');
const { SEARCH_ENGINES, resolveInput, searchUrl, stripUrl, looksLikeHost, INTERNAL_PAGES } = require('./util');

/**
 * Omnibox engine. Local results (apps, history, bookmarks) come back
 * synchronously so typing feels instant; remote search suggestions are fetched
 * separately and merged by the UI.
 */
class Suggest {
  constructor({ apps, history, bookmarks, settings }) {
    this.apps = apps;
    this.history = history;
    this.bookmarks = bookmarks;
    this.settings = settings;
    this.remoteController = null;
  }

  local(rawText) {
    const text = String(rawText || '');
    const q = text.trim().toLowerCase();
    const engine = this.settings.get('searchEngine');
    if (!q) return { inline: null, items: [] };

    const items = [];
    const seen = new Set();
    const push = (item) => {
      const key = item.appId ? `app:${item.appId}` : stripUrl(item.url);
      if (seen.has(key)) return;
      seen.add(key);
      items.push(item);
    };

    // Internal pages: "chrome://set" -> browser://settings
    const internal = q.match(/^(?:chrome|browser):\/\/([a-z-]*)$/);
    if (internal) {
      for (const page of INTERNAL_PAGES.filter((p) => p.startsWith(internal[1]))) {
        push({ type: 'url', url: `browser://${page}/`, title: `browser://${page}`, description: 'Browser page' });
      }
    }

    const apps = this.apps.match(q);
    const history = this.history.match(q, 8);
    const bookmarks = this.bookmarks.match(q, 4);

    // Inline autocomplete: the most used thing whose address starts with what you typed.
    let inline = null;
    const typedHasSpace = /\s/.test(text);
    if (!typedHasSpace && q.length >= 1) {
      const candidates = [];
      for (const app of apps) {
        const s = stripUrl(app.url);
        if (s.startsWith(q)) candidates.push({ completion: s.split('/')[0], url: app.url, appId: app.id, score: Infinity });
        else if (app.name.toLowerCase().startsWith(q) && !looksLikeHost(q)) {
          // Typing "chat" offers ChatGPT even though the host is chatgpt.com.
          candidates.push({ completion: null, url: app.url, appId: app.id, score: 1e12 });
        }
      }
      for (const h of history) {
        const s = stripUrl(h.url);
        if (!s.startsWith(q)) continue;
        // Complete to the host first (like Chrome), or to the full path if the user typed into it.
        const completion = q.includes('/') ? s : s.split('/')[0];
        const app = this.apps.findByUrl(h.url);
        const url = q.includes('/') ? h.url : h.url.match(/^[a-z]+:\/\/[^/]+/i)[0] + '/';
        candidates.push({ completion, url, appId: app?.id, score: h.score });
      }
      for (const b of bookmarks) {
        const s = stripUrl(b.url);
        if (s.startsWith(q)) candidates.push({ completion: s.split('/')[0], url: b.url, score: 5000 });
      }
      candidates.sort((a, b) => b.score - a.score);
      const best = candidates.find((c) => c.completion && c.completion.length >= q.length);
      if (best) {
        inline = { text: best.completion, url: best.url, appId: best.appId || null };
      }
    }

    // First row: what happens when you press Enter.
    if (inline) {
      const app = inline.appId ? this.apps.get(inline.appId) : null;
      push({
        type: app ? 'app' : 'url',
        url: inline.url,
        title: app ? app.name : inline.text,
        description: app ? `Open ${app.name} · ${app.accounts[app.activeAccount]?.label || ''}` : inline.url,
        appId: app?.id || null,
        favicon: app?.icon || this.history.faviconFor(inline.url),
        default: true,
      });
    } else {
      const resolved = resolveInput(text, engine);
      const isSearch = resolved === searchUrl(text.trim(), engine);
      push({
        type: isSearch ? 'search' : 'url',
        url: resolved,
        title: text.trim(),
        description: isSearch ? `${SEARCH_ENGINES[engine]?.name || 'Google'} Search` : '',
        default: true,
      });
    }

    for (const app of apps.slice(0, 3)) {
      const active = app.accounts[app.activeAccount];
      push({
        type: 'app',
        url: app.url,
        title: app.name,
        description: `App · opens with ${active?.label || 'Main'}${app.tabCount > 1 ? ` · ${app.tabCount} tabs` : ''}`,
        appId: app.id,
        favicon: app.icon,
      });
    }
    for (const b of bookmarks.slice(0, 2)) push({ type: 'bookmark', url: b.url, title: b.title, description: b.url, favicon: this.history.faviconFor(b.url) });
    for (const h of history) {
      if (items.length >= 7) break;
      push({ type: 'history', url: h.url, title: h.title || h.url, description: h.url, favicon: h.favicon });
    }
    return { inline, items };
  }

  async remote(text) {
    const q = String(text || '').trim();
    if (!q || !this.settings.get('searchSuggestions')) return [];
    const engineKey = this.settings.get('searchEngine');
    const engine = SEARCH_ENGINES[engineKey];
    if (!engine?.suggest) return [];
    this.remoteController?.abort();
    const controller = new AbortController();
    this.remoteController = controller;
    try {
      const res = await net.fetch(engine.suggest.replace('%s', encodeURIComponent(q)), { signal: controller.signal });
      if (!res.ok) return [];
      const body = await res.text();
      let list = [];
      const data = JSON.parse(body);
      if (Array.isArray(data) && Array.isArray(data[1])) list = data[1];
      else if (Array.isArray(data)) list = data.map((d) => d.phrase).filter(Boolean);
      return list
        .filter((s) => typeof s === 'string' && s.toLowerCase() !== q.toLowerCase())
        .slice(0, 5)
        .map((s) => ({ type: 'search', url: searchUrl(s, engineKey), title: s, description: '' }));
    } catch {
      return [];
    }
  }
}

module.exports = { Suggest };
