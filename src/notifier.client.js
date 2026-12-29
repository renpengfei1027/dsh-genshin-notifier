// genshin-notifier — notification half（浏览器侧，合并自 dsh-harness-notifier）
//
// 适配 DSH 0.4.0-rc.1：
//   - 检测面改用官方 `ctx.uiSession.sessionStatus`（running / pendingInteraction /
//     completionUnread / completionFailed）+ `api-session/error`，不再抢占
//     waterfall，也不读取内部 eventPrefix；
//   - 所有用户设置在宿主 Config 中声明为 volatile，经 `ctx.configForms` 编辑、
//     经 SyncedConfig 实时下发到本实例，无需 settings.register 或手写远程调用；
//   - 跳转会话使用 `ctx.uiWorkspace.openSession`；文案走 `ctx.locale`；界面只使用
//     `--dsw-alias-*` 主题令牌，不再写死深色配色；样式和监听都在 apply 内注册并在
//     卸载时清理。
//
// 通道：提示音（WebAudio）/ 标签页标题 + PWA badge / 浏览器 OS 通知 /
//       toast / 通知中心（待处理 + 最近记录）。所有内容仅保存在页面内存中。
"use strict";

		var module = { exports: {} };
		var React = require("react");
		var h = React.createElement;

		var PLUGIN_ID = "genshin-notifier";
		var VERSION = "1.0.0";
		var NS = "harnessNotifier";
		var ENTRY_ID = "notifications";
		var OVERLAY_ID = "harness-notifier";
		var HISTORY_LIMIT = 100;
		var MAX_TOASTS = 4;
		var RECENT_READ_TTL_MS = 12 * 60 * 60 * 1000;
		var HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
		var TITLE_PREFIX_RE = /^\(\d+\)\s*/;

		/** 与宿主 lib/index.js 的 DEFAULT_CONFIG 保持一致。 */
		var DEFAULTS = {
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
			alertKinds: ["approval", "plan-review", "question"],
			quiet: { enabled: false, start: "23:00", end: "08:00" }
		};
		var CONFIG_KEYS = Object.keys(DEFAULTS);
		var KNOWN_ALERT_KINDS = ["approval", "plan-review", "question"];

		// ------------------------------------------------------------------
		// 文案（zh / en；其余内置语言由 locale 服务回退到 en）
		// ------------------------------------------------------------------
		var MESSAGES = {
			zh: {
				"pending.approval.title": "等待审批：{tool}",
				"pending.approval.body": "工具请求执行，需要你批准",
				"pending.question.title": "提问等待回答",
				"pending.question.titleMany": "{count} 个问题等待回答",
				"pending.question.body": "有提问等待你的回答",
				"pending.planReview.title": "计划等待确认",
				"pending.planReview.body": "请查看计划并确认或拒绝",
				"pending.unknown.title": "等待你的处理",
				"pending.unknown.body": "有新的待处理事项",
				"pending.unknownTool": "未知工具",
				"completion.title": "回合结束",
				"completion.body": "会话回合已结束，等待你的输入",
				"error.title": "会话异常",
				"error.body": "会话运行异常",
				"connection.title": "连接已恢复",
				"connection.body": "与 DSH 宿主的连接重新建立",
				"notice.osPermission.title": "系统通知未授权",
				"notice.osPermission.body": "页面无人值守时的升级提醒无法送达。请打开「原神启动 · 通知」设置申请通知权限。",
				"notice.osUnsupported.title": "系统通知不可用",
				"notice.osUnsupported.body": "当前浏览器不支持系统通知；页面无人值守时只能在返回后从通知中心查看。",
				"notice.openFailed.title": "无法打开会话",
				"notice.openFailed.body": "没有找到可用的会话导航服务，请手动前往该会话。",
				"test.title": "通知插件测试",
				"test.body": "看到这条通知说明系统通知链路正常。",
				"test.sent": "已发送测试系统通知，请检查系统通知横幅。",
				"test.noSupport": "当前浏览器不支持系统通知。",
				"test.denied": "系统通知未授权（{permission}）：请在浏览器的站点权限设置中允许通知。",
				"test.failed": "发送失败：{message}",
				"test.soundOk": "已播放试听提示音。",
				"test.soundBlocked": "无法播放提示音：请确认音量为非零，且浏览器允许音频播放。",
				"common.close": "关闭",
				"dock.title": "通知中心",
				"dock.pendingSection": "待处理",
				"dock.recentSection": "最近",
				"dock.empty": "暂无通知",
				"dock.ignore": "忽略",
				"dock.markAllRead": "全部已读",
				"dock.clearHistory": "清空记录",
				"dock.bellLabel": "通知中心，{count} 项需要关注",
				"dock.bellTitle": "通知中心",
				"dock.bellTitleCount": "{count} 项需要关注",
				"dock.resolved": "已处理",
				"dock.unknownSession": "未知会话",
				"dock.simSession": "模拟会话",
				"dock.unread": "未读",
				"dock.dismissToast": "关闭提醒",
				"dock.openHint": "点击前往会话",
				"time.justNow": "刚刚",
				"time.minutesAgo": "{count} 分钟前",
				"time.hoursAgo": "{count} 小时前",
				"time.daysAgo": "{count} 天前",
				"settings.loading": "正在读取配置…",
				"settings.unavailable": "当前部署没有提供通知配置。",
				"settings.readOnly": "当前配置为只读。",
				"settings.save": "保存",
				"settings.saving": "保存中…",
				"settings.saved": "已保存",
				"settings.discard": "放弃更改",
				"settings.unsaved": "有未保存的更改",
				"settings.saveConflict": "配置已在其他窗口更新或保存被拒绝，已载入最新版本；未保存的更改已丢弃，请确认后重新编辑。",
				"settings.saveFailed": "保存失败：{message}",
				"settings.permissionFailed": "申请权限失败：{message}",
				"settings.invalidCooldown": "冷却时间需为不小于 0 的数字",
				"settings.invalidTime": "时间格式应为 HH:mm",
				"settings.invalidVolume": "音量需在 0 到 1 之间",
				"settings.validation": "请先修正标红的输入项。",
				"settings.statusLine": "待处理 {pending} · 未读 {unread} · 系统通知：{permission}",
				"settings.scopeNote": "提醒在你的浏览器中运行；请保持 DSH 页面打开。系统通知还需要浏览器与操作系统授权。",
				"settings.privacyNote": "通知记录只保存在当前页面内存中，不会写入磁盘或发送给第三方；系统通知由浏览器交给操作系统通知中心显示，可能被系统保留。",
				"settings.channels": "通知渠道",
				"settings.events": "提醒事件",
				"settings.behavior": "免打扰与去重",
				"settings.diagnostics": "诊断与测试",
				"settings.sound": "提示音",
				"settings.soundHint": "待审批、提问、异常等提醒的提示音；首次点击或按键后浏览器才允许发声",
				"settings.volume": "音量",
				"settings.toast": "页内 toast",
				"settings.toastHint": "右下角短暂弹出，点击可直接前往对应会话",
				"settings.dock": "通知中心",
				"settings.dockHint": "右下角铃铛：待处理事项与最近通知；支持全部已读、忽略与跳转",
				"settings.badge": "标签页标题与 PWA 徽标",
				"settings.badgeHint": "有待处理或未读通知时，在标题前显示数量并更新应用徽标",
				"settings.os": "系统通知",
				"settings.osHint": "页面无人值守时提醒（默认），也可设为始终或关闭",
				"settings.osOff": "关闭",
				"settings.osBackground": "仅后台",
				"settings.osAlways": "始终",
				"settings.osPermission": "系统通知权限",
				"settings.alertKinds": "纳入提醒的待处理类别",
				"settings.alertKindsHint": "未选类别不响铃、不进入通知中心，也不计入徽标；更改只对之后的新请求生效",
				"settings.alertKindsApproval": "工具审批",
				"settings.alertKindsPlanReview": "计划评审",
				"settings.alertKindsQuestion": "提问",
				"settings.completion": "回合结束提醒",
				"settings.completionHint": "会话结束一轮、等待你的输入时提醒；正在等待审批/提问时不会误报",
				"settings.completionSound": "回合结束提示音",
				"settings.completionNotify": "回合结束系统通知",
				"settings.agentError": "会话异常与失败回合提醒",
				"settings.agentErrorHint": "会话报错或回合以执行错误结束时提醒",
				"settings.connection": "连接恢复提醒",
				"settings.connectionHint": "与宿主重新建立连接后提醒；首次连接不会误报",
				"settings.cooldown": "同类提醒冷却",
				"settings.cooldownHint": "同一会话同一类提醒在此时段内只响一次（0 表示不去重）",
				"settings.ms": "毫秒",
				"settings.quiet": "免打扰时段",
				"settings.quietHint": "只静音提示音、系统通知和 toast；待处理徽标与通知中心仍更新",
				"settings.quietStart": "免打扰开始时间",
				"settings.quietEnd": "免打扰结束时间",
				"settings.quietTo": "至",
				"settings.diagnosticsLabel": "暴露诊断信息",
				"settings.diagnosticsHint": "开启后可在控制台查看 window.__NOTIFIER_DIAG__",
				"settings.testOs": "发送测试系统通知",
				"settings.testSound": "试听提示音",
				"settings.testing": "测试中…",
				"settings.requestPermission": "申请系统通知权限",
				"settings.requesting": "请求中…",
				"perm.granted": "已授权",
				"perm.denied": "已被浏览器拒绝，请在站点权限设置中允许",
				"perm.default": "未授权",
				"perm.unsupported": "当前浏览器不支持",
				"summary.enabled": "提醒通道：{channels}",
				"summary.none": "多通道提醒已安装，所有通道未开启 — 打开此插件页面进行配置",
				"summary.sound": "提示音",
				"summary.os": "系统通知",
				"summary.osBackground": "系统通知（仅后台）",
				"summary.badge": "徽标",
				"summary.toast": "toast",
				"summary.dock": "通知中心"
			},
			en: {
				"pending.approval.title": "Approval needed: {tool}",
				"pending.approval.body": "A tool is requesting permission to run",
				"pending.question.title": "Question waiting",
				"pending.question.titleMany": "{count} questions waiting",
				"pending.question.body": "A question is waiting for your answer",
				"pending.planReview.title": "Plan ready for review",
				"pending.planReview.body": "Review the plan and approve or decline it",
				"pending.unknown.title": "Action needed",
				"pending.unknown.body": "A new request is waiting for you",
				"pending.unknownTool": "unknown tool",
				"completion.title": "Turn complete",
				"completion.body": "The turn finished and is waiting for your input",
				"error.title": "Session error",
				"error.body": "The session reported an error",
				"connection.title": "Connection restored",
				"connection.body": "Reconnected to the DSH host",
				"notice.osPermission.title": "System notifications are not allowed",
				"notice.osPermission.body": "Background escalation could not be delivered. Open Genshin launch & notifications settings to request permission.",
				"notice.osUnsupported.title": "System notifications unavailable",
				"notice.osUnsupported.body": "This browser does not support system notifications; check the notification center when you return.",
				"notice.openFailed.title": "Could not open session",
				"notice.openFailed.body": "Session navigation is unavailable; go to the session manually.",
				"test.title": "Notification plugin test",
				"test.body": "If you can see this, system notifications are working.",
				"test.sent": "Test system notification sent. Check the system notification banner.",
				"test.noSupport": "This browser does not support system notifications.",
				"test.denied": "System notifications are not allowed ({permission}). Allow notifications in the browser's site permissions.",
				"test.failed": "Could not send: {message}",
				"test.soundOk": "Test chime played.",
				"test.soundBlocked": "Could not play the chime. Check that volume is not zero and audio playback is allowed.",
				"common.close": "Close",
				"dock.title": "Notifications",
				"dock.pendingSection": "Waiting for you",
				"dock.recentSection": "Recent",
				"dock.empty": "No notifications",
				"dock.ignore": "Dismiss",
				"dock.markAllRead": "Mark all read",
				"dock.clearHistory": "Clear history",
				"dock.bellLabel": "Notifications, {count} items need attention",
				"dock.bellTitle": "Notifications",
				"dock.bellTitleCount": "{count} items need attention",
				"dock.resolved": "Resolved",
				"dock.unknownSession": "Unknown session",
				"dock.simSession": "Simulated session",
				"dock.unread": "Unread",
				"dock.dismissToast": "Dismiss notification",
				"dock.openHint": "Open the session",
				"time.justNow": "just now",
				"time.minutesAgo": "{count} min ago",
				"time.hoursAgo": "{count} hr ago",
				"time.daysAgo": "{count} d ago",
				"settings.loading": "Reading configuration…",
				"settings.unavailable": "This deployment does not serve notification configuration.",
				"settings.readOnly": "This configuration is read-only.",
				"settings.save": "Save",
				"settings.saving": "Saving…",
				"settings.saved": "Saved",
				"settings.discard": "Discard changes",
				"settings.unsaved": "Unsaved changes",
				"settings.saveConflict": "The configuration changed in another window or the save was refused. The latest version was loaded and your unsaved changes were discarded; review and edit again.",
				"settings.saveFailed": "Save failed: {message}",
				"settings.permissionFailed": "Could not request permission: {message}",
				"settings.invalidCooldown": "Cooldown must be a number of 0 or more",
				"settings.invalidTime": "Time must use HH:mm",
				"settings.invalidVolume": "Volume must be between 0 and 1",
				"settings.validation": "Fix the highlighted fields first.",
				"settings.statusLine": "Pending {pending} · Unread {unread} · System notifications: {permission}",
				"settings.scopeNote": "Reminders run in your browser; keep the DSH page open. System notifications also need browser and OS permission.",
				"settings.privacyNote": "Notification records stay in page memory; they are not written to disk or sent to third parties. System notifications are handed to the browser and OS notification center and may be retained there.",
				"settings.channels": "Notification channels",
				"settings.events": "Reminder events",
				"settings.behavior": "Quiet hours and deduplication",
				"settings.diagnostics": "Diagnostics and tests",
				"settings.sound": "Sound",
				"settings.soundHint": "Chime for approvals, questions, errors, and similar reminders; browsers allow audio after the first click or key press",
				"settings.volume": "Volume",
				"settings.toast": "In-page toast",
				"settings.toastHint": "Briefly appears in the bottom-right corner; click it to open the session",
				"settings.dock": "Notification center",
				"settings.dockHint": "Bell in the bottom-right corner with waiting items and recent notifications",
				"settings.badge": "Tab title and PWA badge",
				"settings.badgeHint": "Prefix the title with the attention count and update the app badge",
				"settings.os": "System notifications",
				"settings.osHint": "Alert while the page is unattended (default), always, or never",
				"settings.osOff": "Off",
				"settings.osBackground": "Background only",
				"settings.osAlways": "Always",
				"settings.osPermission": "System notification permission",
				"settings.alertKinds": "Waiting-item categories to include",
				"settings.alertKindsHint": "Unselected categories do not ring, enter the notification center, or count toward the badge; changes affect new requests only",
				"settings.alertKindsApproval": "Tool approval",
				"settings.alertKindsPlanReview": "Plan review",
				"settings.alertKindsQuestion": "Question",
				"settings.completion": "Turn complete reminders",
				"settings.completionHint": "Remind when a turn finishes and waits for input; suppressed while an approval or question is pending",
				"settings.completionSound": "Completion chime",
				"settings.completionNotify": "Completion system notification",
				"settings.agentError": "Session errors and failed turns",
				"settings.agentErrorHint": "Remind when a session reports an error or a turn ends with an execution error",
				"settings.connection": "Connection restored reminders",
				"settings.connectionHint": "Remind after reconnecting to the host; the initial connection does not alert",
				"settings.cooldown": "Cooldown per kind and session",
				"settings.cooldownHint": "Alerts of the same kind for the same session ring once in this window (0 disables deduplication)",
				"settings.ms": "ms",
				"settings.quiet": "Quiet hours",
				"settings.quietHint": "Mutes sound, system notifications, and toasts only; pending badges and the center still update",
				"settings.quietStart": "Quiet hours start",
				"settings.quietEnd": "Quiet hours end",
				"settings.quietTo": "to",
				"settings.diagnosticsLabel": "Expose diagnostics",
				"settings.diagnosticsHint": "When on, inspect window.__NOTIFIER_DIAG__ in the console",
				"settings.testOs": "Send test system notification",
				"settings.testSound": "Play test chime",
				"settings.testing": "Testing…",
				"settings.requestPermission": "Request system notification permission",
				"settings.requesting": "Requesting…",
				"perm.granted": "Granted",
				"perm.denied": "Denied by the browser; allow notifications in site permissions",
				"perm.default": "Not granted",
				"perm.unsupported": "Not supported by this browser",
				"summary.enabled": "Channels: {channels}",
				"summary.none": "Multi-channel reminders are installed, but every channel is off — open this plugin's page to configure",
				"summary.sound": "Sound",
				"summary.os": "System notifications",
				"summary.osBackground": "System notifications (background only)",
				"summary.badge": "Badge",
				"summary.toast": "Toast",
				"summary.dock": "Notification center"
			}
		};

		// ------------------------------------------------------------------
		// 纯工具
		// ------------------------------------------------------------------
		function formatTemplate(template, params) {
			var text = String(template == null ? "" : template);
			if (!params) return text;
			return text.replace(/\{(\w+)\}/g, function (match, key) {
				return Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match;
			});
		}
		/** 与 DSH Tooltip 相同的视口适配：优先 side，次选对侧，再做垂直候选，最后按 margin 夹紧。 */
		function placeTooltip(anchor, width, height, viewportWidth, viewportHeight, side, align) {
			var margin = 12;
			var gap = 8;
			var maxWidth = Math.max(0, viewportWidth - margin * 2);
			var maxHeight = Math.max(0, viewportHeight - margin * 2);
			width = Math.min(width, maxWidth);
			height = Math.min(height, maxHeight);
			function clampX(x) { return Math.max(margin, Math.min(x, viewportWidth - margin - width)); }
			function clampY(y) { return Math.max(margin, Math.min(y, viewportHeight - margin - height)); }
			var horizontal = side === "right" || side === "left";
			var opposite = { right: "left", left: "right", top: "bottom", bottom: "top" };
			var candidates = [side, opposite[side]].concat(horizontal ? ["bottom", "top"] : ["right", "left"]);
			var positions = {
				right: { left: anchor.right + 10, top: clampY((anchor.top + anchor.bottom - height) / 2) },
				left: { left: anchor.left - 10 - width, top: clampY((anchor.top + anchor.bottom - height) / 2) },
				bottom: { left: clampX(align === "end" ? anchor.right - width : (anchor.left + anchor.right - width) / 2), top: anchor.bottom + gap },
				top: { left: clampX(align === "end" ? anchor.right - width : (anchor.left + anchor.right - width) / 2), top: anchor.top - gap - height }
			};
			for (var i = 0; i < candidates.length; i += 1) {
				var candidate = candidates[i];
				var position = positions[candidate];
				if (position.left >= margin && position.top >= margin
					&& position.left + width <= viewportWidth - margin && position.top + height <= viewportHeight - margin) {
					return { left: position.left, top: position.top, side: candidate, width: width, height: height };
				}
			}
			var fallback = positions[side];
			return { left: clampX(fallback.left), top: clampY(fallback.top), side: side, width: width, height: height };
		}
		/** DSH Tooltip 用 CSS transform 平移气泡；写入 left/top 时需按同一方向补回偏移量。 */
		function tooltipStylePoint(placement, align) {
			var horizontal = placement.side === "right" || placement.side === "left";
			var offsetX = horizontal ? 0 : align === "end" ? placement.width : placement.width / 2;
			var offsetY = horizontal ? placement.height / 2 : placement.side === "top" ? placement.height : 0;
			return { left: placement.left + offsetX, top: placement.top + offsetY };
		}
		function cloneJson(value) {
			try {
				return JSON.parse(JSON.stringify(value));
			} catch (_error) {
				return null;
			}
		}
		function truncate(text, max) {
			var chars = Array.from(String(text == null ? "" : text).trim());
			return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : chars.join("");
		}
		function stripTitlePrefix(title) {
			return String(title == null ? "" : title).replace(TITLE_PREFIX_RE, "");
		}
		function parseHm(value) {
			var match = HHMM_RE.exec(String(value == null ? "" : value));
			if (!match) return null;
			return Number(match[1]) * 60 + Number(match[2]);
		}
		function isQuietAt(quiet, date) {
			if (!quiet || !quiet.enabled) return false;
			var start = parseHm(quiet.start);
			var end = parseHm(quiet.end);
			if (start === null || end === null || start === end) return false;
			var current = date.getHours() * 60 + date.getMinutes();
			return start < end ? current >= start && current < end : current >= start || current < end;
		}
		function normalizeAlertKinds(value) {
			if (!Array.isArray(value)) return DEFAULTS.alertKinds.slice();
			var out = [];
			for (var i = 0; i < value.length; i += 1) {
				var kind = value[i];
				if (KNOWN_ALERT_KINDS.indexOf(kind) >= 0 && out.indexOf(kind) < 0) out.push(kind);
			}
			return out;
		}
		function normalizeVolume(value) {
			var n = Number(value);
			if (!Number.isFinite(n)) return DEFAULTS.volume;
			return Math.min(1, Math.max(0, n));
		}
		function normalizeQuiet(value) {
			var raw = value && typeof value === "object" ? value : {};
			return {
				enabled: typeof raw.enabled === "boolean" ? raw.enabled : DEFAULTS.quiet.enabled,
				start: typeof raw.start === "string" ? raw.start : DEFAULTS.quiet.start,
				end: typeof raw.end === "string" ? raw.end : DEFAULTS.quiet.end
			};
		}
		/** 把配置样式的对象规整为完整草稿；保留可能非法的 quiet 时间与冷却输入给表单校验。 */
		function normalizeDraft(value) {
			var src = value && typeof value === "object" ? value : {};
			var cooldown = src.cooldownMs;
			if (typeof cooldown !== "number" || !Number.isFinite(cooldown)) {
				if (typeof cooldown === "string" && cooldown.trim() !== "") {
					var parsed = Number(cooldown);
					cooldown = Number.isFinite(parsed) ? parsed : cooldown;
				} else if (typeof cooldown !== "string") {
					cooldown = DEFAULTS.cooldownMs;
				}
			}
			return {
				sound: typeof src.sound === "boolean" ? src.sound : DEFAULTS.sound,
				volume: typeof src.volume === "number" && Number.isFinite(src.volume) ? src.volume : DEFAULTS.volume,
				badge: typeof src.badge === "boolean" ? src.badge : DEFAULTS.badge,
				toast: typeof src.toast === "boolean" ? src.toast : DEFAULTS.toast,
				notify: typeof src.notify === "boolean" ? src.notify : DEFAULTS.notify,
				escalateOnHidden: typeof src.escalateOnHidden === "boolean" ? src.escalateOnHidden : DEFAULTS.escalateOnHidden,
				dock: typeof src.dock === "boolean" ? src.dock : DEFAULTS.dock,
				completion: typeof src.completion === "boolean" ? src.completion : DEFAULTS.completion,
				completionSound: typeof src.completionSound === "boolean" ? src.completionSound : DEFAULTS.completionSound,
				completionNotify: typeof src.completionNotify === "boolean" ? src.completionNotify : DEFAULTS.completionNotify,
				connection: typeof src.connection === "boolean" ? src.connection : DEFAULTS.connection,
				agentError: typeof src.agentError === "boolean" ? src.agentError : DEFAULTS.agentError,
				cooldownMs: cooldown,
				diagnostics: typeof src.diagnostics === "boolean" ? src.diagnostics : DEFAULTS.diagnostics,
				alertKinds: normalizeAlertKinds(src.alertKinds),
				quiet: normalizeQuiet(src.quiet)
			};
		}
		/** 运行时配置：兜底并约束所有字段（Host schema 已校验，这里是防御层）。 */
		function coerceRuntimeConfig(value) {
			var draft = normalizeDraft(value);
			draft.volume = normalizeVolume(draft.volume);
			draft.cooldownMs = typeof draft.cooldownMs === "number" && Number.isFinite(draft.cooldownMs) && draft.cooldownMs >= 0
				? draft.cooldownMs
				: DEFAULTS.cooldownMs;
			if (parseHm(draft.quiet.start) === null) draft.quiet.start = DEFAULTS.quiet.start;
			if (parseHm(draft.quiet.end) === null) draft.quiet.end = DEFAULTS.quiet.end;
			return draft;
		}
		function validateDraft(draft) {
			if (typeof draft.cooldownMs !== "number" || !Number.isFinite(draft.cooldownMs) || draft.cooldownMs < 0) {
				return "settings.invalidCooldown";
			}
			if (typeof draft.volume !== "number" || !Number.isFinite(draft.volume) || draft.volume < 0 || draft.volume > 1) {
				return "settings.invalidVolume";
			}
			if (parseHm(draft.quiet.start) === null || parseHm(draft.quiet.end) === null) {
				return "settings.invalidTime";
			}
			return null;
		}
		function diffDraftOps(accepted, draft) {
			var ops = [];
			var scalars = [
				"sound", "volume", "badge", "toast", "notify", "escalateOnHidden", "dock",
				"completion", "completionSound", "completionNotify", "connection", "agentError",
				"cooldownMs", "diagnostics"
			];
			scalars.forEach(function (key) {
				if (accepted[key] !== draft[key]) ops.push({ op: "set", path: [key], value: draft[key] });
			});
			if (JSON.stringify(accepted.alertKinds) !== JSON.stringify(draft.alertKinds)) {
				ops.push({ op: "set", path: ["alertKinds"], value: draft.alertKinds.slice() });
			}
			if (JSON.stringify(accepted.quiet) !== JSON.stringify(draft.quiet)) {
				ops.push({
					op: "set",
					path: ["quiet"],
					value: { enabled: !!draft.quiet.enabled, start: draft.quiet.start, end: draft.quiet.end }
				});
			}
			return ops;
		}
		function createDiag() {
			return {
				errors: [],
				counters: {
					pending: 0,
					approval: 0,
					question: 0,
					planReview: 0,
					completion: 0,
					error: 0,
					connection: 0,
					suppressedQuiet: 0,
					suppressedFocused: 0,
					suppressedCooldown: 0
				},
				lastEventAt: 0,
				os: {
					attempt: 0,
					sent: 0,
					skipPermission: 0,
					skipDisabled: 0,
					skipUnsupported: 0,
					error: 0,
					clicked: 0,
					lastSkip: ""
				},
				sound: {
					attempt: 0,
					played: 0,
					deferred: 0,
					blocked: 0,
					error: 0,
					lastError: ""
				},
				lastVisibility: (typeof document !== "undefined" && document.visibilityState) || "unknown",
				lastFocusAt: 0
			};
		}
		function resetDiag(target) {
			var fresh = createDiag();
			Object.keys(target).forEach(function (key) { delete target[key]; });
			Object.keys(fresh).forEach(function (key) { target[key] = fresh[key]; });
			return target;
		}
		var diag = createDiag();
		var runtime = null;

		// ------------------------------------------------------------------
		// 通知运行时（单例；apply 创建，卸载销毁）
		// ------------------------------------------------------------------
		class NotifierRuntime {
			constructor(ctx, syncedConfig) {
				this.ctx = ctx;
				this.synced = syncedConfig || null;
				this.diag = resetDiag(diag);
				this.disposed = false;
				this.t = this.makeTranslator();
				this.config = this.coerceConfig(this.readRawConfig());
				this.form = null;
				this.listeners = new Set();
				this.items = [];
				this.itemsById = new Map();
				this.seq = 0;
				this.trackedPending = new Map();
				this.sessionStates = new Map();
				this.initialized = false;
				this.toasts = [];
				this.toastTimers = new Map();
				this.cooldowns = new Map();
				this.recentErrors = new Map();
				this.activeOs = new Map();
				this.warnedOs = Object.create(null);
				this.hadConnectionReset = false;
				this.audio = null;
				this.audioUnlocked = false;
				this.diagExposed = null;
				this.simApi = null;
				this.titleBase = stripTitlePrefix(typeof document !== "undefined" && document.title ? document.title : "DSH") || "DSH";
				this.lastTitleWritten = null;
				this.lastAppBadge = null;
			}

			// ---- 基础访问器 ----
			makeTranslator() {
				var ctx = this.ctx;
				var bound = ctx && ctx.locale && typeof ctx.locale.bind === "function" ? ctx.locale.bind(NS) : null;
				function fallback(key, params) {
					var lang = "";
					try { lang = String((typeof navigator !== "undefined" && navigator.language) || "").toLowerCase(); } catch (_error) { /* ignore */ }
					var dict = lang.indexOf("zh") === 0 ? MESSAGES.zh : MESSAGES.en;
					return formatTemplate(dict[key] || MESSAGES.zh[key] || key, params);
				}
				return function (key, params) {
					var value;
					if (bound) {
						try { value = bound(key, params); } catch (_error) { value = undefined; }
					}
					if (typeof value === "string" && value !== key) return value;
					return fallback(key, params);
				};
			}

			getConfig() { return this.config; }
			getPermission() {
				if (typeof Notification === "undefined") return "unsupported";
				var permission = Notification.permission;
				return permission === "granted" || permission === "denied" ? permission : "default";
			}
			isSimSid(sid) { return typeof sid === "string" && sid.indexOf("sim-") === 0; }
			pageHidden() { return typeof document !== "undefined" && document.visibilityState === "hidden"; }
			pageUnattended() {
				if (this.pageHidden()) return true;
				try {
					return typeof document !== "undefined" && typeof document.hasFocus === "function" && !document.hasFocus();
				} catch (_error) { return false; }
			}
			isViewingSession(sid) {
				if (typeof sid !== "string" || !sid || this.pageUnattended()) return false;
				try {
					var list = this.ctx.sessions && this.ctx.sessions.list;
					var row = list && typeof list.getSnapshot === "function" ? list.getSnapshot().byId[sid] : null;
					return !!(row && row.retainedBy && (row.retainedBy.mainView || 0) > 0);
				} catch (_error) { return false; }
			}
			isSubagentSession(sid) {
				if (typeof sid !== "string" || !sid) return false;
				try {
					var list = this.ctx.sessions && this.ctx.sessions.list;
					var row = list && typeof list.getSnapshot === "function" ? list.getSnapshot().byId[sid] : null;
					return !!(row && row.origin === "subagent");
				} catch (_error) { return false; }
			}
			notifySupported() { return typeof Notification !== "undefined"; }

			subscribe(listener) {
				this.listeners.add(listener);
				var self = this;
				return function () { self.listeners.delete(listener); };
			}
			emit() {
				Array.from(this.listeners).forEach(function (listener) {
					try { listener(); } catch (_error) { /* 组件卸载竞态 */ }
				});
			}
			note(kind) {
				this.diag.counters[kind] = (this.diag.counters[kind] || 0) + 1;
				this.diag.lastEventAt = Date.now();
			}
			recordError(where, error) {
				this.diag.errors.push({ at: Date.now(), where: where, message: String((error && error.message) || error) });
				if (this.diag.errors.length > 20) this.diag.errors.splice(0, this.diag.errors.length - 20);
			}
			publishDiag() {
				if (typeof window === "undefined") return;
				if (!this.config || !this.config.diagnostics) {
					if (this.diagExposed && window.__NOTIFIER_DIAG__ === this.diagExposed) {
						try { delete window.__NOTIFIER_DIAG__; } catch (_error) { /* ignore */ }
					}
					this.diagExposed = null;
					return;
				}
				var d = this.diag;
				var snapshot = {
					plugin: PLUGIN_ID,
					version: VERSION,
					cfg: cloneJson(this.config),
					pending: this.items.filter(function (item) { return item.pending && !item.ignored; }).map(function (item) {
						return { sid: item.sid, kind: item.kind, title: item.title, ts: item.ts };
					}),
					toasts: this.toasts.length,
					history: this.items.length,
					counters: Object.assign({}, d.counters),
					lastEventAt: d.lastEventAt,
					recentErrors: d.errors.slice(-5),
					os: Object.assign({}, d.os),
					sound: Object.assign({}, d.sound),
					permission: this.getPermission(),
					lastVisibility: d.lastVisibility,
					lastFocusAt: d.lastFocusAt,
					audio: this.audio ? this.audio.state : "uninitialized"
				};
				try {
					window.__NOTIFIER_DIAG__ = snapshot;
					this.diagExposed = snapshot;
				} catch (_error) { /* 诊断只求尽力 */ }
			}
			/** 状态变更后统一刷新标题/PWA 徽标、诊断和 React 订阅者。 */
			commit() {
				if (this.disposed) return;
				this.applyTitle();
				this.publishDiag();
				this.emit();
			}

			// ---- 配置：SyncedConfig refs ----
			readRawConfig() {
				var synced = this.synced;
				var out = {};
				CONFIG_KEYS.forEach(function (key) {
					var ref = synced ? synced[key] : undefined;
					var value;
					if (ref && typeof ref.get === "function") {
						try { value = ref.get(); } catch (_error) { value = undefined; }
					} else if (synced && typeof synced === "object" && key in synced) {
						value = synced[key];
					}
					out[key] = value;
				});
				return out;
			}
			coerceConfig(raw) { return coerceRuntimeConfig(raw); }
			bindConfig() {
				var self = this;
				var synced = this.synced;
				var disposers = [];
				function changed() {
					if (self.disposed) return;
					var before = self.config;
					self.config = self.coerceConfig(self.readRawConfig());
					if (before && before.toast && !self.config.toast) self.clearToasts();
					if (!self.config.diagnostics) self.publishDiag();
					self.commit();
				}
				if (synced) {
					CONFIG_KEYS.forEach(function (key) {
						var ref = synced[key];
						if (ref && typeof ref.subscribe === "function") {
							try { disposers.push(ref.subscribe(changed)); } catch (_error) { /* ignore */ }
						}
					});
				}
				return function () {
					disposers.forEach(function (dispose) {
						try { dispose(); } catch (_error) { /* ignore */ }
					});
				};
			}

			// ---- 标题 + PWA 徽标 ----
			attentionCount() {
				return this.items.reduce(function (count, item) {
					if (!item.attention || item.ignored) return count;
					return count + (item.pending || !item.read ? 1 : 0);
				}, 0);
			}
			applyTitle() {
				if (typeof document === "undefined") return;
				var current = String(document.title == null ? "" : document.title);
				if (this.lastTitleWritten === null) {
					this.titleBase = stripTitlePrefix(current) || this.titleBase || "DSH";
				} else if (current !== this.lastTitleWritten) {
					var nextBase = stripTitlePrefix(current);
					if (nextBase) this.titleBase = nextBase;
				}
				var count = this.attentionCount();
				var next = this.config && this.config.badge && count > 0 ? "(" + count + ") " + this.titleBase : this.titleBase;
				if (current !== next) {
					this.lastTitleWritten = next;
					try { document.title = next; } catch (error) { this.recordError("title", error); }
				} else {
					this.lastTitleWritten = next;
				}
				this.updateAppBadge(count);
			}
			handleTitleMutation() {
				if (this.disposed || typeof document === "undefined") return;
				var current = String(document.title == null ? "" : document.title);
				if (this.lastTitleWritten !== null && current === this.lastTitleWritten) return;
				var base = stripTitlePrefix(current);
				if (base) this.titleBase = base;
				this.applyTitle();
			}
			updateAppBadge(count) {
				if (typeof navigator === "undefined") return;
				try {
					var wanted = this.config && this.config.badge ? count : 0;
					if (wanted > 0) {
						if (typeof navigator.setAppBadge !== "function") return;
						if (this.lastAppBadge === wanted) return;
						this.lastAppBadge = wanted;
						var p = navigator.setAppBadge(wanted);
						if (p && typeof p.catch === "function") p.catch(function () {});
					} else {
						if (this.lastAppBadge === 0) return;
						this.lastAppBadge = 0;
						var cleared = this.invokeClearAppBadge();
						if (!cleared && typeof navigator.setAppBadge === "function") {
							var zero = navigator.setAppBadge(0);
							if (zero && typeof zero.catch === "function") zero.catch(function () {});
						}
					}
				} catch (error) { this.recordError("app-badge", error); }
			}
			invokeClearAppBadge() {
				if (typeof navigator === "undefined" || typeof navigator.clearAppBadge !== "function") return false;
				try {
					var p = navigator.clearAppBadge();
					if (p && typeof p.catch === "function") p.catch(function () {});
					return true;
				} catch (_error) { return false; }
			}
			restoreTitle() {
				if (typeof document === "undefined") return;
				var current = String(document.title == null ? "" : document.title);
				if (this.lastTitleWritten !== null && current !== this.lastTitleWritten) {
					var updated = stripTitlePrefix(current);
					if (updated) this.titleBase = updated;
				}
				try {
					document.title = this.titleBase || stripTitlePrefix(current) || "DSH";
					this.lastTitleWritten = document.title;
				} catch (_error) { /* ignore */ }
				this.lastAppBadge = 0;
				this.invokeClearAppBadge();
			}

			// ---- 通知条目 ----
			addItem(fields) {
				var now = Date.now();
				var item = Object.assign({
					id: ++this.seq,
					kind: "info",
					title: "",
					body: "",
					sid: null,
					ts: now,
					attention: false,
					pending: false,
					read: true,
					ignored: false
				}, fields);
				this.items.unshift(item);
				this.itemsById.set(item.id, item);
				this.trimItems();
				return item;
			}
			trimItems() {
				while (this.items.length > HISTORY_LIMIT) {
					var index = -1;
					for (var i = this.items.length - 1; i >= 0; i -= 1) {
						if (!this.items[i].pending) { index = i; break; }
					}
					if (index < 0) break;
					var removed = this.items.splice(index, 1)[0];
					this.itemsById.delete(removed.id);
					if (removed.osTag) this.closeOsTag(removed.osTag);
				}
			}
			findItem(id) { return this.itemsById.get(id) || null; }
			removeItem(id) {
				var item = this.itemsById.get(id);
				if (!item) return false;
				this.items = this.items.filter(function (candidate) { return candidate.id !== id; });
				this.itemsById.delete(id);
				if (item.osTag) this.closeOsTag(item.osTag);
				this.dismissToastsForItem(id);
				return true;
			}
			getDockModel() {
				var pending = [];
				var recent = [];
				var unread = 0;
				var now = Date.now();
				for (var i = 0; i < this.items.length; i += 1) {
					var item = this.items[i];
					if (item.ignored) continue;
					if (item.pending) {
						pending.push(item);
					} else {
						var itemUnread = !!(item.attention && !item.read);
						if (itemUnread) unread += 1;
						// 未读记录始终展示；已读的旧记录超过 12 小时不再出现在最近列表里。
						if (recent.length < 12 && (itemUnread || now - item.ts <= RECENT_READ_TTL_MS)) recent.push(item);
					}
				}
				pending.sort(function (a, b) { return a.ts - b.ts; });
				return {
					pending: pending,
					recent: recent,
					pendingCount: pending.length,
					unreadCount: unread,
					attention: this.attentionCount()
				};
			}
			getSessionLabel(sid) {
				if (this.isSimSid(sid)) return this.t("dock.simSession");
				if (typeof sid !== "string" || !sid) return this.t("dock.unknownSession");
				try {
					var row = this.ctx.sessions && this.ctx.sessions.list && this.ctx.sessions.list.getSnapshot
						? this.ctx.sessions.list.getSnapshot().byId[sid] : null;
					if (row) return row.displayTitle || row.title || this.shortSid(sid);
				} catch (_error) { /* ignore */ }
				return this.shortSid(sid);
			}
			shortSid(sid) {
				var s = String(sid == null ? "" : sid);
				return s.length > 10 ? s.slice(0, 8) + "…" : s;
			}

			// ---- 操作（Dock / Toast / 跳转） ----
			openSession(sid) {
				if (typeof sid !== "string" || !sid) return false;
				if (this.isSimSid(sid)) {
					this.markSessionRead(sid);
					this.commit();
					return true;
				}
				try {
					var workspace = this.ctx.uiWorkspace;
					if (workspace && typeof workspace.openSession === "function") {
						workspace.openSession(sid);
						this.markSessionRead(sid);
						this.commit();
						return true;
					}
				} catch (error) {
					this.recordError("open-session", error);
				}
				this.reportOpenFailure();
				return false;
			}
			reportOpenFailure() {
				var title = this.t("notice.openFailed.title");
				var body = this.t("notice.openFailed.body");
				var item = this.addItem({ kind: "warning", title: title, body: body, attention: true, read: false });
				// 失败提示同时走 toast（若开启）；不经过冷却/免打扰判断，
				// 因为这是用户刚刚点击后必须得到的直接反馈。
				if (this.config.toast) {
					this.showToast(item);
				}
				this.commit();
			}
			markSessionRead(sid) {
				var changed = false;
				for (var i = 0; i < this.items.length; i += 1) {
					var item = this.items[i];
					if (item.sid !== sid || item.pending) continue;
					if (item.attention && !item.read) {
						item.read = true;
						changed = true;
					}
				}
				this.closeOsForSid(sid);
				this.dismissToastsForSid(sid);
				return changed;
			}
			markItemRead(id) {
				var item = this.itemsById.get(id);
				if (!item) return;
				if (!item.read) {
					item.read = true;
					this.commit();
				}
			}
			markAllRead() {
				var changed = false;
				for (var i = 0; i < this.items.length; i += 1) {
					var item = this.items[i];
					if (!item.pending && item.attention && !item.read) {
						item.read = true;
						changed = true;
					}
				}
				if (changed) this.commit();
			}
			ignorePending(sid) {
				var tracked = this.trackedPending.get(sid);
				if (!tracked) return;
				if (tracked.itemId !== null) {
					var item = this.itemsById.get(tracked.itemId);
					if (item) {
						item.ignored = true;
						this.removeItem(item.id);
					}
					tracked.itemId = null;
				}
				this.closeOsTag("pending:" + sid);
				this.commit();
			}
			removeHistoryItem(id) {
				var item = this.itemsById.get(id);
				if (!item || item.pending) return;
				if (this.removeItem(id)) this.commit();
			}
			clearHistory() {
				var self = this;
				var kept = [];
				this.items.forEach(function (item) {
					if (item.pending && !item.ignored) kept.push(item);
					else {
						self.itemsById.delete(item.id);
						if (item.osTag) self.closeOsTag(item.osTag);
					}
				});
				this.items = kept;
				this.commit();
			}
			clearToasts() {
				this.toastTimers.forEach(function (dispose) { try { dispose(); } catch (_error) {} });
				this.toastTimers.clear();
				this.toasts = [];
			}
			dismissToast(key) {
				if (!this.toastTimers.has(key) && !this.toasts.some(function (toast) { return toast.key === key; })) return;
				this.clearToastTimer(key);
				var before = this.toasts.length;
				this.toasts = this.toasts.filter(function (toast) { return toast.key !== key; });
				if (this.toasts.length !== before) this.emit();
			}
			clearToastTimer(key) {
				var dispose = this.toastTimers.get(key);
				if (dispose) {
					try { dispose(); } catch (_error) { /* ignore */ }
					this.toastTimers.delete(key);
				}
			}
			dismissToastsForItem(itemId) {
				var self = this;
				var keys = this.toasts.filter(function (toast) { return toast.itemId === itemId; }).map(function (toast) { return toast.key; });
				keys.forEach(function (key) { self.clearToastTimer(key); });
				if (keys.length) {
					this.toasts = this.toasts.filter(function (toast) { return keys.indexOf(toast.key) < 0; });
				}
			}
			dismissToastsForSid(sid) {
				var self = this;
				var keys = this.toasts.filter(function (toast) { return toast.sid === sid; }).map(function (toast) { return toast.key; });
				keys.forEach(function (key) { self.clearToastTimer(key); });
				if (keys.length) {
					this.toasts = this.toasts.filter(function (toast) { return keys.indexOf(toast.key) < 0; });
				}
			}
			showToast(item) {
				if (!this.config.toast) return;
				var self = this;
				var duration = item.kind === "error" ? 9000 : item.pending ? 8000 : 6000;
				var key = "t" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
				var toast = {
					key: key,
					itemId: item.id,
					kind: item.kind,
					title: item.title,
					body: item.body,
					sid: item.sid,
					ts: Date.now(),
					duration: duration
				};
				this.toasts.push(toast);
				while (this.toasts.length > MAX_TOASTS) {
					var dropped = this.toasts.shift();
					this.clearToastTimer(dropped.key);
				}
				var timer;
				try {
					if (typeof this.ctx.timeout === "function") {
						timer = this.ctx.timeout(function () { self.dismissToast(key); }, duration);
					} else {
						var nativeId = setTimeout(function () { self.dismissToast(key); }, duration);
						timer = function () { clearTimeout(nativeId); };
					}
				} catch (_error) {
					timer = function () {};
				}
				this.toastTimers.set(key, timer);
			}

			// ---- 提示音 ----
			ensureAudio() {
				if (this.audio) return this.audio;
				var AC = typeof window !== "undefined" ? (window.AudioContext || window.webkitAudioContext) : null;
				if (typeof AC !== "function") return null;
				try {
					this.audio = new AC();
					return this.audio;
				} catch (error) {
					this.diag.sound.error += 1;
					this.recordError("audio-init", error);
					return null;
				}
			}
			unlockAudio() {
				var wasUnlocked = this.audioUnlocked;
				this.audioUnlocked = true;
				var ac = this.ensureAudio();
				if (!ac) {
					if (!wasUnlocked) {
						this.emit();
						this.publishDiag();
					}
					return;
				}
				var resuming = ac.state === "suspended" && typeof ac.resume === "function";
				if (resuming) {
					try {
						var p = ac.resume();
						if (p && typeof p.catch === "function") p.catch(function () {});
					} catch (_error) { /* ignore */ }
				}
				if (!wasUnlocked || resuming) {
					this.emit();
					this.publishDiag();
				}
			}
			renderTones(ac, kind, volume) {
				var raw = Number(volume);
				if (!Number.isFinite(raw) || raw <= 0) {
					this.diag.sound.blocked += 1;
					this.diag.sound.lastError = "volume-zero";
					return false;
				}
				try {
					var t0 = ac.currentTime;
					var vol = Math.min(1, Math.max(0.0001, raw));
					var patterns = {
						alert: [[880, 0], [1318.5, 0.14]],
						done: [[659.3, 0], [987.8, 0.12]],
						error: [[440, 0], [329.6, 0.16]],
						test: [[523.25, 0], [783.99, 0.12]]
					};
					var tones = patterns[kind] || patterns.done;
					tones.forEach(function (tone) {
						var osc = ac.createOscillator();
						var gain = ac.createGain();
						osc.type = "sine";
						osc.frequency.value = tone[0];
						gain.gain.setValueAtTime(0.0001, t0 + tone[1]);
						gain.gain.exponentialRampToValueAtTime(vol, t0 + tone[1] + 0.02);
						gain.gain.exponentialRampToValueAtTime(0.0001, t0 + tone[1] + 0.32);
						osc.connect(gain);
						gain.connect(ac.destination);
						osc.start(t0 + tone[1]);
						osc.stop(t0 + tone[1] + 0.4);
					});
					return true;
				} catch (error) {
					this.diag.sound.error += 1;
					this.diag.sound.lastError = String((error && error.message) || error);
					this.recordError("chime", error);
					return false;
				}
			}
			/** 真正排程一次音型；返回的 Promise 只在浏览器确认运行且音型入队后 resolve(true)。 */
			scheduleTone(kind) {
				this.diag.sound.attempt += 1;
				if (!this.audio && !this.audioUnlocked) {
					this.diag.sound.blocked += 1;
					this.diag.sound.lastError = "gesture-required";
					return Promise.resolve(false);
				}
				var ac = this.ensureAudio();
				if (!ac) {
					this.diag.sound.blocked += 1;
					this.diag.sound.lastError = "unsupported";
					return Promise.resolve(false);
				}
				var self = this;
				var resume = Promise.resolve();
				if (ac.state !== "running" && typeof ac.resume === "function") {
					this.diag.sound.deferred += 1;
					try {
						resume = Promise.resolve(ac.resume());
					} catch (error) {
						this.diag.sound.error += 1;
						this.diag.sound.lastError = String((error && error.message) || error);
						this.recordError("audio-resume", error);
						return Promise.resolve(false);
					}
				}
				return resume.then(function () {
					if (self.disposed) return false;
					if (ac.state !== "running") {
						self.diag.sound.blocked += 1;
						self.diag.sound.lastError = "audio-" + ac.state;
						return false;
					}
					if (self.renderTones(ac, kind, self.config.volume)) {
						self.diag.sound.played += 1;
						return true;
					}
					return false;
				}, function (error) {
					self.diag.sound.blocked += 1;
					self.diag.sound.lastError = String((error && error.message) || error);
					self.recordError("audio-resume", error);
					return false;
				});
			}
			playChime(kind, force) {
				if (!force && !this.config.sound) return false;
				var self = this;
				this.scheduleTone(kind).then(function () {
					self.emit();
					self.publishDiag();
				}, function () {});
				return true;
			}
			testSound() {
				var self = this;
				this.audioUnlocked = true;
				this.unlockAudio();
				return this.scheduleTone("test").then(function (ok) {
					self.emit();
					self.publishDiag();
					return { ok: !!ok, message: self.t(ok ? "test.soundOk" : "test.soundBlocked") };
				});
			}
			requestPermission() {
				var self = this;
				if (!this.notifySupported()) return Promise.resolve("unsupported");
				return new Promise(function (resolve) {
					var settled = false;
					function finish(value) {
						if (settled) return;
						settled = true;
						if (self.disposed) { resolve(value); return; }
						self.emit();
						self.publishDiag();
						resolve(value || self.getPermission());
					}
					try {
						var result = Notification.requestPermission(function (value) { finish(value); });
						if (result && typeof result.then === "function") {
							result.then(finish, function (error) {
								self.recordError("request-permission", error);
								finish(self.getPermission());
							});
						} else if (result !== undefined) {
							finish(result);
						}
					} catch (error) {
						self.recordError("request-permission", error);
						finish(self.getPermission());
					}
				});
			}
			testOsNotification() {
				var self = this;
				if (!this.notifySupported()) return Promise.resolve({ ok: false, message: this.t("test.noSupport") });
				function proceed() {
					var permission = self.getPermission();
					if (permission !== "granted") {
						return { ok: false, message: self.t("test.denied", { permission: permission }) };
					}
					try {
						new Notification(self.t("test.title"), {
							body: self.t("test.body"),
							tag: PLUGIN_ID + ":test",
							silent: true
						});
						self.diag.os.sent += 1;
						return { ok: true, message: self.t("test.sent") };
					} catch (error) {
						self.diag.os.error += 1;
						self.recordError("os-test", error);
						return { ok: false, message: self.t("test.failed", { message: String((error && error.message) || error) }) };
					}
				}
				if (this.getPermission() === "default") {
					return this.requestPermission().then(proceed);
				}
				return Promise.resolve(proceed());
			}

			// ---- OS 系统通知 ----
			showOsNotice(problem) {
				if (this.warnedOs[problem]) return;
				this.warnedOs[problem] = true;
				var title = problem === "unsupported" ? this.t("notice.osUnsupported.title") : this.t("notice.osPermission.title");
				var body = problem === "unsupported" ? this.t("notice.osUnsupported.body") : this.t("notice.osPermission.body");
				this.addItem({ kind: "warning", title: title, body: body, attention: true, read: false });
			}
			requestOs(item, tagSuffix) {
				this.diag.os.attempt += 1;
				var unattended = this.pageUnattended();
				var wanted = this.config.notify || (unattended && this.config.escalateOnHidden);
				if (!wanted) {
					this.diag.os.skipDisabled += 1;
					this.diag.os.lastSkip = "disabled(unattended:" + unattended + ")";
					return false;
				}
				if (!this.notifySupported()) {
					this.diag.os.skipUnsupported += 1;
					this.diag.os.lastSkip = "unsupported";
					if (unattended && this.config.escalateOnHidden) this.showOsNotice("unsupported");
					return false;
				}
				var permission = this.getPermission();
				if (permission !== "granted") {
					this.diag.os.skipPermission += 1;
					this.diag.os.lastSkip = "permission:" + permission;
					if (unattended && this.config.escalateOnHidden) this.showOsNotice(permission);
					return false;
				}
				var self = this;
				try {
					var osTitle = item.title;
					var osBody = item.body;
					if (item.sid && (item.kind === "completion" || item.kind === "error")) {
						var label = this.getSessionLabel(item.sid);
						if (label) {
							osTitle = label;
							osBody = item.kind === "completion" ? this.t("completion.title") : (item.body || this.t("error.title"));
						}
					}
					var notification = new Notification(osTitle, {
						body: osBody,
						tag: PLUGIN_ID + ":" + tagSuffix,
						silent: true,
						requireInteraction: !!item.pending,
						data: { sid: item.sid, itemId: item.id }
					});
					item.osTag = tagSuffix;
					this.activeOs.set(notification, { tag: tagSuffix, itemId: item.id, sid: item.sid });
					this.diag.os.sent += 1;
					notification.onclick = function () {
						if (self.disposed) return;
						self.diag.os.clicked += 1;
						if (item.sid) self.openSession(item.sid);
						if (typeof window !== "undefined" && typeof window.focus === "function") {
							try { window.focus(); } catch (_error) { /* ignore */ }
						}
						try { notification.close(); } catch (_error) { /* ignore */ }
						self.commit();
					};
					notification.onclose = function () { self.activeOs.delete(notification); };
					notification.onerror = function () {
						self.diag.os.error += 1;
						self.recordError("os-notify", new Error("notification error event"));
					};
					return true;
				} catch (error) {
					this.diag.os.error += 1;
					this.recordError("os-notify", error);
					return false;
				}
			}
			closeOsTag(tag) {
				var self = this;
				var matches = [];
				this.activeOs.forEach(function (entry, notification) {
					if (entry.tag === tag) matches.push(notification);
				});
				matches.forEach(function (notification) {
					self.activeOs.delete(notification);
					try { notification.close(); } catch (_error) { /* ignore */ }
				});
			}
			closeOsForSid(sid) {
				var self = this;
				var matches = [];
				this.activeOs.forEach(function (entry, notification) {
					if (entry.sid === sid) matches.push(notification);
				});
				matches.forEach(function (notification) {
					self.activeOs.delete(notification);
					try { notification.close(); } catch (_error) { /* ignore */ }
				});
			}
			closeAllOs() {
				this.activeOs.forEach(function (_entry, notification) {
					try { notification.close(); } catch (_error) { /* ignore */ }
				});
				this.activeOs.clear();
			}

			// ---- 去重与通道分发 ----
			passCooldown(key) {
				var cooldown = Number(this.config.cooldownMs) || 0;
				if (cooldown <= 0) return true;
				var now = Date.now();
				var last = this.cooldowns.get(key) || 0;
				if (now - last < cooldown) return false;
				this.cooldowns.set(key, now);
				if (this.cooldowns.size > 200) {
					var cutoff = now - cooldown;
					this.cooldowns.forEach(function (ts, candidate) {
						if (ts < cutoff) this.cooldowns.delete(candidate);
					}, this);
				}
				return true;
			}
			dispatchChannels(item, options) {
				if (this.disposed) return;
				if (isQuietAt(this.config.quiet, new Date(item.ts))) {
					this.diag.counters.suppressedQuiet += 1;
					this.commit();
					return;
				}
				if (options.cooldownKey && !this.passCooldown(options.cooldownKey)) {
					this.diag.counters.suppressedCooldown += 1;
					this.commit();
					return;
				}
				if (options.sound) this.playChime(options.chime || "alert", false);
				if (options.os) this.requestOs(item, options.osTag || item.kind);
				if (options.toast) this.showToast(item);
				this.commit();
			}

			// ---- 待处理 / 完成 / 异常 检测 ----
			summarizePending(interaction) {
				var kind = interaction.kind;
				if (kind === "approval") {
					var tool = typeof interaction.toolName === "string" && interaction.toolName ? interaction.toolName : this.t("pending.unknownTool");
					var reason = "";
					if (interaction.displayReason && typeof interaction.displayReason === "object") {
						try {
							if (this.ctx.locale && typeof this.ctx.locale.resolveText === "function") {
								reason = this.ctx.locale.resolveText(interaction.displayReason) || "";
							}
						} catch (_error) { /* ignore */ }
					}
					if (!reason && typeof interaction.reason === "string") reason = interaction.reason;
					return {
						title: this.t("pending.approval.title", { tool: tool }),
						body: reason ? truncate(reason, 160) : this.t("pending.approval.body")
					};
				}
				if (kind === "plan-review") {
					var questionsForPlan = Array.isArray(interaction.questions) ? interaction.questions : [];
					var firstPlan = questionsForPlan[0] || {};
					var planText = typeof firstPlan.detail === "string" && firstPlan.detail ? firstPlan.detail : "";
					if (!planText && typeof firstPlan.question === "string") planText = firstPlan.question;
					return {
						title: this.t("pending.planReview.title"),
						body: planText ? truncate(planText, 160) : this.t("pending.planReview.body")
					};
				}
				if (kind === "question") {
					var questions = Array.isArray(interaction.questions) ? interaction.questions : [];
					var first = questions[0] || {};
					var text = typeof first.question === "string" && first.question ? first.question : "";
					return {
						title: questions.length > 1 ? this.t("pending.question.titleMany", { count: questions.length }) : this.t("pending.question.title"),
						body: text ? truncate(text, 160) : this.t("pending.question.body")
					};
				}
				return { title: this.t("pending.unknown.title"), body: this.t("pending.unknown.body") };
			}
			handlePending(sid, interaction, key, initial) {
				var kind = typeof interaction.kind === "string" ? interaction.kind : "unknown";
				var tracked = { key: key, kind: kind, itemId: null };
				this.trackedPending.set(sid, tracked);
				var allowed = this.config.alertKinds.indexOf(kind) >= 0;
				if (!allowed) return;
				this.note("pending");
				if (kind === "approval") this.note("approval");
				else if (kind === "question") this.note("question");
				else if (kind === "plan-review") this.note("planReview");
				var info = this.summarizePending(interaction);
				var item = this.addItem({
					kind: kind,
					title: info.title,
					body: info.body,
					sid: sid,
					pending: true,
					attention: true,
					read: false,
					sourceKey: key
				});
				tracked.itemId = item.id;
				if (initial) {
					this.commit();
					return;
				}
				this.dispatchChannels(item, {
					cooldownKey: "pending:" + sid + ":" + key,
					chime: "alert",
					sound: true,
					os: true,
					toast: true,
					osTag: "pending:" + sid
				});
			}
			resolvePendingByKey(sid, key) {
				var tracked = this.trackedPending.get(sid);
				if (!tracked || tracked.key !== key) return;
				this.trackedPending.delete(sid);
				if (tracked.itemId !== null) {
					var item = this.itemsById.get(tracked.itemId);
					if (item) {
						item.pending = false;
						item.attention = false;
						item.read = true;
						item.resolvedAt = Date.now();
						if (item.osTag) this.closeOsTag(item.osTag);
						this.dismissToastsForItem(item.id);
					}
				}
				this.closeOsTag("pending:" + sid);
				this.dismissToastsForSid(sid);
			}
			isRecentError(sid) {
				// 同一轮次的错误标记：在下一轮 running=true 时清除。
				return this.recentErrors.has(sid);
			}
			rememberError(sid) {
				var now = Date.now();
				this.recentErrors.set(sid, now);
				if (this.recentErrors.size > 200) {
					var self = this;
					this.recentErrors.forEach(function (ts, candidate) {
						if (ts < now - 3600000) self.recentErrors.delete(candidate);
					});
					while (this.recentErrors.size > 500) {
						var first = this.recentErrors.keys().next();
						if (first.done) break;
						this.recentErrors.delete(first.value);
					}
				}
			}
			refreshRecentError(sid, message) {
				if (typeof message !== "string" || !message.trim()) return;
				var body = truncate(message.trim(), 180);
				for (var i = 0; i < this.items.length; i += 1) {
					var item = this.items[i];
					if (item.sid === sid && item.kind === "error") {
						if (item.body !== body) {
							item.body = body;
							this.commit();
						}
						return;
					}
				}
			}
			findTurnItem(sid) {
				for (var i = 0; i < this.items.length; i += 1) {
					var item = this.items[i];
					if (!item.pending && item.sid === sid && (item.kind === "completion" || item.kind === "error")) return item;
				}
				return null;
			}
			upsertTurnItem(sid, kind, body, silent) {
				var isError = kind === "error";
				var title = this.t(isError ? "error.title" : "completion.title");
				var text = typeof body === "string" && body ? body : this.t(isError ? "error.body" : "completion.body");
				var existing = this.findTurnItem(sid);
				if (existing) {
					var index = this.items.indexOf(existing);
					if (index >= 0) this.items.splice(index, 1);
					existing.kind = kind;
					existing.title = title;
					existing.body = text;
					existing.ts = Date.now();
					existing.attention = !silent;
					existing.read = !!silent;
					delete existing.resolvedAt;
					this.items.unshift(existing);
					return existing;
				}
				return this.addItem({
					kind: kind,
					title: title,
					body: text,
					sid: sid,
					attention: !silent,
					read: !!silent
				});
			}
			handleTurnFailure(sid, message) {
				if (!this.config.agentError) return;
				if (this.isSubagentSession(sid)) return;
				if (this.isRecentError(sid)) return;
				this.note("error");
				this.rememberError(sid);
				var body = typeof message === "string" && message.trim() ? truncate(message.trim(), 180) : this.t("error.body");
				var item = this.upsertTurnItem(sid, "error", body);
				this.dispatchChannels(item, {
					cooldownKey: "error:" + sid,
					chime: "error",
					sound: true,
					os: true,
					toast: true,
					osTag: "error:" + sid
				});
			}
			onHostError(sid, message) {
				if (typeof sid !== "string" || !sid) return;
				if (!this.config.agentError) return;
				if (this.isSubagentSession(sid)) return;
				if (this.isRecentError(sid)) {
					// 状态快照可能先于 api-session/error 到达；把真实错误信息补回最近一条错误记录。
					this.refreshRecentError(sid, message);
					return;
				}
				this.handleTurnFailure(sid, message);
			}
			handleCompletion(sid) {
				if (!this.config.completion) return;
				if (this.isSubagentSession(sid)) return;
				if (this.trackedPending.has(sid)) return;
				if (this.isRecentError(sid)) return;
				if (this.isViewingSession(sid)) {
					// 用户正在看当前会话：静默写入最近记录，不响铃、不弹 toast、不发系统通知。
					this.diag.counters.suppressedFocused += 1;
					this.upsertTurnItem(sid, "completion", null, true);
					this.commit();
					return;
				}
				this.note("completion");
				var item = this.upsertTurnItem(sid, "completion");
				this.dispatchChannels(item, {
					cooldownKey: "completion:" + sid,
					chime: "done",
					sound: this.config.completionSound,
					os: this.config.completionNotify,
					toast: true,
					osTag: "completion:" + sid
				});
			}
			markOrAddUnread(sid, failed) {
				if (failed) {
					if (!this.config.agentError) return;
				} else if (!this.config.completion) return;
				// 同一会话只保留一条完成/异常记录：手动标未读或重连时复用该条并置顶。
				var existing = this.findTurnItem(sid);
				if (existing) {
					var index = this.items.indexOf(existing);
					if (index >= 0) this.items.splice(index, 1);
					if (failed && existing.kind !== "error") {
						existing.kind = "error";
						existing.title = this.t("error.title");
						existing.body = this.t("error.body");
					}
					existing.ts = Date.now();
					existing.read = false;
					existing.attention = true;
					this.items.unshift(existing);
				} else {
					this.upsertTurnItem(sid, failed ? "error" : "completion");
				}
				this.commit();
			}
			handleExistingUnread(sid, failed) {
				if (failed) {
					if (!this.config.agentError) return;
				} else if (!this.config.completion) return;
				this.upsertTurnItem(sid, failed ? "error" : "completion");
				this.commit();
			}
			markCompletionRead(sid) {
				var changed = false;
				for (var i = 0; i < this.items.length; i += 1) {
					var item = this.items[i];
					if (item.sid !== sid || item.pending) continue;
					if ((item.kind === "completion" || item.kind === "error") && item.attention && !item.read) {
						item.read = true;
						changed = true;
					}
				}
				if (changed) this.commit();
			}
			onStatusSnapshot(snapshot, initial) {
				if (this.disposed) return;
				if (!snapshot || typeof snapshot.forEach !== "function") {
					this.recordError("status", new Error("invalid session status snapshot"));
					return;
				}
				var self = this;
				var seen = new Set();
				snapshot.forEach(function (status, rawSid) {
					if (!status || typeof status !== "object") return;
					var sid = String(rawSid);
					seen.add(sid);
					var prev = self.sessionStates.get(sid) || {
						running: undefined,
						pendingKey: null,
						unread: false,
						failed: false
					};
					var pendingInteraction = status.pendingInteraction && typeof status.pendingInteraction === "object"
						? status.pendingInteraction : null;
					var pendingKey = null;
					if (pendingInteraction) {
						if (typeof pendingInteraction.key === "string" && pendingInteraction.key) pendingKey = pendingInteraction.key;
						else pendingKey = String(pendingInteraction.kind || "pending") + ":" + String(pendingInteraction.callId || pendingInteraction.sessionId || sid);
					}
					if (pendingKey !== prev.pendingKey) {
						if (prev.pendingKey) self.resolvePendingByKey(sid, prev.pendingKey);
						if (pendingInteraction && pendingKey) self.handlePending(sid, pendingInteraction, pendingKey, initial);
					}
					var unread = !!status.completionUnread;
					var failed = unread && !!status.completionFailed;
					var completedEdge = prev.running === true && status.running === false;
					var unreadEdge = !prev.unread && unread;
					// 子代理会话只保留需要人工处理的待办提醒；完成/异常与未读记录不进入通知中心。
					if (!self.isSubagentSession(sid)) {
						if (!initial) {
							if (completedEdge && !pendingKey) {
								if (failed) self.handleTurnFailure(sid);
								else self.handleCompletion(sid);
							} else if (unreadEdge && !pendingKey) {
								self.markOrAddUnread(sid, failed);
							}
						} else if (unread && !pendingKey) {
							self.handleExistingUnread(sid, failed);
						}
						if (status.running === true && prev.running !== true) self.recentErrors.delete(sid);
						if (prev.unread && !unread) self.markCompletionRead(sid);
					}
					self.sessionStates.set(sid, {
						running: status.running,
						pendingKey: pendingKey,
						unread: unread,
						failed: failed
					});
				});
				// 已从状态表消失的会话：仅清理待处理跟踪，不做错误推断。
				Array.from(this.sessionStates.keys()).forEach(function (sid) {
					if (seen.has(sid)) return;
					var prev = this.sessionStates.get(sid);
					if (prev && prev.pendingKey) this.resolvePendingByKey(sid, prev.pendingKey);
					this.sessionStates.delete(sid);
				}, this);
				this.initialized = true;
				this.commit();
			}
			onConnectionReset() {
				if (this.disposed) return;
				// DSH Gateway 首次建立连接也会发出 connection/reset；不把首次连接误报成“恢复”。
				if (!this.hadConnectionReset) {
					this.hadConnectionReset = true;
					return;
				}
				if (!this.config.connection) return;
				this.note("connection");
				var item = this.addItem({
					kind: "connection",
					title: this.t("connection.title"),
					body: this.t("connection.body"),
					attention: false,
					read: true
				});
				this.dispatchChannels(item, {
					cooldownKey: "connection",
					sound: false,
					os: false,
					toast: true
				});
			}

			// ---- 安装 / 清理 / 模拟入口 ----
			installStyles() {
				if (typeof document === "undefined" || typeof document.createElement !== "function") return function () {};
				var selector = 'style[data-plugin="' + PLUGIN_ID + '"][data-path="lib/client.js"]';
				var existing = null;
				try { existing = document.querySelector(selector); } catch (_error) { existing = null; }
				if (existing) return function () {};
				var tag = document.createElement("style");
				try {
					tag.dataset.plugin = PLUGIN_ID;
					tag.dataset.path = "lib/client.js";
				} catch (_error) {
					tag.setAttribute("data-plugin", PLUGIN_ID);
					tag.setAttribute("data-path", "lib/client.js");
				}
				tag.textContent = CSS;
				if (document.head && typeof document.head.appendChild === "function") document.head.appendChild(tag);
				return function () {
					try {
						if (tag.parentNode && typeof tag.parentNode.removeChild === "function") tag.parentNode.removeChild(tag);
						else if (typeof tag.remove === "function") tag.remove();
					} catch (_error) { /* ignore */ }
				};
			}
			installDomListeners() {
				if (typeof document === "undefined") return function () {};
				var self = this;
				var offs = [];
				function on(target, event, handler, options) {
					if (!target || typeof target.addEventListener !== "function") return;
					target.addEventListener(event, handler, options);
					offs.push(function () { target.removeEventListener(event, handler, options); });
				}
				on(document, "visibilitychange", function () {
					self.diag.lastVisibility = String(document.visibilityState || "unknown") + "@" + new Date().toISOString();
					self.emit();
					self.publishDiag();
				});
				if (typeof window !== "undefined") {
					on(window, "focus", function () { self.diag.lastFocusAt = Date.now(); self.emit(); });
					on(window, "blur", function () { self.emit(); });
					on(window, "pointerdown", function () { self.unlockAudio(); }, { capture: true, passive: true });
					on(window, "keydown", function () { if (!self.audioUnlocked) self.unlockAudio(); }, { capture: true });
				}
				// 监听 document.title 的外部更新，避免把 DSH 自己设置的会话标题冲掉。
				try {
					var MO = typeof MutationObserver === "function" ? MutationObserver : null;
					if (MO) {
						var target = (document.querySelector && document.querySelector("title")) || document.head || document.documentElement;
						if (target) {
							var observer = new MO(function () { self.handleTitleMutation(); });
							observer.observe(target, { childList: true, subtree: true, characterData: true });
							offs.push(function () { try { observer.disconnect(); } catch (_error) {} });
						}
					}
				} catch (_error) { /* 非 DOM 环境 */ }
				return function () { offs.forEach(function (off) { try { off(); } catch (_error) {} }); };
			}
			installPermissionWatch() {
				if (typeof navigator === "undefined" || !navigator.permissions || typeof navigator.permissions.query !== "function") return function () {};
				var self = this;
				var cancelled = false;
				var status = null;
				function changed() {
					if (self.disposed) return;
					self.emit();
					self.publishDiag();
				}
				try {
					Promise.resolve(navigator.permissions.query({ name: "notifications" })).then(function (result) {
						if (cancelled || self.disposed) return;
						status = result;
						if (status && typeof status.addEventListener === "function") {
							try { status.addEventListener("change", changed); }
							catch (_error) { status = null; }
						}
					}, function () {});
				} catch (_error) { /* 浏览器不支持 Permissions API */ }
				return function () {
					cancelled = true;
					if (status && typeof status.removeEventListener === "function") {
						try { status.removeEventListener("change", changed); } catch (_error) { /* ignore */ }
					}
				};
			}
			installSimulation() {
				var self = this;
				var SIM_SID = "sim-notifier";
				var simCounter = 0;
				this.simApi = {
					sid: SIM_SID,
					pending: function (lane, text) {
						var kind = lane === "question" || lane === "plan-review" ? lane : "approval";
						var key = "sim:" + kind + ":" + (++simCounter);
						var interaction;
						if (kind === "approval") {
							interaction = { key: key, kind: kind, toolName: "bash", reason: String(text || "模拟：等待审批演练") };
						} else if (kind === "plan-review") {
							interaction = { key: key, kind: kind, questions: [{ id: "plan", question: String(text || "模拟：计划等待确认"), options: [{ label: "Approve" }, { label: "Decline" }] }] };
						} else {
							interaction = { key: key, kind: kind, questions: [{ id: "q", question: String(text || "模拟：这是一个测试提问") }] };
						}
						var prev = self.trackedPending.get(SIM_SID);
						if (prev) self.resolvePendingByKey(SIM_SID, prev.key);
						self.handlePending(SIM_SID, interaction, key, false);
						self.commit();
						return "pending(" + kind + ") 已触发。要试回合结束请先 clear()——有待处理项时会正确抑制。";
					},
					clear: function () {
						var tracked = self.trackedPending.get(SIM_SID);
						if (tracked) self.resolvePendingByKey(SIM_SID, tracked.key);
						self.commit();
						return "模拟待处理已清除";
					},
					idle: function () {
						self.handleCompletion(SIM_SID);
						return "idle 已触发（若有待处理项会被抑制，先 clear()）";
					},
					error: function (message) {
						self.recentErrors.delete(SIM_SID);
						self.handleTurnFailure(SIM_SID, message || "模拟：会话运行异常演练");
						return "error 已触发";
					},
					reconnect: function () {
						if (!self.hadConnectionReset) self.hadConnectionReset = true;
						self.note("connection");
						if (self.config.connection) {
							var item = self.addItem({
								kind: "connection",
								title: self.t("connection.title"),
								body: self.t("connection.body") + "（模拟）",
								attention: false,
								read: true
							});
							self.dispatchChannels(item, { cooldownKey: "connection", sound: false, os: false, toast: true });
						}
						return "reconnect 已触发";
					},
					reset: function () {
						var tracked = self.trackedPending.get(SIM_SID);
						if (tracked) self.trackedPending.delete(SIM_SID);
						self.items = self.items.filter(function (item) { return !self.isSimSid(item.sid); });
						self.itemsById = new Map(self.items.map(function (item) { return [item.id, item]; }));
						self.dismissToastsForSid(SIM_SID);
						self.commit();
						return "已重置模拟通知（真实会话状态与通知记录保留）";
					},
					help: "pending(lane, text) → clear() → idle()；pending 可选 approval / question / plan-review；error(msg)；reconnect()；reset()。注意：同类提醒受 cooldownMs 冷却；免打扰时段内只静默更新徽标与通知中心；OS 通知需先在插件页申请权限。模拟条目的「前往」不会真的打开会话。"
				};
				try { if (typeof window !== "undefined") window.__NOTIFIER_SIM__ = this.simApi; } catch (_error) { /* ignore */ }
			}

			start() {
				var self = this;
				var ctx = this.ctx;
				// 文案字典
				ctx.effect(function () { return ctx.locale.register(NS, { zh: MESSAGES.zh, en: MESSAGES.en }); }, PLUGIN_ID + ": locale");
				this.t = this.makeTranslator();
				ctx.effect(function () { return self.installStyles(); }, PLUGIN_ID + ": styles");
				ctx.effect(function () { self.config = self.coerceConfig(self.readRawConfig()); return self.bindConfig(); }, PLUGIN_ID + ": synced config");
				ctx.effect(function () { return self.installDomListeners(); }, PLUGIN_ID + ": dom listeners");
				ctx.effect(function () { return self.installPermissionWatch(); }, PLUGIN_ID + ": permission watch");
				// 若插件在已连接之后才装入（热启用），第一次 connection/reset 就是真正的重连；
				// 若它在启动时与 Gateway 一起装入，第一次 reset 则是首次连接，不提醒。
				try {
					var connectionState = ctx.connection && ctx.connection.state && typeof ctx.connection.state.getSnapshot === "function"
						? ctx.connection.state.getSnapshot() : undefined;
					// undefined 代表 Gateway 还没跑过第一次连接；已有状态（connected /
					// disconnected / connecting）都说明这是热启用或重连中，下一次 reset 是恢复。
					if (connectionState !== undefined) self.hadConnectionReset = true;
				} catch (_error) { /* ignore */ }

				if (ctx.configForms && typeof ctx.configForms.get === "function") {
					this.form = ctx.configForms.get(ENTRY_ID);
					ctx.effect(function () { return self.form.subscribe(function () { self.publishDiag(); }); }, PLUGIN_ID + ": config form mirror");
				} else {
					this.recordError("configForms", new Error("configForms service unavailable"));
				}

				// 状态表：running / pendingInteraction / completionUnread / completionFailed。
				if (ctx.uiSession && ctx.uiSession.sessionStatus) {
					var status = ctx.uiSession.sessionStatus;
					this.onStatusSnapshot(status.getSnapshot(), true);
					ctx.effect(function () {
						return status.subscribe(function () { self.onStatusSnapshot(status.getSnapshot(), false); });
					}, PLUGIN_ID + ": session status");
				} else {
					this.recordError("session-status", new Error("uiSession.sessionStatus unavailable"));
				}

				if (ctx.sessions && ctx.sessions.list && typeof ctx.sessions.list.subscribe === "function") {
					ctx.effect(function () { return ctx.sessions.list.subscribe(function () { self.emit(); }); }, PLUGIN_ID + ": session titles");
				}
				if (ctx.remote && typeof ctx.remote.$on === "function") {
					ctx.effect(function () {
						return ctx.remote.$on("api-session/error", function (sessionId, message) {
							try { self.onHostError(sessionId, message); } catch (error) { self.recordError("error-event", error); }
						});
					}, PLUGIN_ID + ": api-session/error");
				}
				ctx.effect(function () {
					return ctx.on("connection/reset", function () {
						try { self.onConnectionReset(); } catch (error) { self.recordError("connection-reset", error); }
					});
				}, PLUGIN_ID + ": connection reset");

				// UI 落点
				ctx.slots.inject("shell.overlay", function () {
					return ctx.slots.register({
						name: "shell.overlay",
						id: OVERLAY_ID,
						order: 40,
						label: function () { return self.t("dock.title"); },
						locale: NS
					}, NotifierOverlay);
				});
				ctx.slots.inject("plugins.bundle.config", function () {
					return ctx.slots.register({
						name: "plugins.bundle.config",
						key: PLUGIN_ID,
						locale: NS
					}, BundleConfig);
				});

				this.installSimulation();
				ctx.effect(function () {
					return function () {
						if (typeof window !== "undefined" && window.__NOTIFIER_SIM__ === self.simApi) {
							try { delete window.__NOTIFIER_SIM__; } catch (_error) { /* ignore */ }
						}
					};
				}, PLUGIN_ID + ": simulation cleanup");
				ctx.effect(function () { return function () { self.dispose(); }; }, PLUGIN_ID + ": final cleanup");

				this.applyTitle();
				this.publishDiag();
				this.emit();
			}

			dispose() {
				if (this.disposed) return;
				this.disposed = true;
				this.clearToasts();
				this.listeners.clear();
				this.closeAllOs();
				if (this.audio && typeof this.audio.close === "function") {
					try { this.audio.close(); } catch (_error) { /* ignore */ }
				}
				this.audio = null;
				if (this.diagExposed && typeof window !== "undefined" && window.__NOTIFIER_DIAG__ === this.diagExposed) {
					try { delete window.__NOTIFIER_DIAG__; } catch (_error) { /* ignore */ }
				}
				this.diagExposed = null;
				this.restoreTitle();
			}
		}

		// ------------------------------------------------------------------
		// 样式（只使用 DSH 主题令牌；浅色/深色主题自动适配）
		// ------------------------------------------------------------------
		var CSS = [
			".hn-overlay{position:fixed;right:16px;bottom:64px;z-index:900;display:flex;flex-direction:column;align-items:flex-end;gap:10px;pointer-events:none;font-size:13px;line-height:1.45;color:var(--dsw-alias-label-primary);font-family:inherit}",
			".hn-overlay>*{pointer-events:auto}",
			".hn-dock{display:flex;flex-direction:column;align-items:flex-end;gap:10px}",
			".hn-dock-bell{position:relative;box-sizing:border-box;width:34px;height:34px;border-radius:100px;corner-shape:round;border:0;--dsw-elevation-stroke-color:var(--dsw-alias-border-l3);background:var(--dsw-alias-button-floating-fill);color:var(--dsw-alias-label-primary);display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;box-shadow:var(--dsw-elevation-panel);transition:transform .12s ease,background .12s ease}",
			".hn-dock-bell:hover{background:var(--dsw-alias-button-floating-hover)}",
			".hn-dock-bell:focus-visible,.hn-switch:focus-visible,.hn-iconbtn:focus-visible,.hn-save:focus-visible,.hn-toast-main:focus-visible,.hn-toast-close:focus-visible,.hn-entry-main:focus-visible,.hn-entry-action:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}",
			".hn-dock-bell svg{width:16px;height:16px;display:block}",
			".hn-dock-badge{position:absolute;top:-4px;right:-4px;display:flex;align-items:center;justify-content:center;box-sizing:border-box;min-width:18px;height:18px;padding:0 4px;border-radius:999px;corner-shape:round;background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-primary-foreground);font-size:11px;line-height:14px;font-weight:500;pointer-events:none}",
			".hn-panel{width:328px;max-width:calc(100vw - 24px);max-height:min(60vh,480px);display:flex;flex-direction:column;border-radius:12px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);box-shadow:0 10px 30px color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent);overflow:hidden}",
			".hn-panel:focus{outline:none}",
			".hn-panel-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 8px 8px 14px;border-bottom:1px solid var(--dsw-alias-border-l1);flex:none}",
			".hn-panel-title{font-weight:600;font-size:13px}",
			".hn-panel-actions{display:flex;align-items:center;gap:2px}",
			".hn-panel-body{overflow:auto;overscroll-behavior:contain;padding:2px 0 6px}",
			".hn-section-label{display:flex;align-items:center;gap:6px;padding:8px 14px 2px;font-size:11px;color:var(--dsw-alias-label-tertiary)}",
			".hn-section-count{font-weight:600}",
			".hn-entry{display:flex;align-items:flex-start}",
			".hn-entry-main{flex:1;min-width:0;display:flex;align-items:flex-start;gap:8px;border:0;background:transparent;color:inherit;font:inherit;text-align:left;padding:8px 6px 8px 14px;cursor:pointer}",
			".hn-entry-main:hover{background:var(--dsw-alias-interactive-bg-hover)}",
			".hn-entry-content{flex:1;min-width:0}",
			".hn-entry-title{display:flex;align-items:center;gap:6px;font-weight:500;line-height:1.35;word-break:break-word}",
			".hn-entry-pending .hn-entry-title,.hn-entry[data-unread='true'] .hn-entry-title{font-weight:600}",
			".hn-entry-body{display:block;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.45;margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".hn-entry-pending .hn-entry-body{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;white-space:normal;word-break:break-word}",
			".hn-entry-meta{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--dsw-alias-label-tertiary);margin-top:2px;min-width:0;white-space:nowrap;overflow:hidden}",
			".hn-entry-session{overflow:hidden;text-overflow:ellipsis;min-width:0}",
			".hn-entry-sep{flex:none;opacity:.7}",
			".hn-entry-action{flex:none;align-self:stretch;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:11px;cursor:pointer;padding:0 10px;border-radius:6px;display:flex;align-items:center;justify-content:center;min-width:30px}",
			".hn-entry-action:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}",
			".hn-entry-action.hn-entry-close{font-size:16px;padding:0;opacity:0;width:30px}",
			".hn-entry:hover .hn-entry-close,.hn-entry-close:focus-visible{opacity:1}",
			"@media (hover:none){.hn-entry-close{opacity:.7}}",
			".hn-kind-dot{display:inline-block;width:7px;height:7px;border-radius:50%;corner-shape:round;margin-top:5px;flex:none;background:var(--dsw-alias-brand-primary)}",
			".hn-entry[data-kind='approval'] .hn-kind-dot,.hn-entry[data-kind='plan-review'] .hn-kind-dot,.hn-entry[data-kind='question'] .hn-kind-dot,.hn-toast[data-kind='approval'] .hn-kind-dot,.hn-toast[data-kind='plan-review'] .hn-kind-dot,.hn-toast[data-kind='question'] .hn-kind-dot{background:var(--dsw-alias-state-warn-primary)}",
			".hn-entry[data-kind='error'] .hn-kind-dot,.hn-toast[data-kind='error'] .hn-kind-dot{background:var(--dsw-alias-state-error-primary)}",
			".hn-entry[data-kind='completion'] .hn-kind-dot,.hn-toast[data-kind='completion'] .hn-kind-dot{background:var(--dsw-alias-state-success-primary)}",
			".hn-time{font-size:11px;flex:none}",
			".hn-unread-dot{width:6px;height:6px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-brand-primary);display:inline-block;flex:none}",
			".hn-iconbtn{border:0;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:16px;line-height:20px;width:26px;height:26px;border-radius:6px;cursor:pointer;padding:0;flex:none;display:flex;align-items:center;justify-content:center}",
			".hn-iconbtn svg{width:16px;height:16px;display:block}",
			".hn-iconbtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}",
			".hn-iconbtn:disabled{opacity:.35;cursor:default}",
			".hn-empty{padding:26px 14px;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:12px}",
			".hn-tip-wrap{display:contents}",
			".hn-tip{display:inline-flex;align-items:center;gap:8px;position:fixed;z-index:1100;width:max-content;box-sizing:border-box;max-width:min(50vw,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;padding:3px 7px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-tooltip-bg);color:var(--dsw-alias-tooltip-label);font-size:13px;line-height:20px;white-space:pre-line;overflow-wrap:break-word;pointer-events:none;animation:hn-tip-in 150ms var(--ds-ease-in-out)}",
			".hn-tip[data-side='right'],.hn-tip[data-side='left']{transform:translateY(-50%)}",
			".hn-tip[data-side='bottom']{transform:translateX(-50%)}",
			".hn-tip[data-side='top']{transform:translate(-50%,-100%)}",
			".hn-tip[data-side='bottom'][data-align='end']{transform:translateX(-100%)}",
			".hn-tip[data-side='top'][data-align='end']{transform:translate(-100%,-100%)}",
			"@keyframes hn-tip-in{from{opacity:0}}",
			"@media (prefers-reduced-motion: reduce){.hn-tip{animation:none}}",
			".hn-toasts{display:flex;flex-direction:column;align-items:flex-end;gap:8px}",
			".hn-toast{width:320px;max-width:calc(100vw - 24px);box-sizing:border-box;display:flex;align-items:stretch;border-radius:12px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);box-shadow:0 8px 24px color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent);overflow:hidden}",
			".hn-toast[data-kind='error']{border-color:var(--dsw-alias-state-error-primary)}",
			".hn-toast[data-kind='approval'],.hn-toast[data-kind='plan-review'],.hn-toast[data-kind='question']{border-color:var(--dsw-alias-state-warn-primary)}",
			".hn-toast-main{flex:1;min-width:0;display:flex;align-items:flex-start;gap:8px;border:0;background:transparent;color:inherit;font:inherit;text-align:left;padding:10px 4px 10px 12px;cursor:pointer}",
			".hn-toast-main:hover{background:var(--dsw-alias-interactive-bg-hover)}",
			".hn-toast-content{flex:1;min-width:0}",
			".hn-toast-title{font-weight:600;margin-bottom:2px;word-break:break-word}",
			".hn-toast-meta{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:1.4;margin-top:1px;word-break:break-word}",
			".hn-toast-body{color:var(--dsw-alias-label-secondary);font-size:12px;word-break:break-word}",
			".hn-toast-close{border:0;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:17px;line-height:20px;width:34px;flex:none;cursor:pointer;padding:0}",
			".hn-toast-close:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}",
			".hn-card{display:flex;flex-direction:column;gap:14px;max-width:680px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.45}",
			".hn-status{display:flex;flex-wrap:wrap;gap:8px;align-items:center;color:var(--dsw-alias-label-secondary);font-size:12px}",
			".hn-pill{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:3px 9px;background:var(--dsw-alias-bg-layer-1)}",
			".hn-card-section{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:13px 16px;background:var(--dsw-alias-bg-layer-1)}",
			".hn-card-section>h4{margin:0 0 4px;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}",
			".hn-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:9px 0;min-height:32px}",
			".hn-row+.hn-row{border-top:1px solid var(--dsw-alias-border-l1)}",
			".hn-subrow{padding-left:14px}",
			".hn-label{display:flex;flex-direction:column;gap:2px;min-width:0}",
			".hn-title{font-size:13px}",
			".hn-hint{opacity:.82;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary)}",
			".hn-switch{position:relative;flex:none;box-sizing:border-box;width:36px;height:20px;padding:2px;border:0;border-radius:999px;corner-shape:round;background:var(--dsw-alias-border-l3);cursor:pointer}",
			".hn-switch[aria-checked='true']{background:var(--dsw-alias-brand-primary)}",
			".hn-switch:disabled{opacity:.5;cursor:default}",
			".hn-switch-thumb{display:block;width:16px;height:16px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-label-primary-foreground);transition:transform .12s ease}",
			".hn-switch[aria-checked='false'] .hn-switch-thumb{background:var(--dsw-alias-switch-thumb)}",
			".hn-switch[aria-checked='true'] .hn-switch-thumb{transform:translateX(16px)}",
			".hn-inline{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}",
			".hn-range{width:160px;max-width:42vw;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}",
			".hn-value{min-width:42px;text-align:right;font-size:12px;color:var(--dsw-alias-label-secondary)}",
			".hn-input{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border-radius:var(--dsw-radius-sm);padding:4px 8px;font:inherit;font-size:12px;line-height:18px;width:96px}",
			".hn-input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}",
			".hn-input[aria-invalid='true']{border-color:var(--dsw-alias-state-error-primary)}",
			".hn-time-input{width:92px}",
			".hn-error{margin:2px 0 0;color:var(--dsw-alias-state-error-primary);font-size:12px}",
			".hn-checks{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}",
			".hn-check{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:4px 10px;background:var(--dsw-alias-bg-base);font-size:12px;cursor:pointer}",
			".hn-check input{accent-color:var(--dsw-alias-brand-primary);margin:0}",
			".hn-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding-top:4px}",
			".hn-btn-outline{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;padding:5px 10px;cursor:pointer}",
			".hn-btn-outline:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}",
			".hn-btn-outline:disabled{opacity:.4;cursor:default}",
			".hn-btn-outline:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}",
			".hn-feedback{margin:0;font-size:12px;line-height:1.5}",
			".hn-feedback[data-tone='ok']{color:var(--dsw-alias-state-success-primary)}",
			".hn-feedback[data-tone='error']{color:var(--dsw-alias-state-error-primary)}",
			".hn-muted{margin:0;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:1.55}",
			".hn-note{margin:0;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:1.6}",
			".hn-footer{display:flex;align-items:center;justify-content:flex-end;gap:10px;flex-wrap:wrap;padding-top:2px}",
			".hn-footer-status{flex:1;min-width:140px}",
			".hn-save{box-sizing:border-box;border:1px solid transparent;border-radius:var(--dsw-radius-md);padding:5px 14px;font:inherit;font-size:13px;line-height:1.5;cursor:pointer;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3)}",
			".hn-save:disabled{opacity:.4;cursor:default}",
			".hn-discard{box-sizing:border-box;border:1px solid transparent;border-radius:var(--dsw-radius-md);padding:5px 12px;font:inherit;font-size:13px;line-height:1.5;cursor:pointer;background:transparent;color:var(--dsw-alias-label-primary)}",
			".hn-discard:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}",
			".hn-discard:disabled{opacity:.4;cursor:default}",
			".hn-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}",
			"@media (hover: hover){.hn-save:hover:not(:disabled){background:var(--dsw-alias-label-primary)}.hn-discard:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}}",
			"@media (prefers-reduced-motion: reduce){.hn-dock-bell,.hn-switch-thumb{transition:none}}"
		].join("\n");

		// ------------------------------------------------------------------
		// React hooks 与小组件
		// ------------------------------------------------------------------
		function useRuntimeTick() {
			var pair = React.useReducer(function (x) { return x + 1; }, 0);
			React.useEffect(function () {
				return runtime ? runtime.subscribe(pair[1]) : undefined;
			}, []);
			return runtime;
		}
		function useFormSnapshot(form) {
			var pair = React.useReducer(function (x) { return x + 1; }, 0);
			React.useEffect(function () {
				return form && typeof form.subscribe === "function" ? form.subscribe(pair[1]) : undefined;
			}, [form]);
			if (form && typeof form.getSnapshot === "function") return form.getSnapshot();
			return { status: "loading", value: undefined, base: undefined, user: undefined, revision: undefined, writable: false };
		}
		function useNow(intervalMs) {
			var pair = React.useState(function () { return Date.now(); });
			var now = pair[0];
			var setNow = pair[1];
			React.useEffect(function () {
				var id = setInterval(function () { setNow(Date.now()); }, intervalMs || 30000);
				return function () { clearInterval(id); };
			}, []);
			return now;
		}
		function relativeTime(ts, now, t) {
			var diff = Math.max(0, now - ts);
			if (diff < 60000) return t("time.justNow");
			if (diff < 3600000) return t("time.minutesAgo", { count: Math.floor(diff / 60000) });
			if (diff < 86400000) return t("time.hoursAgo", { count: Math.floor(diff / 3600000) });
			if (diff < 7 * 86400000) return t("time.daysAgo", { count: Math.floor(diff / 86400000) });
			try { return new Date(ts).toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }); }
			catch (_error) { return new Date(ts).toLocaleString(); }
		}
		function BellIcon() {
			return h("svg", { viewBox: "0 0 24 24", fill: "none", "aria-hidden": true },
				h("path", {
					d: "M12 3.5c-3.2 0-5 2.2-5 5.4v2.8c0 1.5-.6 2.6-1.6 3.6-.4.4-.1 1.2.5 1.2h12.2c.6 0 .9-.8.5-1.2-1-1-1.6-2.1-1.6-3.6V8.9c0-3.2-1.8-5.4-5-5.4Z",
					stroke: "currentColor",
					strokeWidth: "1.8",
					strokeLinejoin: "round"
				}),
				h("path", { d: "M9.8 18.5a2.4 2.4 0 0 0 4.4 0", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round" })
			);
		}
		function CheckIcon() {
			return h("svg", { viewBox: "0 0 24 24", fill: "none", "aria-hidden": true },
				h("path", { d: "M5 12.5l4.2 4.2L19 7.5", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round" })
			);
		}
		function TrashIcon() {
			return h("svg", { viewBox: "0 0 24 24", fill: "none", "aria-hidden": true },
				h("path", {
					d: "M5 7h14M10 7V5.2c0-.4.3-.7.7-.7h2.6c.4 0 .7.3.7.7V7M7 7l.8 11.2c.1.7.6 1.3 1.4 1.3h5.6c.8 0 1.3-.6 1.4-1.3L17 7M10.2 10.5v5.5M13.8 10.5v5.5",
					stroke: "currentColor",
					strokeWidth: "1.7",
					strokeLinecap: "round",
					strokeLinejoin: "round"
				})
			);
		}
		/** 与 DSH Tooltip 同款式的轻量 bubble（span display:contents 包裹，不改变按钮布局）。 */
		function HnTip(props) {
			var label = props.label;
			var side = props.side || "top";
			var align = props.align || "end";
			var openPair = React.useState(false);
			var open = openPair[0];
			var setOpen = openPair[1];
			var posPair = React.useState(null);
			var pos = posPair[0];
			var setPos = posPair[1];
			var wrapRef = React.useRef(null);
			var bubbleRef = React.useRef(null);
			var rectRef = React.useRef(null);
			function anchorElement() {
				var wrap = wrapRef.current;
				if (!wrap) return null;
				if (typeof wrap.querySelector === "function") {
					var found = wrap.querySelector("button");
					if (found) return found;
				}
				return wrap.firstElementChild || null;
			}
			function show() {
				if (!label || typeof window === "undefined") return;
				var el = anchorElement();
				if (!el || typeof el.getBoundingClientRect !== "function") return;
				rectRef.current = el.getBoundingClientRect();
				setPos(null);
				setOpen(true);
			}
			function hide() {
				setOpen(false);
				setPos(null);
			}
			React.useEffect(function () {
				if (!open || typeof window === "undefined") return;
				var bubble = bubbleRef.current;
				var anchor = rectRef.current;
				if (bubble && anchor) {
					var box = typeof bubble.getBoundingClientRect === "function" ? bubble.getBoundingClientRect() : { width: 0, height: 0 };
					var placed = placeTooltip(anchor, box.width, box.height, window.innerWidth || 0, window.innerHeight || 0, side, align);
					var point = tooltipStylePoint(placed, align);
					setPos({ left: point.left, top: point.top, side: placed.side });
				}
				function onViewportChange() { hide(); }
				window.addEventListener("scroll", onViewportChange, true);
				window.addEventListener("resize", onViewportChange);
				return function () {
					window.removeEventListener("scroll", onViewportChange, true);
					window.removeEventListener("resize", onViewportChange);
				};
			}, [open, label, side, align]);
			if (!label) return props.children;
			return h("span", {
				className: "hn-tip-wrap",
				ref: wrapRef,
				onPointerEnter: function (event) {
					if (event && event.pointerType === "touch") return;
					show();
				},
				onPointerLeave: hide,
				onFocus: show,
				onBlur: hide,
				onPointerDown: function (event) {
					if (event && event.pointerType === "touch") hide();
				},
				onClick: hide
			},
				props.children,
				open ? h("span", {
					className: "hn-tip",
					role: "tooltip",
					"data-side": pos ? pos.side : side,
					"data-align": align,
					ref: bubbleRef,
					style: pos ? { left: pos.left + "px", top: pos.top + "px" } : { left: "0px", top: "0px", visibility: "hidden" }
				}, label) : null
			);
		}

		// ------------------------------------------------------------------
		// Toast
		// ------------------------------------------------------------------
		function turnNoticeView(item, rt, t) {
			var sid = item && item.sid ? item.sid : "";
			var isTurn = !!(sid && (item.kind === "completion" || item.kind === "error"));
			var sessionLabel = sid ? rt.getSessionLabel(sid) : "";
			return {
				isTurn: isTurn,
				title: isTurn && sessionLabel ? sessionLabel : item.title,
				body: item.body,
				showBody: !(isTurn && item.kind === "completion"),
				kindLabel: isTurn ? t(item.kind === "completion" ? "completion.title" : "error.title") : ""
			};
		}
		function Toasts(props) {
			var rt = useRuntimeTick();
			var t = props && typeof props.t === "function" ? props.t : rt.t;
			if (!rt) return null;
			return h("div", { className: "hn-toasts", "aria-live": "polite" },
				rt.toasts.map(function (toast) {
					var view = turnNoticeView(toast, rt, t);
					return h("div", {
						key: toast.key,
						className: "hn-toast",
						"data-kind": toast.kind,
						role: toast.kind === "error" ? "alert" : "status"
					},
						h("button", {
							type: "button",
							className: "hn-toast-main",
							title: t("dock.openHint"),
							onClick: function () {
								if (!toast.sid) {
									rt.markItemRead(toast.itemId);
									rt.dismissToast(toast.key);
									return;
								}
								// 打开失败时保留 toast，由运行时追加可见的失败提示。
								if (rt.openSession(toast.sid)) rt.dismissToast(toast.key);
							}
						},
							h("span", { className: "hn-kind-dot", "aria-hidden": true }),
							h("span", { className: "hn-toast-content" },
								h("span", { className: "hn-toast-title", style: { display: "block" } }, view.title),
								view.isTurn ? h("span", { className: "hn-toast-meta", style: { display: "block" } }, view.kindLabel) : null,
								view.showBody && view.body ? h("span", { className: "hn-toast-body", style: { display: "block" } }, view.body) : null
							)
						),
						h(HnTip, { label: t("dock.dismissToast") },
							h("button", {
								type: "button",
								className: "hn-toast-close",
								"aria-label": t("dock.dismissToast"),
								onClick: function (event) {
									if (event && typeof event.stopPropagation === "function") event.stopPropagation();
									rt.dismissToast(toast.key);
								}
							}, "×")
						)
					);
				})
			);
		}

		// ------------------------------------------------------------------
		// 通知中心
		// ------------------------------------------------------------------
		function PendingRow(props) {
			var item = props.item;
			var rt = props.runtime;
			var t = props.t;
			var now = props.now;
			var sid = item.sid || "";
			return h("div", { className: "hn-entry hn-entry-pending", "data-kind": item.kind },
				h("button", {
					type: "button",
					className: "hn-entry-main",
					title: t("dock.openHint"),
					onClick: function () { props.onNavigate(sid); }
				},
					h("span", { className: "hn-kind-dot", "aria-hidden": true }),
					h("span", { className: "hn-entry-content" },
						h("span", { className: "hn-entry-title" }, item.title),
						h("span", { className: "hn-entry-body" }, item.body),
						h("span", { className: "hn-entry-meta" },
							h("span", { className: "hn-entry-session", title: sid || t("dock.unknownSession") }, rt.getSessionLabel(sid)),
							h("span", { className: "hn-entry-sep", "aria-hidden": true }, "·"),
							h("time", { className: "hn-time", title: new Date(item.ts).toLocaleString() }, relativeTime(item.ts, now, t))
						)
					)
				),
				h("button", {
					type: "button",
					className: "hn-entry-action",
					onClick: function () { rt.ignorePending(sid); }
				}, t("dock.ignore"))
			);
		}

		function HistoryRow(props) {
			var item = props.item;
			var rt = props.runtime;
			var t = props.t;
			var now = props.now;
			var unread = !!(item.attention && !item.read);
			var view = turnNoticeView(item, rt, t);
			var sessionLabel = item.sid ? rt.getSessionLabel(item.sid) : "";
			return h("div", {
				className: "hn-entry",
				"data-kind": item.kind,
				"data-unread": unread ? "true" : "false"
			},
				h("button", {
					type: "button",
					className: "hn-entry-main",
					title: item.sid ? t("dock.openHint") : undefined,
					onClick: function () {
						if (item.sid) rt.openSession(item.sid);
						else rt.markItemRead(item.id);
					}
				},
					h("span", { className: "hn-kind-dot", "aria-hidden": true }),
					h("span", { className: "hn-entry-content" },
						h("span", { className: "hn-entry-title" },
							view.title,
							unread ? h("span", { className: "hn-unread-dot", "aria-hidden": true }) : null,
							unread ? h("span", { className: "hn-sr-only" }, t("dock.unread")) : null
						),
						view.showBody && view.body ? h("span", { className: "hn-entry-body" }, view.body) : null,
						h("span", { className: "hn-entry-meta" },
							view.isTurn ? h("span", null, view.kindLabel) : null,
							view.isTurn ? h("span", { className: "hn-entry-sep", "aria-hidden": true }, "·") : null,
							!view.isTurn && item.sid ? h("span", { className: "hn-entry-session", title: item.sid }, sessionLabel) : null,
							!view.isTurn && item.sid ? h("span", { className: "hn-entry-sep", "aria-hidden": true }, "·") : null,
							h("time", { className: "hn-time", title: new Date(item.ts).toLocaleString() }, relativeTime(item.ts, now, t)),
							item.resolvedAt ? h("span", { className: "hn-entry-sep", "aria-hidden": true }, "·") : null,
							item.resolvedAt ? h("span", null, t("dock.resolved")) : null
						)
					)
				),
				h(HnTip, { label: t("common.close") },
					h("button", {
						type: "button",
						className: "hn-entry-action hn-entry-close",
						"aria-label": t("common.close"),
						onClick: function () { rt.removeHistoryItem(item.id); }
					}, "×")
				)
			);
		}

		function Dock(props) {
			var rt = useRuntimeTick();
			var t = props && typeof props.t === "function" ? props.t : rt ? rt.t : function (k) { return k; };
			var now = useNow(15000);
			var expandedPair = React.useState(false);
			var expanded = expandedPair[0];
			var setExpanded = expandedPair[1];
			var panelRef = React.useRef(null);
			var bellRef = React.useRef(null);
			var dockRef = React.useRef(null);
			var wasExpanded = React.useRef(false);
			var restoreFocus = React.useRef(false);
			var model = rt ? rt.getDockModel() : { pending: [], recent: [], pendingCount: 0, unreadCount: 0, attention: 0 };
			var itemCount = model.pending.length + model.recent.length;
			var hasPending = model.pending.length > 0;
			var hasRecent = model.recent.length > 0;
			React.useEffect(function () {
				if (!rt) return;
				if (expanded) {
					wasExpanded.current = true;
					var panel = panelRef.current;
					if (panel && typeof panel.focus === "function") panel.focus();
				} else if (wasExpanded.current) {
					wasExpanded.current = false;
					if (restoreFocus.current) {
						restoreFocus.current = false;
						var bell = bellRef.current;
						if (bell && typeof bell.focus === "function") bell.focus();
					}
				}
			}, [expanded]);
			React.useEffect(function () {
				if (!rt || !expanded || typeof document === "undefined") return;
				var active = document.activeElement;
				if (!active || active === document.body || active === document.documentElement) {
					var panel = panelRef.current;
					if (panel && typeof panel.focus === "function") panel.focus();
				}
			}, [expanded, itemCount]);
			React.useEffect(function () {
				if (!expanded || typeof document === "undefined") return;
				function onPointerDown(event) {
					var root = dockRef.current;
					var target = event && event.target;
					if (root && target && typeof root.contains === "function" && root.contains(target)) return;
					setExpanded(false);
				}
				document.addEventListener("pointerdown", onPointerDown, true);
				return function () { document.removeEventListener("pointerdown", onPointerDown, true); };
			}, [expanded]);
			if (!rt) return null;
			var attention = model.attention;
			var bellLabel = attention > 0 ? t("dock.bellLabel", { count: attention }) : t("dock.bellTitle");
			function navigate(sid) {
				if (!sid) {
					setExpanded(false);
					return;
				}
				if (rt.openSession(sid)) setExpanded(false);
			}
			return h("div", {
				className: "hn-dock",
				ref: dockRef,
				onKeyDown: function (event) {
					if (expanded && event && event.key === "Escape") {
						restoreFocus.current = true;
						setExpanded(false);
					}
				}
			},
				expanded ? h("section", {
					className: "hn-panel",
					id: "hn-dock-panel",
					role: "region",
					"aria-label": t("dock.title"),
					tabIndex: -1,
					ref: panelRef
				},
					h("div", { className: "hn-panel-head" },
						h("span", { className: "hn-panel-title" }, t("dock.title")),
						h("div", { className: "hn-panel-actions" },
							model.unreadCount > 0 ? h(HnTip, { label: t("dock.markAllRead") },
								h("button", {
									type: "button",
									className: "hn-iconbtn",
									"aria-label": t("dock.markAllRead"),
									onClick: function () { rt.markAllRead(); }
								}, h(CheckIcon, null))
							) : null,
							hasRecent ? h(HnTip, { label: t("dock.clearHistory") },
								h("button", {
									type: "button",
									className: "hn-iconbtn",
									"aria-label": t("dock.clearHistory"),
									onClick: function () { rt.clearHistory(); }
								}, h(TrashIcon, null))
							) : null
						)
					),
					h("div", { className: "hn-panel-body" },
						!hasPending && !hasRecent
							? h("div", { className: "hn-empty" }, t("dock.empty"))
							: null,
						hasPending ? h("div", null,
							h("div", { className: "hn-section-label" },
								h("span", null, t("dock.pendingSection")),
								h("span", { className: "hn-section-count" }, String(model.pendingCount))
							),
							model.pending.map(function (item) {
								return h(PendingRow, { key: item.id, item: item, runtime: rt, t: t, now: now, onNavigate: navigate });
							})
						) : null,
						hasRecent ? h("div", null,
							hasPending ? h("div", { className: "hn-section-label" }, h("span", null, t("dock.recentSection"))) : null,
							model.recent.map(function (item) {
								return h(HistoryRow, { key: item.id, item: item, runtime: rt, t: t, now: now });
							})
						) : null
					)
				) : null,
				h(HnTip, { label: bellLabel, side: "top", align: "end" },
					h("button", {
						type: "button",
						className: "hn-dock-bell",
						ref: bellRef,
						"data-count": String(attention),
						"aria-expanded": !!expanded,
						"aria-controls": expanded ? "hn-dock-panel" : undefined,
						"aria-label": bellLabel,
						onClick: function () { setExpanded(!expanded); }
					},
						h(BellIcon, null),
						attention > 0 ? h("span", { className: "hn-dock-badge", "aria-hidden": true }, attention > 99 ? "99+" : String(attention)) : null
					)
				)
			);
		}

		function NotifierOverlay(props) {
			var rt = useRuntimeTick();
			if (!rt) return null;
			var t = props && typeof props.t === "function" ? props.t : rt.t;
			var cfg = rt.getConfig();
			if (!cfg.toast && !cfg.dock) return null;
			return h("div", { className: "hn-overlay" },
				cfg.toast ? h(Toasts, { t: t }) : null,
				cfg.dock ? h(Dock, { t: t }) : null
			);
		}

		// ------------------------------------------------------------------
		// 插件配置页（plugins.bundle.config）
		// ------------------------------------------------------------------
		function ToggleRow(props) {
			var id = "hn-" + props.name;
			var hintId = props.hint ? id + "-hint" : undefined;
			return h("div", { className: "hn-row" + (props.sub ? " hn-subrow" : "") },
				h("div", { className: "hn-label" },
					h("span", { className: "hn-title", id: id }, props.label),
					props.hint ? h("span", { className: "hn-hint", id: hintId }, props.hint) : null
				),
				h("button", {
					type: "button",
					role: "switch",
					"aria-checked": !!props.checked,
					"aria-labelledby": id,
					"aria-describedby": hintId,
					className: "hn-switch",
					disabled: !!props.disabled,
					onClick: function () { props.onChange(!props.checked); }
				}, h("span", { className: "hn-switch-thumb" }))
			);
		}

		function Summary(props) {
			var rt = useRuntimeTick();
			if (!rt) return null;
			var t = props && typeof props.t === "function" ? props.t : rt.t;
			var cfg = rt.getConfig();
			var enabled = [];
			if (cfg.sound) enabled.push(t("summary.sound"));
			if (cfg.notify) enabled.push(t("summary.os"));
			else if (cfg.escalateOnHidden) enabled.push(t("summary.osBackground"));
			if (cfg.badge) enabled.push(t("summary.badge"));
			if (cfg.toast) enabled.push(t("summary.toast"));
			if (cfg.dock) enabled.push(t("summary.dock"));
			return h("span", null, enabled.length
				? t("summary.enabled", { channels: enabled.join(" · ") })
				: t("summary.none"));
		}

		function SettingsPage(props) {
			var rt = useRuntimeTick();
			var form = rt ? rt.form : null;
			var snap = useFormSnapshot(form);
			var t = props && typeof props.t === "function" ? props.t : rt ? rt.t : function (k) { return k; };
			var editorPair = React.useState(function () {
				return { draft: normalizeDraft(snap.value), baseRevision: snap.revision, dirty: false };
			});
			var editor = editorPair[0];
			var setEditor = editorPair[1];
			var savingPair = React.useState(false);
			var saving = savingPair[0];
			var setSaving = savingPair[1];
			var feedbackPair = React.useState(null);
			var feedback = feedbackPair[0];
			var setFeedback = feedbackPair[1];
			var busyPair = React.useState(null);
			var busy = busyPair[0];
			var setBusy = busyPair[1];
			var accepted = normalizeDraft(snap.value);
			var acceptedKey = JSON.stringify(accepted);
			React.useEffect(function () {
				if (saving) return;
				if (!editor.dirty && (editor.baseRevision !== snap.revision || JSON.stringify(editor.draft) !== acceptedKey)) {
					setEditor({ draft: normalizeDraft(snap.value), baseRevision: snap.revision, dirty: false });
				}
			}, [acceptedKey, snap.revision, editor.dirty, saving]);

			if (!rt || !form) return null;
			if (snap.status === "loading") {
				return h("div", { className: "hn-card" }, h("p", { className: "hn-muted", role: "status" }, t("settings.loading")));
			}
			if (snap.status === "unavailable") {
				return h("div", { className: "hn-card" }, h("p", { className: "hn-muted", role: "status" }, t("settings.unavailable")));
			}

			var draft = editor.draft;
			var validationKey = validateDraft(draft);
			var osMode = draft.notify ? "always" : draft.escalateOnHidden ? "background" : "off";
			var dirty = JSON.stringify(draft) !== acceptedKey;
			var disabled = saving || !snap.writable;
			var permission = rt.getPermission();
			var model = rt.getDockModel();

			function clearFeedback() { setFeedback(null); }
			function edit(key, value) {
				clearFeedback();
				setEditor(function (prev) {
					var patch = {};
					patch[key] = value;
					return {
						draft: Object.assign({}, prev.draft, patch),
						baseRevision: prev.baseRevision,
						dirty: true
					};
				});
			}
			function editQuiet(key, value) {
				clearFeedback();
				setEditor(function (prev) {
					var quiet = Object.assign({}, prev.draft.quiet);
					quiet[key] = value;
					return {
						draft: Object.assign({}, prev.draft, { quiet: quiet }),
						baseRevision: prev.baseRevision,
						dirty: true
					};
				});
			}
			function editOsMode(mode) {
				clearFeedback();
				setEditor(function (prev) {
					return {
						draft: Object.assign({}, prev.draft, {
							notify: mode === "always",
							escalateOnHidden: mode === "background" || mode === "always"
						}),
						baseRevision: prev.baseRevision,
						dirty: true
					};
				});
			}
			function toggleKind(kind, checked) {
				var list = draft.alertKinds.slice();
				if (checked) {
					if (list.indexOf(kind) < 0) list.push(kind);
				} else {
					list = list.filter(function (candidate) { return candidate !== kind; });
				}
				var canonical = KNOWN_ALERT_KINDS.filter(function (candidate) { return list.indexOf(candidate) >= 0; });
				edit("alertKinds", canonical);
			}
			function onDiscard() {
				if (saving) return;
				setEditor({ draft: normalizeDraft(snap.value), baseRevision: snap.revision, dirty: false });
				setFeedback(null);
			}
			function onSave() {
				if (saving || disabled || !dirty || validationKey) return;
				var ops = diffDraftOps(accepted, draft);
				if (ops.length === 0) {
					setEditor({ draft: normalizeDraft(snap.value), baseRevision: snap.revision, dirty: false });
					return;
				}
				var baseRevision = editor.baseRevision;
				setSaving(true);
				setFeedback(null);
				Promise.resolve().then(function () {
					return form.mutate(ops, baseRevision);
				}).then(function (ok) {
					if (rt.disposed) return;
					var latest = form.getSnapshot();
					if (ok) {
						setEditor({ draft: normalizeDraft(latest.value), baseRevision: latest.revision, dirty: false });
						setFeedback({ tone: "ok", scope: "save", text: t("settings.saved") });
					} else {
						// 冲突/被拒绝时以 Host 恢复出的最新快照为准，丢弃本地旧草稿，
						// 避免“重试”把另一窗口已保存的无关字段悄悄覆盖回去。
						setEditor({ draft: normalizeDraft(latest.value), baseRevision: latest.revision, dirty: false });
						setFeedback({ tone: "error", scope: "save", text: t("settings.saveConflict") });
					}
					setSaving(false);
				}, function (error) {
					if (rt.disposed) return;
					setSaving(false);
					setFeedback({
						tone: "error",
						scope: "save",
						text: t("settings.saveFailed", { message: String((error && error.message) || error) })
					});
				});
			}
			function onRequestPermission() {
				if (busy) return;
				setBusy("permission");
				clearFeedback();
				rt.requestPermission().then(function (nextPermission) {
					if (rt.disposed) return;
					setBusy(null);
					if (nextPermission !== "granted") {
						setFeedback({ tone: "info", scope: "action", text: t("perm." + nextPermission) });
					}
				}, function (error) {
					if (rt.disposed) return;
					setBusy(null);
					setFeedback({
						tone: "error",
						scope: "action",
						text: t("settings.permissionFailed", { message: String((error && error.message) || error) })
					});
				});
			}
			function onTestOs() {
				if (busy) return;
				setBusy("os");
				clearFeedback();
				rt.testOsNotification().then(function (result) {
					if (rt.disposed) return;
					setBusy(null);
					setFeedback({ tone: result.ok ? "ok" : "error", scope: "action", text: result.message });
				}, function (error) {
					if (rt.disposed) return;
					setBusy(null);
					setFeedback({ tone: "error", scope: "action", text: String((error && error.message) || error) });
				});
			}
			function onTestSound() {
				if (busy) return;
				setBusy("sound");
				clearFeedback();
				rt.testSound().then(function (result) {
					if (rt.disposed) return;
					setBusy(null);
					setFeedback({ tone: result.ok ? "ok" : "error", scope: "action", text: result.message });
				}, function (error) {
					if (rt.disposed) return;
					setBusy(null);
					setFeedback({ tone: "error", scope: "action", text: String((error && error.message) || error) });
				});
			}
			function toggleRow(name, key, label, hint, sub) {
				return h(ToggleRow, {
					key: name,
					name: name,
					checked: !!draft[key],
					label: label,
					hint: hint,
					sub: sub,
					disabled: disabled,
					onChange: function (next) { edit(key, next); }
				});
			}

			var channels = h("section", { className: "hn-card-section", "aria-labelledby": "hn-sec-channels" },
				h("h4", { id: "hn-sec-channels" }, t("settings.channels")),
				toggleRow("sound", "sound", t("settings.sound"), t("settings.soundHint")),
				h("div", { className: "hn-row" },
					h("div", { className: "hn-label" },
						h("span", { className: "hn-title", id: "hn-volume-title" }, t("settings.volume"))
					),
					h("div", { className: "hn-inline" },
						h("input", {
							className: "hn-range",
							type: "range",
							min: "0",
							max: "1",
							step: "0.05",
							value: String(draft.volume),
							"aria-labelledby": "hn-volume-title",
							disabled: disabled,
							onChange: function (event) { edit("volume", Number(event.target.value)); }
						}),
						h("span", { className: "hn-value" }, Math.round(Number(draft.volume) * 100) + "%")
					)
				),
				toggleRow("toast", "toast", t("settings.toast"), t("settings.toastHint")),
				toggleRow("dock", "dock", t("settings.dock"), t("settings.dockHint")),
				toggleRow("badge", "badge", t("settings.badge"), t("settings.badgeHint")),
				h("div", { className: "hn-row" },
					h("div", { className: "hn-label" },
						h("span", { className: "hn-title", id: "hn-os-title" }, t("settings.os")),
						h("span", { className: "hn-hint", id: "hn-os-hint" }, t("settings.osHint"))
					),
					h("div", { className: "hn-checks", role: "radiogroup", "aria-labelledby": "hn-os-title" },
						[["off", "settings.osOff"], ["background", "settings.osBackground"], ["always", "settings.osAlways"]].map(function (pair) {
							return h("label", { key: pair[0], className: "hn-check" },
								h("input", {
									type: "radio",
									name: "hn-os-mode",
									value: pair[0],
									checked: osMode === pair[0],
									disabled: disabled,
									onChange: function () { if (osMode !== pair[0]) editOsMode(pair[0]); }
								}),
								h("span", null, t(pair[1]))
							);
						})
					)
				),
				h("div", { className: "hn-row hn-subrow" },
					h("div", { className: "hn-label" },
						h("span", { className: "hn-title" }, t("settings.osPermission")),
						h("span", { className: "hn-hint" }, t("perm." + permission))
					),
					permission === "default" ? h("button", {
						type: "button",
						className: "hn-btn-outline",
						disabled: disabled || !!busy,
						onClick: onRequestPermission
					}, busy === "permission" ? t("settings.requesting") : t("settings.requestPermission")) : null
				)
			);

			var kindOptions = [
				["approval", "settings.alertKindsApproval"],
				["plan-review", "settings.alertKindsPlanReview"],
				["question", "settings.alertKindsQuestion"]
			];
			var events = h("section", { className: "hn-card-section", "aria-labelledby": "hn-sec-events" },
				h("h4", { id: "hn-sec-events" }, t("settings.events")),
				h("div", { className: "hn-row" },
					h("div", { className: "hn-label" },
						h("span", { className: "hn-title" }, t("settings.alertKinds")),
						h("span", { className: "hn-hint" }, t("settings.alertKindsHint"))
					),
					h("div", { className: "hn-checks", role: "group", "aria-label": t("settings.alertKinds") },
						kindOptions.map(function (pair) {
							return h("label", { key: pair[0], className: "hn-check" },
								h("input", {
									type: "checkbox",
									checked: draft.alertKinds.indexOf(pair[0]) >= 0,
									disabled: disabled,
									onChange: function (event) { toggleKind(pair[0], event.target.checked); }
								}),
								h("span", null, t(pair[1]))
							);
						})
					)
				),
				toggleRow("completion", "completion", t("settings.completion"), t("settings.completionHint")),
				toggleRow("completionSound", "completionSound", t("settings.completionSound"), null, true),
				toggleRow("completionNotify", "completionNotify", t("settings.completionNotify"), null, true),
				toggleRow("agentError", "agentError", t("settings.agentError"), t("settings.agentErrorHint")),
				toggleRow("connection", "connection", t("settings.connection"), t("settings.connectionHint"))
			);

			var behavior = h("section", { className: "hn-card-section", "aria-labelledby": "hn-sec-behavior" },
				h("h4", { id: "hn-sec-behavior" }, t("settings.behavior")),
				h("div", { className: "hn-row" },
					h("div", { className: "hn-label" },
						h("span", { className: "hn-title", id: "hn-cooldown-title" }, t("settings.cooldown")),
						h("span", { className: "hn-hint", id: "hn-cooldown-hint" }, t("settings.cooldownHint"))
					),
					h("div", { className: "hn-inline" },
						h("input", {
							className: "hn-input",
							type: "number",
							min: "0",
							step: "100",
							value: String(draft.cooldownMs),
							"aria-labelledby": "hn-cooldown-title",
							"aria-describedby": "hn-cooldown-hint" + (validationKey === "settings.invalidCooldown" ? " hn-cooldown-error" : ""),
							"aria-errormessage": validationKey === "settings.invalidCooldown" ? "hn-cooldown-error" : undefined,
							"aria-invalid": validationKey === "settings.invalidCooldown" ? "true" : undefined,
							disabled: disabled,
							onChange: function (event) {
								var raw = event.target.value;
								if (raw === "") { edit("cooldownMs", ""); return; }
								var parsed = Number(raw);
								edit("cooldownMs", Number.isFinite(parsed) ? parsed : raw);
							}
						}),
						h("span", { className: "hn-value" }, t("settings.ms"))
					)
				),
				validationKey === "settings.invalidCooldown"
					? h("p", { id: "hn-cooldown-error", className: "hn-error", role: "alert" }, t(validationKey))
					: null,
				h(ToggleRow, {
					key: "quiet",
					name: "quiet",
					checked: !!draft.quiet.enabled,
					label: t("settings.quiet"),
					hint: t("settings.quietHint"),
					disabled: disabled,
					onChange: function (next) { editQuiet("enabled", next); }
				}),
				draft.quiet.enabled ? h("div", { className: "hn-row" },
					h("div", { className: "hn-label" },
						h("span", { className: "hn-title" }, t("settings.quiet"))
					),
					h("div", { className: "hn-inline" },
						h("input", {
							className: "hn-input hn-time-input",
							type: "time",
							value: draft.quiet.start,
							"aria-label": t("settings.quietStart"),
							"aria-describedby": validationKey === "settings.invalidTime" ? "hn-quiet-error" : undefined,
							"aria-errormessage": validationKey === "settings.invalidTime" ? "hn-quiet-error" : undefined,
							"aria-invalid": parseHm(draft.quiet.start) === null ? "true" : undefined,
							disabled: disabled,
							onChange: function (event) { editQuiet("start", event.target.value); }
						}),
						h("span", { className: "hn-value" }, t("settings.quietTo")),
						h("input", {
							className: "hn-input hn-time-input",
							type: "time",
							value: draft.quiet.end,
							"aria-label": t("settings.quietEnd"),
							"aria-describedby": validationKey === "settings.invalidTime" ? "hn-quiet-error" : undefined,
							"aria-errormessage": validationKey === "settings.invalidTime" ? "hn-quiet-error" : undefined,
							"aria-invalid": parseHm(draft.quiet.end) === null ? "true" : undefined,
							disabled: disabled,
							onChange: function (event) { editQuiet("end", event.target.value); }
						})
					)
				) : null,
				draft.quiet.enabled && validationKey === "settings.invalidTime"
					? h("p", { id: "hn-quiet-error", className: "hn-error", role: "alert" }, t(validationKey))
					: null
			);

			var diagnostics = h("section", { className: "hn-card-section", "aria-labelledby": "hn-sec-diagnostics" },
				h("h4", { id: "hn-sec-diagnostics" }, t("settings.diagnostics")),
				h("div", { className: "hn-actions" },
					h("button", {
						type: "button",
						className: "hn-btn-outline",
						disabled: disabled || !!busy,
						onClick: onTestSound
					}, busy === "sound" ? t("settings.testing") : t("settings.testSound")),
					h("button", {
						type: "button",
						className: "hn-btn-outline",
						disabled: disabled || !!busy,
						onClick: onTestOs
					}, busy === "os" ? t("settings.testing") : t("settings.testOs"))
				),
				feedback && feedback.scope === "action"
					? h("p", {
						className: "hn-feedback",
						"data-tone": feedback.tone,
						role: feedback.tone === "error" ? "alert" : "status"
					}, feedback.text)
					: null,
				toggleRow("diagnostics", "diagnostics", t("settings.diagnosticsLabel"), t("settings.diagnosticsHint")),
				h("p", { className: "hn-note" }, t("settings.scopeNote")),
				h("p", { className: "hn-note" }, t("settings.privacyNote"))
			);

			return h("div", { className: "hn-card" },
				!snap.writable ? h("p", { className: "hn-note", role: "status" }, t("settings.readOnly")) : null,
				h("div", { className: "hn-status" },
					h("span", { className: "hn-pill" }, t("settings.statusLine", {
						pending: model.pendingCount,
						unread: model.unreadCount,
						permission: t("perm." + permission)
					}))
				),
				channels,
				events,
				behavior,
				diagnostics,
				h("div", { className: "hn-footer" },
					h("div", { className: "hn-footer-status" },
						feedback && feedback.scope === "save"
							? h("p", {
								className: "hn-feedback",
								"data-tone": feedback.tone,
								role: feedback.tone === "error" ? "alert" : "status"
							}, feedback.text)
							: dirty
								? h("p", { className: "hn-muted" }, validationKey ? t(validationKey) : t("settings.unsaved"))
								: null
					),
					h("button", {
						type: "button",
						className: "hn-discard",
						disabled: saving || !dirty,
						onClick: onDiscard
					}, t("settings.discard")),
					h("button", {
						type: "button",
						className: "hn-save",
						disabled: saving || disabled || !dirty || !!validationKey,
						onClick: onSave
					}, saving ? t("settings.saving") : t("settings.save"))
				)
			);
		}

		function BundleConfig(props) {
			if (props && props.view === "summary") return h(Summary, Object.assign({}, props));
			return h(SettingsPage, Object.assign({}, props));
		}

		// ------------------------------------------------------------------
		// 插件入口
		// ------------------------------------------------------------------
		var inject = [
			"connection",
			"remote",
			"slots",
			"std:timer",
			"locale",
			"configForms",
			"sessions",
			"uiSession",
			"uiSession:sessionStatus",
			"uiWorkspace"
		];

		var TEST_API = {
			DEFAULTS: DEFAULTS,
			MESSAGES: MESSAGES,
			parseHm: parseHm,
			isQuietAt: isQuietAt,
			placeTooltip: placeTooltip,
			tooltipStylePoint: tooltipStylePoint,
			normalizeDraft: normalizeDraft,
			coerceRuntimeConfig: coerceRuntimeConfig,
			validateDraft: validateDraft,
			diffDraftOps: diffDraftOps,
			truncate: truncate,
			stripTitlePrefix: stripTitlePrefix,
			formatTemplate: formatTemplate
		};

		function apply(ctx, syncedConfig) {
			if (runtime) {
				try { runtime.dispose(); } catch (_error) { /* ignore */ }
			}
			runtime = new NotifierRuntime(ctx, syncedConfig);
			runtime.start();
		}

		module.exports = {
			apply: apply,
			inject: inject,
			__diagnostics: diag,
			__getRuntime: function () { return runtime; },
			__test: TEST_API
		};
		return module.exports;
