// dsh-genshin-notifier — offline smoke / behavior tests (Node >= 26, no DSH needed)
//
// Runs lib/client.js in a VM with a small React hook renderer, fake DOM, fake
// AudioContext, fake Notification, fake ConfigForms and the real Host Config.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { DEFAULT_CONFIG, Config } from "../lib/index.js";

const clientCode = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
const flush = async (rounds = 8) => {
	for (let i = 0; i < rounds; i += 1) await Promise.resolve();
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clone = (value) => JSON.parse(JSON.stringify(value));

function hm(date) {
	return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
}
function quietWindowAroundNow() {
	const start = new Date(Date.now() - 60 * 60 * 1000);
	const end = new Date(Date.now() + 60 * 60 * 1000);
	return { enabled: true, start: hm(start), end: hm(end) };
}
function status(running, pendingInteraction, completionUnread, completionFailed) {
	return {
		running,
		pendingInteraction: pendingInteraction === undefined ? undefined : pendingInteraction,
		completionUnread: !!completionUnread,
		completionFailed: !!completionFailed
	};
}
function approval(key, toolName, reason) {
	return { key, kind: "approval", toolName: toolName || "bash", reason: reason || "测试审批原因" };
}
function question(key, text, count) {
	const questions = [];
	for (let i = 0; i < (count || 1); i += 1) questions.push({ id: "q" + i, question: i === 0 ? (text || "要如何处理？") : "问题 " + (i + 1) });
	return { key, kind: "question", questions };
}
function planReview(key, text) {
	return { key, kind: "plan-review", questions: [{ id: "plan", question: text || "请确认改造计划", detail: "step 1\nstep 2" }] };
}

// ---------------------------------------------------------------------------
// Minimal React hook renderer (only the hooks this plugin uses)
// ---------------------------------------------------------------------------
function createMiniReact() {
	let activeRoot = null;
	let currentInstance = null;
	let hookIndex = 0;

	function depsEqual(a, b) {
		if (a === undefined || b === undefined) return false;
		if (a.length !== b.length) return false;
		for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i])) return false;
		return true;
	}
	function createElement(type, props, ...children) {
		const out = Object.assign({}, props || {});
		if (children.length === 1) out.children = children[0];
		else if (children.length > 1) out.children = children;
		return { type, props: out };
	}
	function getHook(factory) {
		const inst = currentInstance;
		const index = hookIndex++;
		if (!inst.hooks[index]) inst.hooks[index] = factory();
		return inst.hooks[index];
	}
	const React = {
		createElement,
		useState(initial) {
			const inst = currentInstance;
			const slot = getHook(() => ({ value: typeof initial === "function" ? initial() : initial }));
			const set = (next) => {
				const value = typeof next === "function" ? next(slot.value) : next;
				if (Object.is(value, slot.value)) return;
				slot.value = value;
				inst.root.schedule();
			};
			return [slot.value, set];
		},
		useReducer(reducer, initialArg, init) {
			const inst = currentInstance;
			const slot = getHook(() => ({ value: init ? init(initialArg) : initialArg }));
			const dispatch = (action) => {
				const next = reducer(slot.value, action);
				if (Object.is(next, slot.value)) return;
				slot.value = next;
				inst.root.schedule();
			};
			return [slot.value, dispatch];
		},
		useEffect(effect, deps) {
			const inst = currentInstance;
			const slot = getHook(() => ({ deps: undefined, cleanup: undefined }));
			const root = inst.root;
			root.pendingEffects.push(() => {
				if (deps !== undefined && slot.deps !== undefined && depsEqual(slot.deps, deps)) return;
				if (typeof slot.cleanup === "function") {
					try { slot.cleanup(); } catch { /* ignore */ }
				}
				slot.deps = deps === undefined ? undefined : deps.slice();
				const cleanup = effect();
				slot.cleanup = typeof cleanup === "function" ? cleanup : undefined;
			});
		},
		useRef(initial) {
			return getHook(() => ({ current: initial }));
		}
	};

	class Root {
		constructor(element) {
			this.element = element;
			this.instances = new Map();
			this.pendingEffects = [];
			this.needsRender = false;
			this.scheduled = false;
			this.unmounted = false;
			this.tree = null;
		}
		schedule() {
			if (this.unmounted) return;
			this.needsRender = true;
			if (this.scheduled) return;
			this.scheduled = true;
			Promise.resolve().then(() => {
				this.scheduled = false;
				if (this.needsRender && !this.unmounted) {
					this.needsRender = false;
					this.render();
				}
			});
		}
		render() {
			if (this.unmounted) return;
			const savedRoot = activeRoot;
			activeRoot = this;
			this.pendingEffects = [];
			this.tree = this.expand(this.element, "root");
			const effects = this.pendingEffects;
			this.pendingEffects = [];
			activeRoot = savedRoot;
			for (const effect of effects) effect();
		}
		expand(node, path) {
			if (node === null || node === undefined || typeof node === "boolean") return null;
			if (Array.isArray(node)) {
				return node.map((child, index) => {
					const key = child && child.props && child.props.key !== undefined ? "k:" + String(child.props.key) : String(index);
					return this.expand(child, path + "/" + key);
				});
			}
			if (typeof node === "string" || typeof node === "number") return String(node);
			if (typeof node.type === "function") {
				const name = node.type.name || "anonymous";
				const key = path + "#" + name;
				let inst = this.instances.get(key);
				if (!inst) {
					inst = { hooks: [], root: this, path: key };
					this.instances.set(key, inst);
				}
				const savedRoot = activeRoot;
				const savedInst = currentInstance;
				const savedIndex = hookIndex;
				activeRoot = this;
				currentInstance = inst;
				hookIndex = 0;
				let output;
				try {
					output = node.type(node.props);
				} finally {
					currentInstance = savedInst;
					hookIndex = savedIndex;
					activeRoot = savedRoot;
				}
				return this.expand(output, key);
			}
			const props = node.props || {};
			const rawChildren = Array.isArray(props.children) ? props.children : (props.children !== undefined ? [props.children] : []);
			return {
				type: node.type,
				props,
				children: rawChildren.map((child, index) => this.expand(child, path + "/" + String(node.type) + "[" + index + "]"))
			};
		}
		unmount() {
			this.unmounted = true;
			for (const inst of this.instances.values()) {
				for (const hook of inst.hooks) {
					if (hook && typeof hook.cleanup === "function") {
						try { hook.cleanup(); } catch { /* ignore */ }
					}
				}
			}
		}
	}
	function mount(element) {
		const root = new Root(element);
		root.render();
		return {
			root,
			get tree() { return root.tree; },
			async flush() { await flush(); for (let i = 0; i < 5; i += 1) { await Promise.resolve(); } },
			unmount() { root.unmount(); }
		};
	}
	return { React, mount };
}

function findAll(node, predicate, out = []) {
	if (!node) return out;
	if (Array.isArray(node)) {
		for (const child of node) findAll(child, predicate, out);
		return out;
	}
	if (typeof node === "string") return out;
	if (predicate(node)) out.push(node);
	for (const child of node.children || []) findAll(child, predicate, out);
	return out;
}
function textOf(node) {
	if (node === null || node === undefined) return "";
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(textOf).join("");
	return (node.children || []).map(textOf).join("");
}
function findByText(tree, selector, text) {
	return findAll(tree, (node) => selector(node) && textOf(node).includes(text))[0];
}

// ---------------------------------------------------------------------------
// Fake DOM + DSH client environment
// ---------------------------------------------------------------------------
function createTarget() {
	const listeners = new Map();
	return {
		addEventListener(type, listener) {
			if (!listeners.has(type)) listeners.set(type, []);
			listeners.get(type).push(listener);
		},
		removeEventListener(type, listener) {
			const rows = listeners.get(type);
			if (!rows) return;
			const index = rows.indexOf(listener);
			if (index >= 0) rows.splice(index, 1);
		},
		dispatch(type, event) {
			for (const listener of (listeners.get(type) || []).slice()) listener(event || { type, target: {} });
		},
		_listeners: listeners
	};
}

function createFakeNotification() {
	class FakeNotification {
		constructor(title, options) {
			this.title = title;
			this.options = options || {};
			this.closeCount = 0;
			this.closed = false;
			this.onclick = null;
			this.onclose = null;
			this.onerror = null;
			FakeNotification.instances.push(this);
		}
		close() {
			this.closeCount += 1;
			this.closed = true;
			if (typeof this.onclose === "function") this.onclose();
		}
		click() {
			if (typeof this.onclick === "function") this.onclick();
		}
		static requestPermission(callback) {
			FakeNotification.requestCount += 1;
			if (FakeNotification.denyRequests) return Promise.resolve("denied");
			FakeNotification.permission = "granted";
			if (typeof callback === "function") callback("granted");
			return Promise.resolve("granted");
		}
	}
	FakeNotification.permission = "default";
	FakeNotification.instances = [];
	FakeNotification.requestCount = 0;
	FakeNotification.denyRequests = false;
	return FakeNotification;
}

function createFakeAudio() {
	class FakeAudioContext {
		constructor() {
			this.state = "suspended";
			this.currentTime = 0;
			this.destination = {};
			this.oscillators = [];
			this.resumeCalls = 0;
			FakeAudioContext.instances.push(this);
		}
		resume() {
			this.resumeCalls += 1;
			this.state = "running";
			return Promise.resolve();
		}
		createOscillator() {
			const osc = {
				type: "",
				frequency: { value: 0 },
				connected: false,
				started: false,
				stopped: false,
				connect() { this.connected = true; },
				start() { this.started = true; },
				stop() { this.stopped = true; }
			};
			this.oscillators.push(osc);
			return osc;
		}
		createGain() {
			const gain = {
				connected: false,
				gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
				connect() { this.connected = true; }
			};
			return gain;
		}
		close() { this.closed = true; this.state = "closed"; }
	}
	FakeAudioContext.instances = [];
	return FakeAudioContext;
}

