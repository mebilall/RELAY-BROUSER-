const { WebContentsView } = require('electron');
const path = require('path');

const OVERLAY_HTML = path.join(__dirname, '..', 'overlay', 'overlay.html');
const OVERLAY_PRELOAD = path.join(__dirname, '..', 'preload', 'overlay.js');

/**
 * Pages are native views stacked above the browser UI, so anything that must
 * float over web content (omnibox dropdown, find bar, bubbles, hover cards,
 * the status bubble) lives in one of these transparent views.
 */
class Overlay {
  constructor(shell, kind) {
    this.shell = shell;
    this.kind = kind;
    this.visible = false;
    this.type = null;
    this.anchor = null;
    this.view = new WebContentsView({
      webPreferences: { preload: OVERLAY_PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
    });
    this.view.setBackgroundColor('#00000000');
    this.wc = this.view.webContents;
    this.ready = new Promise((resolve) => this.wc.once('did-finish-load', resolve));
    this.wc.loadFile(OVERLAY_HTML, { query: { kind } });
    this.wc.on('before-input-event', (event, input) => shell.handleKey(event, input, null, this));
    this.wc.on('blur', () => {
      if (this.visible && this.autoHideOnBlur) setTimeout(() => this.hide(), 0);
    });
  }

  /**
   * @param {object} payload   { type, data }
   * @param {object} anchor    { x, y, width, height?, align?: 'left'|'right', maxHeight? }
   */
  async show(payload, anchor, { focus = false, autoHideOnBlur = focus } = {}) {
    await this.ready;
    if (this.shell.closed) return;
    this.type = payload.type;
    this.anchor = anchor;
    this.autoHideOnBlur = autoHideOnBlur;
    const contentView = this.shell.win.contentView;
    contentView.addChildView(this.view); // re-adding moves it to the top
    this.visible = true;
    this.applyBounds(anchor.width, anchor.height || 40);
    this.wc.send('overlay:render', this.decorate(payload));
    if (focus) this.wc.focus();
  }

  update(payload) {
    if (!this.visible) return;
    this.type = payload.type;
    this.wc.send('overlay:render', this.decorate(payload));
  }

  decorate(payload) {
    return { ...payload, dark: this.shell.incognito || this.shell.ctx.settings.isDark() };
  }

  applyBounds(width, height) {
    if (!this.anchor || this.shell.closed) return;
    const win = this.shell.win.getContentBounds();
    const w = Math.min(Math.round(width), win.width);
    const h = Math.min(Math.round(height), this.anchor.maxHeight || win.height - this.anchor.y);
    let x = this.anchor.align === 'right' ? this.anchor.x - w : this.anchor.x;
    x = Math.max(0, Math.min(x, win.width - w));
    let y = this.anchor.y;
    if (this.anchor.above) y = this.anchor.y - h;
    this.view.setBounds({ x: Math.round(x), y: Math.max(0, Math.round(y)), width: Math.max(1, w), height: Math.max(1, h) });
  }

  resize({ width, height }) {
    if (!this.visible || !this.anchor) return;
    this.applyBounds(width ?? this.anchor.width, height);
  }

  hide() {
    if (!this.visible) return;
    this.visible = false;
    const previousType = this.type;
    this.type = null;
    if (!this.shell.closed) {
      this.shell.win.contentView.removeChildView(this.view);
      this.wc.send('overlay:render', { type: null });
    }
    this.shell.overlayHidden(this.kind, previousType);
  }

  bringToFront() {
    if (this.visible && !this.shell.closed) this.shell.win.contentView.addChildView(this.view);
  }

  destroy() {
    if (!this.wc.isDestroyed()) this.wc.close();
  }
}

module.exports = { Overlay };
