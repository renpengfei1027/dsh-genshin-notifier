/**
 * 原神启动 — browser half.
 *
 * 1. Registers eight light palettes (bean green plus the seven Genshin
 *    elements) so they can be picked in Settings > Appearance or on this
 *    plugin's settings page.
 * 2. Paints a wallpaper across the whole window (opacity, blur and vignette)
 *    and rotates it on a fixed period.
 * 3. Contributes a Settings section with the palette picker and the wallpaper
 *    controls; choices are stored in localStorage and override the row config.
 *
 * Row config arrives through `window.__DSH_GENSHIN_THEME_CONFIG__`, published by
 * the Host half. Missing config and missing preferences fall back to the
 * defaults below, which mirror the user's VS Code settings
 * (`background.editor.images`, `opacity: 0.06`, `interval: 86400`, loop).
 *
 * The four default data URLs are inlined by scripts/build-assets.mjs.
 */
    const React = require('react');
    const h = React.createElement;

    /** Palette used by default; also the section's fallback selection. */
    const DEFAULT_THEME_ID = 'genshin-launch';
    /** localStorage key for the wallpaper choices made in the settings page. */
    const PREFS_KEY = 'dsh.genshin-theme.prefs';
    /** Global the Host half writes the row config into. */
    const CONFIG_GLOBAL = '__DSH_GENSHIN_THEME_CONFIG__';

    /** background.editor.images, in settings order. */
    const DEFAULT_IMAGES = __IMAGE_DATA_URLS__;

    /** 64x64 element icons (PNG with alpha), one per element, keyed by element key. */
    const ICONS = __ELEMENT_ICONS__;

    /** Session-row marks (fire burn, pin frost); built from src/session-marks.css. */
    const SESSION_MARKS_CSS = __SESSION_MARKS_CSS__;

    const WALLPAPER_DEFAULTS = {
      enabled: true,
      images: DEFAULT_IMAGES,
      intervalSeconds: 86400,
      opacity: 0.06,
      fit: 'stretch',
      blur: 8,
      vignette: 0.22,
    };

    /**
     * 豆杀绿: alias tokens mapped from workbench.colorCustomizations —
     * editor.background #c7edcc, tab.activeBackground #fff29d,
     * tab.border / tab.inactiveBackground #364e6f, statusBar.background #2170c0,
     * editorCursor.foreground #000.
     */
    const BEAN_GREEN_TOKENS = {
      '--dsw-alias-bg-base': '#c7edcc',
      '--dsw-alias-bg-layer-1': '#d9f2dd',
      '--dsw-alias-bg-layer-2': '#c1e7c7',
      '--dsw-alias-bg-overlay': '#fffdf3',
      '--dsw-alias-border-l1': '#364e6f33',
      '--dsw-alias-border-l2': '#364e6f66',
      '--dsw-alias-brand-primary': '#2170c0',
      '--dsw-alias-label-primary': '#000000',
      '--dsw-alias-label-secondary': '#37503c',
      '--dsw-alias-state-error-primary': '#b3261e',
      '--dsw-alias-state-idle-primary': '#7c8f7f',
      '--dsw-alias-state-success-primary': '#1f7a3c',
      '--dsw-alias-state-warn-primary': '#9a6a00',
      '--dsw-specific-sidebar-fill': '#eef5ec',
    };

    /** Seven elements; the first entry is the plain bean-green palette. */
    const ELEMENTS = [
      { id: 'genshin-launch', key: null, zh: '豆杀绿', en: 'Bean green', base: null, swatch: '#c7edcc' },
      { id: 'genshin-anemo', key: 'anemo', zh: '风', en: 'Anemo', base: '#74c2a8', swatch: '#74c2a8' },
      { id: 'genshin-geo', key: 'geo', zh: '岩', en: 'Geo', base: '#f0b23c', swatch: '#f0b23c' },
      { id: 'genshin-electro', key: 'electro', zh: '雷', en: 'Electro', base: '#b08fc8', swatch: '#b08fc8' },
      { id: 'genshin-dendro', key: 'dendro', zh: '草', en: 'Dendro', base: '#a5c83b', swatch: '#a5c83b' },
      { id: 'genshin-hydro', key: 'hydro', zh: '水', en: 'Hydro', base: '#4cc2f1', swatch: '#4cc2f1' },
      { id: 'genshin-pyro', key: 'pyro', zh: '火', en: 'Pyro', base: '#ef7938', swatch: '#ef7938' },
      { id: 'genshin-cryo', key: 'cryo', zh: '冰', en: 'Cryo', base: '#9fd6e3', swatch: '#9fd6e3' },
    ];

    // ---------------------------------------------------------------- color ---

    function parseHex(hex) {
      const value = String(hex).replace('#', '');
      const full = value.length === 3 ? value.split('').map((part) => part + part).join('') : value;
      return [0, 2, 4].map((offset) => parseInt(full.slice(offset, offset + 2), 16));
    }

    function toHex(channels) {
      return '#' + channels.map((channel) => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, '0')).join('');
    }

    /** Mix `hex` toward `target` by `amount` (0 = hex, 1 = target). */
    function mix(hex, target, amount) {
      const from = parseHex(hex);
      const to = parseHex(target);
      return toHex(from.map((channel, index) => channel + (to[index] - channel) * amount));
    }

    /** Tints derived from one element color, on the same alias token set. */
    function buildPalette(base) {
      return {
        '--dsw-alias-bg-base': mix(base, '#ffffff', 0.86),
        '--dsw-alias-bg-layer-1': mix(base, '#ffffff', 0.93),
        '--dsw-alias-bg-layer-2': mix(base, '#ffffff', 0.79),
        '--dsw-alias-bg-overlay': mix(base, '#ffffff', 0.97),
        '--dsw-alias-border-l1': base + '33',
        '--dsw-alias-border-l2': base + '66',
        '--dsw-alias-brand-primary': mix(base, '#000000', 0.28),
        '--dsw-alias-label-primary': '#000000',
        '--dsw-alias-label-secondary': mix(base, '#000000', 0.62),
        '--dsw-alias-state-error-primary': '#b3261e',
        '--dsw-alias-state-idle-primary': mix(base, '#000000', 0.35),
        '--dsw-alias-state-success-primary': '#1f7a3c',
        '--dsw-alias-state-warn-primary': '#9a6a00',
        '--dsw-specific-sidebar-fill': mix(base, '#ffffff', 0.95),
      };
    }

    function paletteOf(element) {
      return element.base ? buildPalette(element.base) : BEAN_GREEN_TOKENS;
    }

    // ---------------------------------------------------------------- store ---

    function createStore(initial) {
      let state = initial;
      const listeners = new Set();
      return {
        get: () => state,
        set(next) {
          state = next;
          listeners.forEach((listener) => listener());
        },
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
    }

    function useStore(store) {
      const [, force] = React.useState(0);
      React.useEffect(() => store.subscribe(() => force((value) => value + 1)), []);
      return store.get();
    }

    // ------------------------------------------------------------ preferences ---

    function loadPrefs() {
      try {
        const raw = window.localStorage.getItem(PREFS_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
      } catch (error) {
        return {};
      }
    }

    function savePrefs(prefs) {
      try {
        window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
      } catch (error) {
        // Blocked storage must not break the settings page.
      }
    }

    function readOverrides() {
      try {
        const raw = window[CONFIG_GLOBAL];
        return raw && typeof raw === 'object' ? raw : undefined;
      } catch (error) {
        return undefined;
      }
    }

    function isFiniteNumber(value) {
      return typeof value === 'number' && Number.isFinite(value);
    }

    function clamp(value, min, max) {
      return Math.min(max, Math.max(min, value));
    }

    /**
     * Row config first, then the user's stored choices. An explicit
     * `images: []` means "no wallpaper" and stays empty instead of falling back.
     */
    function resolveWallpaper(overrides, prefs) {
      const wallpaper = {
        enabled: WALLPAPER_DEFAULTS.enabled,
        images: WALLPAPER_DEFAULTS.images,
        intervalSeconds: WALLPAPER_DEFAULTS.intervalSeconds,
        opacity: WALLPAPER_DEFAULTS.opacity,
        fit: WALLPAPER_DEFAULTS.fit,
        blur: WALLPAPER_DEFAULTS.blur,
        vignette: WALLPAPER_DEFAULTS.vignette,
      };

      if (overrides && typeof overrides === 'object') {
        if (Array.isArray(overrides.images)) {
          wallpaper.images = overrides.images
            .filter((item) => typeof item === 'string' && item.trim() !== '')
            .map((item) => item.trim());
        }
        if (isFiniteNumber(overrides.intervalSeconds) && overrides.intervalSeconds >= 0) wallpaper.intervalSeconds = overrides.intervalSeconds;
        if (isFiniteNumber(overrides.opacity)) wallpaper.opacity = clamp(overrides.opacity, 0, 1);
        if (isFiniteNumber(overrides.blur) && overrides.blur >= 0) wallpaper.blur = clamp(overrides.blur, 0, 40);
        if (isFiniteNumber(overrides.vignette)) wallpaper.vignette = clamp(overrides.vignette, 0, 1);
        if (overrides.fit === 'stretch' || overrides.fit === 'cover') wallpaper.fit = overrides.fit;
        if (typeof overrides.enabled === 'boolean') wallpaper.enabled = overrides.enabled;
      }

      if (prefs && typeof prefs === 'object') {
        if (Array.isArray(prefs.images)) {
          const picked = prefs.images.filter((item) => typeof item === 'string' && item.trim() !== '').map((item) => item.trim());
          if (picked.length > 0) wallpaper.images = picked;
        }
        if (typeof prefs.enabled === 'boolean') wallpaper.enabled = prefs.enabled;
        if (isFiniteNumber(prefs.opacity)) wallpaper.opacity = clamp(prefs.opacity, 0, 1);
        if (isFiniteNumber(prefs.blur)) wallpaper.blur = clamp(prefs.blur, 0, 40);
        if (isFiniteNumber(prefs.vignette)) wallpaper.vignette = clamp(prefs.vignette, 0, 1);
        if (isFiniteNumber(prefs.intervalSeconds) && prefs.intervalSeconds >= 0) wallpaper.intervalSeconds = prefs.intervalSeconds;
      }

      return wallpaper;
    }

    /** Which image belongs to a moment in time: one slot per interval, wrapping. */
    function frameAt(wallpaper, now) {
      const count = wallpaper.images.length;
      if (count === 0) return 0;
      if (!(wallpaper.intervalSeconds > 0)) return 0;
      return Math.floor(now / (wallpaper.intervalSeconds * 1000)) % count;
    }

    // -------------------------------------------------------------- io state ---

    const prefsStore = createStore(loadPrefs());
    const themeStore = createStore({ activeId: DEFAULT_THEME_ID });
    /**
     * Until this moment a built-in palette means "DSH just re-adopted the
     * durable preference", not "the user picked light/dark": Loader config
     * changes and reconnects refresh the settings document, and the theme
     * service adopts the built-in value on every refresh.
     */
    let themeResetGuardUntil = 0;
    /** Window covering a settings refresh plus the describe round trip that follows it. */
    const THEME_RESET_GUARD_MS = 5000;
    const localeStore = createStore({ english: false });
    const introStore = createStore({ visible: false });
    /** Session ids that already got an intro in this page. */
    const greetedSessions = new Set();
    /** The page-load intro is decided once per page. */
    let pageIntroShown = false;
    const overrides = readOverrides();

    /**
     * The built-in settings schema only persists light/dark/system, so a
     * palette picked here is remembered separately and re-applied whenever DSH
     * re-adopts the durable preference. Without this the choice lives in the
     * theme service's memory only and the next Loader config change (model,
     * thinking level, an MCP setting…) silently drops it.
     */
    function rememberedTheme() {
      const prefs = prefsStore.get();
      const stored = prefs && prefs.activeTheme;
      return ELEMENTS.some((element) => element.id === stored) ? stored : null;
    }

    /** Persist one palette id as the remembered choice. */
    function rememberTheme(id) {
      if (!ELEMENTS.some((element) => element.id === id)) return;
      const prefs = prefsStore.get() || {};
      if (prefs.activeTheme === id) return;
      const next = { ...prefs, activeTheme: id };
      prefsStore.set(next);
      savePrefs(next);
    }

    /** Drop the remembered choice; the next palette change is the user's own. */
    function forgetTheme() {
      const prefs = prefsStore.get();
      if (!prefs || prefs.activeTheme === undefined) return;
      const next = { ...prefs };
      delete next.activeTheme;
      prefsStore.set(next);
      savePrefs(next);
    }

    /** Arm the window in which a built-in palette is read as an accidental reset. */
    function guardThemeReset() {
      themeResetGuardUntil = Date.now() + THEME_RESET_GUARD_MS;
    }

    /** Switch to one palette id; false when the id is no longer registered. */
    function applyPalette(ctx, id) {
      try {
        ctx.theme.setTheme(id);
        themeStore.set({ activeId: id });
        return true;
      } catch (error) {
        return false;
      }
    }

    /**
     * Put the remembered palette back after the theme service adopted a
     * built-in preference. Deferred one tick so the adoption finishes
     * publishing before the palette event this triggers.
     */
    function restoreRememberedTheme(ctx) {
      const id = rememberedTheme();
      if (!id) return;
      setTimeout(() => {
        // The user may have switched palettes in the meantime.
        if (rememberedTheme() !== id) return;
        // A palette that is no longer registered must not be forced.
        if (!applyPalette(ctx, id)) forgetTheme();
      }, 0);
    }

    /** The intro plays unless the config or the user's switch says otherwise. */
    function resolveStartup(prefs) {
      const base = overrides && typeof overrides.startupAnimation === 'boolean' ? overrides.startupAnimation : true;
      return prefs && typeof prefs.startupAnimation === 'boolean' ? prefs.startupAnimation : base;
    }

    /** How long the intro runs, in milliseconds. */
    function resolveIntroDuration(prefs) {
      const base = overrides && isFiniteNumber(overrides.introDurationMs) ? clamp(overrides.introDurationMs, 400, 10000) : 2600;
      return prefs && isFiniteNumber(prefs.introDurationMs) ? clamp(prefs.introDurationMs, 400, 10000) : base;
    }

    /** 火: the ember burn on a running session's mark. */
    function resolveFireMark(prefs) {
      const base = overrides && typeof overrides.fireAnimation === 'boolean' ? overrides.fireAnimation : true;
      return prefs && typeof prefs.fireAnimation === 'boolean' ? prefs.fireAnimation : base;
    }

    /** 冰: the frost on a pinned session's row. */
    function resolvePinFrost(prefs) {
      const base = overrides && typeof overrides.frostPin === 'boolean' ? overrides.frostPin : true;
      return prefs && typeof prefs.frostPin === 'boolean' ? prefs.frostPin : base;
    }

    // -------------------------------------------------------- session marks ---

    /** Injected once; holds the fire and frost CSS (src/session-marks.css). */
    const MARKS_STYLE_ID = 'genshin-theme-session-marks';
    /** Set on a row whose pin glyph was found; the frost CSS keys on it. */
    const PIN_ATTR = 'data-genshin-pin';

    /**
     * DSH paints the pin as `svg[data-icon="dsw-icon-pin-fill-regular"]` inside a
     * `span[role="img"][aria-label="已置顶"]`. The row itself carries no "pinned"
     * attribute, so this glyph is the hook. If a future release renames it, only
     * this constant needs updating and the frost simply stops matching — it never
     * mis-marks a row.
     */
    const PIN_SELECTOR = 'svg[data-icon="dsw-icon-pin-fill-regular"], [role="img"][aria-label="已置顶"]';

    /**
     * The five ice layers, appended to a pinned row. A row owns only two pseudo
     * elements, and the frost vocabulary needs film, rime, patches, crystals and
     * sheen as separate elements, so they are real nodes here. Coordinates are the
     * row-scale ones validated in preview/session-elements.html.
     */
    const ICE_LAYERS_HTML = [
      '<div class="gs-frost"></div>',
      '<div class="gs-blobs">',
      '<i class="gs-bl" style="--x:5%;--y:8%;--s:1.05;--r:14deg;--ar:1.6"></i>',
      '<i class="gs-bl" style="--x:19%;--y:-2%;--s:.9;--r:-9deg;--ar:1.8"></i>',
      '<i class="gs-bl" style="--x:-3%;--y:30%;--s:1;--r:74deg;--ar:2.2"></i>',
      '<i class="gs-bl" style="--x:2%;--y:66%;--s:.86;--r:96deg;--ar:2"></i>',
      '<i class="gs-bl" style="--x:15%;--y:100%;--s:1.1;--r:-16deg;--ar:1.6"></i>',
      '<i class="gs-bl" style="--x:54%;--y:102%;--s:.92;--r:8deg;--ar:1.7"></i>',
      '<i class="gs-bl" style="--x:89%;--y:98%;--s:1.05;--r:-30deg;--ar:1.4"></i>',
      '<i class="gs-bl" style="--x:102%;--y:62%;--s:.9;--r:82deg;--ar:2.1"></i>',
      '<i class="gs-bl gs-hz" style="--x:15%;--y:12%;--s:2.2"></i>',
      '<i class="gs-bl gs-hz" style="--x:85%;--y:16%;--s:2"></i>',
      '<i class="gs-bl gs-hz" style="--x:52%;--y:96%;--s:2.3"></i>',
      '</div>',
      '<div class="gs-xtals">',
      '<span class="gs-xtal" style="--x:1%;--y:9%;--ra:38deg;--tw1:-32deg;--tw2:30deg"><span class="gs-arm"></span><span class="gs-arm gs-s"></span></span>',
      '<span class="gs-xtal" style="--x:3%;--y:96%;--ra:-30deg;--tw1:-28deg;--tw2:34deg"><span class="gs-arm"></span><span class="gs-arm gs-s"></span></span>',
      '<span class="gs-xtal" style="--x:100%;--y:8%;--ra:143deg;--tw1:-30deg;--tw2:26deg"><span class="gs-arm"></span><span class="gs-arm gs-s"></span></span>',
      '<span class="gs-xtal" style="--x:97%;--y:94%;--ra:-138deg;--tw1:-26deg;--tw2:32deg"><span class="gs-arm"></span><span class="gs-arm gs-s"></span></span>',
      '<span class="gs-xtal" style="--x:46%;--y:1%;--ra:78deg;--tw1:-36deg;--tw2:24deg"><span class="gs-arm"></span><span class="gs-arm gs-s"></span></span>',
      '<span class="gs-xtal" style="--x:100%;--y:46%;--ra:172deg;--tw1:-24deg;--tw2:30deg"><span class="gs-arm"></span><span class="gs-arm gs-s"></span></span>',
      '<span class="gs-xtal" style="--x:64%;--y:100%;--ra:-102deg;--tw1:-30deg;--tw2:28deg"><span class="gs-arm"></span><span class="gs-arm gs-s"></span></span>',
      '<span class="gs-xtal" style="--x:1%;--y:52%;--ra:6deg;--tw1:-34deg;--tw2:26deg"><span class="gs-arm"></span><span class="gs-arm gs-s"></span></span>',
      '</div>',
      '<div class="gs-sheen"></div>',
    ].join('');

    /** Element ids the row watcher may remove when a row stops being pinned. */
    const ICE_LAYER_SELECTOR = '.gs-frost, .gs-blobs, .gs-xtals, .gs-sheen';

    function ensureMarksStyle() {
      if (document.getElementById(MARKS_STYLE_ID)) return;
      const style = document.createElement('style');
      style.id = MARKS_STYLE_ID;
      style.textContent = SESSION_MARKS_CSS;
      document.head.appendChild(style);
    }

    /** The two flags live on <html> so the CSS can be switched off wholesale. */
    function applyMarkFlags(prefs) {
      // `gs-marks` paints 火/岩/草 over DSH's own small marks and is always on
      // while the plugin runs; `gs-fire` only adds the burn animation on top, so
      // turning the animation off still leaves the element mapping intact.
      document.documentElement.classList.add('gs-marks');
      document.documentElement.classList.toggle('gs-fire', resolveFireMark(prefs));
      document.documentElement.classList.toggle('gs-pin', resolvePinFrost(prefs));
    }

    /** Mark pinned rows and lend them the ice layers; undo when a row unpins. */
    function refreshPins() {
      const rows = document.querySelectorAll('[data-row-key^="session:"]');
      for (const row of rows) {
        const pinned = Boolean(row.querySelector(PIN_SELECTOR));
        const marked = row.hasAttribute(PIN_ATTR);
        if (pinned && !marked) {
          row.setAttribute(PIN_ATTR, '');
          if (!row.querySelector('.gs-frost')) row.insertAdjacentHTML('beforeend', ICE_LAYERS_HTML);
        } else if (!pinned && marked) {
          row.removeAttribute(PIN_ATTR);
          row.querySelectorAll(ICE_LAYER_SELECTOR).forEach((node) => node.remove());
        }
      }
    }

    /**
     * Installs the marks: one stylesheet, two <html> flags, and a watcher that
     * keeps pinned rows in sync (rows mount and unmount as the sidebar scrolls,
     * so a one-shot pass would go stale).
     */
    function installSessionMarks() {
      // The marks are pure browser UI: a host without a DOM (the offline self-test
      // harness) must still be able to load and apply the plugin.
      if (typeof document === 'undefined' || !document.head) return () => {};
      ensureMarksStyle();
      applyMarkFlags(prefsStore.get());

      let queued = false;
      const schedule = () => {
        if (queued) return;
        queued = true;
        window.requestAnimationFrame(() => {
          queued = false;
          refreshPins();
        });
      };
      const unsubscribe = prefsStore.subscribe(() => applyMarkFlags(prefsStore.get()));
      const observer = new MutationObserver(schedule);
      observer.observe(document.body, { childList: true, subtree: true });
      schedule();

      return () => {
        unsubscribe();
        observer.disconnect();
        const style = document.getElementById(MARKS_STYLE_ID);
        if (style) style.remove();
        document.documentElement.classList.remove('gs-marks', 'gs-fire', 'gs-pin');
        document.querySelectorAll(`[${PIN_ATTR}]`).forEach((row) => {
          row.removeAttribute(PIN_ATTR);
          row.querySelectorAll(ICE_LAYER_SELECTOR).forEach((node) => node.remove());
        });
      };
    }

    /** Locale service snapshot shapes differ by version; treat only `en*` as English. */
    function detectEnglish(snapshot) {
      const id = snapshot && (snapshot.id || snapshot.locale || snapshot.language);
      return typeof id === 'string' && id.toLowerCase().startsWith('en');
    }

    function t(zh, en) {
      return localeStore.get().english ? en : zh;
    }

    /** Replaced by apply so the page can switch the active registered theme. */
    let switchTheme = () => {};

    // ------------------------------------------------------------------- ui ---

const S = {
  section: { display: 'flex', flexDirection: 'column', gap: '22px', padding: '2px 0 24px', color: 'var(--dsw-alias-label-primary)' },
  panelTitle: { margin: 0, fontSize: '14px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
  lead: { margin: 0, fontSize: '13px', lineHeight: '1.6', color: 'var(--dsw-alias-label-secondary)' },
      group: { display: 'flex', flexDirection: 'column', gap: '10px' },
      groupTitle: { fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' },
      chips: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(116px, 1fr))', gap: '8px' },
      gallery: { display: 'flex', flexWrap: 'wrap', gap: '8px', padding: '10px 0 4px' },
      addRow: { display: 'flex', alignItems: 'center', gap: '8px', padding: '2px 0 8px' },
      input: { flex: '1 1 auto', minWidth: 0, font: 'inherit', fontSize: '12px', padding: '6px 10px', borderRadius: '8px', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-overlay)', border: '1px solid var(--dsw-alias-border-l1)' },
      card: { display: 'flex', flexDirection: 'column', gap: '4px', background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '12px', padding: '6px 14px' },
      row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', minHeight: '38px' },
      rowLabel: { fontSize: '13px' },
      hint: { margin: 0, fontSize: '12px', lineHeight: '1.6', color: 'var(--dsw-alias-label-secondary)' },
      button: { font: 'inherit', fontSize: '12px', padding: '5px 10px', borderRadius: '8px', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', background: 'transparent', border: '1px solid var(--dsw-alias-border-l1)' },
    };

    function row(label, control) {
      return h('div', { style: S.row }, h('span', { style: S.rowLabel }, label), control);
    }

    function Switch({ checked, onChange }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked,
        onClick: () => onChange(!checked),
        style: {
          position: 'relative',
          flex: '0 0 auto',
          width: '38px',
          height: '22px',
          padding: 0,
          borderRadius: '11px',
          cursor: 'pointer',
          border: '1px solid var(--dsw-alias-border-l1)',
          background: checked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-bg-layer-2)',
          transition: 'background 120ms ease',
        },
      }, h('span', {
        style: {
          position: 'absolute',
          top: '2px',
          left: checked ? '18px' : '2px',
          width: '16px',
          height: '16px',
          borderRadius: '8px',
          background: checked ? '#ffffff' : 'var(--dsw-alias-label-secondary)',
          transition: 'left 120ms ease',
        },
      }));
    }

    function Slider({ label, value, min, max, step, suffix, onChange }) {
      return row(label, h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
        h('input', {
          type: 'range',
          min,
          max,
          step,
          value,
          onChange: (event) => onChange(Number(event.target.value)),
          style: { width: '132px', accentColor: 'var(--dsw-alias-brand-primary)' },
        }),
        h('span', {
          style: { minWidth: '44px', textAlign: 'right', fontSize: '12px', fontVariantNumeric: 'tabular-nums', color: 'var(--dsw-alias-label-secondary)' },
        }, `${value}${suffix}`),
      ));
    }

    function Select({ label, value, options, onChange }) {
      return row(label, h('select', {
        value,
        onChange: (event) => onChange(event.target.value),
        style: {
          font: 'inherit',
          fontSize: '13px',
          padding: '5px 8px',
          borderRadius: '8px',
          color: 'var(--dsw-alias-label-primary)',
          background: 'var(--dsw-alias-bg-overlay)',
          border: '1px solid var(--dsw-alias-border-l1)',
        },
      }, options.map((option) => h('option', { key: option.value, value: option.value }, option.label))));
    }

    function PaletteChip({ element, active }) {
      return h('button', {
        type: 'button',
        onClick: () => switchTheme(element.id),
        title: t(element.zh, element.en),
        'aria-pressed': active,
        'data-role': 'palette-chip',
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '9px 10px',
          fontSize: '13px',
          font: 'inherit',
          cursor: 'pointer',
          color: 'var(--dsw-alias-label-primary)',
          borderRadius: '10px',
          background: active ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
          border: `1px solid ${active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)'}`,
        },
      },
      h('span', {
        style: {
          flex: '0 0 auto',
          width: '16px',
          height: '16px',
          borderRadius: '50%',
          background: element.swatch,
          border: '1px solid rgba(0, 0, 0, 0.14)',
        },
      }),
      h('span', null, t(element.zh, element.en)));
    }

    /** One wallpaper choice: a preview tile, with an optional remove badge. */
    function Thumbnail({ title, image, active, onPick, onRemove }) {
      return h('div', { style: { position: 'relative', flex: '0 0 auto' } },
        h('button', {
          type: 'button',
          title,
          onClick: onPick,
          'aria-pressed': active,
          'data-role': 'wallpaper-thumb',
          style: {
            width: '78px',
            height: '50px',
            padding: 0,
            overflow: 'hidden',
            cursor: 'pointer',
            borderRadius: '8px',
            font: 'inherit',
            fontSize: '11px',
            lineHeight: '1.2',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--dsw-alias-label-secondary)',
            border: `2px solid ${active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)'}`,
            background: image ? `#000 url("${image}") center / cover no-repeat` : 'var(--dsw-alias-bg-layer-2)',
          },
        }, image ? null : title),
        onRemove ? h('button', {
          type: 'button',
          title: t('移除', 'Remove'),
          onClick: onRemove,
          style: {
            position: 'absolute',
            top: '-6px',
            right: '-6px',
            width: '18px',
            height: '18px',
            padding: 0,
            borderRadius: '9px',
            cursor: 'pointer',
            fontSize: '11px',
            lineHeight: '16px',
            color: 'var(--dsw-alias-label-primary)',
            background: 'var(--dsw-alias-bg-overlay)',
            border: '1px solid var(--dsw-alias-border-l1)',
          },
        }, '×') : null,
      );
    }

    /** Settings page: palette picker + wallpaper controls. */
    function SettingsSection() {
      const prefs = useStore(prefsStore);
      const theme = useStore(themeStore);
      const wallpaper = resolveWallpaper(overrides, prefs);
      const configWallpaper = resolveWallpaper(overrides, {});
      const [draft, setDraft] = React.useState('');

      const update = (patch) => {
        const next = { ...prefsStore.get(), ...patch };
        Object.keys(next).forEach((key) => {
          if (next[key] === null || next[key] === undefined) delete next[key];
        });
        prefsStore.set(next);
        savePrefs(next);
      };

      // Choices: rotate the config list, pin one image, or add a custom URL.
      const customImages = (Array.isArray(prefs.customImages) ? prefs.customImages : [])
        .filter((item) => typeof item === 'string' && item.trim() !== '');
      const gallery = [];
      configWallpaper.images.forEach((image) => {
        if (!gallery.includes(image)) gallery.push(image);
      });
      customImages.forEach((image) => {
        if (!gallery.includes(image)) gallery.push(image);
      });
      // A pinned image that came from outside the config list still gets a tile.
      (Array.isArray(prefs.images) ? prefs.images : []).forEach((image) => {
        if (typeof image === 'string' && image.trim() !== '' && !gallery.includes(image)) gallery.push(image);
      });
      const pinned = Array.isArray(prefs.images) && prefs.images.length === 1 ? prefs.images[0] : null;
      const addCustom = () => {
        const url = draft.trim();
        if (!/^(https?:|data:)/i.test(url)) return;
        update({ customImages: [...new Set([...customImages, url])], images: [url] });
        setDraft('');
      };

      const rotationValue = isFiniteNumber(prefs.intervalSeconds) ? String(prefs.intervalSeconds) : 'config';
      const rotationOptions = [
        { value: 'config', label: `${t('跟随配置', 'From config')} (${wallpaper.intervalSeconds}s)` },
        { value: '0', label: t('不轮换', 'Static') },
        { value: '3600', label: t('每小时', 'Hourly') },
        { value: '86400', label: t('每天', 'Daily') },
        { value: '604800', label: t('每周', 'Weekly') },
      ];
      if (!rotationOptions.some((option) => option.value === rotationValue)) {
        rotationOptions.splice(1, 0, { value: rotationValue, label: `${rotationValue}s` });
      }

      const introDuration = resolveIntroDuration(prefs);
      const durationValue = isFiniteNumber(prefs.introDurationMs) ? String(prefs.introDurationMs) : 'config';
      const durationOptions = [
        { value: 'config', label: `${t('跟随配置', 'From config')} (${introDuration / 1000}s)` },
        { value: '1800', label: '1.8s' },
        { value: '2600', label: '2.6s' },
        { value: '3400', label: '3.4s' },
        { value: '4200', label: '4.2s' },
      ];
      if (!durationOptions.some((option) => option.value === durationValue)) {
        durationOptions.splice(1, 0, { value: durationValue, label: `${Number(durationValue) / 1000}s` });
      }

      return h('div', { style: S.section },
        h('h4', { style: S.panelTitle }, t('原神启动', 'Genshin launch')),
        h('p', { style: S.lead }, t(
          '配色与壁纸。主题同样会出现在「设置 > 外观」里；壁纸图片列表在插件 config 的 images 里配置，这里调的是透明度、模糊、暗角与轮换。',
          'Palette and wallpaper. Themes also appear under Settings > Appearance. The image list lives in this plugin\'s config (images); this page tunes opacity, blur, vignette and rotation.',
        )),

        h('section', { style: S.group },
          h('div', { style: S.groupTitle }, t('配色', 'Palette')),
          h('div', { style: S.chips }, ELEMENTS.map((element) => h(PaletteChip, {
            key: element.id,
            element,
            active: theme.activeId === element.id,
          }))),
        ),

        h('section', { style: S.group },
          h('div', { style: S.groupTitle }, t('壁纸', 'Wallpaper')),
          h('div', { style: S.card },
            row(t('显示壁纸', 'Show wallpaper'), h(Switch, {
              checked: wallpaper.enabled,
              onChange: (value) => update({ enabled: value }),
            })),
            h('div', { style: S.gallery },
              h(Thumbnail, {
                key: 'rotate-all',
                title: t('轮换全部', 'Rotate all'),
                active: pinned === null,
                onPick: () => update({ images: null }),
              }),
              gallery.map((image) => h(Thumbnail, {
                key: image,
                title: t('只用这张', 'Only this one'),
                image,
                active: pinned === image,
                onPick: () => update({ images: [image] }),
                onRemove: configWallpaper.images.includes(image) ? undefined : () => {
                  update({
                    customImages: customImages.filter((item) => item !== image),
                    images: pinned === image ? null : prefs.images,
                  });
                },
              })),
            ),
            h('div', { style: S.addRow },
              h('input', {
                type: 'text',
                value: draft,
                placeholder: t('自定义图片 URL（http(s) 或 data:）', 'Custom image URL (http(s) or data:)'),
                onChange: (event) => setDraft(event.target.value),
                style: S.input,
              }),
              h('button', { type: 'button', style: S.button, onClick: addCustom }, t('添加', 'Add')),
            ),
            h(Slider, {
              label: t('透明度', 'Opacity'),
              value: Math.round(wallpaper.opacity * 100),
              min: 0, max: 30, step: 1, suffix: '%',
              onChange: (value) => update({ opacity: value / 100 }),
            }),
            h(Slider, {
              label: t('模糊', 'Blur'),
              value: Math.round(wallpaper.blur),
              min: 0, max: 40, step: 1, suffix: 'px',
              onChange: (value) => update({ blur: value }),
            }),
            h(Slider, {
              label: t('暗角', 'Vignette'),
              value: Math.round(wallpaper.vignette * 100),
              min: 0, max: 60, step: 2, suffix: '%',
              onChange: (value) => update({ vignette: value / 100 }),
            }),
            h(Select, {
              label: t('轮换', 'Rotation'),
              value: rotationValue,
              options: rotationOptions,
              onChange: (value) => update({ intervalSeconds: value === 'config' ? null : Number(value) }),
            }),
            row(h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t(
              `${wallpaper.images.length} 张图片`,
              `${wallpaper.images.length} image(s)`,
            )), h('button', {
              type: 'button',
              style: S.button,
              onClick: () => {
                prefsStore.set({});
                savePrefs({});
              },
            }, t('恢复默认', 'Reset'))),
          ),
        ),

        h('section', { style: S.group },
          h('div', { style: S.groupTitle }, t('启动动效', 'Startup animation')),
          h('div', { style: S.card },
            row(t('启动过场：七元素进度条', 'Startup intro: element progress bar'), h(Switch, {
              checked: resolveStartup(prefs),
              onChange: (value) => update({ startupAnimation: value }),
            })),
            h(Select, {
              label: t('时长', 'Duration'),
              value: durationValue,
              options: durationOptions,
              onChange: (value) => update({ introDurationMs: value === 'config' ? null : Number(value) }),
            }),
          ),
        ),

        h('section', { style: S.group },
          h('div', { style: S.groupTitle }, t('会话行标识', 'Session row marks')),
          h('div', { style: S.card },
            row(t('运行中：灰底燃烧', 'Running: ember burn'), h(Switch, {
              checked: resolveFireMark(prefs),
              onChange: (value) => update({ fireAnimation: value }),
            })),
            row(t('置顶：整行结霜', 'Pinned: row frost'), h(Switch, {
              checked: resolvePinFrost(prefs),
              onChange: (value) => update({ frostPin: value }),
            })),
          ),
        ),

        h('p', { style: S.hint }, t(
          '「跟随配置」使用插件 config 里的值；改 config 需要重载页面。过场在每次打开/重载页面、以及每个新会话时各播一次。主题也可在「设置 > 外观」切换。',
          '"From config" uses the plugin config; a config change needs a page reload. The intro plays once per page load and once per new session. Themes are also listed under Settings > Appearance.',
        )),
      );
    }

    /**
     * Rendered inside the plugin's own Settings tab (Plugins → 原神启动 · 通知 →
     * 设置). The slot is a list shared by every bundle, so only answer for the
     * bundle subject this package owns.
     */
    function BundleThemeSettings(props) {
      const subject = props && props.subject;
      if (!subject || subject.kind !== 'bundle' || !subject.pkg || subject.pkg.name !== 'genshin-notifier') return null;
      return h(SettingsSection);
    }

    // ------------------------------------------------------------- startup intro ---

    const INTRO_CSS = [
      '@keyframes genshin-intro-fade{0%{opacity:0}7%{opacity:1}92%{opacity:1}100%{opacity:0}}',
      '@keyframes genshin-intro-push{from{transform:rotate(-1.2deg) scale(.98)}to{transform:rotate(0deg) scale(1.035)}}',
      '@keyframes genshin-intro-lit{0%{opacity:.46;filter:grayscale(1) brightness(.88);transform:scale(1)}55%{opacity:1;filter:none;transform:scale(1.15)}100%{opacity:1;filter:none;transform:scale(1)}}',
      '@keyframes genshin-intro-mote{0%{opacity:0;transform:translateY(18px) scale(.5)}45%{opacity:.5}100%{opacity:0;transform:translateY(-36px) scale(1)}}',
      '.genshin-intro-mark{opacity:.46;filter:grayscale(1) brightness(.88);animation:genshin-intro-lit 220ms ease-out both}',
      '@media (prefers-reduced-motion:reduce){.genshin-intro-mark{animation:none;opacity:1;filter:none}}',
    ].join('');

    /**
     * The game's loading screen orders its element marks 火 水 风 雷 草 冰 岩; the
     * intro reuses that row so it reads as the same widget.
     */
    const INTRO_ORDER = ['pyro', 'hydro', 'anemo', 'electro', 'dendro', 'cryo', 'geo'];

    const INTRO_ITEMS = INTRO_ORDER
      .map((key) => ELEMENTS.find((element) => element.key === key))
      .filter(Boolean)
      .map((element) => ({ key: element.key, icon: ICONS[element.key], color: element.base }));

    /** Deterministic drifting motes: fixed positions, so renders never flicker. */
    const INTRO_MOTES = Array.from({ length: 18 }, (_, index) => ({
      left: `${6 + ((index * 41) % 88)}%`,
      top: `${14 + ((index * 57) % 72)}%`,
      size: 2 + (index % 4),
    }));

    /**
     * Frostmoon Scions emblem (official artwork, alpha recoloured to the theme
     * ink) used as a faint watermark under everything else. It is the only
     * background motif in the intro — no rings, no sweep, no bar.
     */
    const INTRO_EMBLEM = __EMBLEM_DATA_URL__;
    const INTRO_EMBLEM_SIZE = 660;
    const INTRO_EMBLEM_OPACITY = 0.03;
    const INTRO_EMBLEM_BLUR = '2.5px';

    /**
     * Startup intro: no text at all. The app's own surface (no dark takeover),
     * halo rings and drifting motes for depth, a slow push-in, then the seven
     * element marks rising in one by one while light sweeps across and the bar
     * expands from the center out.
     */
    function IntroOverlay() {
      const intro = useStore(introStore);
      const prefs = useStore(prefsStore);
      const duration = resolveIntroDuration(prefs);

      React.useEffect(() => {
        if (!intro.visible) return undefined;
        const handle = setTimeout(() => introStore.set({ visible: false }), duration);
        return () => clearTimeout(handle);
      }, [intro.visible, duration]);

      if (!intro.visible) return null;
      const dismiss = () => introStore.set({ visible: false });

      const at = (fraction) => Math.max(1, Math.round(duration * fraction));
      const markSize = 72;
      const rowWidth = INTRO_ITEMS.length * markSize + (INTRO_ITEMS.length - 1) * 28;
      const hue = 'var(--dsw-alias-brand-primary)';
      /** The bar fill and the lighting share one window, so they stay in step. */
      const litStart = 0.28;
      const litSpan = 0.52;
      const pitch = markSize + 28;
      /** Each mark lights when the fill head reaches its center. */
      const litAt = (index) => at(litStart + ((index * pitch + markSize / 2) / rowWidth) * litSpan);

      return h('div', {
        onClick: dismiss,
        'data-dsh-genshin-theme-intro': '',
        style: {
          position: 'fixed',
          inset: '0',
          overflow: 'hidden',
          pointerEvents: 'auto',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'radial-gradient(ellipse at 50% 46%, var(--dsw-alias-bg-layer-1) 0%, var(--dsw-alias-bg-base) 70%)',
          cursor: 'pointer',
          animation: `genshin-intro-fade ${duration}ms ease-out both`,
        },
      },
      h('style', null, INTRO_CSS),

      INTRO_MOTES.map((mote, index) => h('span', {
        key: `mote-${index}`,
        style: {
          position: 'absolute',
          left: mote.left,
          top: mote.top,
          width: `${mote.size}px`,
          height: `${mote.size}px`,
          borderRadius: '50%',
          background: hue,
          opacity: 0,
          pointerEvents: 'none',
          animation: `genshin-intro-mote ${at(0.55)}ms ease-out ${at(0.12) + index * at(0.05)}ms both`,
        },
      })),

      h('div', {
        style: {
          position: 'absolute',
          top: '50%',
          left: '50%',
          width: `${INTRO_EMBLEM_SIZE}px`,
          height: `${INTRO_EMBLEM_SIZE}px`,
          transform: 'translate(-50%, -50%)',
          backgroundImage: `url("${INTRO_EMBLEM}")`,
          backgroundSize: 'contain',
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
          opacity: INTRO_EMBLEM_OPACITY,
          filter: `blur(${INTRO_EMBLEM_BLUR})`,
          pointerEvents: 'none',
        },
      }),

      h('div', {
        style: {
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          animation: `genshin-intro-push ${duration}ms ease-out both`,
        },
      },
        h('div', {
          style: {
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: `${rowWidth}px`,
            overflow: 'hidden',
          },
        },
        INTRO_ITEMS.map((item, index) => h('img', {
          key: item.key,
          src: item.icon,
          alt: '',
          draggable: false,
          className: 'genshin-intro-mark',
          style: {
            display: 'block',
            width: `${markSize}px`,
            height: `${markSize}px`,
            animationDelay: `${litAt(index)}ms`,
          },
        })))));
    }

    /**
     * The intro starts when the plugin applies (page load), not from a slot, so
     * the blank-session hero keeps the host's own brand mark.
     */
    function startIntro(ctx) {
      if (pageIntroShown) return;
      pageIntroShown = true;
      if (!resolveStartup(prefsStore.get())) return;
      introStore.set({ visible: true });
    }

    /**
     * A blank session is a new session: greet each id once per page. A non-blank
     * session is only marked so returning to it never triggers the intro.
     */
    function maybeIntroForSession(id, blank) {
      if (!resolveStartup(prefsStore.get())) return;
      if (greetedSessions.has(id)) return;
      greetedSessions.add(id);
      if (!blank) return;
      if (introStore.get().visible) return;
      introStore.set({ visible: true });
    }

    /** Dock entry that watches the current session and greets new ones. */
    function IntroTrigger({ session, sessionId }) {
      const id = session && session.sessionId ? session.sessionId : sessionId;
      const blank = Boolean(session && session.blank);
      React.useEffect(() => {
        if (typeof id === 'string' && id !== '') maybeIntroForSession(id, blank);
      }, [id, blank]);
      return null;
    }

    /** Frame-wide wallpaper: image layer plus optional vignette, blurred as a whole. */
    function Wallpaper() {
      const prefs = useStore(prefsStore);
      const wallpaper = resolveWallpaper(overrides, prefs);
      const count = wallpaper.images.length;
      const period = wallpaper.intervalSeconds * 1000;
      // Derive the frame from the clock at render time; this only forces a re-render.
      const [, setTick] = React.useState(0);

      React.useEffect(() => {
        if (!(period > 0) || count < 2) return undefined;
        let handle;
        let disposed = false;
        const scheduleNext = () => {
          // Wake just after the next boundary instead of ticking the whole period.
          handle = setTimeout(() => {
            if (disposed) return;
            setTick((value) => value + 1);
            scheduleNext();
          }, period - (Date.now() % period) + 25);
        };
        scheduleNext();
        return () => {
          disposed = true;
          clearTimeout(handle);
        };
      }, [period, count]);

      if (!wallpaper.enabled || count === 0) return null;

      const frame = frameAt(wallpaper, Date.now());

      const layers = [];
      if (wallpaper.vignette > 0) {
        layers.push(`radial-gradient(ellipse at center, rgba(0,0,0,0) 42%, rgba(0,0,0,${wallpaper.vignette}) 100%)`);
      }
      layers.push(`url("${wallpaper.images[frame % count]}")`);

      const size = wallpaper.fit === 'cover' ? 'cover' : '100% 100%';
      const pad = wallpaper.blur > 0 ? wallpaper.blur * 2 + 12 : 0;

      return h('div', {
        'aria-hidden': true,
        'data-dsh-genshin-theme-wallpaper': '',
        style: {
          position: 'fixed',
          inset: pad ? `-${pad}px` : '0',
          pointerEvents: 'none',
          backgroundImage: layers.join(', '),
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
          backgroundSize: layers.map(() => size).join(', '),
          opacity: wallpaper.opacity,
          filter: wallpaper.blur > 0 ? `blur(${wallpaper.blur}px)` : undefined,
        },
      });
    }

    // ---------------------------------------------------------------- plugin ---

    /**
     * The palette is the plugin's default: when Appearance is still on `system`
     * (nobody picked a theme yet) the eye-bean palette takes over, so the
     * settings page shows a selected chip and the app actually wears it. An
     * explicit choice of another theme is respected.
     */
    function ensureDefaultPalette(ctx) {
      try {
        const snapshot = ctx.theme.getTheme();
        const activeId = snapshot && snapshot.active && snapshot.active.id;
        if (ELEMENTS.some((element) => element.id === activeId)) return;
        const preference = snapshot && snapshot.preference;
        if (preference === undefined || preference === 'system') {
          ctx.theme.setTheme(DEFAULT_THEME_ID);
          themeStore.set({ activeId: DEFAULT_THEME_ID });
        }
      } catch (error) {
        // A missing theme service must not break the wallpaper or the intro.
      }
    }

    return {
      inject: ['slots', 'theme', 'locale'],
      apply(ctx) {
        switchTheme = (id) => {
          // An unknown id keeps the current palette.
          if (!applyPalette(ctx, id)) return;
          rememberTheme(id);
        };

        try {
          const snapshot = ctx.locale.getLocale();
          localeStore.set({ english: detectEnglish(snapshot) });
          ctx.on('locale/change', (next) => localeStore.set({ english: detectEnglish(next) }));
        } catch (error) {
          localeStore.set({ english: false });
        }

        ctx.effect(() => {
          const disposers = ELEMENTS.map((element) => {
            try {
              return ctx.theme.register({ id: element.id, colorScheme: 'light', tokens: paletteOf(element) });
            } catch (error) {
              // An already-taken id must not stop the rest from registering.
              return undefined;
            }
          });
          return () => {
            disposers.forEach((dispose) => {
              try {
                if (typeof dispose === 'function') dispose();
              } catch (error) {
                // Disposal of an already-removed theme is harmless.
              }
            });
          };
        });

        try {
          const active = ctx.theme.getTheme().active;
          if (active && typeof active.id === 'string') themeStore.set({ activeId: active.id });
        } catch (error) {
          // Keep the default highlight.
        }
        ctx.on('theme/change', (snapshot) => {
          const id = snapshot && snapshot.active && snapshot.active.id;
          if (typeof id !== 'string') return;
          themeStore.set({ activeId: id });
          if (ELEMENTS.some((element) => element.id === id)) return;
          // The settings schema only persists light/dark/system, so DSH adopts
          // a built-in preference whenever the settings document refreshes —
          // any Loader config change, and every reconnect. Inside that window
          // the fallback is accidental and the remembered palette goes back;
          // outside it the user picked a built-in scheme in Appearance, and
          // forcing a palette over that would be wrong.
          if (!rememberedTheme()) return;
          if (Date.now() < themeResetGuardUntil) restoreRememberedTheme(ctx);
          else forgetTheme();
        });

        // Arm the guard around every settings refresh that can adopt a
        // built-in preference, and restore the pick once the palettes exist.
        ctx.on('connection/reset', () => guardThemeReset());
        ctx.inject(['remote'], (scope) => {
          scope.effect(
            () => scope.remote.$on('settings/document-updated', () => guardThemeReset()),
            'genshin-theme: theme reset guard',
          );
        });
        guardThemeReset();
        const restored = rememberedTheme();
        if (restored && !applyPalette(ctx, restored)) forgetTheme();

        ensureDefaultPalette(ctx);

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'genshin-theme.wallpaper',
          order: -100,
        }, Wallpaper));

        ctx.slots.inject('plugins.bundle.settings', () => ctx.slots.register({
          name: 'plugins.bundle.settings',
          id: 'genshin-notifier.theme',
          order: 10,
        }, BundleThemeSettings));

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'genshin-theme.intro',
          order: -50,
        }, IntroOverlay));

        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'genshin-theme.intro-trigger',
          order: -50,
        }, IntroTrigger));

        // Session-row marks live on <html> + a stylesheet, so they need no slot.
        ctx.effect(() => installSessionMarks());

        startIntro(ctx);
      },
    };
