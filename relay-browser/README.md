# Relay Browser

A Chromium-based browser for Windows that looks and works like Chrome, plus one extra feature: **several accounts of the same app in one window, with no profile switching.**

## Run it (Windows)

1. Install [Node.js 20 or newer](https://nodejs.org).
2. Unzip this folder, open a terminal in it, and run:

```
npm install
npm start
```

## Build an installer (.exe)

```
npm run dist            # NSIS installer -> dist/Relay Browser Setup 1.0.0.exe
npm run dist:portable   # single portable .exe
```

## The multi-account apps (new tab page)

Every icon on the new tab page is an app. Each app has a list of accounts, and every account is a fully isolated Chromium session (its own cookies and logins).

| Control | What it does |
| --- | --- |
| Click the icon | Opens the app. If the tab count is 3, it opens 3 tabs, each signed in as a **different** account, grouped together. |
| **Left quick button** (top-left) | Limit reached: marks the current account as resting for the app's reset time (e.g. 5 h) and switches the open tab to the next free account. |
| **Right quick button** (top-right, shows a number) | Pick how many tabs the app opens next time (1-20). |
| ⋮ menu (bottom-right) | Open in one account or all accounts, add accounts, limit reset hours, edit name/URL/icon, reorder, remove. |
| Drag an icon | Reorder apps. |
| **Alt+Shift+S** | Switch the current app tab to the next account. |

Resting accounts are skipped automatically and come back by themselves when their reset time is over.
Accounts can share a sign-in across apps (for example one Google account for Gmail, Gemini and YouTube).
Add any app with **Add app**: name, address, and an optional custom icon.

## Importing from Chrome

On first run a banner offers to import your Chrome profiles (also in Settings > You and Relay, and Bookmarks > Organize). It imports bookmarks, history and Web Store extensions, and creates one account per Chrome profile on every app.
Chrome encrypts passwords and cookies with a key tied to Chrome itself, so no browser can copy those sign-ins. Sign in once per account; apps that share the account are signed in together.

## Chrome features included

Tabs (drag, reorder, detach to new window, pin, mute, duplicate, tab groups with colors/names/collapse, hover preview cards, tab search, reopen closed tab), address bar with history/bookmark/app/search suggestions and inline autocomplete, back/forward with long-press history and touchpad swipe, bookmarks bar and manager, history, downloads (pause/resume/cancel), Chrome Web Store extensions and unpacked extensions with toolbar icons, incognito windows, find in page, zoom, print, save page, view source, DevTools, site permissions prompts and site info, full screen, task manager, session restore, multiple windows, settings (theme, search engine, startup, home button, default browser, clear browsing data, download location, spellcheck), and Chrome keyboard shortcuts (see Settings > Keyboard shortcuts).

Built-in pages: `chrome://settings`, `chrome://history`, `chrome://downloads`, `chrome://bookmarks`, `chrome://extensions`, `chrome://about` (the `chrome://` prefix also works as `browser://`).

## Project layout

```
src/main      Electron main process (windows, tabs, apps/accounts, sessions, extensions, IPC)
src/preload   Safe bridges for the browser UI, overlays and internal pages
src/ui        The Chrome-style tab strip and toolbar
src/overlay   Dropdowns and bubbles (address bar suggestions, menus, find bar)
src/pages     New tab, settings, history, downloads, bookmarks, extensions, about
```
