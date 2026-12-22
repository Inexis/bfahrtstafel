# Abfahrtstafel Zürich

A small, phone-friendly departure board for buses, trams and S-Bahn trains in Zürich –
black background, yellow pixel font, yellow accents. The app icon is a pixel bus in yellow
on black.

## Open it

- Double-click **`start-board.bat`** (opens the app in its own window with Chrome or Edge,
  falling back to your default browser), or
- open **`index.html`** in any modern browser.

No installation, no build step, no API key. An internet connection is needed for live data.

## On the phone (Android & iPhone)

The app is a PWA. Host the **`docs/`** folder on any HTTPS static host, open the link on the
phone and install it from the browser — one link works for both Android and iPhone.

### GitHub Pages (no Git needed)

1. Create a GitHub account at [github.com](https://github.com) and a new **public** repository,
   e.g. `abfahrtstafel`.
2. On the repository page: **Add file → Upload files**, drag the whole **`docs`** folder from
   this project into the page, then **Commit changes**.
3. **Settings → Pages → Build and deployment**: Source *Deploy from a branch*, Branch `main`,
   folder `/docs`, **Save**.
4. After a minute the app is reachable at `https://<username>.github.io/abfahrtstafel/`.

### Install on the phone

- **Android (Chrome):** open the link → menu **⋮ → Add to Home screen / Install app**.
  The manifest makes Chrome install it as a standalone app (own icon, full screen).
- **iPhone (Safari):** open the link → **Share → Add to Home Screen**.

The service worker caches the app shell (including all four fonts), so the app opens even
without a connection; departure data still needs internet. Favourites and settings are stored
on each device separately.

On Android the system back button/gesture returns from the departure board or the favourites to
the search page, and closes the app from the search page - no matter how often you switched between
the pages before.

### Updating the hosted version

After changing `index.html`, `styles.css`, `app.js` etc., double-click **`publish.bat`**. It
refreshes `docs/`, commits everything and pushes it to GitHub; GitHub Pages redeploys within
about a minute. The first time, a browser window asks you to sign in to GitHub once.

`build-site.bat` only refreshes `docs/` without uploading.

## What it does

**Suchen** (always the first page, unless **Favoriten** is chosen as the start view)
- Full-width search box; suggestions appear while you type.
- Only Zürich stops for bus, tram and S-Bahn are listed (no boats, cable cars or other cities).
- The cog wheel next to **Favoriten** opens the settings.

**Abfahrtstafel** (tap a search result or a favourite)
- Back arrow, stop name, favourite star and the current Zürich time (`HH:MM`).
- Exactly **6 rows**: line + destination (e.g. `3 Albisrieden`, `S6 Uetikon`; the `Zürich, ` /
  `Zürich ` prefix is stripped from destinations).
- Right side: minutes until arrival with an apostrophe (`4′`), counted down every second.
- **Due now:** the right side stays blank.
- **Late:** delays are not shown as `+2′`; the board counts down to the real expected arrival
  (2′ wait + 2′ delay → `4′`). Late rows show the yellow wheelchair symbol in front of the
  minutes – here it means *late*, nothing else. On-time rows have no symbol.
- Refreshes every 20 seconds, keeps counting between refreshes, backs off when offline and
  shows a short German status line.

**Favoriten** (button top right on the search page)
- Tap the star in the board header to save or remove a stop.
- Each saved stop shows its **next 3 departures** right underneath (line + destination + minutes,
  same rules as the board: countdown every second, wheelchair symbol for late rows, due-now
  blank, refreshes every 20 seconds, next departure slides in).
- Tap the stop name (or its departure preview) to open the full board, tap the filled star to
  remove the stop.
- Stored in the browser (`localStorage`), so they survive closing and reopening the app.

**Einstellungen** (cog wheel next to **Favoriten** on the search page)
- **Schriftfarbe:** nine colour presets plus a native colour picker for any custom colour.
  Dimmed text, lines, highlights and the favicon (tab logo) follow the chosen colour
  automatically. The installed home-screen icon stays the fixed yellow bus, since the
  operating system manages it.
- **Schriftart:** switch between **Jersey 10**, **Press Start 2P**, **VT323** and
  **Pixelify Sans**. Each option previews itself; sizes are adjusted per font.
- **Startansicht:** choose whether the app opens on **Suche** or **Favoriten**.
- **Auf Standard zurücksetzen** restores yellow, Jersey 10 and the search view.
- Saved in `localStorage` on the device. Direct links (e.g. `#/haltestelle/<id>`) still open
  the linked stop.

## Data

Live data from the free, key-less [transport.opendata.ch](https://transport.opendata.ch) API
(`/v1/locations` for search, `/v1/stationboard` for departures). Only categories `B` (bus),
`T` (tram) and `S` (S-Bahn) are shown. Early-morning S-Bahn trips for which the API returns
only a run number instead of a line number are shown as `S` + destination.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Markup of the four views (search, favourites, settings, board) |
| `styles.css` | Black/yellow pixel styling, font faces, colour variables |
| `app.js` | Search, favourites, settings, live board and countdown logic |
| `manifest.webmanifest` | PWA manifest (app name, icons, standalone display) |
| `sw.js` | Service worker: caches the app shell for offline start |
| `icons/` | Pixel-bus app icons (192/512, maskable, Apple touch) and `logo.svg` favicon |
| `fonts/` | Jersey 10, Press Start 2P, VT323, Pixelify Sans (woff2) + SIL OFL 1.1 licences |
| `start-board.bat` | Convenience launcher for Windows |
| `build-site.bat` / `build-site.ps1` | Copies the web files into `docs/` for publishing |
| `publish.bat` / `publish.ps1` | Rebuilds `docs/`, commits and pushes to GitHub |
| `docs/` | Publish folder for GitHub Pages (generated by `build-site.bat`) |
