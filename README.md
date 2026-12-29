# dsh-genshin-notifier

[![npm version](https://img.shields.io/npm/v/dsh-genshin-notifier.svg)](https://www.npmjs.com/package/dsh-genshin-notifier)
[![Release workflow](https://github.com/renpengfei1027/dsh-genshin-notifier/actions/workflows/release.yml/badge.svg)](https://github.com/renpengfei1027/dsh-genshin-notifier/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

DeepSeek Harness（DSH）Web GUI 插件，把**原神启动主题**和**Harness 通知**合并在一个包里：

- 八套浅色主题：豆杀绿 + 风/岩/雷/草/水/火/冰
- 可调壁纸、启动过场（七元素逐个点亮）、会话行元素标识
- 待审批 / 计划评审 / 提问 / 回合结束 / 会话异常 / 连接恢复提醒
- 提示音、标签页标题与 PWA 徽标、通知中心、toast、系统通知

插件只有一条插件行（行 id 固定为 `notifications`），所有配置都集中在「插件 → 原神启动 · 通知 → 设置」tab 里（通知表单 + 原神启动面板），不占用全局「设置」页入口。

## 安装

### 从 npm 安装（推荐）

在 DSH 插件页的 **插件 → 添加插件** 输入包名：

```text
dsh-genshin-notifier
```

或使用 CLI / `plugin_manager`：

```powershell
dsh plugin --profile <profile> add dsh-genshin-notifier
```

```text
plugin_manager  install_bundle   target = dsh-genshin-notifier
```

安装后重启对应 DSH profile。需要 DSH `0.4.0-rc.1` 及以上（`engines.dsh: ^0.4.0-rc.1`）。

### 本地开发安装（link 模式）

```powershell
git clone https://github.com/renpengfei1027/dsh-genshin-notifier.git
cd dsh-genshin-notifier
dsh plugin --profile <profile> add link:"$PWD"
```

profile 里存的是指向目录的 link；移动或删除目录前先 `remove_bundle`，否则链接会悬空。

## 配置

配置来自插件行 `config`（[cordis.patch.yml](cordis.patch.yml)）。通知字段在 Host Config schema 中声明为 `.volatile()`，由「设置」tab 热更新并实时同步到页面；主题字段是静态行配置，运行期以设置页写入的浏览器 localStorage 偏好为准。

### 通知

| 字段 | 默认 | 说明 |
|---|---|---|
| `sound` | `true` | 提示音总开关 |
| `volume` | `0.15` | 音量 0–1 |
| `badge` | `true` | 标签页标题与 PWA 徽标 |
| `toast` | `true` | 页内 toast |
| `notify` | `false` | 「始终」：页面在前台时也发送系统通知 |
| `escalateOnHidden` | `true` | 「仅后台」：页面不可见/失焦时发送系统通知；与 `notify` 任一开启即发送 |
| `dock` | `true` | 通知中心 |
| `completion` | `true` | 回合结束提醒 |
| `completionSound` | `true` | 回合结束提示音 |
| `completionNotify` | `true` | 回合结束系统通知 |
| `connection` | `true` | 连接恢复提醒 |
| `agentError` | `true` | 会话异常与失败回合提醒 |
| `cooldownMs` | `5000` | 同类提醒冷却（毫秒，`0` 关闭） |
| `diagnostics` | `false` | 暴露 `window.__NOTIFIER_DIAG__` |
| `alertKinds` | `["approval","plan-review","question"]` | 纳入提醒的待处理类别 |
| `quiet` | `{ enabled: false, start: "23:00", end: "08:00" }` | 免打扰时段（HH:mm，可跨零点；只静音） |

设置页把 `notify` / `escalateOnHidden` 合并为「系统通知」三态：关闭 / 仅后台（默认） / 始终。

### 原神启动

| 键 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 壁纸总开关 |
| `images` | 内置 4 张 | 图片列表，http(s)/data URL；空数组 = 不铺壁纸 |
| `intervalSeconds` | `86400` | 轮换间隔秒数；`0` = 不轮换 |
| `opacity` | `0.06` | 壁纸透明度 0–1 |
| `fit` | `stretch` | `stretch` 拉伸 / `cover` 等比裁切 |
| `blur` | `8` | 模糊半径 px |
| `vignette` | `0.22` | 暗角 0–1 |
| `startupAnimation` | `true` | 启动过场（七元素进度条）开关 |
| `introDurationMs` | `2600` | 过场时长 ms（400–10000） |
| `introFollowPalette` | `false` | 过场背景跟随当前配色；关闭时纯白 |
| `fireAnimation` | `true` | 「运行中」会话的灰底燃烧动效；`false` = 火图标保持静态 |
| `frostPin` | `true` | 「置顶」会话的整行结霜；`false` = 不结霜 |

设置页调整写入浏览器 localStorage `dsh.genshin-notifier.prefs`，优先于 config；「恢复默认」清空这层。

**过场触发**：每次页面加载（启动应用 / 重载窗口）一次，每个新会话（`SessionSnapshot.blank` 为真）各一次；同一会话在当前页面只播一次，非空白会话不播。

## 主题

八套主题注册为 DSH 主题（`genshin-launch` 豆杀绿 + 七元素），在 设置 > 外观 里也能选。主题偏好为 `system` 时自动用豆杀绿；显式选了别的主题就不抢。

DSH 的 settings schema 只持久化 `light`/`dark`/`system`，第三方主题 id 不过 schema，所以元素色另存 localStorage 的 `activeTheme`：页面加载时回填；修改模型/思考等级/MCP 等 Loader 配置导致主题服务重新采纳持久偏好时自动补回；在外观里主动选了 `light`/`dark` 则视为放弃元素色并清掉记忆。

## 会话行标识

侧栏会话行状态标记替换成元素图标，样式在 `src/session-marks.css`，运行时注入：

| 状态 | DSH 判断 | 显示 | 动效 |
|---|---|---|---|
| 运行中 | `[data-state="ongoing"]` | **火**（`--gs-pyro`） | 灰底燃烧，3.6s 一轮 |
| 等你操作 | `[data-state="warning"]` | **岩**（`--gs-geo`） | 静态 |
| 完成未读 | `[data-state="done"]` | **草**（`--gs-dendro`） | 静态 |
| 空闲 | 无状态标记 | 风 = 空槽不画 | — |
| 置顶 | 行内 `svg[data-icon="dsw-icon-pin-fill-regular"]` | **冰**：整行结霜（不是图标） | 结霜 0.9s + 冰晶枝 0.55s + 高光扫过 14s |

注入的是 `<html>` 上的三个类：`gs-marks`、`gs-fire`、`gs-pin`，关闭后恢复原生侧栏。置顶的钩子是 `data-icon="dsw-icon-pin-fill-regular"`；DSH 改名时只需改 `src/client.template.js` 的 `PIN_SELECTOR`。

## 通知调试

开启 `diagnostics` 后查看 `window.__NOTIFIER_DIAG__`。控制台模拟：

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

- 浏览器侧运行，页面关闭后不推送；系统通知需浏览器/系统授权。
- 通知记录仅保存在页面内存，历史最多 100 条。
- 当前可见且聚焦的主视图会话的「回合结束」只静默记入最近通知，不触发声音/toast/系统通知；会话异常仍会提醒。
- 子代理（`origin = subagent`）会话的回合完成/异常不触发提醒、不进入通知中心；其待审批/提问等人工待办仍会提醒。
- 不发送外部网络请求（无 Webhook / 手机推送）。

## 开发

需要 Node.js 26+（离线 smoke 测试要求）。`lib/client.js` 是生成物，改完 `src/` 或 `assets/` 必须重新构建。

```powershell
npm ci                 # 按 package-lock.json 安装依赖
npm run build          # src + assets + src/notifier.client.js → lib/client.js
npm test               # selftest + host-smoke + smoke（不连 DSH）
npm run check          # node --check 两半边 + npm test
```

### 目录

```text
.
├─ src/client.template.js     主题半边源码（壁纸/过场占位符由构建脚本内联）
├─ src/notifier.client.js     通知半边源码
├─ src/session-marks.css      会话行火/冰样式（构建时内联 pyro/geo/dendro）
├─ lib/client.js              合并后的浏览器入口（生成物，勿手改）
├─ lib/index.js               Host 半边：Config schema + presence + 主题配置注入
├─ cordis.patch.yml           插件行定义 + 主题默认 config
├─ assets/                    壁纸原图、七元素图标
├─ scripts/build-assets.mjs   组装 lib/client.js（内联图片/图标/CSS）
├─ scripts/selftest.mjs       主题半边离线自测
├─ scripts/host-smoke.mjs     Host/清单离线检查
├─ scripts/smoke.mjs          通知半边离线行为测试
├─ locale/{zh,en}.json        插件页标题与描述
├─ docs/                      详情页说明与插图
├─ icon.svg                   插件图标
├─ .github/workflows/release.yml  tag 驱动的自动发布（npm + GitHub Release）
├─ package-lock.json          锁定依赖版本
├─ LICENSE                    MIT（代码）
└─ NOTICE.md                  第三方素材说明
```

## 自动发布（维护者）

推一个 `v*` tag 即可触发 [release.yml](.github/workflows/release.yml)：

1. `npm ci` 安装依赖，跑 `npm run check`（任一步失败都不会发布）；
2. 校验 tag 与 `package.json` 的 `version` 一致（`v1.0.1` ↔ `1.0.1`）；
3. 通过 npm Trusted Publishing（OIDC，无需 token secret）执行 `npm publish --access public`；
4. 用 GitHub CLI 创建对应 GitHub Release 并自动生成 release notes。

发版步骤：

```powershell
npm version patch --no-git-tag-version    # 或手动改 package.json 版本
git add package.json package-lock.json README.md
git commit -m "chore: release v1.0.1"
git tag v1.0.1
git push origin master --follow-tags
```

不要给已经发布过的版本重新打 tag。

## 自测覆盖

- `selftest.mjs`：八套主题 token、壁纸三层合并（默认→config→偏好）、轮换取帧、缩略图墙、设置页结构、元素色记忆与自动还原、过场（含背景跟随配色开关/默认纯白）、会话行样式注入、Host 注入与转义/clamp。
- `host-smoke.mjs`：包清单、locale/icon、行 id、合并后的 Config schema（通知字段 volatile、主题字段静态）、Host apply（presence + 自定义配置页 + 配置注入）。
- `smoke.mjs`：通知半边协议、注入形状、生命周期、无 factory 副作用、配置校验、提醒行为。

## License

代码以 [MIT](LICENSE) 发布。主题部分使用的原神元素图标与默认壁纸等第三方素材不适用 MIT，详见 [NOTICE.md](NOTICE.md)。
