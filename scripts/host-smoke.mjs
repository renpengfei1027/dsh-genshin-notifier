// dsh-genshin-notifier — host-half smoke / manifest checks (no DSH needed)
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as host from "../lib/index.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

// ---- package manifest ----
assert.equal(pkg.name, "dsh-genshin-notifier");
assert.equal(pkg.type, "module");
assert.equal(pkg.main, "lib/index.js");
assert.equal(pkg.exports["."], "./lib/index.js");
assert.equal(pkg.exports["./client"], "./lib/client.js");
assert.equal(pkg.exports["./locale/*.json"], "./locale/*.json");
assert.equal(pkg.exports["./icon"], "./icon.svg");
assert.equal(pkg.dsh.bundle.patch, "./cordis.patch.yml");
assert.equal(pkg.dsh.client.platform, "web");
assert.equal(pkg.engines.dsh, "^0.4.0-rc.1");
assert.equal(pkg.dependencies["@deepseek-ai/schemastery"], "~3.20.1");
for (const needle of ["lib", "cordis.patch.yml", "README.md", "locale/*.json", "docs", "icon.svg"]) {
	assert.ok(pkg.files.includes(needle), `files is missing ${needle}`);
}

// ---- locales and icon ----
for (const [locale, expected] of [["zh", "原神启动 · 通知"], ["en", "Genshin launch & notifications"]]) {
	const data = JSON.parse(readFileSync(path.join(root, "locale", `${locale}.json`), "utf8"));
	assert.equal(data.meta.title, expected);
	assert.ok(typeof data.meta.description === "string" && data.meta.description.length > 40, `${locale} description too short`);
	assert.ok(data.meta.detail && existsSync(path.join(root, data.meta.detail)), `${locale} detail must exist`);
}
const icon = readFileSync(path.join(root, "icon.svg"), "utf8");
assert.match(icon, /^<svg\b/);
assert.match(icon, /width="36" height="36" viewBox="0 0 36 36"/);
assert.ok(!/<script|<style|<image|foreignObject|on\w+=/i.test(icon), "icon must be self-contained static SVG");
assert.ok(Buffer.byteLength(icon) < 256 * 1024);
const patch = readFileSync(path.join(root, "cordis.patch.yml"), "utf8");
assert.match(patch, /id:\s*notifications\b/);
assert.match(patch, /name:\s*["']?dsh-genshin-notifier["']?/);

// ---- host exports and merged Config ----
assert.equal(host.name, "dsh-genshin-notifier");
assert.deepEqual(host.inject, ["webServer", "systemPrompt"]);
assert.equal(host.SETTINGS_NAMESPACE, "notifications");
assert.equal(typeof host.apply, "function");
assert.equal(host.default.name, host.name);
assert.equal(host.default.Config, host.Config);
assert.ok(host.GUIDANCE.includes("插件") && host.GUIDANCE.includes("审批"));
assert.ok(host.GUIDANCE.includes("原神启动") && host.GUIDANCE.includes("通知"));

const NOTIFIER_KEYS = [
	"sound", "volume", "badge", "toast", "notify", "escalateOnHidden", "dock",
	"completion", "completionSound", "completionNotify", "connection", "agentError",
	"cooldownMs", "diagnostics", "alertKinds", "quiet"
];
const THEME_KEYS = [
	"images", "enabled", "intervalSeconds", "opacity", "fit", "blur", "vignette",
	"startupAnimation", "introDurationMs", "introFollowPalette", "fireAnimation", "frostPin"
];
assert.deepEqual(Object.keys(host.Config.dict).sort(), [...NOTIFIER_KEYS, ...THEME_KEYS].sort());
for (const key of NOTIFIER_KEYS) {
	const field = host.Config.dict[key];
	assert.ok(field, `missing Config field ${key}`);
	assert.equal(field.meta.volatile, true, `${key} must be .volatile() so configForms and SyncedConfig see it`);
	assert.ok(field.meta.description, `${key} needs a description for the generated docs`);
}
for (const key of THEME_KEYS) {
	const field = host.Config.dict[key];
	assert.ok(field, `missing Config field ${key}`);
	assert.ok(!field.meta.volatile, `${key} stays a static Host field`);
	assert.ok(field.meta.description, `${key} needs a description for the generated docs`);
}
assert.deepEqual(Object.keys(host.DEFAULT_CONFIG).sort(), NOTIFIER_KEYS.slice().sort());
assert.deepEqual(
	Object.keys(host.DEFAULT_THEME_CONFIG).sort(),
	THEME_KEYS.filter((key) => key !== "images").sort()
);
assert.equal(host.Config.dict.quiet.meta.volatile, true);
assert.deepEqual(Object.keys(host.Config.dict.quiet.dict).sort(), ["enabled", "end", "start"]);

const resolved = host.Config({});
assert.equal(resolved.sound.get(), host.DEFAULT_CONFIG.sound);
assert.equal(resolved.volume.get(), host.DEFAULT_CONFIG.volume);
assert.deepEqual(resolved.alertKinds.get(), [...host.DEFAULT_CONFIG.alertKinds]);
assert.deepEqual(resolved.quiet.get(), { ...host.DEFAULT_CONFIG.quiet });
assert.equal(resolved.images, undefined, "omitted images stay undefined (built-in photos)");
assert.equal(resolved.intervalSeconds, 86400);
assert.equal(resolved.opacity, 0.06);
assert.equal(resolved.fit, "stretch");
assert.equal(resolved.blur, 8);
assert.equal(resolved.vignette, 0.22);
assert.equal(resolved.startupAnimation, true);
assert.equal(resolved.introDurationMs, 2600);
assert.equal(resolved.introFollowPalette, false);
assert.equal(resolved.fireAnimation, true);
assert.equal(resolved.frostPin, true);
assert.deepEqual(host.Config({ images: [] }).images, [], "explicit empty images stay empty");
assert.throws(() => host.Config({ volume: 2 }), /expected number <= 1/);
assert.throws(() => host.Config({ volume: -0.1 }), /expected number >= 0/);
assert.throws(() => host.Config({ quiet: { enabled: true, start: "99:99", end: "08:00" } }), /match regexp/);
assert.throws(() => host.Config({ cooldownMs: -1 }), /expected number >= 0/);
assert.throws(() => host.Config({ fit: "tile" }), /match regexp/);
const custom = host.Config({
	volume: 0.4,
	quiet: { enabled: true, start: "22:30", end: "07:15" },
	alertKinds: ["approval"],
	opacity: 0.2,
	introFollowPalette: true,
	fireAnimation: false,
	frostPin: false
});
assert.equal(custom.volume.get(), 0.4);
assert.deepEqual(custom.quiet.get(), { enabled: true, start: "22:30", end: "07:15" });
assert.deepEqual(custom.alertKinds.get(), ["approval"]);
assert.equal(custom.opacity, 0.2);
assert.equal(custom.introFollowPalette, true);
assert.equal(custom.fireAnimation, false);
assert.equal(custom.frostPin, false);

// ---- apply lifecycle ----
const effects = [];
const sections = [];
const taps = [];
let configureCalls = 0;
const ctx = {
	fiber: { id: "fake-fiber" },
	effect(fn) {
		const dispose = fn();
		if (typeof dispose === "function") effects.push(dispose);
		return dispose;
	},
	systemPrompt: {
		section(section) {
			sections.push(section);
			return () => { section.disposed = true; };
		}
	},
	webServer: {
		tapIndex(transform) {
			taps.push(transform);
			return () => { taps.disposed = true; };
		}
	},
	inject(names, callback) {
		assert.deepEqual(names, ["settings"]);
		const scope = {
			effect(fn) {
				const dispose = fn();
				if (typeof dispose === "function") effects.push(dispose);
				return dispose;
			},
			settings: {
				configure(presentation, owner) {
					configureCalls += 1;
					assert.deepEqual(presentation, { auto: false });
					assert.equal(owner, ctx.fiber);
					return () => { presentation.disposed = true; };
				}
			}
		};
		callback(scope);
	}
};
host.apply(ctx);
assert.equal(sections.length, 1);
assert.equal(sections[0].name, "plugin:notifications");
assert.equal(sections[0].order, 120);
assert.equal(sections[0].text, host.GUIDANCE);
assert.equal(configureCalls, 1);
assert.equal(effects.length, 2);
assert.equal(taps.length, 0, "no config means no index tap");
for (const dispose of effects.reverse()) {
	try { dispose(); } catch { /* disposers for section may return boolean */ }
}

// A row config publishes the theme global and keeps presence/settings effects.
effects.length = 0;
sections.length = 0;
configureCalls = 0;
host.apply(ctx, { opacity: 0.25, fireAnimation: false, frostPin: false });
assert.equal(taps.length, 1);
assert.equal(effects.length, 3);
const injected = taps[0]("<html><head><title>x</title></head></html>");
assert.ok(injected.includes('"opacity":0.25'));
assert.ok(injected.includes('"fireAnimation":false'));
assert.ok(injected.includes('"frostPin":false'));
for (const dispose of effects.reverse()) {
	try { dispose(); } catch { /* ignore */ }
}
console.log("host smoke OK");
console.log("  - package.json: engines.dsh ^0.4.0-rc.1, schemastery ~3.20.1, locale/icon/docs exports ✓");
console.log("  - Config: 16 个 volatile 通知字段 + 12 个静态主题字段，默认值、范围与时间校验 ✓");
console.log("  - apply: systemPrompt presence + settings.configure({ auto: false }) + webServer config 注入 ✓");
console.log("  - locale/zh.json / locale/en.json / icon.svg / cordis.patch.yml ✓");
assert.ok(existsSync(path.join(root, "lib", "client.js")));