function createEnv(options = {}) {
	const env = {
		openedSessions: [],
		badgeCalls: [],
		clearBadgeCalls: [],
		focusCalls: 0,
		errors: [],
		timers: [],
		effects: [],
		styles: [],
		injectedSlots: [],
		registrations: [],
		documentListeners: createTarget(),
		windowListeners: createTarget()
	};
	const FakeNotification = createFakeNotification();
	const FakeAudioContext = createFakeAudio();
	env.Notification = FakeNotification;
	env.AudioContext = FakeAudioContext;
	FakeNotification.permission = options.permission || "granted";

	// Config refs + fake ConfigForms mirror
	const refs = {};
	const refSubs = new Map();
	const initialConfig = Object.assign({}, clone(DEFAULT_CONFIG), options.config ? clone(options.config) : {});
	for (const key of Object.keys(DEFAULT_CONFIG)) {
		refs[key] = {
			_value: clone(initialConfig[key]),
			get() { return this._value; },
			getSnapshot() { return this._value; },
			subscribe(listener) {
				if (!refSubs.has(key)) refSubs.set(key, new Set());
				refSubs.get(key).add(listener);
				return () => refSubs.get(key).delete(listener);
			},
			_set(value) {
				this._value = value;
				for (const listener of Array.from(refSubs.get(key) || [])) listener();
			}
		};
	}
	env.refs = refs;
	env.setConfig = (key, value) => refs[key]._set(value);
	env.formState = {
		status: options.formStatus || "ready",
		value: clone(initialConfig),
		base: clone(initialConfig),
		user: clone(options.config || {}),
		revision: options.formRevision ?? 7,
		writable: options.readOnly ? false : true
	};
	const formSubs = new Set();
	env.formMutations = [];
	env.mutateMode = options.mutateMode || "ok";
	const form = {
		getSnapshot() { return env.formState; },
		subscribe(fn) { formSubs.add(fn); return () => formSubs.delete(fn); },
		mutate(ops, expectedRevision) {
			env.formMutations.push({ ops: clone(ops), expectedRevision });
			if (env.mutateMode === "error") return Promise.reject(new Error("network down"));
			if (env.mutateMode === "conflict") {
				const latest = clone(env.formState.value);
				latest.volume = 0.9;
				env.formState = Object.assign({}, env.formState, { value: latest, revision: env.formState.revision + 1 });
				for (const fn of Array.from(formSubs)) fn();
				return Promise.resolve(false);
			}
			for (const op of ops) {
				assert.equal(op.op, "set");
				if (op.path.length === 1) {
					env.formState.value[op.path[0]] = clone(op.value);
					refs[op.path[0]]._set(clone(op.value));
				} else {
					throw new Error("unexpected nested op " + JSON.stringify(op.path));
				}
			}
			env.formState.revision += 1;
			for (const fn of Array.from(formSubs)) fn();
			return Promise.resolve(true);
		},
		set(field, value) { return this.mutate([{ op: "set", path: [field], value }]); }
	};
	env.form = form;
	env.formEntry = null;
	env.formSubscriptions = 0;

	// Status / Sessions / Connection
	const statusSubs = new Set();
	let statusSnapshot = new Map();
	const sessionSubs = new Set();
	let sessionSnapshot = { ids: Object.keys(options.sessions || {}), byId: options.sessions || {}, phase: "ready", projectionsBySession: {} };
	env.setStatus = (entries) => {
		statusSnapshot = new Map(entries);
		for (const fn of Array.from(statusSubs)) fn();
	};
	env.patchStatus = (sid, patch) => {
		const next = new Map(statusSnapshot);
		const prev = next.get(sid) || status(false, undefined, false, false);
		next.set(sid, Object.assign({}, prev, patch));
		env.setStatus(next);
	};
	env.statusMap = () => new Map(statusSnapshot);
	env.setSessionTitle = (sid, displayTitle) => {
		const next = clone(sessionSnapshot);
		next.byId[sid] = Object.assign({ id: sid, displayTitle, title: displayTitle, running: false, blank: false, updatedAt: Date.now(), retainedBy: {} }, next.byId[sid] || {});
		sessionSnapshot = next;
		for (const fn of Array.from(sessionSubs)) fn();
	};
	env.connectionState = options.connectionState;
	const connectionSubs = new Set();
	const connection = {
		state: {
			getSnapshot: () => env.connectionState,
			subscribe(fn) { connectionSubs.add(fn); return () => connectionSubs.delete(fn); }
		}
	};
	env.setConnectionState = (state) => {
		env.connectionState = state;
		for (const fn of Array.from(connectionSubs)) fn();
	};

	// Fake DOM
	const doc = {
		title: options.title || "DSH",
		visibilityState: options.visibility || "visible",
		hasFocus() { return env.hasFocus !== false; },
		addEventListener: env.documentListeners.addEventListener,
		removeEventListener: env.documentListeners.removeEventListener,
		head: {
			appendChild(node) {
				node.parentNode = doc.head;
				env.styles.push(node);
				return node;
			},
			removeChild(node) {
				node.parentNode = null;
				const index = env.styles.indexOf(node);
				if (index >= 0) env.styles.splice(index, 1);
				return node;
			}
		},
		documentElement: {},
		createElement(tag) {
			if (tag === "style") {
				return {
					tagName: "STYLE",
					dataset: {},
					textContent: "",
					parentNode: null,
					remove() {
						const index = env.styles.indexOf(this);
						if (index >= 0) env.styles.splice(index, 1);
						this.parentNode = null;
					}
				};
			}
			return { tagName: String(tag).toUpperCase(), dataset: {}, textContent: "", parentNode: null };
		},
		querySelector(selector) {
			if (selector === "title") return null;
			for (const style of env.styles) {
				const key = 'style[data-plugin="' + style.dataset.plugin + '"][data-path="' + style.dataset.path + '"]';
				if (key === selector) return style;
			}
			return null;
		}
	};
	env.document = doc;
	env.hasFocus = options.hasFocus !== false;

	// MutationObserver fake; tests trigger it explicitly after external title changes.
	const observers = [];
	class FakeMutationObserver {
		constructor(callback) { this.callback = callback; this.disconnected = false; observers.push(this); }
		observe() {}
		disconnect() { this.disconnected = true; }
		trigger() { if (!this.disconnected) this.callback([]); }
	}
	FakeMutationObserver.instances = observers;
	env.MutationObserver = FakeMutationObserver;
	env.triggerTitleChange = (title) => {
		doc.title = title;
		for (const observer of observers.slice()) observer.trigger();
	};

	const navigator = {
		language: options.language || "zh-CN",
		setAppBadge(value) { env.badgeCalls.push(value); return Promise.resolve(); },
		clearAppBadge() { env.clearBadgeCalls.push(true); return Promise.resolve(); }
	};

	const windowObj = {
		__ModuleLoader__: { load(def) { env.loaded = def; } },
		AudioContext: FakeAudioContext,
		webkitAudioContext: FakeAudioContext,
		addEventListener: env.windowListeners.addEventListener,
		removeEventListener: env.windowListeners.removeEventListener,
		dispatch: env.windowListeners.dispatch,
		focus() { env.focusCalls += 1; }
	};

	// Locale service
	const dictionaries = new Map();
	let activeLocale = options.locale || "zh";
	const locale = {
		register(ns, dicts) {
			dictionaries.set(ns, dicts);
			return () => dictionaries.delete(ns);
		},
		bind(ns) {
			return (key, params) => {
				const dicts = dictionaries.get(ns);
				const dict = dicts && (dicts[activeLocale] || dicts.en);
				let value = dict && dict[key];
				if (value === undefined) return key;
				if (params) value = value.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
				return value;
			};
		},
		resolveText(text) {
			if (typeof text === "string") return text;
			if (text && typeof text === "object") return text[activeLocale] || text.en || Object.values(text)[0] || "";
			return "";
		},
		setLocale(id) { activeLocale = id; }
	};

	const ctx = {
		fiber: {},
		connection,
		locale,
		refs,
		status: {
			getSnapshot: () => statusSnapshot,
			subscribe(fn) { statusSubs.add(fn); return () => statusSubs.delete(fn); }
		},
		uiSession: {
			sessionStatus: {
				getSnapshot: () => statusSnapshot,
				subscribe(fn) { statusSubs.add(fn); return () => statusSubs.delete(fn); }
			}
		},
		sessions: {
			list: {
				getSnapshot: () => sessionSnapshot,
				subscribe(fn) { sessionSubs.add(fn); return () => sessionSubs.delete(fn); }
			}
		},
		uiWorkspace: {
			openSession(sid) {
				if (options.failOpen) throw new Error("navigation failed");
				env.openedSessions.push(sid);
			}
		},
		configForms: {
			get(entryId) {
				env.formEntry = entryId;
				return form;
			}
		},
		slots: {
			inject(key, callback) {
				env.injectedSlots.push(key);
				callback();
				return () => {};
			},
			register(spec, component) {
				env.registrations.push({ spec, component });
				return () => {};
			}
		},
		remote: {
			handlers: new Map(),
			$on(event, handler) {
				if (!this.handlers.has(event)) this.handlers.set(event, []);
				this.handlers.get(event).push(handler);
				return () => {
					const arr = this.handlers.get(event) || [];
					const i = arr.indexOf(handler);
					if (i >= 0) arr.splice(i, 1);
				};
			}
		},
		events: new Map(),
		on(event, handler) {
			if (!this.events.has(event)) this.events.set(event, []);
			this.events.get(event).push(handler);
			return () => {
				const arr = this.events.get(event) || [];
				const i = arr.indexOf(handler);
				if (i >= 0) arr.splice(i, 1);
			};
		},
		timeout(callback, ms) {
			const entry = { callback, ms: ms || 0, cancelled: false };
			entry.dispose = () => { entry.cancelled = true; };
			env.timers.push(entry);
			return entry.dispose;
		},
		effect(fn) {
			let dispose;
			try {
				dispose = fn();
			} catch (error) {
				env.errors.push(error);
				throw error;
			}
			if (typeof dispose === "function") env.effects.push(dispose);
			return dispose;
		}
	};
	env.ctx = ctx;
	env.fireConnectionReset = () => {
		for (const handler of (ctx.events.get("connection/reset") || []).slice()) handler();
	};
	env.fireHostError = (sid, message) => {
		for (const handler of (ctx.remote.handlers.get("api-session/error") || []).slice()) handler(sid, message);
	};
	env.fireTimers = () => {
		for (const timer of env.timers.slice()) {
			if (timer.cancelled) continue;
			timer.cancelled = true;
			timer.callback();
		}
	};

	// Optional statuses supplied before apply (baseline behavior)
	for (const [sid, st] of Object.entries(options.status || {})) {
		statusSnapshot.set(sid, st);
	}

	// Load client bundle in VM
	env.react = createMiniReact();
	env.sandbox = {
		window: windowObj,
		document: doc,
		navigator,
		Notification: FakeNotification,
		MutationObserver: FakeMutationObserver,
		console,
		Promise,
		Date,
		Math,
		Map,
		Set,
		Object,
		Array,
		String,
		Number,
		Boolean,
		JSON,
		RegExp,
		Error,
		TypeError,
		Intl,
		Symbol,
		setTimeout,
		clearTimeout,
		setInterval() { return 0; },
		clearInterval() {},
		queueMicrotask
	};
	env.sandbox.window = Object.assign(windowObj, { window: windowObj });
	vm.createContext(env.sandbox);
	vm.runInContext(clientCode, env.sandbox, { filename: "lib/client.js" });
	assert.ok(env.loaded, "ModuleLoader.load must be called");
	assert.equal(env.loaded.id, "dsh-genshin-notifier");
	const combined = env.loaded.factory((name) => {
		if (name === "react") return env.react.React;
		throw new Error("unexpected require(" + name + ")");
	});
	env.combined = combined;
	env.plugin = combined.__notifier;
	env.start = () => {
		env.plugin.apply(ctx, refs);
		env.runtime = env.plugin.__getRuntime();
	};
	env.unlockAudio = () => windowObj.dispatch("pointerdown", { type: "pointerdown" });
	env.mount = (component, props) => env.react.mount(env.react.React.createElement(component, props || {}));
	env.disposeUi = () => [];
	env.disposeAll = () => {
		for (const dispose of env.effects.slice().reverse()) {
			try { dispose(); } catch (error) { env.errors.push(error); }
		}
		env.effects = [];
	};
	if (options.autoApply !== false) env.start();
	return env;
}

