# Abfahrtstafel ZÃ¼rich

A small, phone-friendly departure board for buses, trams and S-Bahn trains in ZÃ¼rich â€“
black background, yellow pixel font, yellow accents.

## Open it

- Double-click **`start-board.bat`** (opens the app in its own window with Chrome or Edge,
  falling back to your default browser), or
- open **`index.html`** in any modern browser.

No installation, no build step, no API key. An internet connection is needed for live data.

## On the phone (Android & iPhone)

The app is a PWA. Host the **`docs/`** folder on any HTTPS static host, open the link on the
phone and install it from the browser â€” one link works for both Android and iPhone.

### GitHub Pages (no Git needed)

1. Create a GitHub account at [github.com](https://github.com) and a new **public** repository,
   e.g. `abfahrtstafel`.
2. On the repository page: **Add file â†’ Upload files**, drag the whole **`docs`** folder from
   this project into the page, then **Commit changes**.
3. **Settings â†’ Pages â†’ Build and deployment**: Source *Deploy from a branch*, Branch `main`,
   folder `/docs`, **Save**.
4. After a minute the app is reachable at `https://<username>.github.io/abfahrtstafel/`.

### Install on the phone

- **Android (Chrome):** open the link â†’ menu **â‹® â†’ Add to Home screen / Install app**.
  The manifest makes Chrome install it as a standalone app (own icon, full screen).
- **iPhone (Safari):** open the link â†’ **Share â†’ Add to Home Screen**.

The service worker caches the app shell, so the app opens even without a connection; departure
data still needs internet. Favourites are stored on each device separately.

On Android the system back button/gesture returns from the departure board or the favourites to
the search page, and closes the app from the search page - no matter how often you switched between
the pages before.

### Updating the hosted version

After changing `index.html`, `styles.css`, `app.js` etc., double-click **`publish.bat`**. It
refreshes `docs/`, commits everything and pushes it to GitHub; GitHub Pages redeploys within
about a minute. The first time, a browser window asks you to sign in to GitHub once.

`build-site.bat` only refreshes `docs/` without uploading.

## What it does

**Suchen** (always the first page)
- Full-width search box; suggestions appear while you type.
- Only ZÃ¼rich stops for bus, tram and S-Bahn are listed (no boats, cable cars or other cities).

**Abfahrtstafel** (tap a search result or a favourite)
- Back arrow, stop name, favourite star and the current ZÃ¼rich time (`HH:MM`).
- Exactly **6 rows**: line + destination (e.g. `3 Albisrieden`, `S6 Uetikon`; the `ZÃ¼rich, ` /
  `ZÃ¼rich ` prefix is stripped from destinations).
- Right side: minutes until arrival with an apostrophe (`4â€²`), counted down every second.
- **Due now:** the right side stays blank.
- **Late:** delays are not shown as `+2â€²`; the board counts down to the real expected arrival
  (2â€² wait + 2â€² delay â†’ `4â€²`). Late rows show the yellow wheelchair symbol in front of the
  minutes â€“ here it means *late*, nothing else. On-time rows have no symbol.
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

## Data

Live data from the free, key-less [transport.opendata.ch](https://transport.opendata.ch) API
(`/v1/locations` for search, `/v1/stationboard` for departures). Only categories `B` (bus),
`T` (tram) and `S` (S-Bahn) are shown. Early-morning S-Bahn trips for which the API returns
only a run number instead of a line number are shown as `S` + destination.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Markup of the three views (search, favourites, board) |
| `styles.css` | Black/yellow pixel styling |
| `app.js` | Search, favourites, live board and countdown logic |
| `manifest.webmanifest` | PWA manifest (app name, icons, standalone display) |
| `sw.js` | Service worker: caches the app shell for offline start |
| `icons/` | App icons (192/512, maskable, Apple touch icon) |
| `fonts/` | Jersey 10 (latin + latin-ext), SIL Open Font License 1.1 (`fonts/OFL.txt`) |
| `start-board.bat` | Convenience launcher for Windows |
| `build-site.bat` / `build-site.ps1` | Copies the web files into `docs/` for publishing |
| `publish.bat` / `publish.ps1` | Rebuilds `docs/`, commits and pushes to GitHub |
| `docs/` | Publish folder for GitHub Pages (generated by `build-site.bat`) |
