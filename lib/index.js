/**
 * Host half of dsh-genshin-notifier.
 *
 * Host half of dsh-genshin-notifier:
 *   - publishes the theme/wallpaper/intro row config into the page as
 *     `window.__DSH_GENSHIN_NOTIFIER_CONFIG__` via `webServer.tapIndex`;
 *   - declares the notification settings Config (all top-level fields
 *     `.volatile()` so configForms can hot-update them through SyncedConfig);
 *   - registers the model-visible presence section and turns off the
 *     Settings auto page in favour of the bundle's custom config page.
 *
 * The browser half is `lib/client.js` (built from `src/client.template.js` +
 * `src/notifier.client.js`).
 */
import z from "@deepseek-ai/schemastery";

export const name = "dsh-genshin-notifier";

/** 硬依赖：webServer 注入主题配置，systemPrompt 注册 presence 节。 */
export const inject = ["webServer", "systemPrompt"];

/** 插件行的 entry id，也是 ConfigForms 使用的配置命名空间。 */
export const SETTINGS_NAMESPACE = "notifications";

/** presence 节在 tool-guidance 带内的排序。 */
const SECTION_ORDER = 120;

/** 模型可见的插件说明。 */
export const GUIDANCE =
	"本机已安装 dsh-genshin-notifier 插件（DSH Web GUI 的「原神启动 + 通知」）：" +
	"主题侧提供八套浅色配色、可调壁纸、启动过场与会话行元素标识；" +
	"通知侧在任意会话出现待处理审批、计划评审或待回答提问，或者回合结束、会话异常、连接恢复时，" +
	"页面会按用户配置播放提示音、弹出页内提醒、在通知中心记录，并在需要时发送系统通知；" +
	"标签页标题与 PWA 徽标会显示需要关注的数量。" +
	"提醒只负责「叫人」，不代替用户回答审批或提问；请在对应会话中处理。" +
	"通道、免打扰时段与冷却时间可在「插件 → 原神启动 · 通知 → 设置」页面热调整，无需重启；" +
	"配色、壁纸与过场也在同一设置页里调整。";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const FIT = /^(stretch|cover)$/;

/** 出厂默认值：Config 的默认值，与浏览器半区的 DEFAULTS 保持一致。 */
export const DEFAULT_CONFIG = Object.freeze({
	// --- 通知（与 src/notifier.client.js 的 DEFAULTS 保持一致） ---
	sound: true,
	volume: 0.15,
	badge: true,
	toast: true,
	notify: false,
	escalateOnHidden: true,
	dock: true,
	completion: true,
	completionSound: true,
	completionNotify: true,
	connection: true,
	agentError: true,
	cooldownMs: 5000,
	diagnostics: false,
	alertKinds: Object.freeze(["approval", "plan-review", "question"]),
	quiet: Object.freeze({ enabled: false, start: "23:00", end: "08:00" })
});

/** 主题/壁纸默认值（与 src/client.template.js 的 WALLPAPER_DEFAULTS 对齐）。 */
export const DEFAULT_THEME_CONFIG = Object.freeze({
	enabled: true,
	intervalSeconds: 86400,
	opacity: 0.06,
	fit: "stretch",
	blur: 8,
	vignette: 0.22,
	startupAnimation: true,
	introDurationMs: 2600,
	introFollowPalette: false,
	fireAnimation: true,
	frostPin: true
});

/**
 * 设置 schema。
 * 通知字段全部 `.volatile()`，这样它们会出现在 `configForms` 里并同步到
 * 浏览器半区；主题字段保持普通字段（启动期静态配置，运行期改设置走设置页的
 * localStorage 偏好），避免把大图数组等推给客户端。
 */