function findRegistration(env, name) {
	return env.registrations.find((entry) => entry.spec && entry.spec.name === name);
}

// ===========================================================================
// Tests
// ===========================================================================

// ---- 1. Protocol, injection shape, lifecycle, no factory side effects ----
{
	const env = createEnv({ autoApply: false });
	assert.equal(env.styles.length, 0, "factory must not insert styles");
	assert.equal(typeof env.plugin.apply, "function");
	assert.deepEqual(Array.from(env.plugin.inject), [
		"connection", "remote", "slots", "std:timer", "locale", "configForms",
		"sessions", "uiSession", "uiSession:sessionStatus", "uiWorkspace"
	]);
	assert.deepEqual(Array.from(env.combined.inject), [
		"connection", "remote", "slots", "std:timer", "locale", "configForms",
		"sessions", "uiSession", "uiSession:sessionStatus", "uiWorkspace", "theme"
	]);
	assert.ok(env.combined.__genshin && env.combined.__notifier, "both halves are exposed");
	{
		const wires = createEnv({ autoApply: false });
		const seen = {};
		const fakeCtx = { tag: "ctx" };
		const synced = { sound: false };
		wires.combined.__genshin.apply = (ctx) => { seen.genshin = ctx; };
		wires.combined.__notifier.apply = (ctx, config) => { seen.notifier = ctx; seen.synced = config; };
		wires.combined.apply(fakeCtx, synced);
		assert.equal(seen.genshin, fakeCtx, "merged apply calls the theme half");
		assert.equal(seen.notifier, fakeCtx, "merged apply calls the notification half");
		assert.equal(seen.synced, synced, "merged apply passes syncedConfig to the notification half");
	}
	assert.ok(!env.plugin.inject.includes("remote.settings"), "legacy remote.settings must not be required");
	env.start();
	const runtime = env.runtime;
	assert.equal(env.styles.length, 1, "apply installs one style tag");
	assert.equal(env.styles[0].dataset.plugin, "dsh-genshin-notifier");
	assert.equal(env.styles[0].dataset.path, "lib/client.js");
	assert.equal(env.formEntry, "notifications");
	assert.equal(typeof runtime.form.subscribe, "function");
	assert.ok(env.injectedSlots.includes("shell.overlay"));
	assert.ok(env.injectedSlots.includes("plugins.bundle.config"));
	const overlay = findRegistration(env, "shell.overlay");
	assert.ok(overlay && overlay.spec.id === "dsh-genshin-notifier.dock" && overlay.spec.locale === "genshinNotifier");
	const configSlot = findRegistration(env, "plugins.bundle.config");
	assert.ok(configSlot && configSlot.spec.key === "dsh-genshin-notifier" && configSlot.spec.locale === "genshinNotifier");
	assert.equal(typeof env.sandbox.window.__NOTIFIER_SIM__, "object");
	assert.equal(env.sandbox.window.__NOTIFIER_DIAG__, undefined);
	env.setConfig("diagnostics", true);
	assert.ok(env.sandbox.window.__NOTIFIER_DIAG__, "diagnostics should be exposed when enabled");
	const diag = env.sandbox.window.__NOTIFIER_DIAG__;
	assert.equal(diag.plugin, "dsh-genshin-notifier");
	assert.equal(diag.version, "1.0.0");
	assert.equal(diag.permission, "granted");
	env.setConfig("diagnostics", false);
	assert.equal(env.sandbox.window.__NOTIFIER_DIAG__, undefined);
	env.disposeAll();
	assert.equal(runtime.disposed, true);
	assert.equal(env.styles.length, 0, "style tag should be removed on dispose");
	assert.equal(env.sandbox.window.__NOTIFIER_SIM__, undefined);
	assert.equal(env.sandbox.window.__NOTIFIER_DIAG__, undefined);
	assert.ok(env.clearBadgeCalls.length >= 1);
	assert.equal(env.document.title, "DSH");
	assert.equal(env.errors.length, 0, env.errors.map(String).join("; "));
}

// ---- 2. Host config defaults parity + pure helpers ----
{
	const env = createEnv({ autoApply: false });
	const test = env.plugin.__test;
	assert.deepEqual(clone(test.DEFAULTS), clone(DEFAULT_CONFIG));
	assert.deepEqual(
		Object.keys(test.MESSAGES.zh).sort(),
		Object.keys(test.MESSAGES.en).sort(),
		"zh and en dictionaries must have identical keys"
	);
	for (const key of Object.keys(DEFAULT_CONFIG)) {
		const field = Config.dict[key];
		const hostDefault = field.meta.default;
		if (key === "quiet") assert.deepEqual(clone(hostDefault), clone(DEFAULT_CONFIG.quiet));
		else assert.deepEqual(clone(hostDefault), clone(test.DEFAULTS[key]), "default mismatch: " + key);
	}
	assert.equal(test.parseHm("00:00"), 0);
	assert.equal(test.parseHm("23:59"), 23 * 60 + 59);
	assert.equal(test.parseHm("24:00"), null);
	assert.equal(test.parseHm("9:00"), null);
	assert.equal(test.parseHm("23:60"), null);
	const at = (hh, mm) => new Date(2026, 0, 15, hh, mm, 0, 0);
	assert.equal(test.isQuietAt({ enabled: true, start: "23:00", end: "08:00" }, at(23, 30)), true);
	assert.equal(test.isQuietAt({ enabled: true, start: "23:00", end: "08:00" }, at(7, 59)), true);
	assert.equal(test.isQuietAt({ enabled: true, start: "23:00", end: "08:00" }, at(8, 0)), false);
	assert.equal(test.isQuietAt({ enabled: true, start: "23:00", end: "08:00" }, at(22, 59)), false);
	assert.equal(test.isQuietAt({ enabled: true, start: "13:00", end: "14:00" }, at(13, 30)), true);
	assert.equal(test.isQuietAt({ enabled: true, start: "13:00", end: "13:00" }, at(13, 0)), false);
	assert.equal(test.isQuietAt({ enabled: false, start: "00:00", end: "23:59" }, at(12, 0)), false);
	assert.equal(test.isQuietAt({ enabled: true, start: "bad", end: "08:00" }, at(12, 0)), false);
	assert.equal(test.truncate("abcdef", 4), "abc…");
	assert.equal(test.truncate("😀😀😀😀", 3), "😀😀…");
	assert.equal(test.stripTitlePrefix("(12) 会话 - DSH"), "会话 - DSH");
	assert.equal(test.stripTitlePrefix("普通标题"), "普通标题");
	const bad = test.normalizeDraft({ cooldownMs: "", quiet: { enabled: true, start: "x", end: "08:00" } });
	assert.equal(test.validateDraft(bad), "settings.invalidCooldown");
	assert.equal(test.validateDraft(test.normalizeDraft({ quiet: { enabled: true, start: "x", end: "08:00" } })), "settings.invalidTime");
	assert.equal(test.validateDraft(test.normalizeDraft({ volume: 2 })), "settings.invalidVolume");
	assert.deepEqual(clone(test.diffDraftOps(DEFAULT_CONFIG, DEFAULT_CONFIG)), []);
	const ops = clone(test.diffDraftOps(DEFAULT_CONFIG, Object.assign({}, test.normalizeDraft(DEFAULT_CONFIG), { sound: false, quiet: { enabled: true, start: "22:00", end: "07:00" } })));
	assert.deepEqual(ops.map((op) => op.path[0]).sort(), ["quiet", "sound"]);
	assert.equal(test.DEFAULTS.notify, false, "default OS notification mode is background-only");
	assert.equal(test.DEFAULTS.escalateOnHidden, true);
	const bellTip = test.placeTooltip({ left: 1870, right: 1904, top: 950, bottom: 984 }, 120, 26, 1920, 1048, "top", "end");
	assert.equal(bellTip.side, "top");
	assert.equal(bellTip.left, 1904 - 120, "end-aligned tooltip shares the anchor right edge");
	assert.equal(bellTip.top, 950 - 8 - 26);
	const bellPoint = test.tooltipStylePoint(bellTip, "end");
	assert.equal(bellPoint.left, 1904, "end-aligned top bubble compensates the -100% X transform");
	assert.equal(bellPoint.top, 950 - 8, "top bubble compensates the -100% Y transform");
	const flippedTip = test.placeTooltip({ left: 20, right: 54, top: 10, bottom: 44 }, 80, 24, 500, 300, "top", "center");
	assert.equal(flippedTip.side, "bottom", "tooltip flips below when the preferred side does not fit");
	assert.equal(flippedTip.top, 44 + 8);
	const flippedPoint = test.tooltipStylePoint(flippedTip, "center");
	assert.equal(flippedPoint.left, flippedTip.left + 40);
	assert.equal(flippedPoint.top, flippedTip.top);
}

