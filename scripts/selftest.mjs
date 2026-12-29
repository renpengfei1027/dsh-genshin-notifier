/**
 * Offline smoke test for both halves, so a runtime error or a config regression
 * fails here instead of in the page.
 *
 * Run from the package root:  node scripts/selftest.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '..', 'lib', 'client.js'), 'utf8');

const PACKAGE = 'dsh-genshin-notifier';
const CONFIG_GLOBAL = '__DSH_GENSHIN_NOTIFIER_CONFIG__';
const PREFS_KEY = 'dsh.genshin-notifier.prefs';
const THEME_IDS = [
  'genshin-launch',
  'genshin-anemo',
  'genshin-geo',
  'genshin-electro',
  'genshin-dendro',
  'genshin-hydro',
  'genshin-pyro',
  'genshin-cryo',
];
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const SECOND_MS = 1000;
const BUNDLE_SUBJECT = { kind: 'bundle', pkg: { name: 'dsh-genshin-notifier' } };

// Effects run during render in this fake, so real timers would leak: stub them
// into a queue the theme-persistence cases flush explicitly.
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const pendingTimers = [];
globalThis.setTimeout = (callback) => pendingTimers.push(callback);
globalThis.clearTimeout = () => {};

/** Run every stubbed timer, as the page would after its macrotasks. */
function flushTimers() {
  while (pendingTimers.length > 0) pendingTimers.shift()();
}

function fakeReact() {
  return {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children };
    },
    useState(init) {
      return [typeof init === 'function' ? init() : init, () => {}];
    },
    useEffect(callback) {
      callback();
      return undefined;
    },
  };
}

function collect(node, predicate, found = []) {
  if (Array.isArray(node)) {
    node.forEach((child) => collect(child, predicate, found));
    return found;
  }
  if (!node || typeof node !== 'object') return found;
  // Render component elements so their markup is inspected, like React would.
  if (typeof node.type === 'function') {
    collect(node.type(node.props), predicate, found);
    return found;
  }
  if (predicate(node)) found.push(node);
  collect(node.children, predicate, found);
  return found;
}

function texts(node, out = []) {
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((child) => texts(child, out));
    return out;
  }
  if (node && typeof node === 'object') {
    // Render component elements so their labels are collected too.
    if (typeof node.type === 'function') return texts(node.type(node.props), out);
    // A <style> body is CSS, never visible copy.
    if (node.type === 'style') return out;
    texts(node.children, out);
  }
  return out;
}