export const Config = z.object({
	// --- 通知 ---
	sound: z
		.boolean()
		.default(DEFAULT_CONFIG.sound)
		.description("待审批/提问、回合结束与会话异常的提示音总开关")
		.volatile(),
	volume: z
		.number()
		.min(0)
		.max(1)
		.default(DEFAULT_CONFIG.volume)
		.description("提示音音量 0-1")
		.volatile(),
	badge: z
		.boolean()
		.default(DEFAULT_CONFIG.badge)
		.description("标签页标题与 PWA 应用徽标")
		.volatile(),
	toast: z
		.boolean()
		.default(DEFAULT_CONFIG.toast)
		.description("页内 toast 提醒")
		.volatile(),
	notify: z
		.boolean()
		.default(DEFAULT_CONFIG.notify)
		.description("页面在前台（可见且聚焦）时也发送系统通知；关闭后仅由 escalateOnHidden 决定后台是否发送")
		.volatile(),
	escalateOnHidden: z
		.boolean()
		.default(DEFAULT_CONFIG.escalateOnHidden)
		.description("页面无人值守（不可见或失焦）时发送系统通知；与 notify 任一开启即发送")
		.volatile(),
	dock: z
		.boolean()
		.default(DEFAULT_CONFIG.dock)
		.description("右下角通知中心（待处理 + 最近通知）")
		.volatile(),
	completion: z
		.boolean()
		.default(DEFAULT_CONFIG.completion)
		.description("回合结束（等待用户输入）提醒")
		.volatile(),
	completionSound: z
		.boolean()
		.default(DEFAULT_CONFIG.completionSound)
		.description("回合结束提示音")
		.volatile(),
	completionNotify: z
		.boolean()
		.default(DEFAULT_CONFIG.completionNotify)
		.description("回合结束系统通知")
		.volatile(),
	connection: z
		.boolean()
		.default(DEFAULT_CONFIG.connection)
		.description("连接重新建立后的恢复提醒")
		.volatile(),
	agentError: z
		.boolean()
		.default(DEFAULT_CONFIG.agentError)
		.description("会话异常与失败回合提醒")
		.volatile(),
	cooldownMs: z
		.number()
		.min(0)
		.default(DEFAULT_CONFIG.cooldownMs)
		.description("同类提醒冷却（毫秒，0 表示不去重）")
		.volatile(),
	diagnostics: z
		.boolean()
		.default(DEFAULT_CONFIG.diagnostics)
		.description("在 window.__NOTIFIER_DIAG__ 暴露诊断信息")
		.volatile(),
	alertKinds: z
		.array(z.string())
		.default([...DEFAULT_CONFIG.alertKinds])
		.description("纳入提醒的待处理类别：approval / plan-review / question；未选类别不进入通知中心/徽标，更改仅对之后的新请求生效")
		.volatile(),
	quiet: z
		.object({
			enabled: z.boolean().default(DEFAULT_CONFIG.quiet.enabled),
			start: z.string().pattern(HHMM).default(DEFAULT_CONFIG.quiet.start),
			end: z.string().pattern(HHMM).default(DEFAULT_CONFIG.quiet.end)
		})
		.default({ ...DEFAULT_CONFIG.quiet })
		.description("免打扰时段（HH:mm，可跨零点；只静音，徽标与通知中心仍更新）")
		.volatile(),
	// --- 原神启动（静态行配置） ---
	images: z
		.array(z.string())
		.default(undefined)
		.description("壁纸图片列表（http(s)/data URL）；省略 = 内置四张，空数组 = 不铺壁纸"),
	enabled: z
		.boolean()
		.default(DEFAULT_THEME_CONFIG.enabled)
		.description("壁纸总开关"),
	intervalSeconds: z
		.number()
		.min(0)
		.default(DEFAULT_THEME_CONFIG.intervalSeconds)
		.description("壁纸轮换间隔秒数；0 = 不轮换"),
	opacity: z
		.number()
		.min(0)
		.max(1)
		.default(DEFAULT_THEME_CONFIG.opacity)
		.description("壁纸透明度 0-1"),
	fit: z
		.string()
		.pattern(FIT)
		.default(DEFAULT_THEME_CONFIG.fit)
		.description("壁纸铺法：stretch 拉伸 / cover 等比裁切"),
	blur: z
		.number()
		.min(0)
		.max(40)
		.default(DEFAULT_THEME_CONFIG.blur)
		.description("壁纸模糊半径 px"),
	vignette: z
		.number()
		.min(0)
		.max(1)
		.default(DEFAULT_THEME_CONFIG.vignette)
		.description("壁纸暗角强度 0-1"),
	startupAnimation: z
		.boolean()
		.default(DEFAULT_THEME_CONFIG.startupAnimation)
		.description("启动过场（七元素）开关"),
	introDurationMs: z
		.number()
		.min(400)
		.max(10000)
		.default(DEFAULT_THEME_CONFIG.introDurationMs)
		.description("过场时长毫秒（400-10000）"),
	introFollowPalette: z
		.boolean()
		.default(DEFAULT_THEME_CONFIG.introFollowPalette)
		.description("启动过场背景跟随当前配色；关闭时纯白"),
	fireAnimation: z
		.boolean()
		.default(DEFAULT_THEME_CONFIG.fireAnimation)
		.description("会话行运行中火焰燃烧动效"),
	frostPin: z
		.boolean()
		.default(DEFAULT_THEME_CONFIG.frostPin)
		.description("会话行置顶整行结霜")
});