// ---- 3. Title + PWA badge: external title preserved, badge disabled/enabled ----
{
	const env = createEnv({ config: { cooldownMs: 0, volume: 0.5 } });
	const runtime = env.runtime;
	assert.equal(env.document.title, "DSH");
	env.patchStatus("s1", { running: true });
	env.patchStatus("s1", { pendingInteraction: approval("a1") });
	await flush();
	assert.equal(env.document.title, "(1) DSH");
	assert.ok(env.badgeCalls.includes(1));
	// two pending sessions -> count 2
	env.patchStatus("s2", { running: true });
	env.patchStatus("s2", { pendingInteraction: question("q1", "第二个会话的问题") });
	await flush();
	assert.equal(env.document.title, "(2) DSH");
	assert.ok(env.badgeCalls.includes(2));
	// external title mutation is preserved and re-prefixed
	env.triggerTitleChange("真实会话标题 - DSH");
	assert.equal(env.document.title, "(2) 真实会话标题 - DSH");
	// disabling the badge removes the prefix and clears PWA badge; titles keep updating
	env.setConfig("badge", false);
	assert.equal(env.document.title, "真实会话标题 - DSH");
	env.triggerTitleChange("新标题 - DSH");
	assert.equal(env.document.title, "新标题 - DSH");
	env.setConfig("badge", true);
	assert.equal(env.document.title, "(2) 新标题 - DSH");
	// diagnostics snapshot
	env.setConfig("diagnostics", true);
	assert.equal(env.sandbox.window.__NOTIFIER_DIAG__.pending.length, 2);
	assert.equal(env.sandbox.window.__NOTIFIER_DIAG__.cfg.badge, true);
	env.setConfig("diagnostics", false);
	assert.equal(env.sandbox.window.__NOTIFIER_DIAG__, undefined);
	env.disposeAll();
	assert.equal(env.document.title, "新标题 - DSH", "dispose restores the latest external title, not the boot title");
	assert.ok(env.clearBadgeCalls.length >= 1);
	assert.equal(runtime.disposed, true);
}

// ---- 4. Status-driven pending / completion / error detection + channels ----
{
	const env = createEnv({
		config: { cooldownMs: 0, volume: 0.5, diagnostics: true, notify: true },
		permission: "granted",
		sessions: { s1: { id: "s1", displayTitle: "审批会话", title: "审批会话", running: false, blank: false, updatedAt: 1, retainedBy: {} } }
	});
	const rt = env.runtime;
	const t = rt.t;
	env.unlockAudio();
	assert.equal(env.AudioContext.instances.length, 1);
	assert.equal(env.AudioContext.instances[0].state, "running");
	env.patchStatus("s1", { running: true });
	await flush();
	assert.equal(rt.items.length, 0, "running baseline alone has no notification");

	// approval pending -> all channels
	env.patchStatus("s1", { pendingInteraction: approval("a1", "bash", "需要运行脚本") });
	await flush();
	assert.equal(rt.items.length, 1);
	const pitem = rt.items[0];
	assert.equal(pitem.kind, "approval");
	assert.equal(pitem.pending, true);
	assert.equal(pitem.title, "等待审批：bash");
	assert.equal(pitem.body, "需要运行脚本");
	assert.equal(pitem.sid, "s1");
	assert.equal(env.Notification.instances.length, 1);
	const firstOs = env.Notification.instances[0];
	assert.equal(firstOs.title, "等待审批：bash");
	assert.equal(firstOs.options.tag, "dsh-genshin-notifier:pending:s1");
	assert.equal(firstOs.options.requireInteraction, true);
	assert.equal(firstOs.options.silent, true);
	assert.equal(rt.toasts.length, 1);
	assert.equal(env.AudioContext.instances[0].oscillators.length, 2);
	assert.equal(rt.diag.counters.pending, 1);
	assert.equal(rt.diag.counters.approval, 1);
	assert.equal(rt.diag.os.sent, 1);
	assert.equal(rt.diag.sound.played, 1);
	assert.equal(env.document.title, "(1) DSH");
	let model = rt.getDockModel();
	assert.equal(model.pendingCount, 1);
	assert.equal(model.attention, 1);
	assert.equal(rt.getSessionLabel("s1"), "审批会话");
	const snap = env.sandbox.window.__NOTIFIER_DIAG__;
	assert.equal(snap.pending.length, 1);
	assert.equal(snap.pending[0].kind, "approval");
	assert.equal(snap.cfg.sound, true);
	assert.ok(snap.recentErrors.length === 0);

	// same pending key must not duplicate, even if running flips while pending (no false completion)
	env.patchStatus("s1", { running: false });
	await flush();
	env.patchStatus("s1", { running: false, pendingInteraction: approval("a1", "bash", "需要运行脚本") });
	await flush();
	assert.equal(rt.items.length, 1);
	assert.equal(rt.diag.counters.completion, 0, "idle edge with a pending request must not report completion");
	assert.equal(env.Notification.instances.length, 1);
	assert.equal(rt.toasts.length, 1);

	// resolve pending -> item becomes history, OS closes, badge clears
	env.patchStatus("s1", { running: true, pendingInteraction: undefined });
	await flush();
	assert.equal(rt.items[0].pending, false);
	assert.equal(rt.items[0].attention, false);
	assert.equal(rt.items[0].read, true);
	assert.ok(rt.items[0].resolvedAt);
	assert.ok(firstOs.closeCount >= 1, "pending OS notification closes when resolved");
	assert.equal(rt.getDockModel().pendingCount, 0);
	assert.equal(env.document.title, "DSH");
	assert.equal(rt.diag.counters.completion, 0);

	// multi-question pending with no cooldown -> alert; direct switch to another pending resolves old + alerts new
	env.patchStatus("s1", { pendingInteraction: question("q1", "要如何处理？", 2) });
	await flush();
	let qitem = rt.items.find((item) => item.pending);
	assert.equal(qitem.kind, "question");
	assert.equal(qitem.title, "2 个问题等待回答");
	assert.equal(qitem.body, "要如何处理？");
	assert.equal(rt.diag.counters.question, 1);
	assert.ok(env.Notification.instances.some((n) => n.options.tag === "dsh-genshin-notifier:pending:s1"));
	// plan-review with localized displayReason on approval
	env.patchStatus("s1", { pendingInteraction: planReview("p1") });
	await flush();
	qitem = rt.items.find((item) => item.pending);
	assert.equal(qitem.kind, "plan-review");
	assert.equal(qitem.title, "计划等待确认");
	assert.ok(qitem.body.includes("step 1"), "plan-review body uses the question detail (DSH AskUserQuestionItem.detail)");
	assert.equal(rt.diag.counters.planReview, 1);
	env.patchStatus("s1", { pendingInteraction: { key: "a2", kind: "approval", toolName: "pwsh" } });
	await flush();
	let a2 = rt.items.find((item) => item.pending);
	assert.equal(a2.title, "等待审批：pwsh");
	assert.equal(a2.body, "工具请求执行，需要你批准");
	env.patchStatus("s1", { pendingInteraction: undefined, running: true });
	await flush();
	assert.equal(rt.getDockModel().pendingCount, 0);

	// completion edge
	env.patchStatus("s1", { running: true, completionUnread: false, completionFailed: false });
	await flush();
	const beforeCompletion = { items: rt.items.length, toasts: rt.toasts.length, os: env.Notification.instances.length, osc: env.AudioContext.instances[0].oscillators.length };
	env.patchStatus("s1", { running: false, completionUnread: false });
	await flush();
	assert.equal(rt.items.length, beforeCompletion.items + 1);
	const c1 = rt.items[0];
	assert.equal(c1.kind, "completion");
	assert.equal(c1.title, "回合结束");
	assert.equal(c1.read, false);
	assert.equal(c1.attention, true);
	assert.equal(rt.diag.counters.completion, 1);
	assert.equal(rt.toasts.length, beforeCompletion.toasts + 1);
	assert.equal(env.Notification.instances.length, beforeCompletion.os + 1);
	assert.equal(env.Notification.instances.at(-1).options.tag, "dsh-genshin-notifier:completion:s1");
	assert.equal(env.AudioContext.instances[0].oscillators.length, beforeCompletion.osc + 2);
	assert.equal(env.document.title, "(1) DSH");
	// duplicate snapshot / manual unread must not add duplicate
	env.patchStatus("s1", { running: false, completionUnread: false });
	await flush();
	env.patchStatus("s1", { running: false, completionUnread: true });
	await flush();
	assert.equal(rt.items.filter((item) => item.kind === "completion").length, 1, "manual unread reuses the recent completion item");
	assert.equal(rt.items[0].read, false);
	// reset unread -> item read, badge clears
	env.patchStatus("s1", { running: false, completionUnread: false });
	await flush();
	assert.equal(rt.items[0].read, true);
	assert.equal(rt.getDockModel().unreadCount, 0);
	assert.equal(env.document.title, "DSH");

	// failed turn -> error alert, host error echo suppressed
	env.patchStatus("s1", { running: true, completionUnread: false });
	await flush();
	env.patchStatus("s1", { running: false, completionUnread: true, completionFailed: true });
	await flush();
	assert.equal(rt.items[0].kind, "error");
	assert.equal(rt.items[0].title, "会话异常");
	assert.equal(rt.diag.counters.error, 1);
	assert.ok(rt.toasts.some((toast) => toast.kind === "error" && toast.sid === "s1"), "newest error toast exists");
	assert.equal(env.Notification.instances.at(-1).options.tag, "dsh-genshin-notifier:error:s1");
	const errorItemCount = rt.items.length;
	env.fireHostError("s1", "同一次错误的补充信息");
	assert.equal(rt.items.length, errorItemCount, "host error echo for the same turn is deduplicated");
	assert.equal(rt.items[0].body, "同一次错误的补充信息", "late host error message backfills the generic error item");
	// 同一轮次的判定不再依赖 4s 时间窗：即使时间戳很旧，只要没进入新一轮就仍是同一次失败
	rt.recentErrors.set("s1", 0);
	env.fireHostError("s1", "同一轮次更晚到达的信息");
	assert.equal(rt.items.length, errorItemCount, "same-turn host error is still deduplicated without a time window");
	assert.equal(rt.items[0].body, "同一轮次更晚到达的信息");
	env.patchStatus("s1", { completionUnread: false, completionFailed: false });
	await flush();
	assert.equal(rt.items[0].read, true);
	// 下一轮 running=true 清除错误标记，下一次失败会重新提醒
	env.patchStatus("s1", { running: true, completionUnread: false, completionFailed: false });
	await flush();
	env.patchStatus("s1", { running: false, completionUnread: true, completionFailed: true });
	await flush();
	assert.equal(rt.items.filter((item) => item.kind === "error" && item.sid === "s1").length, 1, "a new failed turn reuses the session's single turn notice");

	// host error event alone creates error notice for another session
	env.fireHostError("s2", "后台连接异常");
	await flush();
	assert.equal(rt.items[0].kind, "error");
	assert.equal(rt.items[0].body, "后台连接异常");
	assert.equal(rt.items[0].sid, "s2");
	assert.ok(rt.diag.counters.error >= 2);

	// OS notification click opens the session with uiWorkspace (not sessions.open)
	const clickInstance = env.Notification.instances.at(-1);
	env.openedSessions.length = 0;
	clickInstance.click();
	await flush();
	assert.deepEqual(env.openedSessions, ["s2"]);
	assert.equal(rt.diag.os.clicked, 1);
	assert.ok(clickInstance.closeCount >= 1);
	assert.equal(rt.items[0].read, true);

	// empty / invalid status snapshots are tolerated
	const errorsBefore = rt.diag.errors.length;
	rt.onStatusSnapshot(null, false);
	rt.onStatusSnapshot(new Map([["bad", null]]), false);
	assert.ok(rt.diag.errors.length >= errorsBefore + 1);
	assert.equal(env.errors.length, 0, env.errors.map(String).join("; "));
	delete env.ctx.remote; // not used further
}

