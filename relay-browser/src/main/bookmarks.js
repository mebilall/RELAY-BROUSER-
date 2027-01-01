const { EventEmitter } = require('events');
const { JsonStore } = require('./store');
const { uid, stripUrl } = require('./util');

function folder(id, title) {
  return { id, type: 'folder', title, children: [], added: Date.now() };
}

class Bookmarks extends EventEmitter {
  constructor() {
    super();
    this.store = new JsonStore('bookmarks', {
      roots: { bar: folder('bar', 'Bookmarks bar'), other: folder('other', 'Other bookmarks') },
    });
  }

  get roots() {
    return this.store.data.roots;
  }

  tree() {
    return this.roots;
  }

  *walk(node = null, parent = null) {
    const nodes = node ? [node] : [this.roots.bar, this.roots.other];
    for (const n of nodes) {
      yield { node: n, parent };
      if (n.type === 'folder') for (const child of n.children) yield* this.walk(child, n);
    }
  }

  find(id) {
    for (const item of this.walk()) if (item.node.id === id) return item;
    return null;
  }

  findByUrl(url) {
    for (const { node } of this.walk()) if (node.type === 'url' && node.url === url) return node;
    return null;
  }

  isBookmarked(url) {
    return !!this.findByUrl(url);
  }

  add({ url, title, parentId = 'bar', index, type = 'url' }) {
    const parent = this.find(parentId)?.node;
    if (!parent || parent.type !== 'folder') return null;
    const node =
      type === 'folder'
        ? folder(uid(), String(title || 'New folder').slice(0, 300))
        : { id: uid(), type: 'url', title: String(title || url).slice(0, 500), url: String(url).slice(0, 4096), added: Date.now() };
    if (Number.isInteger(index)) parent.children.splice(index, 0, node);
    else parent.children.push(node);
    this.changed();
    return node;
  }

  update(id, { title, url }) {
    const found = this.find(id);
    if (!found || found.node.id === 'bar' || found.node.id === 'other') return false;
    if (typeof title === 'string') found.node.title = title.slice(0, 500);
    if (typeof url === 'string' && found.node.type === 'url') found.node.url = url.slice(0, 4096);
    this.changed();
    return true;
  }

  remove(id) {
    const found = this.find(id);
    if (!found || !found.parent) return false;
    found.parent.children = found.parent.children.filter((c) => c.id !== id);
    this.changed();
    return true;
  }

  removeUrl(url) {
    const node = this.findByUrl(url);
    if (node) this.remove(node.id);
  }

  move(id, parentId, index) {
    const found = this.find(id);
    const target = this.find(parentId)?.node;
    if (!found || !found.parent || !target || target.type !== 'folder') return false;
    for (const { node } of this.walk(found.node)) if (node.id === parentId) return false;
    found.parent.children = found.parent.children.filter((c) => c.id !== id);
    const i = Number.isInteger(index) ? Math.min(index, target.children.length) : target.children.length;
    target.children.splice(i, 0, found.node);
    this.changed();
    return true;
  }

  match(text, limit = 4) {
    const q = text.toLowerCase().trim();
    if (!q) return [];
    const out = [];
    for (const { node } of this.walk()) {
      if (node.type !== 'url') continue;
      const stripped = stripUrl(node.url);
      if (stripped.startsWith(q) || node.title.toLowerCase().includes(q) || stripped.includes(q)) {
        out.push({ ...node, prefix: stripped.startsWith(q) });
      }
    }
    out.sort((a, b) => Number(b.prefix) - Number(a.prefix));
    return out.slice(0, limit);
  }

  /** Imports a Chrome "Bookmarks" JSON roots object into a new folder. */
  importChrome(chromeRoots, label) {
    const convert = (n) => {
      if (n.type === 'url') return { id: uid(), type: 'url', title: n.name || n.url, url: n.url, added: Date.now() };
      return { ...folder(uid(), n.name || 'Folder'), children: (n.children || []).map(convert) };
    };
    let count = 0;
    const bar = chromeRoots?.bookmark_bar?.children || [];
    const other = chromeRoots?.other?.children || [];
    const existing = new Set([...this.walk()].filter((x) => x.node.type === 'url').map((x) => x.node.url));
    const dedupe = (nodes) =>
      nodes
        .map(convert)
        .filter((n) => n.type === 'folder' || !existing.has(n.url))
        .map((n) => {
          count += n.type === 'url' ? 1 : 0;
          return n;
        });
    if (this.roots.bar.children.length === 0) this.roots.bar.children.push(...dedupe(bar));
    else if (bar.length) this.roots.other.children.push({ ...folder(uid(), `${label} — bar`), children: dedupe(bar) });
    if (other.length) this.roots.other.children.push({ ...folder(uid(), `${label} — other`), children: dedupe(other) });
    this.changed();
    return count;
  }

  changed() {
    this.store.save();
    this.emit('changed');
  }
}

module.exports = { Bookmarks };
