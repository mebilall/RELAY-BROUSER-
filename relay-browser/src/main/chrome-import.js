const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

function chromeUserDataDirs() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return [
      { browser: 'Google Chrome', dir: path.join(local, 'Google', 'Chrome', 'User Data') },
      { browser: 'Chrome Beta', dir: path.join(local, 'Google', 'Chrome Beta', 'User Data') },
      { browser: 'Microsoft Edge', dir: path.join(local, 'Microsoft', 'Edge', 'User Data') },
      { browser: 'Brave', dir: path.join(local, 'BraveSoftware', 'Brave-Browser', 'User Data') },
    ];
  }
  if (process.platform === 'darwin') {
    const support = path.join(home, 'Library', 'Application Support');
    return [
      { browser: 'Google Chrome', dir: path.join(support, 'Google', 'Chrome') },
      { browser: 'Microsoft Edge', dir: path.join(support, 'Microsoft Edge') },
      { browser: 'Brave', dir: path.join(support, 'BraveSoftware', 'Brave-Browser') },
    ];
  }
  return [
    { browser: 'Google Chrome', dir: path.join(home, '.config', 'google-chrome') },
    { browser: 'Chromium', dir: path.join(home, '.config', 'chromium') },
    { browser: 'Brave', dir: path.join(home, '.config', 'BraveSoftware', 'Brave-Browser') },
  ];
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Lists every Chrome-family profile on this machine with its signed-in email. */
function listProfiles() {
  const out = [];
  for (const { browser, dir } of chromeUserDataDirs()) {
    const localState = readJson(path.join(dir, 'Local State'));
    const cache = localState?.profile?.info_cache;
    if (!cache) continue;
    for (const [folder, info] of Object.entries(cache)) {
      const profileDir = path.join(dir, folder);
      if (!fs.existsSync(profileDir)) continue;
      out.push({
        key: `${browser}|${folder}`,
        browser,
        folder,
        dir: profileDir,
        name: info.name || folder,
        email: info.user_name || '',
        label: info.user_name || `${info.name || folder} (${browser})`,
        hasBookmarks: fs.existsSync(path.join(profileDir, 'Bookmarks')),
        hasHistory: fs.existsSync(path.join(profileDir, 'History')),
      });
    }
  }
  return out;
}

function extensionIdsFor(profileDir) {
  const ids = new Set();
  for (const file of ['Secure Preferences', 'Preferences']) {
    const prefs = readJson(path.join(profileDir, file));
    const settings = prefs?.extensions?.settings || {};
    for (const [id, s] of Object.entries(settings)) {
      const fromStore = s.from_webstore === true || s.manifest?.update_url?.includes('clients2.google.com');
      const component = s.location === 5 || s.location === 10; // component / external component
      if (fromStore && !component && /^[a-p]{32}$/.test(id)) ids.add(id);
    }
  }
  if (!ids.size) {
    try {
      for (const id of fs.readdirSync(path.join(profileDir, 'Extensions'))) if (/^[a-p]{32}$/.test(id)) ids.add(id);
    } catch {}
  }
  // Chrome's own hidden helpers.
  for (const builtin of ['nmmhkkegccagdldgiimedpiccmgmieda', 'ghbmnnjooekpmoecnnnilnnbdlolhkhi', 'mhjfbmdgcfjbbpaeojofohoefgiehjai']) ids.delete(builtin);
  return [...ids];
}

async function readHistory(profileDir) {
  const source = path.join(profileDir, 'History');
  if (!fs.existsSync(source)) return [];
  const tmp = path.join(app.getPath('temp'), `relay-history-${Date.now()}.sqlite`);
  try {
    fs.copyFileSync(source, tmp);
  } catch (err) {
    throw new Error('Could not read Chrome history (close Chrome and try again).');
  }
  try {
    const initSqlJs = require('sql.js');
    const SQL = await initSqlJs({ locateFile: (f) => require.resolve(`sql.js/dist/${f}`) });
    const db = new SQL.Database(fs.readFileSync(tmp));
    const rows = db.exec(
      'SELECT url, title, visit_count, typed_count, last_visit_time FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT 15000',
    );
    db.close();
    if (!rows[0]) return [];
    // Chrome stores microseconds since 1601-01-01.
    const EPOCH_DIFF_MS = 11644473600000;
    return rows[0].values.map(([url, title, visitCount, typedCount, lastVisit]) => ({
      url,
      title,
      visitCount,
      typedCount,
      lastVisit: Math.round(Number(lastVisit) / 1000 - EPOCH_DIFF_MS),
    }));
  } finally {
    fs.rm(tmp, { force: true }, () => {});
  }
}

/**
 * Imports what is technically importable from existing Chrome profiles.
 * Note: cookies and saved passwords are protected by Chrome's app-bound
 * encryption and cannot be read by any other program, so each account
 * signs in once here — after that it stays signed in permanently.
 */
async function runImport(ctx, options) {
  const profiles = listProfiles().filter((p) => options.profiles.includes(p.key));
  const report = { bookmarks: 0, history: 0, extensions: 0, accounts: 0, errors: [] };
  const extensionIds = new Set();

  for (const profile of profiles) {
    if (options.bookmarks) {
      const data = readJson(path.join(profile.dir, 'Bookmarks'));
      if (data?.roots) report.bookmarks += ctx.bookmarks.importChrome(data.roots, profile.label);
    }
    if (options.history) {
      try {
        report.history += ctx.history.importEntries(await readHistory(profile.dir));
      } catch (err) {
        report.errors.push(`${profile.label}: ${err.message}`);
      }
    }
    if (options.extensions) for (const id of extensionIdsFor(profile.dir)) extensionIds.add(id);
  }

  if (options.accounts) {
    // One account per Chrome profile, shared across every app by label, so you
    // sign in to e.g. a Google account once and Gmail, Gemini and YouTube all use it.
    const labels = profiles.map((p) => p.label);
    for (const app of ctx.apps.store.data.apps) {
      for (const [i, label] of labels.entries()) {
        if (app.accounts.some((a) => a.label === label)) continue;
        if (i === 0 && app.accounts.length === 1 && app.accounts[0].label === 'Main') {
          ctx.apps.renameAccount(app.id, app.accounts[0].id, label);
          continue;
        }
        if (ctx.apps.addAccount(app.id, label, { reusePartitionOf: label })) report.accounts++;
      }
    }
  }

  for (const id of extensionIds) {
    try {
      await ctx.extensions.install(id);
      report.extensions++;
    } catch (err) {
      report.errors.push(`Extension ${id}: ${err.message}`);
    }
  }
  return report;
}

module.exports = { listProfiles, runImport };