// ---- 4b. Focused main-view completion stays silent ----
{
	const env = createEnv({
		config: { cooldownMs: 0, volume: 0.5, notify: true },
		permission: "granted",
		sessions: {
			s1: { id: "s1", displayTitle: "当前会话", title: "当前会话", running: false, blank: false, updatedAt: 1, retainedBy: { mainView: 1 } },
			s2: { id: "s2", displayTitle: "后台会话", title: "后台会话", running: false, blank: false, updatedAt: 1, retainedBy: {} }
		}
	});
	const rt = env.runtime;
	env.unlockAudio();
	env.patchStatus("s1", { running: true });
	await flush();
	env.patchStatus("s1", { running: false });
	await flush();
	const focused = rt.items[0];
	assert.equal(focused.kind, "completion");
	assert.equal(focused.read, true, "focused main-view completion is recorded as already read");
	assert.equal(focused.attention, false);
	assert.equal(rt.toasts.length, 0, "focused main-view completion does not toast");
	assert.equal(env.Notification.instances.length, 0, "focused main-view completion sends no OS notification");
	assert.equal(rt.diag.sound.played, 0, "focused main-view completion plays no chime");
	assert.equal(rt.diag.counters.suppressedFocused, 1);
	assert.equal(env.document.title, "DSH");
	// 后台会话照常提醒
	env.patchStatus("s2", { running: true });
	await flush();
	env.patchStatus("s2", { running: false });
	await flush();
	assert.equal(rt.toasts.length, 1);
	assert.equal(env.Notification.instances.length, 1);
	assert.equal(env.Notification.instances.at(-1).title, "后台会话");
	assert.equal(env.Notification.instances.at(-1).options.body, "回合结束");
	assert.equal(rt.diag.sound.played, 1);
	// 主视图会话但页面被隐藏/失焦时仍提醒
	env.patchStatus("s1", { running: true });
	await flush();
	env.document.visibilityState = "hidden";
	env.documentListeners.dispatch("visibilitychange");
	env.patchStatus("s1", { running: false });
	await flush();
	assert.equal(rt.toasts.length, 2, "hidden page alerts even for the main-view session");
	assert.equal(rt.diag.counters.suppressedFocused, 1);
	env.disposeAll();
}

// ---- 4c. Subagent sessions only raise actionable pending alerts ----
{
	const env = createEnv({
		config: { cooldownMs: 0, volume: 0.5, notify: true },
		permission: "granted",
		sessions: {
			sub: { id: "sub", displayTitle: "子代理", title: "子代理", running: false, blank: false, updatedAt: 1, retainedBy: {}, origin: "subagent", parentId: "main" },
			main: { id: "main", displayTitle: "主会话", title: "主会话", running: false, blank: false, updatedAt: 1, retainedBy: {} }
		}
	});
	const rt = env.runtime;
	env.unlockAudio();
	// 子代理完成：不提醒、不入通知中心
	env.patchStatus("sub", { running: true });
	await flush();
	env.patchStatus("sub", { running: false, completionUnread: true });
	await flush();
	assert.equal(rt.items.length, 0, "subagent completion is ignored");
	assert.equal(rt.toasts.length, 0);
	assert.equal(env.Notification.instances.length, 0);
	assert.equal(rt.diag.sound.played, 0);
	// 子代理异常事件：不提醒
	env.fireHostError("sub", "子代理错误");
	await flush();
	assert.equal(rt.items.length, 0, "subagent error event is ignored");
	assert.equal(rt.toasts.length, 0);
	// 子代理仍需人工处理的待办照常提醒
	env.patchStatus("sub", { running: true, pendingInteraction: approval("a1") });
	await flush();
	assert.equal(rt.getDockModel().pendingCount, 1);
	assert.equal(rt.toasts.length, 1);
	assert.equal(rt.diag.sound.played, 1);
	assert.equal(env.Notification.instances.length, 1);
	env.patchStatus("sub", { pendingInteraction: undefined, running: true });
	await flush();
	env.patchStatus("sub", { pendingInteraction: undefined, running: false, completionUnread: true });
	await flush();
	assert.equal(rt.items.filter((item) => item.kind === "completion" || item.kind === "error").length, 0);
	// 普通会话照常
	env.patchStatus("main", { running: true });
	await flush();
	env.patchStatus("main", { running: false });
	await flush();
	assert.equal(rt.items[0].kind, "completion");
	assert.equal(rt.toasts.length, 1);
	assert.equal(env.Notification.instances.length, 2);
	env.disposeAll();
}

// ---- 5. Quiet hours, alertKinds, cooldown, baseline unread ----
{
	// baseline pending and unread are shown quietly (no chime/OS/toast)
	const env = createEnv({
		config: { cooldownMs: 0, volume: 0.5 },
		permission: "granted",
		status: {
			s1: status(true, approval("a0", "bash", "启动时已存在"), false, false),
			s2: status(false, undefined, true, false)
		}
	});
	const rt = env.runtime;
	assert.equal(rt.items.length, 2);
	assert.equal(rt.getDockModel().pendingCount, 1);
	assert.equal(rt.getDockModel().unreadCount, 1);
	assert.equal(env.document.title, "(2) DSH");
	assert.equal(env.Notification.instances.length, 0, "baseline is quiet");
	assert.equal(rt.toasts.length, 0);
	assert.equal(rt.diag.sound.attempt, 0);
	env.patchStatus("s1", { pendingInteraction: undefined, running: true });
	await flush();
	assert.equal(rt.getDockModel().pendingCount, 0);
	assert.equal(rt.getDockModel().unreadCount, 1);
	env.disposeAll();

	// quiet hours and alertKinds
	const env2 = createEnv({
		config: { cooldownMs: 0, volume: 0.5, quiet: quietWindowAroundNow(), alertKinds: ["approval"] },
		permission: "granted"
	});
	const rt2 = env2.runtime;
	env2.unlockAudio();
	env2.patchStatus("s1", { running: true });
	env2.patchStatus("s1", { pendingInteraction: approval("a1") });
	await flush();
	assert.equal(rt2.items.length, 1);
	assert.equal(rt2.getDockModel().pendingCount, 1, "quiet hours still update dock and badge");
	assert.equal(env2.document.title, "(1) DSH");
	assert.equal(env2.Notification.instances.length, 0);
	assert.equal(rt2.toasts.length, 0);
	assert.equal(env2.AudioContext.instances[0].oscillators.length, 0);
	assert.ok(rt2.diag.counters.suppressedQuiet >= 1);
	env2.patchStatus("s1", { pendingInteraction: undefined, running: true });
	await flush();
	// question is filtered by alertKinds
	env2.patchStatus("s1", { pendingInteraction: question("q1") });
	await flush();
	assert.equal(rt2.getDockModel().pendingCount, 0);
	assert.equal(rt2.trackedPending.get("s1").itemId, null);
	env2.patchStatus("s1", { pendingInteraction: undefined });
	// enabling a kind later works for the next request
	env2.setConfig("alertKinds", ["approval", "question"]);
	env2.patchStatus("s1", { pendingInteraction: approval("a2") });
	await flush();
	assert.equal(rt2.getDockModel().pendingCount, 1);
	env2.disposeAll();

	// cooldown: history still added, channels suppressed for the window
	const env3 = createEnv({ config: { cooldownMs: 60000, volume: 0.5, notify: true }, permission: "granted" });
	const rt3 = env3.runtime;
	env3.unlockAudio();
	env3.patchStatus("s1", { running: true });
	env3.patchStatus("s1", { running: false });
	await flush();
	assert.equal(rt3.items.length, 1);
	const counts = { toasts: rt3.toasts.length, os: env3.Notification.instances.length, osc: env3.AudioContext.instances[0].oscillators.length };
	env3.patchStatus("s1", { running: true });
	await flush();
	env3.patchStatus("s1", { running: false });
	await flush();
	assert.equal(rt3.items.length, 1, "a suppressed alert still updates the session's single turn row");
	assert.equal(rt3.items[0].read, false);
	assert.equal(rt3.toasts.length, counts.toasts);
	assert.equal(env3.Notification.instances.length, counts.os);
	assert.equal(env3.AudioContext.instances[0].oscillators.length, counts.osc);
	assert.ok(rt3.diag.counters.suppressedCooldown >= 1);
	env3.setConfig("cooldownMs", 0);
	env3.patchStatus("s1", { running: true });
	await flush();
	env3.patchStatus("s1", { running: false });
	await flush();
	assert.equal(rt3.items.length, 1);
	assert.equal(rt3.toasts.length, Math.min(counts.toasts + 1, 4), "new alert adds a toast while respecting the 4-toast cap");
	assert.equal(env3.Notification.instances.length, counts.os + 1);
	env3.disposeAll();

	// pending 冷却按请求 key 计算：快速到来的新请求不会被上一请求的冷却静音
	const env4 = createEnv({ config: { cooldownMs: 60000, volume: 0.5 }, permission: "granted" });
	const rt4 = env4.runtime;
	env4.unlockAudio();
	env4.patchStatus("s1", { running: true, pendingInteraction: approval("a1") });
	await flush();
	env4.patchStatus("s1", { pendingInteraction: undefined, running: true });
	await flush();
	const beforeNewPending = { toasts: rt4.toasts.length, played: rt4.diag.sound.played };
	env4.patchStatus("s1", { pendingInteraction: approval("a2") });
	await flush();
	assert.equal(rt4.toasts.length, beforeNewPending.toasts + 1, "a new pending request alerts despite the same-kind cooldown");
	assert.equal(rt4.diag.sound.played, beforeNewPending.played + 1);
	assert.equal(rt4.items.filter((item) => item.pending).length, 1);
	env4.disposeAll();
}

