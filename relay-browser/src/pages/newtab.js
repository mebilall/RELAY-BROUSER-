/* New tab page: the app grid with per-app multi-account quick buttons. */
(function () {
  const grid = $('#grid');
  const popover = $('#popover');
  const dialog = $('#app-dialog');
  const banner = $('#banner');
  const customizeBtn = $('#customize');

  let state = { apps: [], labels: [], settings: {} };
  let openMenuTile = null;
  let dragId = null;

  customizeBtn.innerHTML = `${icon('tune', 16)}Customize`;

  // ---------------------------------------------------------------- data
  async function load() {
    try {
      state = await call('apps:list');
    } catch (err) {
      grid.innerHTML = `<p class="empty">Could not load apps: ${esc(err.message)}</p>`;
      return;
    }
    render();
  }

  const appById = (id) => state.apps.find((a) => a.id === id);

  function fmtLeft(ms) {
    const m = Math.max(1, Math.ceil(ms / 60000));
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    const r = m % 60;
    return r ? `${h}h ${r}m` : `${h}h`;
  }

  // ---------------------------------------------------------------- render
  function tileHtml(app) {
    const acct = app.accounts[app.activeAccount] || app.accounts[0];
    const multi = app.accounts.length > 1;
    const resting = acct?.limited;
    const iconHtml = app.icon
      ? `<img src="${esc(app.icon)}" alt="">`
      : `<span class="letter" aria-hidden="true">${esc((app.name[0] || '?').toUpperCase())}</span>`;
    const acctLine = resting
      ? `<div class="tile-acct resting"><span class="dot" style="background:${esc(acct.color)}"></span><span>${esc(acct.label)} · ${fmtLeft(acct.limitedUntil - Date.now())}</span></div>`
      : `<div class="tile-acct"><span class="dot" style="background:${esc(acct?.color || 'transparent')}"></span><span>${esc(acct?.label || '')}</span></div>`;
    return `
      <div class="tile" data-id="${esc(app.id)}" draggable="true">
        <button class="q q-left ${multi ? '' : 'single'}" data-act="switch" type="button"
          title="${multi ? 'Switch to next account (limit reached)' : 'Add another account to switch'}"
          aria-label="Switch ${esc(app.name)} to next account">${icon('swap', 14)}</button>
        <button class="q q-right" data-act="count" type="button"
          title="Tabs to open: ${app.tabCount}" aria-label="Tabs to open for ${esc(app.name)}: ${app.tabCount}">${app.tabCount}</button>
        <button class="tile-main" data-act="open" type="button" aria-label="Open ${esc(app.name)} (${app.tabCount} tab${app.tabCount > 1 ? 's' : ''})">
          <span class="tile-icon">${iconHtml}</span>
          <span class="tile-name">${esc(app.name)}</span>
        </button>
        ${acctLine}
        <button class="icon-btn q-menu" data-act="menu" type="button" aria-label="More options for ${esc(app.name)}" aria-haspopup="menu">${icon('more', 18)}</button>
      </div>`;
  }

  function render() {
    const size = state.settings?.tileSize || 'medium';
    grid.className = size === 'medium' ? '' : `size-${size}`;
    const cols = state.settings?.newTabColumns || 0;
    grid.style.gridTemplateColumns = cols ? `repeat(${cols}, var(--tile-w))` : '';
    grid.innerHTML =
      state.apps.map(tileHtml).join('') +
      `<div class="tile add-tile">
        <button class="tile-main" data-act="add" type="button">
          <span class="tile-icon">${icon('add', 28)}</span>
          <span class="tile-name">Add app</span>
        </button>
      </div>`;
  }

  // Refresh countdowns every 30s without touching anything the user is interacting with.
  setInterval(() => {
    if (!popover.hidden || dialog.open || dragId) return;
    if (state.apps.some((a) => a.accounts.some((x) => x.limited))) load();
  }, 30000);

  // ---------------------------------------------------------------- tile actions
  grid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const tile = btn.closest('.tile');
    const app = tile && appById(tile.dataset.id);
    switch (btn.dataset.act) {
      case 'open':
        return call('apps:open', { appId: app.id, newTab: e.ctrlKey || e.metaKey || e.shiftKey, background: e.ctrlKey || e.metaKey });
      case 'switch':
        return switchAccount(app);
      case 'count':
        return showCountPopover(app, btn, tile);
      case 'menu':
        return showTileMenu(app, btn, tile);
      case 'add':
        return openAppDialog(null);
    }
  });

  grid.addEventListener('auxclick', (e) => {
    if (e.button !== 1) return;
    const btn = e.target.closest('[data-act="open"]');
    const tile = btn?.closest('.tile');
    if (tile?.dataset.id) call('apps:open', { appId: tile.dataset.id, newTab: true, background: true });
  });

  grid.addEventListener('contextmenu', (e) => {
    const tile = e.target.closest('.tile[data-id]');
    if (!tile) return;
    e.preventDefault();
    showTileMenu(appById(tile.dataset.id), tile.querySelector('.q-menu'), tile, { x: e.clientX, y: e.clientY });
  });

  async function switchAccount(app) {
    if (app.accounts.length < 2) {
      openAppDialog(app, 'accounts');
      toast(`Add a second account to ${app.name} to switch with one click`);
      return;
    }
    await call('apps:switch', { appId: app.id });
    await load();
    const fresh = appById(app.id);
    const acct = fresh?.accounts[fresh.activeAccount];
    if (acct) toast(`${app.name} now uses ${acct.label}`);
  }

  // ---------------------------------------------------------------- popovers
  function placePopover(anchor, point) {
    popover.hidden = false;
    const r = anchor.getBoundingClientRect();
    const pw = popover.offsetWidth;
    const ph = popover.offsetHeight;
    let x = point ? point.x : r.left;
    let y = point ? point.y : r.bottom + 6;
    if (x + pw > innerWidth - 8) x = Math.max(8, (point ? point.x : r.right) - pw);
    if (y + ph > innerHeight - 8) y = Math.max(8, (point ? point.y : r.top - 6) - ph);
    popover.style.left = `${x}px`;
    popover.style.top = `${y}px`;
    (popover.querySelector('button.on') || popover.querySelector('button, input'))?.focus();
  }

  function closePopover() {
    if (popover.hidden) return;
    popover.hidden = true;
    popover.innerHTML = '';
    openMenuTile?.classList.remove('menu-open');
    openMenuTile = null;
  }

  document.addEventListener('mousedown', (e) => {
    if (!popover.hidden && !popover.contains(e.target) && !e.target.closest('[data-act="count"],[data-act="menu"]')) closePopover();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePopover();
  });
  window.addEventListener('blur', closePopover);
  window.addEventListener('resize', closePopover);

  function showCountPopover(app, anchor, tile) {
    if (openMenuTile === tile && popover.dataset.kind === 'count') return closePopover();
    closePopover();
    openMenuTile = tile;
    tile.classList.add('menu-open');
    popover.dataset.kind = 'count';
    popover.setAttribute('aria-label', `Tabs to open for ${app.name}`);
    const nums = Array.from({ length: 10 }, (_, i) => i + 1);
    const hint =
      app.accounts.length > 1
        ? `Each tab opens in a different account (${app.accounts.length} available).`
        : 'Add accounts in the menu so every tab signs in as someone different.';
    popover.innerHTML = `
      <div class="pop-title">Open ${esc(app.name)} in how many tabs?</div>
      <div class="count-grid">${nums.map((n) => `<button type="button" data-n="${n}" class="${n === app.tabCount ? 'on' : ''}" aria-pressed="${n === app.tabCount}">${n}</button>`).join('')}</div>
      <form class="count-custom">
        <label for="count-input" class="muted">Custom</label>
        <input id="count-input" type="number" min="1" max="20" value="${app.tabCount}">
        <button class="btn small" type="submit">Set</button>
      </form>
      <p class="pop-note">${esc(hint)}</p>`;
    const set = async (n) => {
      await call('apps:update', { id: app.id, tabCount: n });
      closePopover();
      await load();
    };
    popover.querySelectorAll('[data-n]').forEach((b) => b.addEventListener('click', () => set(Number(b.dataset.n))));
    popover.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const n = Number(popover.querySelector('#count-input').value);
      if (Number.isInteger(n) && n >= 1 && n <= 20) set(n);
    });
    placePopover(anchor);
  }

  function showTileMenu(app, anchor, tile, point) {
    if (!point && openMenuTile === tile && popover.dataset.kind === 'menu') return closePopover();
    closePopover();
    openMenuTile = tile;
    tile.classList.add('menu-open');
    popover.dataset.kind = 'menu';
    popover.setAttribute('aria-label', `${app.name} options`);
    const idx = state.apps.indexOf(app);
    const items = [
      ['open-one', 'open', 'Open one tab'],
      app.accounts.length > 1 ? ['open-all', 'apps', `Open in all ${app.accounts.length} accounts`] : null,
      'sep',
      ...app.accounts.map((a, i) => [`acct:${a.id}`, i === app.activeAccount ? 'check' : 'person', `${a.label}${a.limited ? ` (resting ${fmtLeft(a.limitedUntil - Date.now())})` : ''}`]),
      ['add-account', 'add', 'Add account…'],
      'sep',
      ['limit', 'timer', `Limit reset: ${app.resetHours ? `${app.resetHours} h` : 'off'}`],
      app.accounts.some((a) => a.limited) ? ['clear-limits', 'reload', 'Clear resting accounts'] : null,
      ['edit', 'edit', 'Edit app & accounts…'],
      idx > 0 ? ['left', 'back', 'Move left'] : null,
      idx < state.apps.length - 1 ? ['right', 'forward', 'Move right'] : null,
      'sep',
      ['remove', 'delete', 'Remove', 'danger'],
    ].filter(Boolean);
    popover.innerHTML =
      `<div role="menu">` +
      items
        .map((it) =>
          it === 'sep'
            ? '<div class="menu-sep" role="separator"></div>'
            : `<button type="button" role="menuitem" class="menu-item ${it[3] || ''}" data-cmd="${esc(it[0])}">${icon(it[1], 18)}<span>${esc(it[2])}</span></button>`,
        )
        .join('') +
      `</div>`;
    popover.querySelectorAll('[data-cmd]').forEach((b) => b.addEventListener('click', () => runTileCmd(app, b.dataset.cmd)));
    popover.addEventListener('keydown', menuKeys);
    placePopover(anchor, point);
  }

  function menuKeys(e) {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const items = [...popover.querySelectorAll('.menu-item')];
    const i = items.indexOf(document.activeElement);
    const next = items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
    next?.focus();
    e.preventDefault();
  }

  async function runTileCmd(app, cmd) {
    closePopover();
    if (cmd.startsWith('acct:')) {
      const accountId = cmd.slice(5);
      await call('apps:set-active', { appId: app.id, accountId });
      await call('apps:open', { appId: app.id, accountId, newTab: true });
      return load();
    }
    switch (cmd) {
      case 'open-one':
        return call('apps:open', { appId: app.id, count: 1 });
      case 'open-all':
        return call('apps:open', { appId: app.id, count: app.accounts.length, newTab: true });
      case 'add-account':
        return openAppDialog(app, 'accounts', { focusAdd: true });
      case 'limit':
      case 'edit':
        return openAppDialog(app, cmd === 'limit' ? 'general' : 'general', { focus: cmd === 'limit' ? '#f-reset' : null });
      case 'clear-limits':
        for (const a of app.accounts) if (a.limited) await call('apps:clear-limit', { appId: app.id, accountId: a.id });
        return load();
      case 'left':
      case 'right': {
        const ids = state.apps.map((a) => a.id);
        const i = ids.indexOf(app.id);
        const j = i + (cmd === 'left' ? -1 : 1);
        [ids[i], ids[j]] = [ids[j], ids[i]];
        await call('apps:reorder', { ids });
        return load();
      }
      case 'remove':
        if (!confirm(`Remove ${app.name}? Sign-ins stay saved for other apps that share the same account.`)) return;
        await call('apps:remove', { id: app.id });
        return load();
    }
  }

  // ---------------------------------------------------------------- drag to reorder
  grid.addEventListener('dragstart', (e) => {
    const tile = e.target.closest('.tile[data-id]');
    if (!tile) return;
    closePopover();
    dragId = tile.dataset.id;
    tile.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
  });

  grid.addEventListener('dragover', (e) => {
    if (!dragId) return;
    const tile = e.target.closest('.tile[data-id]');
    if (!tile || tile.dataset.id === dragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const dragging = grid.querySelector('.tile.dragging');
    const r = tile.getBoundingClientRect();
    const after = e.clientX > r.left + r.width / 2;
    if (after ? tile.nextElementSibling !== dragging : tile.previousElementSibling !== dragging) {
      grid.insertBefore(dragging, after ? tile.nextElementSibling : tile);
    }
  });

  grid.addEventListener('drop', (e) => {
    if (dragId) e.preventDefault();
  });

  grid.addEventListener('dragend', async () => {
    if (!dragId) return;
    grid.querySelector('.tile.dragging')?.classList.remove('dragging');
    dragId = null;
    const ids = $$('.tile[data-id]', grid).map((t) => t.dataset.id);
    if (ids.join() !== state.apps.map((a) => a.id).join()) {
      await call('apps:reorder', { ids });
      await load();
    }
  });

  // ---------------------------------------------------------------- app dialog
  function readIcon(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith('image/')) return reject(new Error('Choose an image file'));
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const c = document.createElement('canvas');
        const s = 128;
        c.width = s;
        c.height = s;
        const ctx = c.getContext('2d');
        const k = Math.min(s / img.width, s / img.height);
        const w = img.width * k;
        const h = img.height * k;
        ctx.drawImage(img, (s - w) / 2, (s - h) / 2, w, h);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('That image could not be read'));
      img.src = url;
    });
  }

  function openAppDialog(app, tab = 'general', opts = {}) {
    closePopover();
    const isNew = !app;
    let pane = isNew ? 'general' : tab;
    let pendingIcon = null;

    const general = () => `
      <div class="field"><label for="f-name">Name</label><input id="f-name" type="text" maxlength="60" value="${esc(app?.name || '')}" placeholder="ChatGPT" required></div>
      <div class="field"><label for="f-url">Address</label><input id="f-url" type="url" value="${esc(app?.url || '')}" placeholder="https://chatgpt.com" required></div>
      <div class="field">
        <span class="muted" style="font-size:13px">Icon</span>
        <div class="icon-pick">
          <div class="preview" id="f-icon-prev">${app?.icon ? `<img src="${esc(app.icon)}" alt="">` : icon('globe', 24)}</div>
          <label class="btn small" for="f-icon">${icon('upload', 16)}Upload</label>
          <input id="f-icon" type="file" accept="image/*" class="sr-only">
          ${app ? '<button class="btn small" type="button" id="f-icon-auto">Use site icon</button>' : ''}
        </div>
      </div>
      <div class="field-row">
        <div class="field"><label for="f-count">Tabs to open</label><input id="f-count" type="number" min="1" max="20" value="${app?.tabCount || 1}"></div>
        <div class="field"><label for="f-reset">Limit resets after (hours)</label><input id="f-reset" type="number" min="0" max="744" step="0.25" value="${app?.resetHours ?? 5}"></div>
      </div>
      <p class="hint">When you press the switch button, the current account rests for this long and is skipped, then comes back automatically. Use 0 to never rest accounts.</p>
      <div class="row" style="padding:10px 0">
        <div class="grow"><div class="label">Group tabs</div><div class="sub">Put multi-account tabs of this app in one tab group</div></div>
        <label class="switch"><input id="f-group" type="checkbox" ${app?.group !== false ? 'checked' : ''} aria-label="Group tabs"><span></span></label>
      </div>`;

    const accounts = () => {
      const now = Date.now();
      const otherLabels = state.labels.filter((l) => !app.accounts.some((a) => a.label === l));
      return `
        <p class="hint">Each account keeps its own sign-in. Sign in once per account, then the switch button and multi-tab launch pick accounts automatically.</p>
        ${app.accounts
          .map((a, i) => {
            const current = i === app.activeAccount;
            const status = a.limitedUntil > now ? `Resting · ${fmtLeft(a.limitedUntil - now)}` : current ? 'Current' : 'Ready';
            return `
            <div class="acct-row" data-acct="${esc(a.id)}">
              <span class="dot" style="background:${esc(a.color)}"></span>
              <input type="text" value="${esc(a.label)}" maxlength="80" aria-label="Account name" data-field="label">
              <span class="acct-status ${a.limitedUntil > now ? 'resting' : current ? 'current' : ''}">${status}</span>
              <button class="icon-btn" type="button" data-a="signin" title="Open and sign in" aria-label="Open ${esc(a.label)}">${icon('open', 18)}</button>
              ${a.limitedUntil > now ? `<button class="icon-btn" type="button" data-a="clear" title="Clear limit" aria-label="Clear limit">${icon('reload', 18)}</button>` : `<button class="icon-btn" type="button" data-a="rest" title="Mark limit reached" aria-label="Mark limit reached">${icon('timer', 18)}</button>`}
              ${current ? '' : `<button class="icon-btn" type="button" data-a="current" title="Make current" aria-label="Make current">${icon('check', 18)}</button>`}
              <button class="icon-btn" type="button" data-a="up" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${icon('up', 18)}</button>
              <button class="icon-btn" type="button" data-a="down" ${i === app.accounts.length - 1 ? 'disabled' : ''} aria-label="Move down">${icon('down', 18)}</button>
              <button class="icon-btn" type="button" data-a="remove" ${app.accounts.length < 2 ? 'disabled' : ''} aria-label="Remove account">${icon('delete', 18)}</button>
            </div>`;
          })
          .join('')}
        <form class="acct-add" id="acct-add">
          <div class="field"><label for="a-label">New account name</label><input id="a-label" type="text" maxlength="80" placeholder="work@gmail.com"></div>
          ${
            otherLabels.length
              ? `<div class="field"><label for="a-share">Sign-in</label><select id="a-share"><option value="">Fresh (sign in separately)</option>${otherLabels.map((l) => `<option value="${esc(l)}">Same as “${esc(l)}”</option>`).join('')}</select></div>`
              : ''
          }
          <button class="btn primary small" type="submit">${icon('add', 16)}Add</button>
        </form>`;
    };

    function paint() {
      // The accounts pane contains its own <form>, and forms cannot nest.
      const wrap = pane === 'general' ? 'form method="dialog"' : 'div';
      dialog.innerHTML = `
        <${wrap} id="app-form">
          <div class="dialog-head" id="app-dialog-title">${isNew ? 'Add app' : esc(app.name)}</div>
          ${isNew ? '' : `<div class="dlg-tabs" role="tablist"><button type="button" role="tab" data-pane="general" class="${pane === 'general' ? 'on' : ''}" aria-selected="${pane === 'general'}">General</button><button type="button" role="tab" data-pane="accounts" class="${pane === 'accounts' ? 'on' : ''}" aria-selected="${pane === 'accounts'}">Accounts (${app.accounts.length})</button></div>`}
          <div class="dialog-body">${pane === 'general' ? general() : accounts()}</div>
          <div class="dialog-foot">
            <button class="btn" type="button" data-close>${pane === 'general' ? 'Cancel' : 'Done'}</button>
            ${pane === 'general' ? `<button class="btn primary" type="submit">${isNew ? 'Add' : 'Save'}</button>` : ''}
          </div>
        </${wrap.split(' ')[0]}>`;
      wire();
    }

    function wire() {
      dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
      dialog.querySelectorAll('[data-pane]').forEach((b) =>
        b.addEventListener('click', () => {
          pane = b.dataset.pane;
          paint();
        }),
      );
      const form = dialog.querySelector('#app-form');
      if (pane === 'general') {
        const file = dialog.querySelector('#f-icon');
        file.addEventListener('change', async () => {
          try {
            pendingIcon = await readIcon(file.files[0]);
            dialog.querySelector('#f-icon-prev').innerHTML = `<img src="${pendingIcon}" alt="">`;
          } catch (err) {
            toast(err.message);
          }
        });
        dialog.querySelector('#f-icon-auto')?.addEventListener('click', () => {
          pendingIcon = '';
          dialog.querySelector('#f-icon-prev').innerHTML = icon('globe', 24);
        });
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const data = {
            name: dialog.querySelector('#f-name').value.trim(),
            url: dialog.querySelector('#f-url').value.trim(),
            tabCount: Number(dialog.querySelector('#f-count').value) || 1,
            resetHours: Number(dialog.querySelector('#f-reset').value) || 0,
            group: dialog.querySelector('#f-group').checked,
          };
          if (!data.url) return toast('Enter an address');
          if (pendingIcon !== null) data.icon = pendingIcon;
          if (isNew) {
            const created = await call('apps:add', data);
            if (!created) return toast('That address is not valid');
            await call('apps:update', { id: created.id, ...data, icon: undefined });
          } else {
            const updated = await call('apps:update', { id: app.id, ...data });
            if (!updated) return toast('Could not save');
          }
          dialog.close();
          load();
        });
      } else {
        dialog.querySelectorAll('[data-field="label"]').forEach((input) =>
          input.addEventListener('change', () => {
            const id = input.closest('[data-acct]').dataset.acct;
            if (input.value.trim()) call('apps:rename-account', { appId: app.id, accountId: id, label: input.value.trim() }).then(refreshDialog);
          }),
        );
        dialog.querySelectorAll('[data-a]').forEach((b) =>
          b.addEventListener('click', async () => {
            const accountId = b.closest('[data-acct]').dataset.acct;
            const a = b.dataset.a;
            if (a === 'signin') {
              await call('apps:sign-in', { appId: app.id, accountId });
              return dialog.close();
            }
            if (a === 'clear') await call('apps:clear-limit', { appId: app.id, accountId });
            if (a === 'rest') await call('apps:mark-limited', { appId: app.id, accountId });
            if (a === 'current') await call('apps:set-active', { appId: app.id, accountId });
            if (a === 'up' || a === 'down') await call('apps:move-account', { appId: app.id, accountId, direction: a === 'up' ? -1 : 1 });
            if (a === 'remove') {
              const label = app.accounts.find((x) => x.id === accountId)?.label;
              if (!confirm(`Remove ${label} from ${app.name}?`)) return;
              const clearData = confirm('Also sign out and delete its cookies? (Only if no other app uses this sign-in.)');
              await call('apps:remove-account', { appId: app.id, accountId, clearData });
            }
            refreshDialog();
          }),
        );
        dialog.querySelector('#acct-add').addEventListener('submit', async (e) => {
          e.preventDefault();
          const label = dialog.querySelector('#a-label').value.trim();
          const shareWith = dialog.querySelector('#a-share')?.value || '';
          const acct = await call('apps:add-account', { appId: app.id, label: label || undefined, shareWith: shareWith || undefined });
          if (!acct) return toast('Could not add account');
          await refreshDialog();
          if (!shareWith) toast(`Added ${acct.label}. Use the open button to sign in.`);
          dialog.querySelector('#a-label')?.focus();
        });
        if (opts.focusAdd) {
          dialog.querySelector('#a-label')?.focus();
          opts.focusAdd = false;
        }
      }
      if (opts.focus) {
        dialog.querySelector(opts.focus)?.focus();
        opts.focus = null;
      }
    }

    async function refreshDialog() {
      await load();
      app = appById(app.id);
      if (!app) return dialog.close();
      paint();
    }

    paint();
    if (!dialog.open) dialog.showModal();
    if (isNew) dialog.querySelector('#f-name').focus();
  }

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });

  // ---------------------------------------------------------------- customize
  customizeBtn.addEventListener('click', () => {
    const s = state.settings || {};
    dialog.innerHTML = `
      <form method="dialog" id="cust-form">
        <div class="dialog-head" id="app-dialog-title">Customize this page</div>
        <div class="dialog-body">
          <div class="field"><label for="c-size">Icon size</label>
            <select id="c-size">${['small', 'medium', 'large'].map((v) => `<option value="${v}" ${s.tileSize === v ? 'selected' : ''}>${v[0].toUpperCase() + v.slice(1)}</option>`).join('')}</select></div>
          <div class="field"><label for="c-cols">Columns</label>
            <select id="c-cols"><option value="0">Fit to window</option>${Array.from({ length: 10 }, (_, i) => i + 3).map((n) => `<option value="${n}" ${s.newTabColumns === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
          <div class="row" style="padding:10px 0">
            <div class="grow"><div class="label">Import from Chrome</div><div class="sub">Bookmarks, history, extensions and one account per Chrome profile</div></div>
            <button class="btn small" type="button" id="c-import">Import…</button>
          </div>
        </div>
        <div class="dialog-foot"><button class="btn primary" type="submit">Done</button></div>
      </form>`;
    dialog.querySelector('#c-size').addEventListener('change', (e) => call('settings:set', { key: 'tileSize', value: e.target.value }).then(load));
    dialog.querySelector('#c-cols').addEventListener('change', (e) => call('settings:set', { key: 'newTabColumns', value: Number(e.target.value) }).then(load));
    dialog.querySelector('#c-import').addEventListener('click', () => showImport());
    dialog.showModal();
  });

  // ---------------------------------------------------------------- Chrome import
  async function showImport() {
    let profiles = [];
    try {
      profiles = await call('import:profiles');
    } catch {}
    if (!profiles.length) {
      toast('No Chrome profiles were found on this computer');
      return;
    }
    dialog.innerHTML = `
      <form method="dialog" id="imp-form">
        <div class="dialog-head" id="app-dialog-title">Import from Chrome</div>
        <div class="dialog-body">
          <p class="hint">Close Chrome first for the most complete history import. Passwords and cookies stay encrypted by Chrome, so sign in once per account — every app that shares that account signs in together.</p>
          <div class="section-title" style="margin-top:8px">Profiles</div>
          ${profiles.map((p) => `<label class="row" style="padding:6px 0;min-height:44px"><input type="checkbox" name="p" value="${esc(p.key)}" checked><span class="grow"><span class="label">${esc(p.name)}</span><span class="sub"> · ${esc(p.email || p.browser)}</span></span></label>`).join('')}
          <div class="section-title">What to import</div>
          ${[
            ['bookmarks', 'Bookmarks'],
            ['history', 'Browsing history'],
            ['extensions', 'Extensions (from the Chrome Web Store)'],
            ['accounts', 'Create one account per profile on every app'],
          ]
            .map(([k, l]) => `<label class="row" style="padding:6px 0;min-height:40px"><input type="checkbox" name="w" value="${k}" checked><span>${l}</span></label>`)
            .join('')}
        </div>
        <div class="dialog-foot"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit">Import</button></div>
      </form>`;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
    dialog.querySelector('#imp-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const picked = $$('input[name="p"]:checked', dialog).map((i) => i.value);
      const what = new Set($$('input[name="w"]:checked', dialog).map((i) => i.value));
      if (!picked.length) return toast('Choose at least one profile');
      const btn = dialog.querySelector('[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Importing…';
      try {
        const report = await call('import:run', {
          profiles: picked,
          bookmarks: what.has('bookmarks'),
          history: what.has('history'),
          extensions: what.has('extensions'),
          accounts: what.has('accounts'),
        });
        dialog.close();
        localStorage.setItem('importDone', '1');
        banner.hidden = true;
        toast(`Imported ${report.bookmarks} bookmarks, ${report.history} history items, ${report.extensions} extensions, ${report.accounts} accounts${report.errors.length ? ` (${report.errors.length} skipped)` : ''}`);
        load();
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'Import';
        toast(`Import failed: ${err.message}`);
      }
    });
  }

  async function maybeShowBanner() {
    if (localStorage.getItem('importDone')) return;
    let profiles = [];
    try {
      profiles = await call('import:profiles');
    } catch {}
    if (!profiles.length) return;
    banner.innerHTML = `
      <span>${icon('person', 24)}</span>
      <p><strong>Bring over your Chrome profiles</strong>Found ${profiles.length} profile${profiles.length > 1 ? 's' : ''}. Each becomes an account you can switch to on any app.</p>
      <button class="btn primary small" type="button" id="b-import">Import</button>
      <button class="icon-btn" type="button" id="b-close" aria-label="Dismiss">${icon('close', 18)}</button>`;
    banner.hidden = false;
    $('#b-import').addEventListener('click', showImport);
    $('#b-close').addEventListener('click', () => {
      localStorage.setItem('importDone', '1');
      banner.hidden = true;
    });
  }

  // ---------------------------------------------------------------- boot
  on('evt:apps-changed', () => {
    if (!dragId) load();
  });
  on('evt:settings-changed', (s) => {
    state.settings = s;
    render();
  });

  load().then(() => {
    const params = new URLSearchParams(location.search);
    const app = params.get('manage') && appById(params.get('manage'));
    if (app) openAppDialog(app, 'accounts');
    else if (params.get('import')) showImport();
    maybeShowBanner();
  });
})();