const CONFIG_GLOBAL = "__DSH_GENSHIN_NOTIFIER_CONFIG__";
const FIT_VALUES = ["stretch", "cover"];

function isFiniteNumber(value) {
	return typeof value === "number" && Number.isFinite(value);
}

function clamp(value, min, max) {
	return Math.min(max, Math.max(min, value));
}

/**
 * Keep only the recognized keys with usable values; an empty result means the
 * bundle should not inject anything.
 */
function sanitizeConfig(config) {
	if (!config || typeof config !== "object" || Array.isArray(config)) return undefined;
	const overrides = {};

	if (Array.isArray(config.images)) {
		overrides.images = config.images
			.filter((item) => typeof item === "string" && item.trim() !== "")
			.map((item) => item.trim());
	}
	if (isFiniteNumber(config.intervalSeconds) && config.intervalSeconds >= 0) {
		overrides.intervalSeconds = config.intervalSeconds;
	}
	if (isFiniteNumber(config.opacity)) overrides.opacity = clamp(config.opacity, 0, 1);
	if (isFiniteNumber(config.blur) && config.blur >= 0) overrides.blur = clamp(config.blur, 0, 40);
	if (isFiniteNumber(config.vignette)) overrides.vignette = clamp(config.vignette, 0, 1);
	if (FIT_VALUES.includes(config.fit)) overrides.fit = config.fit;
	if (typeof config.enabled === "boolean") overrides.enabled = config.enabled;
	if (typeof config.startupAnimation === "boolean") overrides.startupAnimation = config.startupAnimation;
	if (isFiniteNumber(config.introDurationMs) && config.introDurationMs > 0) {
		overrides.introDurationMs = clamp(config.introDurationMs, 400, 10000);
	}
	if (typeof config.introFollowPalette === "boolean") overrides.introFollowPalette = config.introFollowPalette;
	if (typeof config.fireAnimation === "boolean") overrides.fireAnimation = config.fireAnimation;
	if (typeof config.frostPin === "boolean") overrides.frostPin = config.frostPin;

	return Object.keys(overrides).length > 0 ? overrides : undefined;
}

/** A JSON literal as a script body; `<` is escaped so a URL cannot close the tag. */
function configScript(config) {
	const literal = JSON.stringify(config).replace(/</g, "\\u003c");
	return `<script>window.${CONFIG_GLOBAL}=${literal};</script>`;
}

/**
 * Put the declaration immediately after `<head>` so it runs before any script
 * tag the boot graph injects there.
 */
function injectConfig(html, overrides) {
	if (typeof html !== "string") return html;
	const tag = configScript(overrides);
	const headOpen = /<head(\s[^>]*)?>/;
	if (headOpen.test(html)) return html.replace(headOpen, (match) => `${match}${tag}`);
	if (html.includes("</head>")) return html.replace("</head>", `${tag}</head>`);
	return html;
}

/** 宿主插件入口。 */
export function apply(ctx, config) {
	// 主题/壁纸/过场的行配置注入页面。
	const overrides = sanitizeConfig(config);
	if (overrides) {
		ctx.effect(() => ctx.webServer.tapIndex((html) => injectConfig(html, overrides)));
	}

	// 本插件自带 plugins.bundle.config 页面；关闭 Settings 的自动生成页，避免重复入口。
	ctx.inject(["settings"], (scope) => {
		if (typeof scope.settings?.configure !== "function") return;
		scope.effect(
			() => scope.settings.configure({ auto: false }, ctx.fiber),
			"dsh-genshin-notifier: custom config page"
		);
	});

	// presence：随 Fiber 自动移除。
	ctx.effect(
		() =>
			ctx.systemPrompt.section({
				name: "plugin:notifications",
				order: SECTION_ORDER,
				text: GUIDANCE
			}),
		"dsh-genshin-notifier: presence section"
	);
}

const plugin = { name, inject, apply, Config };
export default plugin;
