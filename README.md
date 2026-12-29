# genshin-notifier

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

DeepSeek Harness（DSH）Web GUI 插件：把原神启动主题与 Harness 通知合并为一个插件包——八套浅色主题（豆杀绿 + 七元素）、可调壁纸、启动过场、会话行元素标识，以及待审批 / 计划评审 / 提问 / 回合结束 / 会话异常 / 连接恢复的多通道提醒。

合并前对应两个独立包：`@local/genshin-theme` 与 `dsh-harness-notifier`。合并后是一条插件行（行 id 保持 `notifications`），两个配置面板都放在本插件的「插件 → 原神启动 · 通知 → 设置」tab 里（通知表单 + 原神启动面板）。

## 安装

本仓库根目录就是插件包。把仓库目录作为本地插件安装到 DSH profile（profile 存的是 link，不是拷贝）：

```powershell
git clone https://github.com/renpengfei1027/genshin-notifier.git
cd genshin-notifier
# 在 DSH 插件页「添加插件」选择本目录，或：
dsh plugin --profile <profile> add link:"$PWD"
```

也可以在 DSH 插件页的 **插件 → 添加插件** 里指向仓库绝对路径，或用 `plugin_manager`：

```text
plugin_manager  install_bundle   target = <本目录绝对路径>
plugin_manager  remove_bundle    target = genshin-notifier
```

首次从旧的两个包迁移时，先移除旧包再安装本包（新包沿用行 id `notifications`，避免与旧 notifier 的行冲突）：

```text
plugin_manager  remove_bundle   target = @local/genshin-theme
plugin_manager  remove_bundle   target = dsh-harness-notifier
```

移动目录后必须 remove + 重新 install，直接剪切会让 profile 的 link 悬空。

## 配置

配置来自插件行 `config`（[cordis.patch.yml](cordis.patch.yml)）；通知字段在 Host 的 Config schema 中声明为 `.volatile()`，可在「插件 → 原神启动 · 通知 → 设置」页面热更新；主题字段是启动期静态配置，运行期以同一设置页里原神启动面板写入的浏览器 localStorage 偏好为准。

### 通知

| 字段 | 默认 | 说明 |
|---|---|---|
| `sound` | `true` | 提示音总开关 |
| `volume` | `0.15` | 音量 0–1 |
| `badge` | `true` | 标签页标题与 PWA 徽标 |
| `toast` | `true` | 页内 toast |
| `notify` | `false` | 「始终」：页面在前台（可见且聚焦）时也发送系统通知；关闭后仅由 `escalateOnHidden` 决定后台是否发送 |
| `escalateOnHidden` | `true` | 「仅后台」：页面不可见/失焦时发送系统通知；与 `notify` 任一开启即发送系统通知 |
| `dock` | `true` | 通知中心 |
| `completion` | `true` | 回合结束提醒 |
| `completionSound` | `true` | 回合结束提示音 |
| `completionNotify` | `true` | 回合结束系统通知 |
| `connection` | `true` | 连接恢复提醒 |
| `agentError` | `true` | 会话异常与失败回合提醒 |
| `cooldownMs` | `5000` | 同类提醒冷却（毫秒，`0` 关闭） |
| `diagnostics` | `false` | 暴露 `window.__NOTIFIER_DIAG__` |
| `alertKinds` | `["approval","plan-review","question"]` | 纳入提醒的待处理类别 |
| `quiet` | `{ enabled: false, start: "23:00", end: "08:00" }` | 免打扰时段（HH:mm，可跨零点） |

设置页把 `notify` / `escalateOnHidden` 合并为「系统通知」三态：关闭 / 仅后台（默认） / 始终。

### 原神启动

| 键 | 默认 | 说明 |
|---|---|---|
| `images` | 内置 4 张 | 图片列表，http(s)/data URL；空数组 = 不铺壁纸 |
| `intervalSeconds` | `86400` | 轮换间隔秒数；`0` = 不轮换 |
| `opacity` | `0.06` | 壁纸透明度 0–1 |
| `fit` | `stretch` | `stretch` 拉伸 / `cover` 等比裁切 |
| `blur` | `8` | 模糊半径 px |
| `vignette` | `0.22` | 暗角 0–1 |
| `startupAnimation` | `true` | 启动过场（七元素进度条）开关 |
| `introDurationMs` | `2600` | 过场时长 ms（400–10000） |
| `fireAnimation` | `true` | 「运行中」会话的灰底燃烧动效；`false` = 火图标保持静态 |
| `frostPin` | `true` | 「置顶」会话的整行结霜；`false` = 不结霜 |

设置页里的调整写在浏览器 localStorage `dsh.genshin-theme.prefs`，优先于 config；「恢复默认」清空这层。

**过场触发**：每次页面加载（启动应用 / 重载窗口）一次；另外每个新会话（`SessionSnapshot.blank` 为真的会话）再各一次。同一会话在同一页内只播一次；非空白会话不播。开关是设置页的「启动动效」或 config 的 `startupAnimation`，时长是 `introDurationMs`。

## 主题

八套都注册为 DSH 主题（`genshin-launch` 豆杀绿 + 风/岩/雷/草/水/火/冰），在 设置 > 外观 里也能选。偏好为 `system` 时插件自动用豆杀绿；显式选了别的主题就不抢。