// ---- 6. OS permission, unattended escalation, no permission warning spam ----
{
	// 默认 OS 模式是“仅后台”：前台不发送系统通知，失焦/隐藏后才发送
	const envDefault = createEnv({ config: { cooldownMs: 0, volume: 0.5 }, permission: "granted", hasFocus: true });
	const rtDefault = envDefault.runtime;
	envDefault.patchStatus("s1", { running: true, pendingInteraction: approval("a1") });
	await flush();
	assert.equal(envDefault.Notification.instances.length, 0, "default OS mode is silent while the page is focused");
	assert.equal(rtDefault.toasts.length, 1, "in-page channels still fire in background-only mode");
	envDefault.hasFocus = false;
	envDefault.patchStatus("s1", { pendingInteraction: undefined, running: true });
	await flush();
	envDefault.patchStatus("s1", { pendingInteraction: approval("a2") });
	await flush();
	assert.equal(envDefault.Notification.instances.length, 1, "default OS mode sends once the page is unattended");
	envDefault.disposeAll();

	// default permission + unattended -> one persistent warning, no OS call
	const env = createEnv({ config: { cooldownMs: 0, volume: 0.5 }, permission: "default", visibility: "hidden", hasFocus: false });
	const rt = env.runtime;
	rt.onStatusSnapshot(new Map([["s1", status(true, approval("a1"), false, false)]]), false);
	await flush();
	assert.equal(env.Notification.instances.length, 0);
	assert.equal(rt.diag.os.skipPermission, 1);
	const warning = rt.items.find((item) => item.kind === "warning");
	assert.ok(warning, "unattended escalation failure should leave one persistent warning");
	assert.equal(warning.title, "系统通知未授权");
	assert.equal(warning.attention, true);
	rt.onStatusSnapshot(new Map([["s1", status(true, approval("a1"), false, false)], ["s2", status(true, approval("a2"), false, false)]]), false);
	await flush();
	assert.equal(rt.items.filter((item) => item.kind === "warning").length, 1, "warning is shown only once per problem");
	// explicit permission request -> granted, test notification succeeds
	const requested = await rt.requestPermission();
	assert.equal(requested, "granted");
	assert.equal(env.Notification.requestCount, 1);
	const result = await rt.testOsNotification();
	assert.equal(result.ok, true);
	assert.ok(env.Notification.instances.some((n) => n.options.tag === "dsh-genshin-notifier:test"));
	// test failure path
	env.Notification.denyRequests = true;
	env.Notification.permission = "default";
	const denied = await rt.testOsNotification();
	assert.equal(denied.ok, false);
	assert.ok(denied.message.includes("未授权"));
	env.disposeAll();

	// notify off + attended -> skip; hidden + escalate -> send
	const env2 = createEnv({ config: { cooldownMs: 0, volume: 0.5, notify: false, escalateOnHidden: true }, permission: "granted", hasFocus: true });
	const rt2 = env2.runtime;
	env2.patchStatus("s1", { running: true, pendingInteraction: approval("a1") });
	await flush();
	assert.equal(env2.Notification.instances.length, 0);
	assert.equal(rt2.diag.os.skipDisabled, 1);
	env2.patchStatus("s2", { running: true });
	env2.document.visibilityState = "hidden";
	env2.documentListeners.dispatch("visibilitychange");
	env2.patchStatus("s2", { pendingInteraction: approval("a2") });
	await flush();
	assert.equal(env2.Notification.instances.length, 1, "hidden page escalates even when notify=false");
	assert.ok(env2.Notification.instances[0].options.tag.endsWith("pending:s2"));
	// escalate off -> no OS at all
	const env3 = createEnv({ config: { cooldownMs: 0, volume: 0.5, notify: false, escalateOnHidden: false }, permission: "granted", hasFocus: false });
	const rt3 = env3.runtime;
	env3.patchStatus("s1", { running: true, pendingInteraction: approval("a1") });
	await flush();
	assert.equal(env3.Notification.instances.length, 0);
	assert.equal(rt3.diag.os.skipDisabled, 1);
	// completionNotify off suppresses completion OS, pending OS still works
	const env4 = createEnv({ config: { cooldownMs: 0, volume: 0.5, completionNotify: false, notify: true }, permission: "granted" });
	env4.patchStatus("s1", { running: true });
	await flush();
	env4.patchStatus("s1", { running: false });
	await flush();
	assert.equal(env4.Notification.instances.length, 0);
	assert.equal(env4.runtime.items[0].kind, "completion");
	env4.disposeAll();
	env3.disposeAll();
	env2.disposeAll();
}

// ---- 7. Audio gesture gating, test sound, volume 0 ----
{
	const env = createEnv({ config: { cooldownMs: 0, volume: 0.5, sound: true, notify: true }, permission: "granted" });
	const rt = env.runtime;
	env.patchStatus("s1", { running: true, pendingInteraction: approval("a1") });
	await flush();
	assert.equal(env.AudioContext.instances.length, 0, "no AudioContext before a user gesture");
	assert.equal(rt.diag.sound.played, 0);
	assert.ok(rt.diag.sound.blocked >= 1);
	assert.equal(env.Notification.instances.length, 1, "other channels still fire without audio");
	env.unlockAudio();
	await flush();
	assert.equal(env.AudioContext.instances.length, 1);
	assert.equal(env.AudioContext.instances[0].state, "running");
	// 已解锁且音频运行时，后续 pointerdown 不应再次触发运行时 emit
	let ticks = 0;
	const offTick = rt.subscribe(() => { ticks += 1; });
	env.unlockAudio();
	env.unlockAudio();
	assert.equal(ticks, 0, "repeat pointerdown after unlock must not emit again");
	offTick();
	env.patchStatus("s2", { running: true, pendingInteraction: question("q2") });
	await flush();
	assert.equal(rt.diag.sound.played, 1);
	assert.equal(env.AudioContext.instances[0].oscillators.length, 2);
	// explicit test chime works even if sound is disabled
	env.setConfig("sound", false);
	const test = await rt.testSound();
	assert.equal(test.ok, true);
	assert.equal(rt.diag.sound.played, 2);
	// volume zero -> no tone, blocked feedback
	env.setConfig("volume", 0);
	const silent = await rt.testSound();
	assert.equal(silent.ok, false);
	// resume 失败时只有真正排程成功才反馈成功
	env.setConfig("volume", 0.5);
	const ac = env.AudioContext.instances[0];
	ac.state = "suspended";
	ac.resume = function () { return Promise.reject(new Error("resume denied")); };
	const blocked = await rt.testSound();
	assert.equal(blocked.ok, false);
	assert.ok(rt.diag.sound.lastError.includes("resume denied"));
	env.disposeAll();
	assert.equal(env.AudioContext.instances[0].closed, true, "audio context is closed on dispose");
}

// ---- 8. Connection reset: initial connect ignored, reconnect alerts ----
{
	const env = createEnv({ config: { cooldownMs: 0 } });
	const rt = env.runtime;
	env.fireConnectionReset();
	await flush();
	assert.equal(rt.items.length, 0, "initial connection/reset must not claim connection was restored");
	assert.equal(rt.toasts.length, 0);
	env.fireConnectionReset();
	await flush();
	assert.equal(rt.items.length, 1);
	assert.equal(rt.items[0].kind, "connection");
	assert.equal(rt.diag.counters.connection, 1);
	assert.equal(rt.toasts.length, 1);
	// 插件在已连接后热启用：第一次 reset 就是重连
	const env2 = createEnv({ config: { cooldownMs: 0 }, connectionState: "connected" });
	const rt2 = env2.runtime;
	env2.fireConnectionReset();
	await flush();
	assert.equal(rt2.items.length, 1);
	assert.equal(rt2.items[0].kind, "connection");
	// 热启用时连接仍在进行中，下一次 reset 也是恢复而不是首次连接
	const env3 = createEnv({ config: { cooldownMs: 0 }, connectionState: "connecting" });
	const rt3 = env3.runtime;
	env3.fireConnectionReset();
	await flush();
	assert.equal(rt3.items.length, 1);
	env3.disposeAll();
	env.disposeAll();
	env2.disposeAll();
}