/** Evaluate the browser artifact the way the module loader would, then apply it. */
function loadClient({ config, prefs, themePreference, activeTheme } = {}) {
  const store = new Map();
  const win = {
    __ModuleLoader__: {
      load(entry) {
        win.__entry = entry;
      },
    },
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
    },
  };
  if (prefs !== undefined) store.set(PREFS_KEY, JSON.stringify(prefs));
  if (config !== undefined) win[CONFIG_GLOBAL] = config;

  const entry = new Function('window', `${source}\n;return window.__entry;`)(win);
  assert.equal(entry.id, PACKAGE, 'loader entry id is the package name');

  const react = fakeReact();
  const moduleExport = entry.factory((name) => {
    assert.equal(name, 'react', 'the factory only requires react');
    return react;
  });
  assert.deepEqual(
    moduleExport.inject,
    [
      'connection',
      'remote',
      'slots',
      'std:timer',
      'locale',
      'configForms',
      'sessions',
      'uiSession',
      'uiSession:sessionStatus',
      'uiWorkspace',
      'theme',
    ],
    'the merged client declares the union of both halves services',
  );
  assert.ok(moduleExport.__genshin, 'the theme half is exposed for offline tests');
  assert.ok(moduleExport.__notifier, 'the notification half is exposed for offline tests');
  assert.deepEqual(moduleExport.__genshin.inject, ['slots', 'theme', 'locale'], 'the theme half declares its services');

  const state = {
    themes: [],
    slots: {},
    setThemeCalls: 0,
    selectedTheme: undefined,
    /** Theme service state, as Appearance stored it. */
    preference: themePreference,
    activeId: activeTheme,
    listeners: {},
    events: [],
  };
  const ctx = {
    effect(callback) {
      return callback();
    },
    on(event, listener) {
      state.events.push(event);
      (state.listeners[event] || (state.listeners[event] = [])).push(listener);
      return () => {};
    },
    theme: {
      register(definition) {
        state.themes.push(definition);
        return () => {};
      },
      setTheme(id) {
        state.setThemeCalls += 1;
        state.selectedTheme = id;
        state.preference = id;
        state.activeId = id;
        (state.listeners['theme/change'] || []).forEach((listener) => listener({ preference: id, active: { id } }));
      },
      getTheme() {
        return { preference: state.preference, active: { id: state.activeId || 'light' } };
      },
    },
    locale: {
      getLocale() {
        return { id: 'zh-CN' };
      },
    },
    slots: {
      inject(key, callback) {
        const registration = callback();
        const list = state.slots[key] || (state.slots[key] = []);
        if (Array.isArray(registration)) list.push(...registration);
        else list.push(registration);
        return () => {};
      },
      register(options, component) {
        return { options, component };
      },
    },
    /** Optional-service injection, as cordis gives it: the callback sees the scope. */
    inject(deps, callback) {
      state.injected = deps;
      callback({
        effect: (effect) => effect(),
        remote: {
          $on(event, listener) {
            (state.listeners[event] || (state.listeners[event] = [])).push(listener);
            return () => {};
          },
        },
      });
      return () => {};
    },
  };

  moduleExport.__genshin.apply(ctx);
  state.moduleExport = moduleExport;
  state.applyAgain = () => moduleExport.__genshin.apply(ctx);
  /** Preferences as they were persisted to localStorage. */
  state.storedPrefs = () => JSON.parse(store.get(PREFS_KEY) || '{}');
  /** Deliver one forwarded remote event the Host would emit. */
  state.emit = (event) => (state.listeners[event] || []).forEach((listener) => listener({ ns: 'agent-default-model', revision: 1 }));
  /** Deliver one theme snapshot the way the theme service publishes it. */
  state.adopt = (id) => {
    state.preference = id;
    state.activeId = id;
    (state.listeners['theme/change'] || []).forEach((listener) => listener({ preference: id, active: { id } }));
  };
  return state;
}

// ------------------------------------------------------------- merge wiring ---
{
  const state = loadClient();
  const { moduleExport } = state;
  const seen = {};
  const fakeCtx = { tag: 'ctx' };
  const synced = { sound: false };
  const originalGenshinApply = moduleExport.__genshin.apply;
  const originalNotifierApply = moduleExport.__notifier.apply;
  moduleExport.__genshin.apply = (ctx) => { seen.genshin = ctx; };
  moduleExport.__notifier.apply = (ctx, config) => { seen.notifier = ctx; seen.synced = config; };
  moduleExport.apply(fakeCtx, synced);
  moduleExport.__genshin.apply = originalGenshinApply;
  moduleExport.__notifier.apply = originalNotifierApply;
  assert.equal(seen.genshin, fakeCtx, 'the merged apply calls the theme half');
  assert.equal(seen.notifier, fakeCtx, 'the merged apply calls the notification half');
  assert.equal(seen.synced, synced, 'the merged apply passes syncedConfig to the notification half');
}

function slotOf(state, key, id) {
  const list = state.slots[key] || [];
  assert.ok(list.length > 0, `${key} has registrations`);
  if (!id) return list[0];
  const found = list.find((entry) => entry.options.id === id);
  assert.ok(found, `${key} carries ${id}`);
  return found;
}

/** Render a component with a pinned clock. */
function renderAt(component, now, props = {}) {
  const realNow = Date.now;
  Date.now = () => now;
  try {
    return component(props);
  } finally {
    Date.now = realNow;
  }
}

// ---------------------------------------------------------------- palettes ---
const defaults = loadClient();

