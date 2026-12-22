/*
 * Abfahrtstafel Zürich
 * ---------------------------------------------------------------------------
 * Vier Ansichten in einer Seite (Hash-Navigation):
 *   #/                     Suche nach einer Haltestelle in Zürich
 *   #/favoriten            gespeicherte Haltestellen
 *   #/einstellungen        Schriftfarbe, Schriftart, Startansicht
 *   #/haltestelle/<id>     Abfahrtstafel: Minuten bis zur nächsten Abfahrt
 *
 * Daten: transport.opendata.ch (offene Schnittstelle, kein API-Schlüssel).
 * Favoriten und Einstellungen werden lokal im Browser gespeichert (localStorage).
 */
(() => {
  'use strict';

  // -------------------------------------------------------------------------
  // Einstellungen
  // -------------------------------------------------------------------------
  const CONFIG = {
    apiBase: 'https://transport.opendata.ch/v1',
    categories: ['B', 'T', 'S'], // Bus, Tram, S-Bahn
    maxRows: 6, // Abfahrten auf der Tafel
    favPreviewRows: 3, // Abfahrten in der Vorschau je Favorit
    favRequestLimit: 40, // Roheinträge für die Favoriten-Vorschau
    refreshMs: 20000, // Abfahrten alle 20 s neu laden
    requestLimit: 60, // Roheinträge von der API (vor dem Filtern)
    searchDelayMs: 250, // Wartezeit beim Tippen, bevor gesucht wird
    maxSearchResults: 8,
    favoritesKey: 'zuerich-abfahrtstafel.favoriten.v1',
    settingsKey: 'zuerich-abfahrtstafel.einstellungen.v1',
  };

  const SETTINGS_DEFAULTS = { color: '#ffd60a', font: 'jersey10', startView: 'search' };
  const FONT_IDS = new Set(['jersey10', 'pressstart2p', 'vt323', 'pixelifysans']);
  const START_VIEWS = new Set(['search', 'favorites']);
  const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

  // Pixel-Bus-Logo als Raster (16 × 15): '#" = Pixel, '.' = leer.
  // Wird für das dynamisch eingefärbte Favicon verwendet.
  const LOGO_GRID = [
    '....########....',
    '...##########...',
    '..##........##..',
    '..##..####..##..',
    '..############..',
    '..##........##..',
    '..##........##..',
    '..##........##..',
    '..##........##..',
    '..############..',
    '..##..####..##..',
    '..##..####..##..',
    '..############..',
    '...##......##...',
    '...##......##...',
  ];

  const TIME_ZONE = 'Europe/Zurich';
  const NOW_WINDOW_MS = 20000; // ab 20 s vor Abfahrt: keine Minuten mehr, nur noch ggf. das Symbol
  const DROP_AFTER_MS = 15000; // 15 s nach erwarteter Abfahrt: Zeile verschwindet
  const LATE_THRESHOLD_MS = 30000; // ab 30 s Abweichung gilt eine Abfahrt als verspätet
  const ALLOWED_STOP_ICONS = new Set(['bus', 'tram', 'train']);

  const clockFormat = new Intl.DateTimeFormat('de-CH', {
    timeZone: TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

  // -------------------------------------------------------------------------
  // DOM
  // -------------------------------------------------------------------------
  const $ = (id) => document.getElementById(id);

  const els = {
    views: {
      search: $('view-search'),
      favorites: $('view-favorites'),
      settings: $('view-settings'),
      board: $('view-board'),
    },
    searchForm: $('search-form'),
    searchInput: $('search-input'),
    searchResults: $('search-results'),
    searchMessage: $('search-message'),

    favoritesBack: $('favorites-back'),
    favoritesList: $('favorites-list'),
    favoritesNotice: $('favorites-notice'),
    favoritesEmpty: $('favorites-empty'),

    boardBack: $('board-back'),
    boardStop: $('board-stop'),
    boardClock: $('board-clock'),
    boardRows: $('board-rows'),
    boardMessage: $('board-message'),
    boardNotice: $('board-notice'),
    favoriteToggle: $('favorite-toggle'),

    settingsBack: $('settings-back'),
    settingsColor: $('setting-color'),
    settingsColorHex: $('settings-color-hex'),
    settingsSwatches: Array.from(document.querySelectorAll('#color-swatches .swatch')),
    settingsFontRadios: Array.from(document.querySelectorAll('input[name="setting-font"]')),
    settingsStartRadios: Array.from(document.querySelectorAll('input[name="setting-start"]')),
    settingsReset: $('settings-reset'),

    tplStar: $('tpl-star'),
    favicon: $('app-favicon'),
  };

  // -------------------------------------------------------------------------
  // Zustand
  // -------------------------------------------------------------------------
  const state = {
    view: null, // 'search' | 'favorites' | 'settings' | 'board'
    returnHash: '#/', // wohin der Zurück-Pfeil auf der Tafel führt
    boardStopHint: null, // { id, name } der gerade angetippten Haltestelle
    backPending: false, // verhindert doppeltes Zurückgehen bei schnellem Doppeltippen
  };

  // Einstellungen (localStorage): Schriftfarbe, Schriftart, Startansicht
  const settings = { ...SETTINGS_DEFAULTS };

  const board = {
    stop: null, // { id, name }
    departures: [],
    status: 'idle', // 'idle' | 'loading' | 'live' | 'offline'
    hasLoaded: false,
    failures: 0,
    refreshTimer: null,
    tickTimer: null,
    requestInFlight: false,
    abort: null,
    lastFetchAt: 0,
    lastSignature: '',
  };
  let boardSession = 0; // erhöht sich bei jedem Betreten/Verlassen der Tafel

  const search = {
    seq: 0,
    timer: null,
    abort: null,
  };

  // Favoriten-Vorschau: je gespeicherter Haltestelle die nächsten Abfahrten.
  // Die Einträge bleiben beim Wechsel zur Tafel erhalten (Map nach ID), damit
  // beim Zurückkehren sofort der letzte Stand steht, bevor neu geladen wird.
  const favPreview = {
    items: new Map(), // id → { stop, status, departures, hasLoaded, failures, requestInFlight, abort, lastFetchAt, signature, DOM-Refs }
    tickTimer: null,
    session: 0,
  };

  // =========================================================================
  // Navigation
  // =========================================================================

  function parseRoute() {
    const hash = window.location.hash || '#/';
    if (hash === '#/favoriten') return { name: 'favorites' };
    if (hash === '#/einstellungen') return { name: 'settings' };
    const boardMatch = hash.match(/^#\/haltestelle\/(\d+)$/);
    if (boardMatch) return { name: 'board', stopId: boardMatch[1] };
    return { name: 'search' };
  }

  function boardHash(stopId) {
    return `#/haltestelle/${stopId}`;
  }

  function showView(name) {
    state.view = name;
    for (const key of Object.keys(els.views)) {
      els.views[key].hidden = key !== name;
    }
  }

  function handleRoute() {
    const route = parseRoute();
    const previousView = state.view;
    state.backPending = false;

    // Kam diese Ansicht durch Navigation innerhalb der App zustande, wird der
    // aktuelle History-Eintrag markiert. Nur markierte Einträge haben einen
    // vorherigen App-Eintrag, zu dem der Zurück-Pfeil zurückgehen kann.
    // (Beim direkt geöffneten Link – Lesezeichen, installierte App-Startseite –
    // ist der Eintrag nicht markiert.)
    if (previousView !== null) {
      try {
        window.history.replaceState({ inApp: true }, '');
      } catch (error) {
        // nicht verfügbar (z. B. file:// in manchen Browsern) – dann wie direkter Link
      }
    }

    if (route.name === 'board') {
      // Zurück-Pfeil führt zu der Ansicht, aus der die Tafel geöffnet wurde.
      if (previousView === 'favorites') {
        state.returnHash = '#/favoriten';
        leaveFavorites();
      } else if (previousView === 'search') {
        state.returnHash = '#/';
      }

      showView('board');
      enterBoard(route.stopId);
      window.scrollTo(0, 0);
      return;
    }

    if (previousView === 'board') leaveBoard();
    if (previousView === 'favorites') leaveFavorites();

    if (route.name === 'favorites') {
      showView('favorites');
      document.title = 'Favoriten · Abfahrtstafel';
      enterFavorites();
    } else if (route.name === 'settings') {
      showView('settings');
      document.title = 'Einstellungen · Abfahrtstafel';
      renderSettings();
    } else {
      showView('search');
      document.title = 'Suchen · Abfahrtstafel';
      // Auf Geräten mit Maus/Tastatur direkt tippbereit; auf Touch nicht (Tastatur nervt).
      if (window.matchMedia('(pointer: fine)').matches) {
        els.searchInput.focus({ preventScroll: true });
      }
    }

    window.scrollTo(0, 0);
  }

  /**
   * Zurück-Pfeil in der App: Wurde die Ansicht aus der App heraus geöffnet,
   * geht der Pfeil in der History zurück, statt einen neuen Eintrag anzulegen.
   * So sammeln sich bei „Favoriten → Suche → Favoriten → …“ keine Einträge an:
   * Android-Zurück führt von Favoriten zur Suche und von dort aus der App.
   * Bei direkt geöffnetem Link (z. B. Lesezeichen auf die Tafel) wird der
   * aktuelle Eintrag ersetzt, damit Zurück danach ebenfalls die App verlässt.
   */
  function goBackTo(targetHash) {
    const fromApp = Boolean(window.history.state && window.history.state.inApp);

    if (fromApp) {
      if (state.backPending) return;
      state.backPending = true;
      window.setTimeout(() => {
        state.backPending = false;
      }, 800);
      window.history.back();
    } else {
      window.location.replace(targetHash);
    }
  }

  /** Öffnet die Tafel für eine Haltestelle aus der Suche oder den Favoriten. */
  function openStop(stop) {
    state.boardStopHint = { id: stop.id, name: stop.name };
    const target = boardHash(stop.id);
    if (window.location.hash === target) handleRoute();
    else window.location.hash = target;
  }

  // =========================================================================
  // Einstellungen (Schriftfarbe, Schriftart, Startansicht)
  // =========================================================================

  function loadSettings() {
    try {
      const raw = window.localStorage.getItem(CONFIG.settingsKey);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== 'object') return;

      if (typeof parsed.color === 'string' && COLOR_PATTERN.test(parsed.color)) {
        settings.color = parsed.color.toLowerCase();
      }
      if (FONT_IDS.has(parsed.font)) settings.font = parsed.font;
      if (START_VIEWS.has(parsed.startView)) settings.startView = parsed.startView;
    } catch (error) {
      // Ungültige oder nicht verfügbare Daten – Standardwerte bleiben.
    }
  }

  function saveSettings() {
    try {
      window.localStorage.setItem(CONFIG.settingsKey, JSON.stringify(settings));
    } catch (error) {
      // Speicher nicht verfügbar (z. B. privater Modus) – gilt für diese Sitzung.
    }
  }

  /** Baut das Pixel-Bus-Logo als SVG in der gewünschten Farbe (für das Favicon). */
  function buildLogoSvg(color) {
    const blocks = [];
    for (let row = 0; row < LOGO_GRID.length; row++) {
      const line = LOGO_GRID[row];
      for (let col = 0; col < 16; col++) {
        if (line[col] === '#') {
          blocks.push(
            `<rect x="${col + 0.07}" y="${row + 0.07}" width="0.86" height="0.86" rx="0.12"/>`
          );
        }
      }
    }
    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 15">' +
      '<rect width="16" height="15" fill="#000000"/>' +
      `<g fill="${color}">${blocks.join('')}</g>` +
      '</svg>'
    );
  }

  /** Färbt das Favicon (Tab-/Lesezeichen-Logo) passend zur Schriftfarbe ein. */
  function updateFavicon() {
    if (!els.favicon) return;
    const svg = buildLogoSvg(settings.color);
    els.favicon.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }

  /** Überträgt Farbe und Schriftart auf die Seite (CSS-Variablen + Favicon). */
  function applySettings() {
    document.documentElement.style.setProperty('--yellow', settings.color);
    document.documentElement.dataset.font = settings.font;
    updateFavicon();
  }

  /** Hält Farbvorschau, Hex-Anzeige und Farbfelder aktuell. */
  function updateColorControls() {
    if (els.settingsColorHex) {
      els.settingsColorHex.textContent = settings.color.toUpperCase();
    }
    for (const swatch of els.settingsSwatches) {
      swatch.setAttribute('aria-pressed', swatch.dataset.color === settings.color ? 'true' : 'false');
    }
  }

  /** Füllt die Einstellungsansicht mit den gespeicherten Werten. */
  function renderSettings() {
    if (els.settingsColor) els.settingsColor.value = settings.color;
    updateColorControls();
    for (const radio of els.settingsFontRadios) {
      radio.checked = radio.value === settings.font;
    }
    for (const radio of els.settingsStartRadios) {
      radio.checked = radio.value === settings.startView;
    }
  }

  function setSettingsColor(color) {
    if (!COLOR_PATTERN.test(color)) return;
    settings.color = color.toLowerCase();
    applySettings();
    saveSettings();
    updateColorControls();
  }

  function initSettingsControls() {
    if (els.settingsColor) {
      // Live-Vorschau, während im nativen Farbwähler gezogen wird.
      els.settingsColor.addEventListener('input', () => {
        const color = els.settingsColor.value;
        if (!COLOR_PATTERN.test(color)) return;
        settings.color = color.toLowerCase();
        applySettings();
        saveSettings();
        updateColorControls();
      });
    }

    for (const swatch of els.settingsSwatches) {
      swatch.addEventListener('click', () => {
        setSettingsColor(swatch.dataset.color || '');
        if (els.settingsColor) els.settingsColor.value = settings.color;
      });
    }

    for (const radio of els.settingsFontRadios) {
      radio.addEventListener('change', () => {
        if (!radio.checked || !FONT_IDS.has(radio.value)) return;
        settings.font = radio.value;
        applySettings();
        saveSettings();
      });
    }

    for (const radio of els.settingsStartRadios) {
      radio.addEventListener('change', () => {
        if (!radio.checked || !START_VIEWS.has(radio.value)) return;
        settings.startView = radio.value;
        saveSettings();
      });
    }

    if (els.settingsReset) {
      els.settingsReset.addEventListener('click', () => {
        settings.color = SETTINGS_DEFAULTS.color;
        settings.font = SETTINGS_DEFAULTS.font;
        settings.startView = SETTINGS_DEFAULTS.startView;
        applySettings();
        saveSettings();
        renderSettings();
      });
    }
  }

  // =========================================================================
  // Favoriten (localStorage)
  // =========================================================================

  function loadFavorites() {
    try {
      const raw = window.localStorage.getItem(CONFIG.favoritesKey);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item) =>
          item &&
          typeof item.id === 'string' &&
          /^\d+$/.test(item.id) &&
          typeof item.name === 'string' &&
          item.name.trim() !== ''
      );
    } catch (error) {
      return [];
    }
  }

  function saveFavorites(list) {
    try {
      window.localStorage.setItem(CONFIG.favoritesKey, JSON.stringify(list));
    } catch (error) {
      // Speicher nicht verfügbar (z. B. privater Modus) – Favoriten bleiben dann nur für diese Sitzung.
    }
  }

  function isFavorite(id) {
    return loadFavorites().some((item) => item.id === id);
  }

  function toggleFavorite(stop) {
    const list = loadFavorites();
    const index = list.findIndex((item) => item.id === stop.id);
    if (index >= 0) list.splice(index, 1);
    else list.push({ id: stop.id, name: stop.name });
    saveFavorites(list);
  }

  function removeFavorite(id) {
    saveFavorites(loadFavorites().filter((item) => item.id !== id));
  }

  /** Hält den gespeicherten Namen aktuell, wenn die API einen genaueren liefert. */
  function refreshFavoriteName(stop) {
    const list = loadFavorites();
    const item = list.find((fav) => fav.id === stop.id);
    if (item && item.name !== stop.name) {
      item.name = stop.name;
      saveFavorites(list);
      return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // Favoriten-Ansicht mit Abfahrts-Vorschau
  // -------------------------------------------------------------------------

  function createFavPreviewItem(fav) {
    return {
      stop: { id: fav.id, name: fav.name },
      status: 'loading', // 'loading' | 'live' | 'offline'
      departures: [],
      hasLoaded: false,
      failures: 0,
      requestInFlight: false,
      abort: null,
      lastFetchAt: 0,
      signature: '',
      nameEl: null,
      rowsEl: null,
      msgEl: null,
    };
  }

  /** Wird beim Öffnen der Favoriten-Ansicht aufgerufen. */
  function enterFavorites() {
    favPreview.session += 1;

    const list = loadFavorites();
    const ids = new Set(list.map((fav) => fav.id));

    // Inzwischen entfernte Favoriten aufräumen (z. B. Stern auf der Tafel gelöst).
    for (const [id, item] of favPreview.items) {
      if (!ids.has(id)) {
        if (item.abort) item.abort.abort();
        favPreview.items.delete(id);
      }
    }

    for (const fav of list) {
      const item = favPreview.items.get(fav.id);
      if (!item) {
        favPreview.items.set(fav.id, createFavPreviewItem(fav));
      } else {
        // Beim Betreten wird jede Haltestelle sofort frisch geladen.
        item.stop.name = fav.name;
        item.lastFetchAt = 0;
      }
    }

    renderFavorites();

    window.clearInterval(favPreview.tickTimer);
    favPreview.tickTimer = null;
    if (list.length > 0) {
      // Jede Sekunde: Minuten herunterzählen und fällige Aktualisierungen starten.
      favPreview.tickTimer = window.setInterval(tickFavorites, 1000);
      tickFavorites();
    }
  }

  function leaveFavorites() {
    favPreview.session += 1;
    window.clearInterval(favPreview.tickTimer);
    favPreview.tickTimer = null;
    for (const item of favPreview.items.values()) {
      if (item.abort) item.abort.abort();
      item.abort = null;
      item.requestInFlight = false;
    }
  }

  /** Wie lange eine Haltestelle in der Vorschau bis zum nächsten Abruf wartet. */
  function favRetryDelay(item) {
    if (item.status === 'live') return CONFIG.refreshMs;
    // Nach Fehlern schneller erneut versuchen, danach höchstens einmal pro Minute.
    return Math.min(60000, 5000 * 2 ** Math.min(Math.max(item.failures - 1, 0), 4));
  }

  function tickFavorites() {
    if (state.view !== 'favorites') return;
    const now = Date.now();

    for (const item of favPreview.items.values()) {
      if (!item.requestInFlight && now - item.lastFetchAt >= favRetryDelay(item)) {
        loadFavBoard(item);
      }
      updateFavPreview(item, false, now);
    }

    updateFavoritesNotice();
  }

  async function loadFavBoard(item) {
    if (item.requestInFlight) return;

    const session = favPreview.session;
    const stopId = item.stop.id;

    item.requestInFlight = true;
    const controller = new AbortController();
    item.abort = controller;
    const abortTimer = window.setTimeout(() => controller.abort(), 12000);

    try {
      const url = `${CONFIG.apiBase}/stationboard?id=${encodeURIComponent(stopId)}&limit=${CONFIG.favRequestLimit}`;
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();

      if (session !== favPreview.session) return; // Ansicht wurde inzwischen verlassen
      if (
        !data ||
        !data.station ||
        typeof data.station.name !== 'string' ||
        !Array.isArray(data.stationboard)
      ) {
        throw new Error('Unexpected API response');
      }

      if (data.station.name !== item.stop.name) {
        item.stop.name = data.station.name;
        refreshFavoriteName(item.stop);
        if (item.nameEl) item.nameEl.textContent = data.station.name;
      }

      item.departures = data.stationboard
        .map(toDeparture)
        .filter(Boolean)
        .sort((a, b) => a.expectedMs - b.expectedMs);
      item.status = 'live';
      item.hasLoaded = true;
      item.failures = 0;
    } catch (error) {
      if (session !== favPreview.session) return;
      console.warn(
        `[Abfahrtstafel] Abfahrten für ${item.stop.name} konnten nicht geladen werden:`,
        error
      );
      item.status = 'offline';
      item.failures += 1;
    } finally {
      window.clearTimeout(abortTimer);
      // Nur aufräumen, wenn dieser Abruf noch der aktuelle ist (nicht schon
      // von einem neuen Abruf nach erneutem Öffnen der Ansicht abgelöst).
      if (item.abort === controller) {
        item.requestInFlight = false;
        item.abort = null;
      }
      if (session === favPreview.session) {
        item.lastFetchAt = Date.now();
        if (favPreview.items.get(stopId) === item) {
          updateFavPreview(item, true);
          updateFavoritesNotice();
        }
      }
    }
  }

  function renderFavorites() {
    const list = loadFavorites();
    const hasItems = list.length > 0;

    els.favoritesEmpty.hidden = hasItems;
    els.favoritesList.hidden = !hasItems;
    if (!hasItems) {
      els.favoritesNotice.hidden = true;
      els.favoritesNotice.textContent = '';
    }

    const fragment = document.createDocumentFragment();

    for (const fav of list) {
      let item = favPreview.items.get(fav.id);
      if (!item) {
        item = createFavPreviewItem(fav);
        favPreview.items.set(fav.id, item);
      }

      const card = document.createElement('li');
      card.className = 'fav';
      card.dataset.favId = fav.id;

      // Kopfzeile: Name antippen → Tafel öffnen, gefüllter Stern → entfernen
      const head = document.createElement('div');
      head.className = 'fav__head';

      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'fav__open';
      const name = document.createElement('span');
      name.className = 'fav__name';
      name.textContent = fav.name;
      open.appendChild(name);
      open.addEventListener('click', () => openStop(item.stop));

      const star = document.createElement('button');
      star.type = 'button';
      star.className = 'fav__star';
      star.title = 'Aus Favoriten entfernen';
      star.setAttribute('aria-label', `${fav.name} aus Favoriten entfernen`);
      star.appendChild(createStarIcon());
      star.addEventListener('click', () => {
        const entry = favPreview.items.get(fav.id);
        if (entry) {
          if (entry.abort) entry.abort.abort();
          favPreview.items.delete(fav.id);
        }
        removeFavorite(fav.id);
        renderFavorites();
        const nextStar = els.favoritesList.querySelector('.fav__star');
        (nextStar || els.favoritesBack).focus();
      });

      head.append(open, star);

      // Vorschau: die nächsten Abfahrten, jede Sekunde aktualisiert
      const preview = document.createElement('div');
      preview.className = 'fav__preview';
      preview.addEventListener('click', () => openStop(item.stop));

      const rows = document.createElement('div');
      rows.className = 'fav__rows';
      rows.setAttribute('role', 'list');
      rows.setAttribute('aria-label', `Nächste Abfahrten ab ${fav.name}`);
      rows.hidden = true;

      const msg = document.createElement('p');
      msg.className = 'fav__msg';
      msg.setAttribute('role', 'status');
      msg.hidden = true;

      preview.append(rows, msg);
      item.nameEl = name;
      item.rowsEl = rows;
      item.msgEl = msg;
      item.signature = '';

      card.append(head, preview);
      fragment.appendChild(card);

      updateFavPreview(item, true);
    }

    els.favoritesList.replaceChildren(fragment);
  }

  /** Zeichnet die Vorschau eines Favoriten neu, wenn sich Zeilen oder Status ändern. */
  function updateFavPreview(item, force = false, now = Date.now()) {
    const rowsEl = item.rowsEl;
    const msgEl = item.msgEl;
    if (!rowsEl || !msgEl) return;

    const view = buildDepartureView(item.departures, now, CONFIG.favPreviewRows);
    const signature = JSON.stringify({
      rows: view.map((dep) => [dep.line, dep.destination, dep.late, dep.minutes]),
      status: item.status,
      loaded: item.hasLoaded,
    });

    if (!force && signature === item.signature) return;
    item.signature = signature;

    if (view.length > 0) {
      const fragment = document.createDocumentFragment();
      for (const dep of view) fragment.appendChild(buildDepartureRow(dep, 'dep--mini'));
      rowsEl.replaceChildren(fragment);
      rowsEl.hidden = false;
      msgEl.hidden = true;
      msgEl.textContent = '';
    } else {
      rowsEl.replaceChildren();
      rowsEl.hidden = true;
      msgEl.hidden = false;
      msgEl.textContent = emptyDeparturesMessage(item.status, item.hasLoaded);
    }
  }

  function updateFavoritesNotice() {
    let stale = false;
    for (const item of favPreview.items.values()) {
      if (item.status === 'offline' && item.hasLoaded) {
        stale = true;
        break;
      }
    }
    els.favoritesNotice.hidden = !stale;
    els.favoritesNotice.textContent = stale
      ? 'Offline – angezeigt wird der letzte Stand. Neuer Versuch läuft …'
      : '';
  }

  // =========================================================================
  // Suche
  // =========================================================================

  function onSearchInput() {
    const query = els.searchInput.value.trim();

    window.clearTimeout(search.timer);
    if (search.abort) {
      search.abort.abort();
      search.abort = null;
    }
    search.seq += 1; // laufende Antworten verwerfen

    if (!query) {
      setSearchMessage('');
      return;
    }

    setSearchMessage('Suche …');
    search.timer = window.setTimeout(() => runSearch(query), CONFIG.searchDelayMs);
  }

  function onSearchSubmit(event) {
    event.preventDefault();
    const firstResult = els.searchResults.querySelector('.result');
    if (firstResult) {
      firstResult.click();
      return;
    }
    // Noch keine Treffer da (z. B. Enter direkt nach dem Tippen): Suche sofort starten.
    const query = els.searchInput.value.trim();
    if (query) {
      window.clearTimeout(search.timer);
      runSearch(query);
    }
  }

  async function runSearch(query) {
    const seq = ++search.seq;

    if (search.abort) search.abort.abort();
    const controller = new AbortController();
    search.abort = controller;
    const abortTimer = window.setTimeout(() => controller.abort(), 8000);

    try {
      const url = `${CONFIG.apiBase}/locations?query=${encodeURIComponent(query)}&type=stop`;
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (seq !== search.seq) return;

      const stations = Array.isArray(data && data.stations) ? data.stations : [];
      renderSearchResults(pickZurichStops(stations));
    } catch (error) {
      if (seq !== search.seq) return;
      console.warn('[Abfahrtstafel] Suche fehlgeschlagen:', error);
      setSearchMessage('Suche gerade nicht möglich. Bitte Verbindung prüfen.');
    } finally {
      window.clearTimeout(abortTimer);
      if (search.abort === controller) search.abort = null;
    }
  }

  /**
   * Behält nur echte Haltestellen in der Stadt Zürich für Bus, Tram und S-Bahn.
   * (Keine Schiffe, keine Seilbahnen, keine Haltestellen anderer Orte.)
   */
  function pickZurichStops(stations) {
    const stops = [];
    const seenIds = new Set();
    const seenNames = new Set();

    for (const station of stations) {
      if (stops.length >= CONFIG.maxSearchResults) break;
      if (!station || typeof station.name !== 'string') continue;

      const id = String(station.id || '');
      const name = station.name.trim();

      if (!/^\d+$/.test(id)) continue; // die API liefert auch Einträge ohne verwertbare ID
      if (!name.startsWith('Zürich')) continue; // nur Haltestellen in der Stadt Zürich
      if (!ALLOWED_STOP_ICONS.has(station.icon)) continue; // nur Bus, Tram, S-Bahn (Zug)
      if (seenIds.has(id) || seenNames.has(name)) continue;

      seenIds.add(id);
      seenNames.add(name);
      stops.push({ id, name });
    }

    return stops;
  }

  function setSearchMessage(text) {
    els.searchResults.replaceChildren();
    els.searchResults.hidden = true;
    els.searchMessage.hidden = !text;
    if (text) els.searchMessage.textContent = text;
  }

  function renderSearchResults(stops) {
    if (stops.length === 0) {
      setSearchMessage('Keine Haltestelle gefunden.');
      return;
    }

    els.searchMessage.hidden = true;
    els.searchMessage.textContent = '';

    const fragment = document.createDocumentFragment();

    for (const stop of stops) {
      const item = document.createElement('li');

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'result';

      const name = document.createElement('span');
      name.className = 'result__name';
      name.textContent = stop.name;

      const arrow = document.createElement('span');
      arrow.className = 'result__arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '›';

      button.append(name, arrow);
      button.addEventListener('click', () => openStop(stop));

      item.appendChild(button);
      fragment.appendChild(item);
    }

    els.searchResults.replaceChildren(fragment);
    els.searchResults.hidden = false;
  }

  // =========================================================================
  // Abfahrtstafel
  // =========================================================================

  function enterBoard(stopId) {
    stopBoardTimers();

    const hint =
      state.boardStopHint && state.boardStopHint.id === stopId ? state.boardStopHint : null;
    state.boardStopHint = null;

    board.stop = { id: stopId, name: hint ? hint.name : '' };
    board.departures = [];
    board.status = 'loading';
    board.hasLoaded = false;
    board.failures = 0;
    board.lastFetchAt = 0;
    board.lastSignature = '';
    board.requestInFlight = false;

    els.boardBack.setAttribute('href', state.returnHash);
    els.boardNotice.hidden = true;
    els.boardNotice.textContent = '';

    updateFavoriteButton();
    renderBoard(true);

    // Jede Sekunde: Uhr weiterdrehen und Minuten herunterzählen.
    board.tickTimer = window.setInterval(() => {
      if (state.view === 'board') renderBoard(false);
    }, 1000);

    loadBoard();
  }

  function leaveBoard() {
    stopBoardTimers();
    board.stop = null;
    board.departures = [];
    board.status = 'idle';
    board.hasLoaded = false;
    board.lastSignature = '';
  }

  function stopBoardTimers() {
    boardSession += 1;
    window.clearTimeout(board.refreshTimer);
    window.clearInterval(board.tickTimer);
    if (board.abort) board.abort.abort();
    board.abort = null;
    board.refreshTimer = null;
    board.tickTimer = null;
    board.requestInFlight = false;
  }

  async function loadBoard() {
    if (board.requestInFlight || !board.stop) return;

    const session = boardSession;
    const stopId = board.stop.id;

    board.requestInFlight = true;
    window.clearTimeout(board.refreshTimer);
    board.refreshTimer = null;

    const controller = new AbortController();
    board.abort = controller;
    const abortTimer = window.setTimeout(() => controller.abort(), 12000);

    try {
      const url = `${CONFIG.apiBase}/stationboard?id=${encodeURIComponent(stopId)}&limit=${CONFIG.requestLimit}`;
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();

      if (session !== boardSession) return; // Tafel wurde inzwischen verlassen
      if (
        !data ||
        !data.station ||
        typeof data.station.name !== 'string' ||
        !Array.isArray(data.stationboard)
      ) {
        throw new Error('Unexpected API response');
      }

      if (data.station.name !== board.stop.name) {
        board.stop.name = data.station.name;
        refreshFavoriteName(board.stop);
      }

      board.departures = data.stationboard
        .map(toDeparture)
        .filter(Boolean)
        .sort((a, b) => a.expectedMs - b.expectedMs);
      board.status = 'live';
      board.hasLoaded = true;
      board.failures = 0;
    } catch (error) {
      if (session !== boardSession) return;
      console.warn('[Abfahrtstafel] Abfahrten konnten nicht geladen werden:', error);
      board.status = 'offline';
      board.failures += 1;
    } finally {
      window.clearTimeout(abortTimer);
      if (session === boardSession) {
        board.requestInFlight = false;
        board.abort = null;
        board.lastFetchAt = Date.now();
        updateFavoriteButton();
        scheduleBoardRefresh();
        renderBoard(true);
      }
    }
  }

  function scheduleBoardRefresh() {
    window.clearTimeout(board.refreshTimer);
    // Nach Fehlern schneller erneut versuchen, danach höchstens einmal pro Minute.
    const retryMs = Math.min(60000, 5000 * 2 ** Math.min(Math.max(board.failures - 1, 0), 4));
    const delay = board.status === 'live' ? CONFIG.refreshMs : retryMs;

    board.refreshTimer = window.setTimeout(() => {
      if (state.view === 'board') loadBoard();
    }, delay);
  }

  /** Wandelt einen API-Eintrag in die Daten um, die eine Tafelzeile braucht. */
  function toDeparture(entry) {
    if (!entry || !entry.stop) return null;
    if (!CONFIG.categories.includes(entry.category)) return null;

    const stop = entry.stop;
    const prognosis = stop.prognosis || {};

    const scheduledMs = Number.isFinite(stop.departureTimestamp)
      ? stop.departureTimestamp * 1000
      : parseApiDate(stop.departure);
    if (!Number.isFinite(scheduledMs)) return null;

    // Erwartete Abfahrt: Live-Prognose, sonst Fahrplan plus gemeldete Verspätung.
    const plannedDelay = Number.isFinite(stop.delay) ? stop.delay : 0;
    const prognosisMs = parseApiDate(prognosis.departure);
    const expectedMs = Number.isFinite(prognosisMs)
      ? prognosisMs
      : scheduledMs + plannedDelay * 60000;

    // Verspätet = erwartete Abfahrt liegt später als der Fahrplan.
    const late = expectedMs - scheduledMs >= LATE_THRESHOLD_MS;

    return {
      line: formatLine(entry),
      destination: formatDestination(entry.to),
      scheduledMs,
      expectedMs,
      late,
    };
  }

  /**
   * Linienbezeichnung für die Tafel:
   *   S-Bahn  → "S6", "S12" …   Bus/Tram → "3", "31", "80" …
   * Bei manchen S-Bahn-Fahrten (z. B. früh morgens) liefert die Schnittstelle
   * statt der Linie nur eine Zugnummer wie "018011". Dann bleibt das "S" als
   * Kennzeichen für die S-Bahn, statt eine falsche Linie zu erfinden.
   */
  function formatLine(entry) {
    const number = String(entry.number || '').trim();
    const category = String(entry.category || '').trim();

    if (category === 'S') {
      if (/^S\d{1,3}$/i.test(number)) return number.toUpperCase();
      if (/^\d{1,3}$/.test(number)) return `S${number}`;
      return 'S';
    }

    if (/^[A-Za-z]{0,2}\d{1,3}[A-Za-z]?$/.test(number)) return number;
    return category || number;
  }

  /** "Zürich, Albisrieden" → "Albisrieden" (wie im Foto); andere Orte bleiben unverändert. */
  function formatDestination(value) {
    const name = String(value || '').trim();
    if (!name) return '—';
    return name.replace(/^Zürich(?:,|\s)\s*/, '') || name;
  }

  /** Parst Zeitstempel der API wie "2026-12-21T08:03:00+0100" in jedem Browser. */
  function parseApiDate(value) {
    if (!value) return NaN;
    return Date.parse(String(value).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  }

  /**
   * Baut aus den geladenen Abfahrten die sichtbaren Zeilen (höchstens maxRows):
   * abgefahrene fallen weg, die Minuten zählen auf die erwartete Abfahrt herunter.
   * Wird für die grosse Tafel (6 Zeilen) und die Favoriten-Vorschau (3) genutzt.
   */
  function buildDepartureView(departures, now, maxRows) {
    const view = [];

    for (const dep of departures) {
      if (view.length >= maxRows) break;

      const remainingMs = dep.expectedMs - now;
      if (remainingMs <= -DROP_AFTER_MS) continue; // schon abgefahren

      // Minuten bis zur erwarteten Abfahrt (Fahrplan + Verspätung).
      // Kurz vor der Abfahrt keine Zahl mehr.
      const isDueNow = remainingMs <= NOW_WINDOW_MS;
      const minutes = isDueNow ? null : Math.max(1, Math.ceil(remainingMs / 60000));

      view.push({
        line: dep.line,
        destination: dep.destination,
        late: dep.late,
        minutes,
      });
    }

    return view;
  }

  function renderBoard(force = false) {
    if (!board.stop) return;

    const now = Date.now();
    renderBoardHeader(now);

    const view = buildDepartureView(board.departures, now, CONFIG.maxRows);
    const signature = JSON.stringify({
      rows: view.map((dep) => [dep.line, dep.destination, dep.late, dep.minutes]),
      status: board.status,
      loaded: board.hasLoaded,
    });

    if (!force && signature === board.lastSignature) return;
    board.lastSignature = signature;

    if (view.length > 0) {
      const fragment = document.createDocumentFragment();
      for (const dep of view) fragment.appendChild(buildDepartureRow(dep));
      els.boardRows.replaceChildren(fragment);
      els.boardRows.hidden = false;
      els.boardMessage.hidden = true;
      els.boardMessage.textContent = '';
    } else {
      els.boardRows.replaceChildren();
      els.boardRows.hidden = true;
      els.boardMessage.hidden = false;
      els.boardMessage.textContent = emptyDeparturesMessage(board.status, board.hasLoaded);
    }

    const showNotice = board.status === 'offline' && board.hasLoaded && view.length > 0;
    els.boardNotice.hidden = !showNotice;
    els.boardNotice.textContent = showNotice
      ? 'Offline – angezeigt wird der letzte Stand. Neuer Versuch läuft …'
      : '';
  }

  /** Text, wenn (noch) keine Abfahrtszeilen angezeigt werden können. */
  function emptyDeparturesMessage(status, hasLoaded) {
    if (status === 'offline') {
      return hasLoaded
        ? 'Keine Verbindung – die Abfahrten können gerade nicht aktualisiert werden.'
        : 'Keine Verbindung zu den Abfahrtsdaten. Neuer Versuch läuft …';
    }
    if (!hasLoaded) return 'Abfahrten werden geladen …';
    return 'In den nächsten Minuten keine Abfahrten.';
  }

  function renderBoardHeader(now) {
    const name = board.stop.name || '…';
    if (els.boardStop.textContent !== name) {
      els.boardStop.textContent = name;
      fitBoardStop();
    }

    const title = board.stop.name ? `${board.stop.name} · Abfahrtstafel` : 'Abfahrtstafel';
    if (document.title !== title) document.title = title;

    const clock = clockFormat.format(now);
    if (els.boardClock.textContent !== clock) els.boardClock.textContent = clock;
  }

  /**
   * Verkleinert einen zu langen Haltestellennamen in der Kopfzeile der Tafel,
   * damit er ohne Worttrennung in die verfügbare Breite passt.
   */
  function fitBoardStop() {
    const el = els.boardStop;
    if (!el || !el.textContent) return;

    el.style.fontSize = '';
    const minSize = 13;
    let size = parseFloat(window.getComputedStyle(el).fontSize) || 21;
    el.style.fontSize = `${size}px`;

    let guard = 0;
    while (el.scrollWidth > el.clientWidth + 1 && size > minSize && guard < 40) {
      size -= 1;
      el.style.fontSize = `${size}px`;
      guard += 1;
    }
  }

  /**
   * Pixel-Bus-Logo als Inline-SVG – erscheint in der Minuten-Spalte, wenn die
   * Abfahrt unmittelbar bevorsteht („jetzt“) und sonst keine Zahl da wäre.
   */
  function createBusLogoIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'bus-icon');
    svg.setAttribute('viewBox', '0 0 16 15');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');

    const group = document.createElementNS(ns, 'g');
    group.setAttribute('fill', 'currentColor');
    for (let row = 0; row < LOGO_GRID.length; row++) {
      const line = LOGO_GRID[row];
      for (let col = 0; col < 16; col++) {
        if (line[col] !== '#') continue;
        const rect = document.createElementNS(ns, 'rect');
        rect.setAttribute('x', (col + 0.07).toFixed(2));
        rect.setAttribute('y', (row + 0.07).toFixed(2));
        rect.setAttribute('width', '0.86');
        rect.setAttribute('height', '0.86');
        rect.setAttribute('rx', '0.12');
        group.appendChild(rect);
      }
    }
    svg.appendChild(group);
    return svg;
  }

  function buildDepartureRow(dep, extraClass) {
    const row = document.createElement('div');
    row.className = extraClass ? `dep ${extraClass}` : 'dep';
    row.setAttribute('role', 'listitem');

    // Links: Linie + Ziel, z. B. "3 Albisrieden" oder "S6 Uetikon".
    // Linie und Ziel stehen in eigenen Elementen, damit nur das Ziel umbricht.
    const route = document.createElement('span');
    route.className = 'dep__route';

    const line = document.createElement('span');
    line.className = 'dep__line';
    line.textContent = dep.line;

    const destination = document.createElement('span');
    destination.className = 'dep__dest';
    destination.textContent = dep.destination;

    route.append(line, document.createTextNode(' '), destination);

    // Rechts: die Minuten (4′). Die Zeitspalte hat in jeder Zeile dieselbe
    // Breite (auch ohne Zahl, z. B. bei "Abfahrt jetzt").
    const right = document.createElement('span');
    right.className = 'dep__right';

    const minutes = document.createElement('span');
    minutes.className = 'dep__minutes';
    if (dep.minutes !== null) {
      minutes.textContent = `${dep.minutes}′`;
    } else {
      // Abfahrt steht unmittelbar bevor: Bus-Logo statt leerer Minuten.
      minutes.classList.add('dep__minutes--now');
      minutes.appendChild(createBusLogoIcon());
      const note = document.createElement('span');
      note.className = 'sr-only';
      note.textContent = 'jetzt';
      minutes.appendChild(note);
    }
    right.appendChild(minutes);

    row.append(route, right);
    return row;
  }

  function createStarIcon() {
    return els.tplStar.content.firstElementChild.cloneNode(true);
  }

  // =========================================================================
  // Favoriten-Stern auf der Tafel
  // =========================================================================

  function updateFavoriteButton() {
    const stop = board.stop;
    const hasName = Boolean(stop && stop.name);
    const active = Boolean(stop && isFavorite(stop.id));

    els.favoriteToggle.disabled = !hasName;
    els.favoriteToggle.setAttribute('aria-pressed', active ? 'true' : 'false');

    const label = active ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen';
    els.favoriteToggle.setAttribute('aria-label', label);
    els.favoriteToggle.title = label;
  }

  function onFavoriteToggle() {
    if (!board.stop || !board.stop.name) return;
    toggleFavorite({ id: board.stop.id, name: board.stop.name });
    updateFavoriteButton();
  }

  // =========================================================================
  // Start
  // =========================================================================

  window.addEventListener('hashchange', handleRoute);
  window.addEventListener('online', () => {
    if (state.view === 'board' && board.stop) {
      loadBoard();
    } else if (state.view === 'favorites') {
      // Nach einer Unterbrechung sofort neu versuchen statt die Wartezeit abzuwarten.
      for (const item of favPreview.items.values()) {
        if (item.status !== 'live') item.lastFetchAt = 0;
      }
      tickFavorites();
    }
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (state.view !== 'board') return;
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (state.view === 'board') fitBoardStop();
    }, 100);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (state.view === 'board' && board.stop) {
      if (board.status !== 'live' || Date.now() - board.lastFetchAt >= CONFIG.refreshMs) {
        loadBoard();
      } else {
        renderBoard(false);
      }
    } else if (state.view === 'favorites') {
      tickFavorites();
    }
  });

  els.searchInput.addEventListener('input', onSearchInput);
  els.searchForm.addEventListener('submit', onSearchSubmit);
  els.favoriteToggle.addEventListener('click', onFavoriteToggle);

  els.boardBack.addEventListener('click', (event) => {
    event.preventDefault();
    goBackTo(state.returnHash);
  });

  els.favoritesBack.addEventListener('click', (event) => {
    event.preventDefault();
    goBackTo('#/');
  });

  els.settingsBack.addEventListener('click', (event) => {
    event.preventDefault();
    goBackTo('#/');
  });

  // Service Worker für die gehostete Version (Android/iPhone): cached die
  // App-Hülle, damit die App auch ohne Verbindung startet. Beim lokalen Öffnen
  // per file:// ist das nicht möglich und wird deshalb übersprungen.
  if ('serviceWorker' in navigator && /^https?:$/.test(window.location.protocol)) {
    window.addEventListener('load', () => {
      // Läuft bereits ein Service Worker (z. B. alte App-Version)? Dann wird
      // die Seite einmal neu geladen, sobald der neue Worker übernimmt.
      const hadController = Boolean(navigator.serviceWorker.controller);
      let reloadedForUpdate = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || reloadedForUpdate) return;
        reloadedForUpdate = true;
        window.location.reload();
      });

      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .then((registration) => {
          // Beim Zurückkehren in die App (z. B. installierte PWA aus dem
          // Hintergrund) nach einer neuen Version suchen.
          document.addEventListener('visibilitychange', () => {
            if (!document.hidden) registration.update().catch(() => {});
          });
        })
        .catch((error) => {
          console.warn('[Abfahrtstafel] Service Worker konnte nicht registriert werden:', error);
        });
    });
  }

  /** Startet die App – bei eingestellter Startansicht „Favoriten“ direkt dort. */
  function startApp() {
    const hash = window.location.hash;
    if ((!hash || hash === '#/') && settings.startView === 'favorites') {
      try {
        window.history.replaceState(null, '', '#/favoriten');
      } catch (error) {
        window.location.hash = '#/favoriten';
        return; // hashchange übernimmt die Navigation
      }
    }
    handleRoute();
  }

  loadSettings();
  applySettings();
  initSettingsControls();
  renderSettings();
  startApp();
})();