// ---- 9. UI: settings form staged save, validation, conflict, test feedback ----
{
	const env = createEnv({
		config: { volume: 0.3, sound: true, cooldownMs: 5000 },
		permission: "default",
		formRevision: 7,
		autoApply: false
	});
	env.start();
	const rt = env.runtime;
	const reg = findRegistration(env, "plugins.bundle.config");
	assert.ok(reg);
	const ui = env.mount(reg.component, { view: "page" });
	await ui.flush();
	let tree = ui.tree;
	assert.ok(findAll(tree, (n) => n.type === "div" && n.props.className === "hn-card").length === 1);
	const switches = () => findAll(ui.tree, (n) => n.type === "button" && n.props.role === "switch");
	assert.ok(switches().length >= 11, "expected at least 11 switches, got " + switches().length);
	const saveButton = () => findAll(ui.tree, (n) => n.type === "button" && n.props.className === "hn-save")[0];
	assert.equal(saveButton().props.disabled, true, "save disabled before edits");
	// toggle "sound" switch
	const soundSwitch = findAll(ui.tree, (n) => n.type === "button" && n.props.role === "switch" && n.props["aria-labelledby"] === "hn-sound")[0];
	assert.ok(soundSwitch, "sound switch exists");
	soundSwitch.props.onClick();
	await ui.flush();
	assert.equal(saveButton().props.disabled, false, "save enabled after an edit");
	assert.ok(textOf(ui.tree).includes("有未保存的更改"));
	// save -> config form mutate with exact revision and one op
	saveButton().props.onClick();
	await ui.flush();
	assert.equal(env.formMutations.length, 1);
	assert.equal(env.formMutations[0].expectedRevision, 7);
	assert.deepEqual(env.formMutations[0].ops, [{ op: "set", path: ["sound"], value: false }]);
	assert.equal(rt.getConfig().sound, false);
	assert.equal(env.refs.sound.get(), false);
	assert.ok(textOf(ui.tree).includes("已保存"));
	assert.equal(saveButton().props.disabled, true);

	// volume range + quiet enable/validation + save
	const volumeInput = findAll(ui.tree, (n) => n.type === "input" && n.props.type === "range")[0];
	volumeInput.props.onChange({ target: { value: "0.55" } });
	await ui.flush();
	const quietSwitch = findAll(ui.tree, (n) => n.type === "button" && n.props.role === "switch" && n.props["aria-labelledby"] === "hn-quiet")[0];
	assert.ok(quietSwitch);
	quietSwitch.props.onClick();
	await ui.flush();
	let timeInputs = findAll(ui.tree, (n) => n.type === "input" && n.props.type === "time");
	assert.equal(timeInputs.length, 2, "quiet time inputs appear when enabled");
	timeInputs[0].props.onChange({ target: { value: "" } });
	await ui.flush();
	assert.equal(saveButton().props.disabled, true, "invalid empty quiet time blocks save");
	assert.ok(textOf(ui.tree).includes("时间格式应为 HH:mm"));
	timeInputs = findAll(ui.tree, (n) => n.type === "input" && n.props.type === "time");
	timeInputs[0].props.onChange({ target: { value: "22:30" } });
	timeInputs = findAll(ui.tree, (n) => n.type === "input" && n.props.type === "time");
	timeInputs[1].props.onChange({ target: { value: "07:15" } });
	await ui.flush();
	assert.equal(saveButton().props.disabled, false);
	saveButton().props.onClick();
	await ui.flush();
	const savedOps = env.formMutations[1].ops;
	assert.deepEqual(savedOps.find((op) => op.path[0] === "volume"), { op: "set", path: ["volume"], value: 0.55 });
	assert.deepEqual(savedOps.find((op) => op.path[0] === "quiet"), { op: "set", path: ["quiet"], value: { enabled: true, start: "22:30", end: "07:15" } });
	assert.deepEqual(clone(env.refs.quiet.get()), { enabled: true, start: "22:30", end: "07:15" });

	// alertKinds checkbox
	const kindInputs = () => findAll(ui.tree, (n) => n.type === "input" && n.props.type === "checkbox");
	assert.equal(kindInputs().length, 3);
	// uncheck "question" (third)
	kindInputs()[2].props.onChange({ target: { checked: false } });
	await ui.flush();
	saveButton().props.onClick();
	await ui.flush();
	assert.deepEqual(env.formMutations[2].ops, [{ op: "set", path: ["alertKinds"], value: ["approval", "plan-review"] }]);

	// cooldown validation and save
	const numberInput = () => findAll(ui.tree, (n) => n.type === "input" && n.props.type === "number")[0];
	numberInput().props.onChange({ target: { value: "" } });
	await ui.flush();
	assert.equal(saveButton().props.disabled, true);
	assert.ok(textOf(ui.tree).includes("冷却时间需为不小于 0 的数字"));
	numberInput().props.onChange({ target: { value: "2500" } });
	await ui.flush();
	assert.equal(saveButton().props.disabled, false);
	saveButton().props.onClick();
	await ui.flush();
	assert.deepEqual(env.formMutations[3].ops, [{ op: "set", path: ["cooldownMs"], value: 2500 }]);
	assert.equal(env.refs.cooldownMs.get(), 2500);

	// conflict: keep draft dirty, show message, retry applies against latest revision
	env.mutateMode = "conflict";
	const dockSwitch = findAll(ui.tree, (n) => n.type === "button" && n.props.role === "switch" && n.props["aria-labelledby"] === "hn-dock")[0];
	dockSwitch.props.onClick();
	await ui.flush();
	saveButton().props.onClick();
	await ui.flush();
	assert.ok(textOf(ui.tree).includes("配置已在其他窗口更新"));
	assert.ok(textOf(ui.tree).includes("未保存的更改已丢弃"));
	assert.equal(saveButton().props.disabled, true, "conflict discards the stale draft instead of silently overwriting other fields");
	assert.equal(env.formState.revision, 12);
	const rangeAfterConflict = findAll(ui.tree, (n) => n.type === "input" && n.props.type === "range")[0];
	assert.equal(rangeAfterConflict.props.value, "0.9", "form reloads the latest accepted values after conflict");
	env.mutateMode = "ok";
	const beforeRetry = env.formMutations.length;
	const dockSwitchAgain = findAll(ui.tree, (n) => n.type === "button" && n.props.role === "switch" && n.props["aria-labelledby"] === "hn-dock")[0];
	dockSwitchAgain.props.onClick();
	await ui.flush();
	saveButton().props.onClick();
	await ui.flush();
	assert.equal(env.formMutations.length, beforeRetry + 1);
	assert.equal(env.formMutations.at(-1).expectedRevision, 12, "retry uses latest revision after conflict recovery");
	assert.deepEqual(env.formMutations.at(-1).ops, [{ op: "set", path: ["dock"], value: false }]);
	assert.equal(env.refs.dock.get(), false);
	assert.ok(textOf(ui.tree).includes("已保存"));

	// test sound + test OS buttons show inline feedback; default permission becomes granted
	const testSoundButton = () => findByText(ui.tree, (n) => n.type === "button", "试听提示音");
	const testOsButton = () => findByText(ui.tree, (n) => n.type === "button", "发送测试系统通知");
	assert.ok(testSoundButton(), "test sound button exists");
	testSoundButton().props.onClick();
	await ui.flush();
	assert.ok(textOf(ui.tree).includes("已播放试听提示音"));
	testOsButton().props.onClick();
	await ui.flush();
	assert.ok(textOf(ui.tree).includes("已发送测试系统通知"));
	assert.equal(env.Notification.permission, "granted");
	assert.ok(env.Notification.instances.some((n) => n.options.tag === "dsh-genshin-notifier:test"));
	// after permission granted, request button is gone
	assert.ok(!textOf(ui.tree).includes("申请系统通知权限"));
	ui.unmount();

	// discard resets draft
	const ui2 = env.mount(reg.component, { view: "page" });
	await ui2.flush();
	const badgeSwitch = findAll(ui2.tree, (n) => n.type === "button" && n.props.role === "switch" && n.props["aria-labelledby"] === "hn-badge")[0];
	badgeSwitch.props.onClick();
	await ui2.flush();
	const discard = findByText(ui2.tree, (n) => n.type === "button", "放弃更改");
	assert.ok(discard && discard.props.disabled === false);
	discard.props.onClick();
	await ui2.flush();
	const save2 = findAll(ui2.tree, (n) => n.type === "button" && n.props.className === "hn-save")[0];
	assert.equal(save2.props.disabled, true);
	ui2.unmount();

	// summary view
	const summary = env.mount(reg.component, { view: "summary" });
	await summary.flush();
	assert.ok(textOf(summary.tree).includes("提醒通道"));
	assert.ok(textOf(summary.tree).includes("系统通知"));
	summary.unmount();

	// unavailable / read-only
	const envU = createEnv({ formStatus: "unavailable" });
	const uiU = envU.mount(findRegistration(envU, "plugins.bundle.config").component, { view: "page" });
	await uiU.flush();
	assert.ok(textOf(uiU.tree).includes("当前部署没有提供通知配置"));
	uiU.unmount();
	envU.disposeAll();
	const envR = createEnv({ readOnly: true });
	const uiR = envR.mount(findRegistration(envR, "plugins.bundle.config").component, { view: "page" });
	await uiR.flush();
	assert.ok(textOf(uiR.tree).includes("当前配置为只读"));
	const saveR = findAll(uiR.tree, (n) => n.type === "button" && n.props.className === "hn-save")[0];
	assert.equal(saveR.props.disabled, true);
	uiR.unmount();
	envR.disposeAll();
	ui.unmount();
	env.disposeAll();
	assert.equal(env.errors.length, 0, env.errors.map(String).join("; "));
}

// ---- 9b. OS notification mode tri-state ----
{
	const env = createEnv({ autoApply: false, permission: "granted", formRevision: 3 });
	env.start();
	const reg = findRegistration(env, "plugins.bundle.config");
	const ui = env.mount(reg.component, { view: "page" });
	await ui.flush();
	const radios = () => findAll(ui.tree, (n) => n.type === "input" && n.props.type === "radio");
	const checked = () => radios().filter((r) => r.props.checked).map((r) => r.props.value);
	const saveButton = () => findAll(ui.tree, (n) => n.type === "button" && n.props.className === "hn-save")[0];
	assert.equal(radios().length, 3);
	assert.deepEqual(checked(), ["background"], "default OS mode is background-only");
	radios().find((r) => r.props.value === "off").props.onChange({ target: { checked: true } });
	await ui.flush();
	saveButton().props.onClick();
	await ui.flush();
	assert.deepEqual(env.formMutations.at(-1).ops, [{ op: "set", path: ["escalateOnHidden"], value: false }]);
	assert.equal(env.refs.notify.get(), false);
	assert.equal(env.refs.escalateOnHidden.get(), false);
	radios().find((r) => r.props.value === "always").props.onChange({ target: { checked: true } });
	await ui.flush();
	saveButton().props.onClick();
	await ui.flush();
	assert.deepEqual(env.formMutations.at(-1).ops, [
		{ op: "set", path: ["notify"], value: true },
		{ op: "set", path: ["escalateOnHidden"], value: true }
	]);
	assert.deepEqual(checked(), ["always"]);
	ui.unmount();
	env.disposeAll();
}

