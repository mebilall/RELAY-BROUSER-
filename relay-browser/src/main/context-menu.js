const { Menu, clipboard, nativeImage, net } = require('electron');
const { searchUrl, SEARCH_ENGINES } = require('./util');

function truncate(text, n = 32) {
  const s = String(text).replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n)}\u2026` : s;
}

/** Chrome's right-click menu, plus "Open link as <account>" for multi-account apps. */
function buildContextMenu(tab, params) {
  const { shell, ctx, wc } = tab;
  const engine = ctx.settings.get('searchEngine');
  const template = [];
  const sep = () => template.length && template[template.length - 1].type !== 'separator' && template.push({ type: 'separator' });

  if (params.linkURL) {
    const link = params.linkURL;
    template.push(
      { label: 'Open link in new tab', click: () => shell.createTab({ url: link, partition: tab.partition, appId: tab.appId, accountId: tab.accountId, openerId: tab.id, groupId: tab.groupId, active: false }) },
      { label: 'Open link in new window', click: () => ctx.windows.create({ url: link, partition: tab.partition }) },
      { label: 'Open link in incognito window', click: () => ctx.windows.create({ url: link, incognito: true }) },
    );
    const app = tab.appId ? ctx.apps.get(tab.appId) : ctx.apps.findByUrl(link);
    if (app && app.accounts.length > 1) {
      template.push({
        label: 'Open link as',
        submenu: app.accounts.map((acct) => ({
          label: acct.label,
          click: () => shell.createTab({ url: link, partition: acct.partition, appId: app.id, accountId: acct.id, openerId: tab.id, active: true }),
        })),
      });
    }
    sep();
    template.push(
      { label: 'Save link as\u2026', click: () => wc.downloadURL(link) },
      { label: 'Copy link address', click: () => clipboard.writeText(link) },
    );
    if (params.linkText) template.push({ label: 'Copy link text', click: () => clipboard.writeText(params.linkText) });
    sep();
  }

  if (params.mediaType === 'image' && params.srcURL) {
    const src = params.srcURL;
    template.push(
      { label: 'Open image in new tab', click: () => shell.createTab({ url: src, partition: tab.partition, openerId: tab.id, active: false }) },
      { label: 'Save image as\u2026', click: () => wc.downloadURL(src) },
      { label: 'Copy image', click: () => wc.copyImageAt(params.x, params.y) },
      { label: 'Copy image address', click: () => clipboard.writeText(src) },
      {
        label: `Search image with ${engine === 'google' ? 'Google Lens' : SEARCH_ENGINES[engine].name}`,
        visible: engine === 'google',
        click: () => shell.createTab({ url: `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(src)}`, partition: tab.partition, openerId: tab.id }),
      },
    );
    sep();
  } else if ((params.mediaType === 'video' || params.mediaType === 'audio') && params.srcURL) {
    const flags = params.mediaFlags || {};
    template.push(
      { label: flags.isPaused ? 'Play' : 'Pause', click: () => wc.executeJavaScript(`(()=>{const m=document.elementFromPoint(${params.x},${params.y});if(m&&m.paused!==undefined){m.paused?m.play():m.pause()}})()`) },
      { label: 'Loop', type: 'checkbox', checked: !!flags.isLooping, click: () => wc.executeJavaScript(`(()=>{const m=document.elementFromPoint(${params.x},${params.y});if(m)m.loop=!m.loop})()`) },
      { label: 'Show controls', type: 'checkbox', checked: !!flags.hasControls, click: () => wc.executeJavaScript(`(()=>{const m=document.elementFromPoint(${params.x},${params.y});if(m)m.controls=!m.controls})()`) },
      { label: params.mediaType === 'video' ? 'Picture in picture' : 'Save audio as\u2026', click: () => (params.mediaType === 'video' ? wc.executeJavaScript(`(()=>{const m=document.elementFromPoint(${params.x},${params.y});if(m&&m.requestPictureInPicture)m.requestPictureInPicture()})()`, true) : wc.downloadURL(params.srcURL)) },
      { label: `Save ${params.mediaType} as\u2026`, visible: params.mediaType === 'video', click: () => wc.downloadURL(params.srcURL) },
      { label: `Copy ${params.mediaType} address`, click: () => clipboard.writeText(params.srcURL) },
    );
    sep();
  }

  if (params.isEditable) {
    if (params.misspelledWord) {
      for (const s of params.dictionarySuggestions.slice(0, 5)) template.push({ label: s, click: () => wc.replaceMisspelling(s) });
      if (!params.dictionarySuggestions.length) template.push({ label: 'No spelling suggestions', enabled: false });
      template.push({ label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(params.misspelledWord) });
      sep();
    }
    const f = params.editFlags;
    template.push(
      { label: 'Undo', role: 'undo', enabled: f.canUndo },
      { label: 'Redo', role: 'redo', enabled: f.canRedo },
      { type: 'separator' },
      { label: 'Cut', role: 'cut', enabled: f.canCut },
      { label: 'Copy', role: 'copy', enabled: f.canCopy },
      { label: 'Paste', role: 'paste', enabled: f.canPaste },
      { label: 'Paste as plain text', role: 'pasteAndMatchStyle', enabled: f.canPaste },
      { label: 'Select all', role: 'selectAll', enabled: f.canSelectAll },
    );
    sep();
  } else if (params.selectionText) {
    const text = params.selectionText.trim();
    template.push({ label: 'Copy', role: 'copy' });
    if (/^https?:\/\/\S+$/.test(text)) {
      template.push({ label: `Go to ${truncate(text)}`, click: () => shell.createTab({ url: text, partition: tab.partition, openerId: tab.id }) });
    } else {
      template.push({
        label: `Search ${SEARCH_ENGINES[engine].name} for \u201c${truncate(text, 24)}\u201d`,
        click: () => shell.createTab({ url: searchUrl(text, engine), partition: tab.partition, openerId: tab.id }),
      });
    }
    template.push({ label: 'Print\u2026', click: () => wc.print() });
    sep();
  }

  if (!params.linkURL && !params.isEditable && !params.selectionText && params.mediaType === 'none') {
    const nav = wc.navigationHistory;
    template.push(
      { label: 'Back', enabled: nav.canGoBack(), click: () => tab.goBack() },
      { label: 'Forward', enabled: nav.canGoForward(), click: () => tab.goForward() },
      { label: 'Reload', click: () => tab.reload() },
      { type: 'separator' },
      { label: 'Save as\u2026', click: () => shell.savePage(tab) },
      { label: 'Print\u2026', click: () => wc.print() },
      { label: 'Cast\u2026', enabled: false },
      {
        label: 'Translate to English',
        visible: engine === 'google' && /^https?:/.test(wc.getURL()),
        click: () => shell.createTab({ url: `https://translate.google.com/translate?sl=auto&tl=en&u=${encodeURIComponent(wc.getURL())}`, partition: tab.partition, openerId: tab.id }),
      },
      { type: 'separator' },
      { label: 'View page source', click: () => shell.createTab({ url: `view-source:${wc.getURL()}`, partition: tab.partition, openerId: tab.id }) },
    );
    sep();
  }

  const extensionItems = ctx.extensions.contextMenuItems(tab, params);
  if (extensionItems.length) {
    for (const item of extensionItems) template.push(item);
    sep();
  }

  template.push({
    label: 'Inspect',
    click: () => {
      wc.inspectElement(params.x, params.y);
      if (wc.isDevToolsOpened()) wc.devToolsWebContents?.focus();
    },
  });

  while (template.length && template[template.length - 1].type === 'separator') template.pop();
  return Menu.buildFromTemplate(template);
}

module.exports = { buildContextMenu };