DSH 的 settings schema 只持久化 `light`/`dark`/`system`，第三方主题 id 不过 schema，所以元素选择另外记在 localStorage 的 `activeTheme` 里：页面加载时回填，改别的配置（模型、思考等级、MCP 设置等 Loader 配置变更）导致主题服务重新采纳持久值时也会自动补回来。若在外观里主动选了 `light`/`dark`，则视为放弃元素色并清掉记忆，之后不再抢。

## 会话行标识（元素映射）

侧栏每个会话行首的状态标记换成元素图标，键在 `src/session-marks.css`（运行时注入一份 `<style>`）：

| 状态 | DSH 判断 | 显示 | 动效 |
|---|---|---|---|
| 运行中 | `[data-state="ongoing"]` | **火**（`--gs-pyro`） | 灰底燃烧，3.6s 一轮 |
| 等你操作 | `[data-state="warning"]` | **岩**（`--gs-geo`） | 静态 |
| 完成未读 | `[data-state="done"]` | **草**（`--gs-dendro`） | 静态 |
| 空闲 | 无状态标记 | 风 = 空槽不画 | — |
| 置顶 | 行内 `svg[data-icon="dsw-icon-pin-fill-regular"]` | **冰**：整行结霜（不是图标） | 结霜 0.9s + 冰晶枝 0.55s + 高光扫过 14s |

开关注入的是 `<html>` 上的三个类，关掉即恢复原生侧栏：`gs-marks`、`gs-fire`、`gs-pin`。

置顶没有行级属性，钩子是那个 `data-icon="dsw-icon-pin-fill-regular"` 的钉图标；DSH 若改名，只需改 `src/client.template.js` 里的 `PIN_SELECTOR` 常量，认不到时静默不结霜。

## 通知调试

诊断：开启 `diagnostics` 后查看 `window.__NOTIFIER_DIAG__`。

演练：

```js
__NOTIFIER_SIM__.pending("approval", "测试审批");
__NOTIFIER_SIM__.pending("question", "测试提问");
__NOTIFIER_SIM__.pending("plan-review", "测试计划评审");
__NOTIFIER_SIM__.clear();
__NOTIFIER_SIM__.idle();
__NOTIFIER_SIM__.error("测试异常");
__NOTIFIER_SIM__.reconnect();
__NOTIFIER_SIM__.reset();
```

## 通知边界

- 浏览器侧运行，页面关闭后不推送。
- 系统通知需浏览器与操作系统授权。
- 通知记录仅保存在页面内存，历史最多 100 条；系统通知由浏览器交给操作系统通知中心显示，可能被系统保留。
- 当前可见且聚焦的主视图会话的「回合结束」只静默记入最近通知，不触发声音/toast/系统通知；会话异常仍会提醒。
- 子代理（`origin = subagent`）会话的回合完成与异常不触发提醒、不进入通知中心；其待审批/提问等需要人工处理的待办仍会提醒。
- 不发送外部网络请求（无 Webhook / 手机推送）。

## 结构

```
.
├─ src/client.template.js   主题半边源码（壁纸/过场占位符由构建脚本内联）
├─ src/notifier.client.js   通知半边源码（合并自 dsh-harness-notifier）
├─ src/session-marks.css    会话行火/冰样式（构建时内联 pyro/geo/dendro 图标）
├─ lib/client.js            合并后的浏览器入口（生成物，勿手改）
├─ lib/index.js             Host 半边：Config schema + presence + 主题配置注入
├─ cordis.patch.yml         唯一插件行 + 主题默认 config
├─ assets/                  壁纸原图、七元素图标、徽记剪影
├─ scripts/build-assets.mjs 组装 lib/client.js（内联图片/图标/徽记/CSS）
├─ scripts/selftest.mjs     主题半边离线自测
├─ scripts/host-smoke.mjs   Host/清单离线检查
├─ scripts/smoke.mjs        通知半边离线行为测试
├─ locale/{zh,en}.json      插件页标题与描述
├─ docs/                    详情页说明与插图
├─ icon.svg                 插件图标
├─ LICENSE                  MIT（代码）
└─ NOTICE.md                第三方素材说明
```

`lib/client.js` 是**生成物**：改完 `src/` 或 `assets/` 必须重新运行 `node scripts/build-assets.mjs`。

## 开发

```powershell
npm run build          # src + assets + src/notifier.client.js → lib/client.js
npm test               # selftest + host-smoke + smoke（不连 DSH）
npm run check          # node --check 两半边 + npm test
```

## 自测覆盖

- `selftest.mjs`：八套主题 token、壁纸三层合并（默认→config→偏好）、轮换取帧、缩略图墙、设置页结构、元素色记忆与自动还原、过场、会话行样式注入、Host 注入与转义/clamp。
- `host-smoke.mjs`：包清单、locale/icon、行 id、合并后的 Config schema（通知字段 volatile、主题字段静态）、Host apply（presence + 自定义配置页 + 配置注入）。
- `smoke.mjs`：通知半边协议、注入形状、生命周期、无 factory 副作用、配置校验、提醒行为。

## License

代码以 [MIT](LICENSE) 发布。主题部分使用的原神元素图标、徽记与默认壁纸等第三方素材不适用 MIT，详见 [NOTICE.md](NOTICE.md)。