// ---- 10. UI: overlay dock, pending ignore, history read/clear, toasts ----
{
	const env = createEnv({
		config: { cooldownMs: 0, volume: 0.5, diagnostics: false },
		permission: "granted",
		sessions: { s1: { id: "s1", displayTitle: "会话一", title: "会话一", running: false, blank: false, updatedAt: 1, retainedBy: {} } }
	});
	const rt = env.runtime;
	env.unlockAudio();
	const overlayReg = findRegistration(env, "shell.overlay");
	const ui = env.mount(overlayReg.component, {});
	await ui.flush();
	const bell = () => findAll(ui.tree, (n) => n.type === "button" && String(n.props.className).includes("hn-dock-bell"))[0];
	assert.ok(bell());
	assert.equal(bell().props["aria-expanded"], false);
	// pending + completion for UI
	env.patchStatus("s1", { running: true, pendingInteraction: approval("a1") });
	await ui.flush();
	assert.ok(textOf(ui.tree).includes("等待审批：bash"));
	const toast = findAll(ui.tree, (n) => n.type === "div" && n.props.className === "hn-toast")[0];
	assert.ok(toast);
	assert.equal(ui.tree.props.className, "hn-overlay");
	// expand dock
	bell().props.onClick();
	await ui.flush();
	assert.equal(bell().props["aria-expanded"], true);
	assert.ok(textOf(ui.tree).includes("通知中心"));
	assert.ok(textOf(ui.tree).includes("待处理"));
	assert.ok(!textOf(ui.tree).includes("收起"), "panel header no longer renders a collapse text button");
	assert.ok(!textOf(ui.tree).includes("最近"), "recent section label is omitted when there are only pending items");
	assert.ok(textOf(ui.tree).includes("审批会话") === false);
	assert.ok(textOf(ui.tree).includes("会话一"));
	// open session through the row itself
	const goButton = findAll(ui.tree, (n) => n.type === "button" && n.props.className === "hn-entry-main")[0];
	assert.ok(goButton);
	goButton.props.onClick();
	await ui.flush();
	assert.deepEqual(env.openedSessions, ["s1"]);
	assert.equal(bell().props["aria-expanded"], false, "navigating collapses the panel");
	assert.equal(rt.getDockModel().pendingCount, 1, "pending remains until resolved");
	// expand again, ignore pending -> removed, remains acknowledged for same key
	bell().props.onClick();
	await ui.flush();
	const ignoreButton = findByText(ui.tree, (n) => n.type === "button" && n.props.className === "hn-entry-action", "忽略");
	assert.ok(ignoreButton);
	ignoreButton.props.onClick();
	await ui.flush();
	assert.equal(rt.getDockModel().pendingCount, 0);
	assert.equal(env.document.title, "DSH");
	const tracked = rt.trackedPending.get("s1");
	assert.ok(tracked && tracked.itemId === null);
	// same pending snapshot does not re-create the ignored item
	env.patchStatus("s1", { pendingInteraction: approval("a1") });
	await ui.flush();
	assert.equal(rt.getDockModel().pendingCount, 0);
	// resolve old pending, then a new pending alerts again
	env.patchStatus("s1", { pendingInteraction: undefined, running: true });
	await flush();
	env.patchStatus("s1", { pendingInteraction: question("q2") });
	await ui.flush();
	assert.equal(rt.getDockModel().pendingCount, 1);
	// resolve pending and add completion -> unread history + pending; test mark all read keeps pending
	env.patchStatus("s1", { pendingInteraction: undefined, running: true });
	await flush();
	env.patchStatus("s1", { running: false });
	await ui.flush();
	let model = rt.getDockModel();
	assert.equal(model.pendingCount, 0);
	assert.equal(model.unreadCount, 1);
	assert.equal(env.document.title, "(1) DSH");
	// mark all read via panel header
	if (bell().props["aria-expanded"] !== true) { bell().props.onClick(); await ui.flush(); }
	const historyRow = findAll(ui.tree, (n) => {
		if (n.type !== "div") return false;
		const classes = String(n.props.className).split(/\s+/);
		return classes.indexOf("hn-entry") >= 0 && classes.indexOf("hn-entry-pending") < 0;
	})[0];
	assert.ok(historyRow);
	const historyText = textOf(historyRow);
	assert.ok(historyText.includes("会话一"), "history row headline shows the session name");
	assert.ok(historyText.includes("回合结束"), "history row meta keeps the event kind");
	assert.ok(!historyText.includes("会话回合已结束，等待你的输入"), "generic completion body is hidden in the panel");
	const markAll = findAll(ui.tree, (n) => n.type === "button" && n.props.className === "hn-iconbtn" && n.props["aria-label"] === "全部已读")[0];
	assert.ok(markAll);
	markAll.props.onClick();
	await ui.flush();
	assert.equal(rt.getDockModel().unreadCount, 0);
	assert.equal(env.document.title, "DSH");
	// toast click opens session (already tested), toast close removes only that toast
	env.patchStatus("s2", { running: true, pendingInteraction: approval("a2") });
	await ui.flush();
	const toastsBefore = rt.toasts.length;
	const closeToast = findAll(ui.tree, (n) => n.type === "button" && String(n.props.className).includes("hn-toast-close"))[0];
	assert.ok(closeToast);
	closeToast.props.onClick({ stopPropagation() {} });
	await ui.flush();
	assert.equal(rt.toasts.length, toastsBefore - 1);
	// clear history leaves active pending
	const clearButton = findAll(ui.tree, (n) => n.type === "button" && n.props.className === "hn-iconbtn" && n.props["aria-label"] === "清空记录")[0];
	assert.ok(clearButton);
	clearButton.props.onClick();
	await ui.flush();
	assert.equal(rt.getDockModel().recent.length, 0);
	assert.ok(rt.getDockModel().pendingCount >= 1, "active pending items survive clear history");
	assert.equal(findAll(ui.tree, (n) => n.type === "button" && n.props["aria-label"] === "清空记录").length, 0, "clear action hides when no recent items remain");
	env.documentListeners.dispatch("pointerdown", { target: {} });
	await ui.flush();
	assert.equal(bell().props["aria-expanded"], false, "pointerdown outside the dock collapses the panel");
	ui.unmount();
	env.disposeAll();
	assert.equal(env.errors.length, 0, env.errors.map(String).join("; "));
}

// ---- 10b. Single turn row per session, 12h read TTL, error row display ----
{
	const env = createEnv({
		config: { cooldownMs: 0, volume: 0.5, notify: true },
		permission: "granted",
		sessions: { s1: { id: "s1", displayTitle: "会话一", title: "会话一", running: false, blank: false, updatedAt: 1, retainedBy: {} } }
	});
	const rt = env.runtime;
	env.patchStatus("s1", { running: true });
	await flush();
	env.patchStatus("s1", { running: false });
	await flush();
	const first = rt.items[0];
	assert.equal(first.kind, "completion");
	// 同一会话重复完成：复用同一条记录并置顶
	env.patchStatus("s1", { running: true });
	await flush();
	env.patchStatus("s1", { running: false });
	await flush();
	assert.equal(rt.items.filter((item) => item.kind === "completion" && item.sid === "s1").length, 1, "repeat completion reuses the single turn row");
	assert.equal(rt.items[0], first);
	// 已读且超过 12 小时 -> 不在最近列表展示；未读始终展示
	first.read = true;
	first.attention = false;
	assert.equal(rt.getDockModel().recent.length, 1, "fresh read completion is shown");
	first.ts = Date.now() - 13 * 60 * 60 * 1000;
	assert.equal(rt.getDockModel().recent.length, 0, "read items older than 12h are hidden");
	first.read = false;
	first.attention = true;
	assert.equal(rt.getDockModel().recent.length, 1, "unread items are always shown");
	// 异常复用同一行并把正文换成错误消息
	env.fireHostError("s1", "出错了");
	assert.equal(rt.items.filter((item) => item.sid === "s1" && (item.kind === "completion" || item.kind === "error")).length, 1, "error replaces the session's previous completion row");
	assert.equal(rt.items[0].kind, "error");
	assert.equal(rt.items[0].body, "出错了");
	const ui = env.mount(findRegistration(env, "shell.overlay").component, {});
	await ui.flush();
	const toastNodes = findAll(ui.tree, (n) => n.type === "div" && n.props.className === "hn-toast");
	const completionToast = toastNodes.find((node) => textOf(node).includes("回合结束"));
	assert.ok(completionToast, "completion toast is rendered");
	const completionToastText = textOf(completionToast);
	assert.ok(completionToastText.includes("会话一"), "completion toast headline shows the session name");
	assert.ok(!completionToastText.includes("会话回合已结束，等待你的输入"), "completion toast hides the generic body");
	const errorToast = toastNodes.find((node) => textOf(node).includes("会话异常"));
	assert.ok(errorToast, "error toast is rendered");
	const errorToastText = textOf(errorToast);
	assert.ok(errorToastText.includes("会话一"));
	assert.ok(errorToastText.includes("出错了"), "error toast keeps the error message");
	const errorOs = env.Notification.instances.at(-1);
	assert.equal(errorOs.title, "会话一");
	assert.equal(errorOs.options.body, "出错了", "error OS notification keeps the session title and error message");
	const bell = findAll(ui.tree, (n) => n.type === "button" && String(n.props.className).includes("hn-dock-bell"))[0];
	bell.props.onClick();
	await ui.flush();
	const row = findAll(ui.tree, (n) => n.type === "div" && String(n.props.className).split(/\s+/).indexOf("hn-entry") >= 0)[0];
	assert.ok(row);
	const text = textOf(row);
	assert.ok(text.includes("会话一"));
	assert.ok(text.includes("会话异常"));
	assert.ok(text.includes("出错了"), "error rows keep the error message as body");
	ui.unmount();
	env.disposeAll();
}

// ---- 11. Simulation API & cleanup ----
{
	const env = createEnv({ config: { cooldownMs: 0, volume: 0.5, notify: true }, permission: "granted" });
	const rt = env.runtime;
	env.unlockAudio();
	const sim = env.sandbox.window.__NOTIFIER_SIM__;
	assert.ok(sim && typeof sim.pending === "function");
	sim.pending("approval", "模拟审批");
	await flush();
	assert.equal(rt.getDockModel().pendingCount, 1);
	assert.equal(rt.items[0].sid, "sim-notifier");
	assert.equal(env.Notification.instances.at(-1).options.tag, "dsh-genshin-notifier:pending:sim-notifier");
	sim.idle();
	await flush();
	assert.equal(rt.items.filter((item) => item.kind === "completion").length, 0, "sim idle is suppressed while a pending item exists");
	sim.clear();
	await flush();
	assert.equal(rt.getDockModel().pendingCount, 0);
	sim.idle();
	await flush();
	assert.equal(rt.items[0].kind, "completion");
	sim.error("模拟错误");
	await flush();
	assert.equal(rt.items[0].kind, "error");
	// click toast / go on sim does not call uiWorkspace and does not throw
	const openedBefore = env.openedSessions.length;
	assert.equal(rt.openSession("sim-notifier"), true);
	assert.equal(env.openedSessions.length, openedBefore);
	sim.reset();
	await flush();
	assert.equal(rt.items.filter((item) => item.sid === "sim-notifier").length, 0);
	env.disposeAll();
	assert.equal(env.sandbox.window.__NOTIFIER_SIM__, undefined);
}

// ---- 12. Diagnostics error ring & open failure resilience ----
{
	const env = createEnv({ config: { diagnostics: true }, failOpen: true });
	const rt = env.runtime;
	env.patchStatus("s1", { running: true, pendingInteraction: approval("a1") });
	await flush();
	assert.equal(rt.openSession("s1"), false);
	assert.equal(rt.items[0].kind, "warning");
	assert.equal(rt.items[0].title, "无法打开会话");
	assert.equal(rt.items[0].attention, true);
	assert.ok(rt.toasts.some((toast) => toast.title === "无法打开会话"), "open failure keeps a visible toast notice");
	assert.equal(rt.openSession(""), false);
	assert.equal(rt.openSession(null), false);
	assert.ok(rt.diag.errors.some((error) => error.where === "open-session"));
	for (let i = 0; i < 30; i += 1) rt.recordError("ring", new Error("e" + i));
	assert.equal(rt.diag.errors.length, 20);
	assert.equal(rt.diag.errors[0].message, "e10");
	rt.publishDiag();
	assert.equal(env.sandbox.window.__NOTIFIER_DIAG__.recentErrors.length, 5);
	env.disposeAll();
}

console.log("smoke OK");
console.log("  - ModuleLoader 协议 / 注入面 / apply 样式与清理 / 配置页注册 ✓");
console.log("  - Config 默认值一致性、纯函数、标题保护 + PWA badge、诊断快照 ✓");
console.log("  - sessionStatus 检测（审批/提问/计划评审/回合结束/异常/未读恢复）✓");
console.log("  - 提示音手势门禁、OS 通知升级/授权、静音时段、alertKinds、冷却、去重 ✓");
console.log("  - 设置页分阶段保存、校验、冲突恢复、测试按钮、summary/unavailable/read-only ✓");
console.log("  - 通知中心 / toast / 忽略待处理 / 全部已读 / 清空历史 / 模拟入口 ✓");
