(() => {
  const root = document.getElementById('root');
  const kind = new URLSearchParams(location.search).get('kind');
  let current = null;
  let cleanup = null;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const act = (action, data) => overlay.action(current?.type || 'any', action, data);
  const GROUP_COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];

  function measure() {
    requestAnimationFrame(() => {
      const r = root.getBoundingClientRect();
      overlay.resize(Math.ceil(r.width), Math.ceil(r.height));
    });
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname;
    } catch {
      return url;
    }
  }

  function fmtBytes(n) {
    if (!n) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
  }

  overlay.onRender((payload) => {
    document.body.classList.toggle('dark', !!payload.dark);
    const sameType = current?.type === payload.type;
    if (cleanup && !sameType) {
      cleanup();
      cleanup = null;
    }
    current = payload;
    if (!payload.type) {
      root.innerHTML = '';
      root.className = '';
      return;
    }
    root.classList.toggle('no-anim', sameType);
    const renderer = RENDERERS[payload.type];
    if (renderer) renderer(payload.data || {}, sameType);
    measure();
  });

  overlay.onFocusInput(() => {
    const input = root.querySelector('input');
    if (input) {
      input.focus();
      input.select();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && current?.type && current.type !== 'find') act('dismiss');
  });

  // ------------------------------------------------------------------ renderers

  const RENDERERS = {
    omnibox(data) {
      root.className = 'full';
      const text = (data.text || '').toLowerCase();
      const bold = (s) => {
        const str = String(s || '');
        const i = str.toLowerCase().indexOf(text);
        if (!text || i < 0) return esc(str);
        return `${esc(str.slice(0, i))}<b>${esc(str.slice(i, i + text.length))}</b>${esc(str.slice(i + text.length))}`;
      };
      root.innerHTML = `<div class="panel omni" role="listbox">${data.items
        .map((item, i) => {
          let ic;
          if (item.type === 'app' && item.favicon) ic = `<span class="omni-icon app"><img src="${esc(item.favicon)}" alt=""></span>`;
          else if (item.type === 'search') ic = `<span class="omni-icon">${icon('search', 18)}</span>`;
          else if (item.type === 'bookmark') ic = `<span class="omni-icon">${item.favicon ? `<img src="${esc(item.favicon)}" alt="">` : icon('starFilled', 18)}</span>`;
          else if (item.type === 'history') ic = `<span class="omni-icon">${item.favicon ? `<img src="${esc(item.favicon)}" alt="">` : icon('history', 18)}</span>`;
          else ic = `<span class="omni-icon">${item.favicon ? `<img src="${esc(item.favicon)}" alt="">` : icon('globe', 18)}</span>`;
          let body;
          if (item.type === 'search') body = `${bold(item.title)}${item.description ? ` <span class="omni-desc">\u2013 ${esc(item.description)}</span>` : ''}`;
          else if (item.type === 'app') body = `${bold(item.title)} <span class="omni-desc">\u2013 ${esc(item.description || '')}</span>`;
          else body = `${bold(item.title || item.url)}${item.url && item.title !== item.url ? ` <span class="omni-desc">\u2013</span> <span class="omni-url">${bold(displayUrl(item.url))}</span>` : ''}`;
          const tag = item.type === 'app' ? '<span class="omni-tag">App</span>' : '';
          const remove = item.type === 'history' ? `<button class="icon-btn omni-remove" data-remove="${i}" title="Remove suggestion" aria-label="Remove suggestion">${icon('close', 16)}</button>` : '';
          return `<div class="omni-row${i === data.selected ? ' selected' : ''}" role="option" aria-selected="${i === data.selected}" data-i="${i}">${ic}<span class="omni-text">${body}</span>${tag}${remove}</div>`;
        })
        .join('')}</div>`;
      root.querySelectorAll('img').forEach((img) => img.addEventListener('error', () => img.replaceWith(htmlNode(icon('globe', 18))), { once: true }));
      root.querySelectorAll('.omni-row').forEach((row) => {
        row.addEventListener('mousedown', (e) => {
          e.preventDefault();
          const rm = e.target.closest('[data-remove]');
          if (rm) return act('remove', { url: data.items[Number(rm.dataset.remove)].url });
          act('select', { index: Number(row.dataset.i), disposition: e.button === 1 || e.ctrlKey ? 'background' : e.shiftKey ? 'new-tab' : 'current' });
        });
      });
    },

    find(data, sameType) {
      root.className = '';
      if (!sameType) {
        root.innerHTML = `<div class="panel find" role="search">
          <input type="text" aria-label="Find in page" spellcheck="false">
          <span class="count" aria-live="polite"></span>
          <button class="icon-btn" data-dir="back" title="Previous (Shift+Enter)" aria-label="Previous match">${icon('up', 20)}</button>
          <button class="icon-btn" data-dir="next" title="Next (Enter)" aria-label="Next match">${icon('down', 20)}</button>
          <button class="icon-btn" data-close title="Close (Esc)" aria-label="Close find bar">${icon('close', 18)}</button>
        </div>`;
        const input = root.querySelector('input');
        input.value = data.text || '';
        input.addEventListener('input', () => act('find', { text: input.value }));
        input.addEventListener('keydown', (e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            act('find', { text: input.value, forward: !e.shiftKey, findNext: true });
          } else if (e.key === 'Escape') {
            e.preventDefault();
            act('close');
          }
        });
        root.querySelector('[data-dir="back"]').addEventListener('click', () => act('find', { text: input.value, forward: false, findNext: true }));
        root.querySelector('[data-dir="next"]').addEventListener('click', () => act('find', { text: input.value, forward: true, findNext: true }));
        root.querySelector('[data-close]').addEventListener('click', () => act('close'));
        requestAnimationFrame(() => {
          input.focus();
          input.select();
          if (input.value) act('find', { text: input.value });
        });
      }
      const count = root.querySelector('.count');
      const has = data.text && data.matches !== undefined;
      count.textContent = has ? `${data.active || 0}/${data.matches}` : '';
      root.querySelector('.find').classList.toggle('none', !!data.text && data.matches === 0);
      root.querySelectorAll('[data-dir]').forEach((b) => (b.disabled = !data.matches));
    },

    status(data) {
      root.className = 'status';
      root.innerHTML = `<div class="status-bubble">${esc(data.text)}</div>`;
    },

    toast(data) {
      root.className = 'full';
      root.innerHTML = `<div class="toast" role="status"><span>${esc(data.message)}</span>${data.action === 'manage-app' ? '<button data-act>Add account</button>' : ''}</div>`;
      root.querySelector('[data-act]')?.addEventListener('click', () => act('manage-app', { appId: data.appId }));
    },

    hovercard(data) {
      root.className = '';
      root.innerHTML = `<div class="panel hovercard">
        <div class="title">${esc(data.title)}</div>
        <div class="host">${esc(data.host)}</div>
        ${data.account ? `<div class="acct"><span class="dot" style="background:${esc(data.account.color)}"></span>Signed in as ${esc(data.account.label)}</div>` : ''}
      </div>`;
    },

    'group-editor'(data, sameType) {
      root.className = '';
      if (!sameType) {
        root.innerHTML = `<div class="panel group-editor">
          <div class="pad">
            <div class="field"><label for="gname">Name this group</label><input id="gname" type="text" maxlength="80" spellcheck="false"></div>
            <div class="colors" role="radiogroup" aria-label="Group color">${GROUP_COLORS.map((c) => `<button class="color" role="radio" data-c="${c}" style="--c:var(--${c})" title="${c}" aria-label="${c}"></button>`).join('')}</div>
          </div>
          <div class="menu-list">
            <button class="menu-item" data-a="new-tab">${icon('add', 18)}New tab in group</button>
            <button class="menu-item" data-a="ungroup">${icon('apps', 18)}Ungroup</button>
            <button class="menu-item" data-a="close-group">${icon('close', 18)}Close group</button>
          </div>
        </div>`;
        const input = root.querySelector('#gname');
        input.value = data.title || '';
        input.addEventListener('input', () => act('update', { id: data.id, title: input.value }));
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.isComposing) act('close');
        });
        root.querySelectorAll('.color').forEach((b) =>
          b.addEventListener('click', () => {
            root.querySelectorAll('.color').forEach((x) => {
              x.classList.toggle('on', x === b);
              x.innerHTML = x === b ? icon('check', 14) : '';
              x.setAttribute('aria-checked', String(x === b));
            });
            act('update', { id: data.id, color: b.dataset.c });
          }),
        );
        root.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => act(b.dataset.a, { id: data.id })));
        requestAnimationFrame(() => input.focus());
      }
      root.querySelectorAll('.color').forEach((x) => {
        const on = x.dataset.c === data.color;
        x.classList.toggle('on', on);
        x.innerHTML = on ? icon('check', 14) : '';
        x.setAttribute('aria-checked', String(on));
      });
    },

    bookmark(data) {
      root.className = '';
      root.innerHTML = `<div class="panel bookmark pad">
        <h2>${data.folder ? 'Edit folder' : 'Bookmark saved'}</h2>
        <div class="field"><label for="bname">Name</label><input id="bname" type="text" spellcheck="false"></div>
        ${data.folder ? '' : '<div class="field"><label for="burl">URL</label><input id="burl" type="text" spellcheck="false"></div>'}
        <div class="field"><label for="bfolder">Folder</label><select id="bfolder">${(data.folders || [])
          .filter((f) => f.id !== data.id)
          .map((f) => `<option value="${esc(f.id)}"${f.id === data.parentId ? ' selected' : ''}>${esc(f.title)}</option>`)
          .join('')}</select></div>
        <div class="row-actions">
          <button class="btn" data-a="remove">Remove</button>
          <button class="btn" data-a="manager">More\u2026</button>
          <button class="btn primary" data-a="save">Done</button>
        </div>
      </div>`;
      const name = root.querySelector('#bname');
      const url = root.querySelector('#burl');
      const folder = root.querySelector('#bfolder');
      name.value = data.title || '';
      if (url) url.value = data.url || '';
      const save = () => act('save', { id: data.id, title: name.value, url: url ? url.value : undefined, parentId: folder.value });
      root.querySelector('[data-a="save"]').addEventListener('click', save);
      root.querySelector('[data-a="remove"]').addEventListener('click', () => act('remove', { id: data.id }));
      root.querySelector('[data-a="manager"]').addEventListener('click', () => act('manager'));
      root.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing && e.target.tagName === 'INPUT') save();
      });
      requestAnimationFrame(() => {
        name.focus();
        name.select();
      });
    },

    'tab-search'(data, sameType) {
      root.className = '';
      let query = sameType ? root.querySelector('input')?.value || '' : '';
      let selected = 0;
      root.innerHTML = `<div class="panel tab-search">
        <div class="ts-input">${icon('search', 18)}<input type="text" placeholder="Search tabs" aria-label="Search tabs" spellcheck="false"></div>
        <div class="ts-list" role="listbox"></div>
      </div>`;
      const input = root.querySelector('input');
      const list = root.querySelector('.ts-list');
      input.value = query;
      const rows = () => {
        const q = query.toLowerCase();
        const tabs = data.tabs.filter((t) => !q || `${t.title} ${t.url} ${t.account?.label || ''}`.toLowerCase().includes(q));
        const closed = (data.closed || []).filter((t) => !q || `${t.title} ${t.url}`.toLowerCase().includes(q));
        return { tabs, closed };
      };
      const render = () => {
        const { tabs, closed } = rows();
        selected = Math.min(selected, Math.max(0, tabs.length - 1));
        list.innerHTML = `${tabs.length ? `<div class="ts-heading">Open tabs \u00b7 ${tabs.length}</div>` : '<div class="ts-heading">No open tabs match</div>'}${tabs
          .map(
            (t, i) => `<div class="ts-row${i === selected ? ' selected' : ''}" role="option" data-i="${i}">
            ${t.favicon ? `<img src="${esc(t.favicon)}" alt="">` : icon('globe', 16)}
            <div class="ts-main"><div class="ts-title">${esc(t.title)}</div><div class="ts-sub">${t.account ? `<span class="dot" style="background:${esc(t.account.color)}"></span>${esc(t.account.label)} \u00b7 ` : ''}${esc(hostOf(t.url))}${t.current ? '' : ' \u00b7 other window'}</div></div>
            <button class="icon-btn" data-close="${i}" title="Close tab" aria-label="Close tab">${icon('close', 16)}</button>
          </div>`,
          )
          .join('')}${closed.length ? `<div class="ts-heading">Recently closed</div>${closed.map((t) => `<div class="ts-row" data-reopen><span>${icon('history', 16)}</span><div class="ts-main"><div class="ts-title">${esc(t.title || t.url)}</div><div class="ts-sub">${esc(hostOf(t.url))}</div></div></div>`).join('')}` : ''}`;
        list.querySelectorAll('img').forEach((img) => img.addEventListener('error', () => img.replaceWith(htmlNode(icon('globe', 16))), { once: true }));
        list.querySelectorAll('[data-i]').forEach((row) =>
          row.addEventListener('click', (e) => {
            const t = tabs[Number(row.dataset.i)];
            const close = e.target.closest('[data-close]');
            if (close) act('close', { id: t.id, windowId: t.windowId });
            else act('activate', { id: t.id, windowId: t.windowId });
          }),
        );
        list.querySelectorAll('[data-reopen]').forEach((row) => row.addEventListener('click', () => act('reopen')));
        measure();
      };
      input.addEventListener('input', () => {
        query = input.value;
        selected = 0;
        render();
      });
      input.addEventListener('keydown', (e) => {
        const { tabs } = rows();
        if (e.key === 'ArrowDown') selected = Math.min(tabs.length - 1, selected + 1);
        else if (e.key === 'ArrowUp') selected = Math.max(0, selected - 1);
        else if (e.key === 'Enter' && !e.isComposing && tabs[selected]) return act('activate', { id: tabs[selected].id, windowId: tabs[selected].windowId });
        else return;
        e.preventDefault();
        render();
      });
      render();
      requestAnimationFrame(() => input.focus());
    },

    downloads(data) {
      root.className = '';
      const items = data.items || [];
      root.innerHTML = `<div class="panel downloads">
        <div class="pad" style="padding-bottom:4px"><h2 style="margin:0">Recent downloads</h2></div>
        ${items.length ? '' : '<div class="pad muted">No downloads yet</div>'}
        ${items
          .map((d) => {
            const pct = d.total ? Math.round((d.received / d.total) * 100) : 0;
            const status =
              d.state === 'progressing'
                ? `${fmtBytes(d.received)}${d.total ? ` of ${fmtBytes(d.total)}` : ''}${d.paused ? ' \u00b7 Paused' : d.speed ? ` \u00b7 ${fmtBytes(d.speed)}/s` : ''}`
                : d.state === 'completed'
                  ? d.exists === false
                    ? 'Deleted'
                    : `${fmtBytes(d.total || d.received)} \u00b7 Done`
                  : d.state === 'cancelled'
                    ? 'Canceled'
                    : 'Failed';
            const actions =
              d.state === 'progressing'
                ? `<button class="icon-btn" data-a="${d.paused ? 'resume' : 'pause'}" data-id="${esc(d.id)}" title="${d.paused ? 'Resume' : 'Pause'}" aria-label="${d.paused ? 'Resume' : 'Pause'}">${icon(d.paused ? 'play' : 'pause', 18)}</button><button class="icon-btn" data-a="cancel" data-id="${esc(d.id)}" title="Cancel" aria-label="Cancel">${icon('close', 18)}</button>`
                : d.state === 'completed' && d.exists !== false
                  ? `<button class="icon-btn" data-a="show" data-id="${esc(d.id)}" title="Show in folder" aria-label="Show in folder">${icon('folder', 18)}</button>`
                  : '';
            return `<div class="dl-row">${icon('download', 20)}<div class="dl-main"><div class="dl-name${d.state === 'completed' ? ' clickable' : ''}" data-open="${esc(d.id)}">${esc(d.filename)}</div><div class="dl-sub">${status}</div>${d.state === 'progressing' ? `<div class="bar"><div style="width:${pct}%"></div></div>` : ''}</div>${actions}</div>`;
          })
          .join('')}
        <button class="footer-link" data-all>Full download history</button>
      </div>`;
      root.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => act('action', { id: b.dataset.id, action: b.dataset.a })));
      root.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => act('action', { id: b.dataset.open, action: 'open' })));
      root.querySelector('[data-all]').addEventListener('click', () => act('all'));
    },

    permission(data) {
      root.className = '';
      const labels = {
        camera: ['Use your cameras', 'person'],
        microphone: ['Use your microphones', 'volume'],
        geolocation: ['Know your location', 'globe'],
        notifications: ['Show notifications', 'info'],
        midi: ['Use your MIDI devices', 'tune'],
        midiSysex: ['Control and reprogram your MIDI devices', 'tune'],
        'clipboard-read': ['See text and images copied to the clipboard', 'edit'],
        'idle-detection': ['Know when you\u2019re actively using this device', 'timer'],
        'display-capture': ['See your screen', 'apps'],
        hid: ['Connect to HID devices', 'tune'],
        serial: ['Connect to serial ports', 'tune'],
        usb: ['Connect to USB devices', 'tune'],
      };
      if (data.permission === 'openExternal') {
        const scheme = (data.externalUrl || '').split(':')[0];
        root.innerHTML = `<div class="panel perm pad">
          <h2>Open ${esc(scheme || 'external application')}?</h2>
          <div class="muted">${esc(hostOf(data.origin))} wants to open this application.</div>
          <div class="row-actions"><button class="btn" data-deny>Cancel</button><button class="btn primary" data-allow>Open</button></div>
        </div>`;
        root.querySelector('[data-allow]').addEventListener('click', () => act('decide', { allow: true, remember: false }));
        root.querySelector('[data-deny]').addEventListener('click', () => act('decide', { allow: false, remember: false }));
        return;
      }
      const [text, ic] = labels[data.permission] || [`Use ${data.permission}`, 'info'];
      root.innerHTML = `<div class="panel perm pad">
        <h2>${esc(hostOf(data.origin))} wants to</h2>
        <div class="perm-line">${icon(ic, 20)}<span>${esc(text)}</span></div>
        <div class="stack">
          <button class="btn" data-d="allow">Allow while visiting the site</button>
          <button class="btn" data-d="once">Allow this time</button>
          <button class="btn" data-d="never">Never allow</button>
        </div>
      </div>`;
      root.querySelector('[data-d="allow"]').addEventListener('click', () => act('decide', { allow: true, remember: true }));
      root.querySelector('[data-d="once"]').addEventListener('click', () => act('decide', { allow: true, remember: false }));
      root.querySelector('[data-d="never"]').addEventListener('click', () => act('decide', { allow: false, remember: true }));
    },

    siteinfo(data) {
      root.className = '';
      const perms = Object.entries(data.permissions || {});
      const connection = data.internal
        ? [icon('apps', 20), 'Secure Relay Browser page', 'This is a built-in page.']
        : data.secure
          ? [icon('tune', 20), 'Connection is secure', 'Your information (for example, passwords or credit card numbers) is private when it is sent to this site.']
          : [icon('warning', 20), 'Your connection to this site is not secure', 'You should not enter any sensitive information on this site.'];
      root.innerHTML = `<div class="panel siteinfo pad">
        <h2>${esc(data.host || data.url)}</h2>
        <div class="info-line">${connection[0]}<div><div>${connection[1]}</div><div class="muted">${connection[2]}</div></div></div>
        ${data.account ? `<div class="info-line"><span class="dot" style="background:${esc(data.account.color)};margin:5px"></span><div><div>Account: ${esc(data.account.label)}</div><div class="muted">This tab uses its own isolated cookies and logins.</div></div></div>` : ''}
        ${
          perms.length
            ? `<div class="info-line">${icon('tune', 20)}<div style="flex:1"><div>Permissions</div>${perms.map(([k, v]) => `<div class="muted">${esc(k)}: ${esc(v)}</div>`).join('')}<button class="linklike" data-reset style="margin-top:6px">Reset permissions</button></div></div>`
            : ''
        }
        ${data.internal ? '' : `<div class="info-line">${icon('history', 20)}<div style="flex:1"><div>Cookies and site data</div><button class="linklike" data-clear>Delete data for this site</button></div></div>`}
        <div class="row-actions"><button class="btn" data-settings>Site settings</button></div>
      </div>`;
      root.querySelector('[data-reset]')?.addEventListener('click', () => act('reset', { origin: data.origin }));
      root.querySelector('[data-clear]')?.addEventListener('click', () => act('clear-cookies', { origin: data.origin }));
      root.querySelector('[data-settings]').addEventListener('click', () => act('settings'));
    },

    zoom(data) {
      root.className = '';
      root.innerHTML = `<div class="panel zoom">
        <span class="value">Zoom: ${esc(data.zoom)}%</span>
        <button class="icon-btn" data-z="-1" title="Zoom out" aria-label="Zoom out"><b style="font-size:18px">\u2212</b></button>
        <button class="icon-btn" data-z="1" title="Zoom in" aria-label="Zoom in">${icon('add', 18)}</button>
        <button class="btn" data-z="0">Reset</button>
      </div>`;
      root.querySelectorAll('[data-z]').forEach((b) => b.addEventListener('click', () => act('zoom', { dir: Number(b.dataset.z) })));
    },
  };

  function displayUrl(url) {
    return String(url || '')
      .replace(/^https?:\/\//, '')
      .replace(/\/$/, '');
  }

  function htmlNode(html) {
    const t = document.createElement('template');
    t.innerHTML = html;
    return t.content.firstChild;
  }

  if (kind === 'status') document.body.style.pointerEvents = 'auto';
})();