assert.equal(defaults.themes.length, THEME_IDS.length, 'every palette is registered');
assert.deepEqual(defaults.themes.map((theme) => theme.id), THEME_IDS, 'palette ids are stable');
defaults.themes.forEach((theme) => {
  assert.equal(theme.colorScheme, 'light', `${theme.id} is a light theme`);
  assert.equal(Object.keys(theme.tokens).length, 14, `${theme.id} provides the whole alias set`);
});

const beanGreen = defaults.themes[0];
assert.equal(beanGreen.tokens['--dsw-alias-bg-base'], '#c7edcc', 'bean-green canvas matches editor.background');
assert.equal(beanGreen.tokens['--dsw-alias-brand-primary'], '#2170c0', 'bean-green accent matches statusBar.background');

const geo = defaults.themes[2];
assert.equal(geo.tokens['--dsw-alias-label-primary'], '#000000', 'element palettes keep black text');
assert.match(geo.tokens['--dsw-alias-border-l1'], /^#f0b23c33$/, 'element borders tint the element color');
assert.notEqual(geo.tokens['--dsw-alias-bg-base'], '#c7edcc', 'element canvases differ from bean green');

assert.equal(defaults.setThemeCalls, 1, 'a system preference adopts the default palette');
assert.equal(defaults.selectedTheme, 'genshin-launch');
defaults.applyAgain();
assert.equal(defaults.setThemeCalls, 1, 'a second activation leaves the choice alone');

const explicitTheme = loadClient({ themePreference: 'dark', activeTheme: 'dark' });
assert.equal(explicitTheme.setThemeCalls, 0, 'an explicitly chosen theme is respected');
const ownTheme = loadClient({ themePreference: 'genshin-geo', activeTheme: 'genshin-geo' });
assert.equal(ownTheme.setThemeCalls, 0, 'one of our own palettes is not re-applied');

// -------------------------------------------------------- palette memory ---
// The built-in settings schema only persists light/dark/system, so the palette
// pick is remembered here and re-applied after DSH adopts the durable value.
const remembered = loadClient({ prefs: { activeTheme: 'genshin-geo' }, themePreference: 'light', activeTheme: 'light' });
assert.equal(remembered.selectedTheme, 'genshin-geo', 'a remembered palette is restored on activation');
assert.deepEqual(remembered.injected, ['remote'], 'the remote namespace arms the reset guard');

// A Loader config change (model, thinking level, an MCP setting…) refreshes the
// settings document and the theme service adopts the durable preference again.
const retained = loadClient({ prefs: { activeTheme: 'genshin-pyro' }, themePreference: 'genshin-pyro', activeTheme: 'genshin-pyro' });
retained.emit('settings/document-updated');
retained.adopt('light');
flushTimers();
assert.equal(retained.selectedTheme, 'genshin-pyro', 'a settings refresh keeps the palette');

// Outside that window a built-in palette is the user's own Appearance pick, so
// the plugin must stop forcing its palette over it.
const deliberate = loadClient({ prefs: { activeTheme: 'genshin-pyro' }, themePreference: 'genshin-pyro', activeTheme: 'genshin-pyro' });
const realNow = Date.now;
Date.now = () => realNow() + 60_000;
try {
  deliberate.adopt('dark');
  flushTimers();
} finally {
  Date.now = realNow;
}
assert.equal(deliberate.selectedTheme, 'genshin-pyro', 'a built-in pick does not trigger a restore');
assert.equal(deliberate.storedPrefs().activeTheme, undefined, 'a deliberate built-in pick forgets the palette');

// Forgetting only stops the restore: later palette picks still work.
const afterForget = loadClient();
const afterForgetChips = collect(slotOf(afterForget, 'plugins.bundle.settings', 'dsh-genshin-notifier.theme').component({ subject: BUNDLE_SUBJECT }), (node) => node.props['data-role'] === 'palette-chip');
afterForgetChips[6].props.onClick();
assert.equal(afterForget.selectedTheme, THEME_IDS[6], 'a chip click switches the palette');
assert.equal(afterForget.storedPrefs().activeTheme, THEME_IDS[6], 'a chip click is remembered');

// --------------------------------------------------------------- wallpaper ---
const wallpaper = slotOf(defaults, 'shell.overlay', 'dsh-genshin-notifier.wallpaper').component;
const firstFrame = renderAt(wallpaper, 0);

assert.equal(firstFrame.type, 'div');
assert.equal(firstFrame.props['aria-hidden'], true);
assert.equal(firstFrame.props.style.pointerEvents, 'none');
assert.equal(firstFrame.props.style.opacity, 0.06, 'default opacity matches background.editor.style.opacity');
assert.equal(firstFrame.props.style.filter, 'blur(8px)', 'default blur is applied');
assert.match(firstFrame.props.style.backgroundImage, /^radial-gradient\(.*\), url\("data:image\/jpeg;base64,/, 'vignette sits above the inlined photo');
assert.equal(firstFrame.props.style.backgroundSize, '100% 100%, 100% 100%', 'default fit stretches like 100%,100%');

const nextDay = renderAt(wallpaper, DAY_MS);
assert.notEqual(nextDay.props.style.backgroundImage, firstFrame.props.style.backgroundImage, 'the next day advances the photo');

// ---------------------------------------------------------------- overrides ---
const configured = loadClient({
  config: {
    images: ['https://example.com/a.jpg', 'https://example.com/b.jpg'],
    intervalSeconds: 3600,
    opacity: 0.2,
    fit: 'cover',
    blur: 0,
    vignette: 0,
    ignoredKey: true,
  },
});
const configuredWallpaper = slotOf(configured, 'shell.overlay', 'dsh-genshin-notifier.wallpaper').component;
const custom0 = renderAt(configuredWallpaper, 0);
assert.equal(custom0.props.style.opacity, 0.2, 'configured opacity wins');
assert.equal(custom0.props.style.filter, undefined, 'blur 0 removes the filter');
assert.equal(custom0.props.style.backgroundSize, 'cover', 'configured fit wins');
assert.equal(custom0.props.style.backgroundImage, 'url("https://example.com/a.jpg")', 'configured image list is used');
assert.match(renderAt(configuredWallpaper, HOUR_MS).props.style.backgroundImage, /b\.jpg/, 'configured interval rotates');

const staticConfig = loadClient({ config: { intervalSeconds: 0 } });
const staticWallpaper = slotOf(staticConfig, 'shell.overlay', 'dsh-genshin-notifier.wallpaper').component;
assert.equal(
  renderAt(staticWallpaper, 0).props.style.backgroundImage,
  renderAt(staticWallpaper, 5 * DAY_MS).props.style.backgroundImage,
  'intervalSeconds 0 disables rotation',
);

const noWallpaper = loadClient({ config: { images: [] } });
assert.equal(renderAt(slotOf(noWallpaper, 'shell.overlay', 'dsh-genshin-notifier.wallpaper').component, 0), null, 'an empty image list removes the wallpaper');

// ------------------------------------------------------------ preferences ---
const withPrefs = loadClient({ prefs: { opacity: 0.3, blur: 2, vignette: 0, enabled: true } });
const prefFrame = renderAt(slotOf(withPrefs, 'shell.overlay', 'dsh-genshin-notifier.wallpaper').component, 0);
assert.equal(prefFrame.props.style.opacity, 0.3, 'stored preference overrides the config');
assert.equal(prefFrame.props.style.filter, 'blur(2px)', 'stored blur overrides the config');
assert.equal(prefFrame.props.style.backgroundImage.startsWith('url('), true, 'vignette 0 drops the gradient layer');

const hidden = loadClient({ prefs: { enabled: false } });
assert.equal(renderAt(slotOf(hidden, 'shell.overlay', 'dsh-genshin-notifier.wallpaper').component, 0), null, 'the switch removes the wallpaper');

const pinned = loadClient({ prefs: { images: ['https://example.com/pinned.jpg'] } });
assert.match(renderAt(slotOf(pinned, 'shell.overlay', 'dsh-genshin-notifier.wallpaper').component, 0).props.style.backgroundImage, /pinned\.jpg/, 'a pinned image replaces the rotation list');

// ------------------------------------------------------------------- intro ---
const introSlot = slotOf(defaults, 'shell.overlay', 'dsh-genshin-notifier.intro');
assert.equal((defaults.slots['conversation.hero.brand.mark'] || []).length, 0, 'the hero keeps the host brand mark');

const introTree = introSlot.component({});
assert.ok(introTree, 'the intro starts as soon as the plugin applies');
const introImages = collect(introTree, (node) => node.type === 'img');
assert.equal(introImages.length, 7, 'one icon per element');
assert.equal(new Set(introImages.map((node) => node.props.src)).size, 7, 'each element has its own icon');
introImages.forEach((node) => {
  assert.match(node.props.src, /^data:image\/png;base64,/, 'icons are inlined PNG data URLs');
});
assert.deepEqual(texts(introTree).filter((text) => text.trim() !== ''), [], 'the intro carries no text');
assert.ok(collect(introTree, (node) => node.type === 'style').length === 1, 'the intro ships its own keyframes');
assert.equal(introTree.props.style.background, '#ffffff', 'the intro backdrop is white by default');
const introFollow = loadClient({ prefs: { introFollowPalette: true } });
const introFollowTree = slotOf(introFollow, 'shell.overlay', 'dsh-genshin-notifier.intro').component({});
assert.match(String(introFollowTree.props.style.background), /var\(--dsw-alias-bg-base\)/, 'the intro reuses the theme surface when follow-palette is enabled');
assert.equal(slotOf(loadClient({ prefs: { introFollowPalette: false } }), 'shell.overlay', 'dsh-genshin-notifier.intro').component({}).props.style.background, '#ffffff', 'follow-palette defaults off');
assert.match(String(slotOf(loadClient({ config: { introFollowPalette: true } }), 'shell.overlay', 'dsh-genshin-notifier.intro').component({}).props.style.background), /var\(--dsw-alias-bg-base\)/, 'the config can enable follow-palette');
assert.ok(!/#0[0-9a-f]{5}|rgba\(0, 0, 0/i.test(String(introTree.props.style.background)), 'no dark takeover');

const delays = introImages.map((node) => parseInt(String(node.props.style.animationDelay), 10));
assert.equal(delays.length, 7, 'every mark has a delay');
assert.deepEqual(delays, [...delays].sort((a, b) => a - b), 'the marks light left to right');
assert.equal(new Set(delays).size, 7, 'each mark has its own step');
assert.equal(
  collect(introTree, (node) => typeof node.props?.style?.background === 'string' && node.props.style.background.includes('radial-gradient(circle at center')).length,
  0,
  'the intro carries no colored glow',
);
assert.equal(
  collect(introTree, (node) => node.props?.['--sweep-end'] !== undefined).length,
  0,
  'the intro carries no light sweep',
);
assert.equal(
  collect(introTree, (node) => typeof node.props?.style?.background === 'string' && node.props.style.background.includes('linear-gradient(90deg, transparent')).length,
  0,
  'the intro carries no gradient band',
);
assert.equal(
  collect(introTree, (node) => typeof node.props?.style?.animation === 'string' && node.props.style.animation.includes('genshin-intro-fill')).length,
  0,
  'the intro carries no progress bar',
);

// No watermark remains in the intro backdrop; no rings or arcs either.
assert.equal(
  collect(introTree, (node) => typeof node.props?.style?.backgroundImage === 'string' && node.props.style.backgroundImage.startsWith('url("data:image/png;base64,')).length,
  0,
  'the intro carries no watermark',
);
assert.equal(
  collect(introTree, (node) => typeof node.props?.style?.border === 'string' && node.props.style.border.includes('1px solid')).length,
  0,
  'the intro draws no rings or arcs',
);

introTree.props.onClick();
assert.equal(introSlot.component({}), null, 'clicking dismisses the intro');

// ------------------------------------------------- new-session trigger ---
const dockSlot = slotOf(defaults, 'conversation.input.dock', 'dsh-genshin-notifier.intro-trigger');
assert.equal(dockSlot.component({ session: { sessionId: 's1', blank: true } }), null, 'the trigger renders nothing');

dockSlot.component({ session: { sessionId: 's2', blank: true } });
assert.ok(introSlot.component({}), 'a new blank session replays the intro');

introSlot.component({}).props.onClick();
assert.equal(introSlot.component({}), null, 'the new-session intro is dismissible');

dockSlot.component({ session: { sessionId: 's2', blank: true } });
assert.equal(introSlot.component({}), null, 'the same session is greeted only once');

dockSlot.component({ session: { sessionId: 's3', blank: false } });
assert.equal(introSlot.component({}), null, 'a session with history does not play');

dockSlot.component({ session: { sessionId: 's4', blank: true }, sessionId: 's4' });
assert.ok(introSlot.component({}), 'another new session plays again');

const introOff = loadClient({ prefs: { startupAnimation: false } });
const introOffIntro = slotOf(introOff, 'shell.overlay', 'dsh-genshin-notifier.intro');
assert.equal(introOffIntro.component({}), null, 'the switch keeps the page-load intro hidden');
slotOf(introOff, 'conversation.input.dock', 'dsh-genshin-notifier.intro-trigger').component({ session: { sessionId: 'x', blank: true } });
assert.equal(introOffIntro.component({}), null, 'the switch blocks per-session intros too');

const introConfigured = loadClient({ config: { startupAnimation: false } });
assert.equal(slotOf(introConfigured, 'shell.overlay', 'dsh-genshin-notifier.intro').component({}), null, 'the config can keep the intro hidden');

const introTimed = loadClient({ prefs: { introDurationMs: 2400 } });
const timedTree = slotOf(introTimed, 'shell.overlay', 'dsh-genshin-notifier.intro').component({});
assert.match(timedTree.props.style.animation, /2400ms/, 'the stored duration drives the fade');

// ----------------------------------------------------------- settings page ---
const page = slotOf(defaults, 'plugins.bundle.settings', 'dsh-genshin-notifier.theme');
assert.equal(page.component({}), null, 'the theme panel needs a bundle subject');
assert.equal(page.component({ subject: { kind: 'bundle', pkg: { name: 'other-plugin' } } }), null, 'other bundles do not get the theme panel');
assert.equal((defaults.slots['settings.section'] || []).length, 0, 'no global Settings entry remains');

const tree = page.component({ subject: BUNDLE_SUBJECT });
assert.ok(texts(tree).includes('原神启动'), 'the panel carries its heading');
const chips = collect(tree, (node) => node.props['data-role'] === 'palette-chip');
assert.equal(chips.length, THEME_IDS.length, 'every palette has a chip');
assert.equal(chips.filter((node) => node.props['aria-pressed']).length, 1, 'exactly one palette is marked active');
assert.ok(texts(tree).includes('豆杀绿'), 'the default palette is labelled 豆杀绿');
const thumbs = collect(tree, (node) => node.props['data-role'] === 'wallpaper-thumb');
assert.equal(thumbs.length, 5, 'rotate-all plus the four built-in photos');
assert.equal(thumbs.filter((node) => node.props['aria-pressed']).length, 1, 'exactly one wallpaper choice is active');
assert.equal(collect(tree, (node) => node.type === 'input' && node.props.type === 'range').length, 3, 'opacity, blur and vignette sliders');
assert.equal(collect(tree, (node) => node.type === 'select').length, 2, 'rotation and intro duration selects');
assert.equal(collect(tree, (node) => node.type === 'input' && node.props.type === 'text').length, 1, 'the custom URL field is present');
assert.equal(collect(tree, (node) => node.type === 'button' && node.props.role === 'switch').length, 5, 'wallpaper, intro, intro-background and the two row-mark switches');

const pinnedPage = slotOf(pinned, 'plugins.bundle.settings', 'dsh-genshin-notifier.theme').component({ subject: BUNDLE_SUBJECT });
assert.equal(
  collect(pinnedPage, (node) => node.props['data-role'] === 'wallpaper-thumb').filter((node) => node.props['aria-pressed']).length,
  1,
  'the pinned image is the active thumbnail',
);

// ------------------------------------------------------------------- host ---
const host = await import(new URL('../lib/index.js', import.meta.url).href);
assert.deepEqual(host.inject, ['webServer', 'systemPrompt'], 'the host half needs the web server and system prompt');

function hostTap(config) {
  let tap;
  host.apply({
    effect: (callback) => callback(),
    inject: () => () => {},
    systemPrompt: {
      section: () => () => {},
    },
    webServer: {
      tapIndex(transform) {
        tap = transform;
        return () => {};
      },
    },
  }, config);
  return tap;
}

const pageHtml = '<html><head><title>x</title></head><body></body></html>';
const injected = hostTap({ intervalSeconds: 600, opacity: 0.2, fit: 'cover', blur: 4, vignette: 0.3, introDurationMs: 2400, unknownKey: 'dropped' })(pageHtml);
assert.ok(injected.includes(CONFIG_GLOBAL), 'the host publishes the config global');
assert.ok(injected.includes('"intervalSeconds":600'), 'recognized numbers are forwarded');
assert.ok(injected.includes('"blur":4'), 'blur is forwarded');
assert.ok(injected.includes('"vignette":0.3'), 'vignette is forwarded');
assert.ok(injected.includes('"introDurationMs":2400'), 'the intro duration is forwarded');
const marks = hostTap({ fireAnimation: false, frostPin: false })(pageHtml);
assert.ok(marks.includes('"fireAnimation":false'), 'fireAnimation is forwarded');
assert.ok(marks.includes('"frostPin":false'), 'frostPin is forwarded');
const follow = hostTap({ introFollowPalette: true })(pageHtml);
assert.ok(follow.includes('"introFollowPalette":true'), 'introFollowPalette is forwarded');
assert.ok(!injected.includes('unknownKey'), 'unknown keys are dropped');
assert.ok(injected.includes('<head><script'), 'the script runs first inside head');
assert.ok(injected.indexOf(CONFIG_GLOBAL) < injected.indexOf('<title>'), 'the config precedes later head content');

const escaped = hostTap({ images: ['https://example.com/</script><script>alert(1)</script>'] })(pageHtml);
assert.ok(!escaped.includes('</script><script>alert(1)'), 'a URL cannot break out of the injected script');
assert.ok(escaped.includes('\\u003c/script'), 'angle brackets are escaped in the literal');

assert.equal(hostTap(undefined), undefined, 'no config means no injection');
assert.equal(hostTap({}), undefined, 'an empty config means no injection');
assert.ok(hostTap({ opacity: 5 })(pageHtml).includes('"opacity":1'), 'opacity is clamped');
assert.ok(hostTap({ blur: 999 })(pageHtml).includes('"blur":40'), 'blur is clamped');
assert.ok(hostTap({ introDurationMs: 999999 })(pageHtml).includes('"introDurationMs":10000'), 'the intro duration is clamped');
assert.equal(hostTap({ intervalSeconds: -1 }), undefined, 'a config with no usable value means no injection');

const fast = loadClient({ config: { intervalSeconds: 1, images: ['https://example.com/a.jpg', 'https://example.com/b.jpg'] } });
const fastWallpaper = slotOf(fast, 'shell.overlay', 'dsh-genshin-notifier.wallpaper').component;
assert.match(renderAt(fastWallpaper, 0).props.style.backgroundImage, /a\.jpg/);
assert.match(renderAt(fastWallpaper, SECOND_MS).props.style.backgroundImage, /b\.jpg/);

globalThis.setTimeout = realSetTimeout;
globalThis.clearTimeout = realClearTimeout;

console.log('selftest ok: 8 palettes, wallpaper, startup intro, settings page, host injection, merged wiring');
