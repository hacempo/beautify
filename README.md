# beautify —— 网站美化 / 元素屏蔽（Tampermonkey 用户脚本）

独立控制指定网站的页面美化（CSS 覆盖）与元素屏蔽（隐藏），每条规则、每个功能、每个网站都有自己的开关，
设置面板里可以看到**每条规则在当前页面是否真的生效**。

本仓库把「规则数据」「运行逻辑」「构建」彻底分开：

- 想增删规则 → 只改 `rules/` 下的 JSON，push 即可（GitHub Actions 自动构建并提交 `dist/`）。
- 想改功能 / 界面 → 改 `src/` 下的 JS 模块。
- 产物是单个可安装的 `dist/beautify.user.js`，**不要手改**。

> 这份文档是完整的交接文档：只看它就能接手项目。规则 JSON 的校验规则都在 `build.py` 里强制执行，写错会构建失败并指出位置。

---

## 1. 快速上手

| 我想… | 怎么做 |
|---|---|
| 安装 / 更新脚本 | 在浏览器打开 `https://raw.githubusercontent.com/<用户>/<仓库>/<分支>/dist/beautify.user.js`，Tampermonkey 会弹出安装页（平板同理，之后自动更新，见第 5 节） |
| 加 / 改 / 删规则 | 编辑 `rules/sites/<站点id>.json` → commit & push → Actions 自动构建 |
| 本地构建 | `python3 build.py`（只需 Python 3.8+，零依赖）；`--check` 只校验；`--dev` 用时间戳做补丁号 |
| 跑测试 | `python3 -m unittest discover tests -v`（构建校验）；`npm i && npm test`（行为回归，需要 Node + jsdom，可选） |

---

## 2. 目录结构与职责

```
.
├─ meta.json                    油猴头部的静态信息（名称、授权、仓库、主.次版本号）
├─ build.py                     零依赖构建脚本：校验 → 生成头部 → 拼接 → dist/
├─ rules/                       纯静态数据（不含任何逻辑、不含运行时状态）
│   ├─ _groups.json             设置面板左栏的分组（顺序 = 显示顺序）
│   └─ sites/<站点id>.json       一个网站一个文件：hosts、页面、美化规则、屏蔽规则
├─ src/                         运行逻辑，按文件名前缀的数字顺序拼接（同一个 IIFE 作用域，无 import）
│   ├─ 00-core.js               常量（FEATURES、GLOBAL_PAGE…）、host、warn
│   ├─ 10-match.js              地址匹配：hostMatches / pageMatches / matchesRoute
│   ├─ 20-model.js              DATA → 运行时对象（sites、groups、currentSite），含作用域编译
│   ├─ 30-store.js              GM 存储：开关状态、左栏折叠状态
│   ├─ 40-style-engine.js       把生效的规则生成一张 <style> 并注入
│   ├─ 50-script-handlers.js    脚本规则的处理器（纯 CSS 做不到的：知乎顶栏宽度、B 站评论区 Shadow DOM）
│   ├─ 51-script-runner.js      把规则的生效状态分发给对应处理器
│   ├─ 60-runtime.js            刷新调度 + 单页应用路由监听 + startRuntime
│   ├─ 70-probe.js              RuleProbe：检测规则在当前页是否生效（只读）
│   ├─ 80-ui-helpers.js         面板用的 DOM 小工具、目录树、作用域徽标
│   ├─ 81-ui-panel.js           设置面板（Shadow DOM）：左栏 / 页签 / 检测栏 / 规则树
│   ├─ 90-boot.js               注册菜单、启动 runtime（必须是最后一个文件）
│   └─ panel.css                面板样式（构建时内联成字符串 PANEL_CSS）
├─ dist/beautify.user.js        构建产物（由 CI 提交，不要手改）
├─ tests/
│   ├─ test_build.py            构建校验的单元测试（unittest，零依赖）
│   └─ js/                      行为回归测试（node:test + jsdom），加载 dist 跑真实页面场景
├─ package.json                 仅用于 `npm test`（可选）
└─ .github/workflows/build.yml  push 后自动构建并把 dist 提交回仓库
```

依赖方向：`00 → 10 → 20 → 30 → 40 → 50/51 → 60 → 70 → 80/81 → 90`，后面的文件可以用前面的，反过来不行
（顶层 `const` 有暂时性死区，顺序错了会在加载时报错）。**新增模块要按此编号放对位置。**

构建产物的结构：

```
// ==UserScript== … ==/UserScript==     ← meta.json + 自动生成的 @match / @version / @updateURL
(function () {
'use strict';
const DATA = {…};          ← rules/ 全部内容（构建时嵌入）
const PANEL_CSS = "…";       ← src/panel.css
…src/*.js 按文件名顺序…
})();
```

---

## 3. 构建与自动化

### 3.1 `build.py` 做了什么

1. 读取 `meta.json`、`rules/_groups.json`、`rules/sites/*.json`。
2. **校验全部数据**（第 4.7 节列出的规则）。任何错误 → 打印位置 + 原因，退出码 1，**不生成文件**。
3. 若系统有 `node`，用真实的 JS 引擎编译每个页面正则，并对产物做 `node --check` 语法检查（没有 node 则用 Python `re` 近似检查）。
4. 生成油猴头部：
   - `@match`：由每个站点的 `hosts` 自动生成 `*://host/*` 与 `*://*.host/*` —— **不需要手动维护 @match**。
   - `@version`：`meta.json` 的 `version`（主.次）+ 补丁号。补丁号 = `git rev-list --count HEAD -- rules src meta.json build.py`，
     即「改动过源码的提交数」，单调递增（只改 README / dist 的提交不会让版本变化）。没有 git 或 `--dev` 时用 UTC 时间戳。
   - `@updateURL` / `@downloadURL`：`https://raw.githubusercontent.com/<repo>/<branch>/<项目所在子目录>/dist/beautify.user.js?v=<版本>`；
     子目录前缀由 `git rev-parse --show-prefix` 自动得出。
5. 拼接 `DATA`、`PANEL_CSS`、`src/*.js`，写入 `meta.json` 里 `output` 指定的路径（默认 `dist/beautify.user.js`）。

> 想升主版本或次版本（例如大改后）：改 `meta.json` 的 `"version"`（如 `"9.1"`），补丁号继续按提交数增长。
> 版本只增不减很重要：Tampermonkey 只在版本号变大时才更新。force-push 回退历史会让提交数变小，此时请调高 `meta.json` 的次版本。

### 3.2 GitHub Actions（`.github/workflows/build.yml`）

- 触发：push 到 `master` / `main`，且改动了 `rules/`、`src/`、`meta.json`、`build.py`（路径过滤用 `**/` 前缀，项目在仓库根或子目录都适用）；也可手动 *Run workflow*。
- 步骤：`checkout`（`fetch-depth: 0`，补丁号需要完整历史）→ `python3 build.py` → 若 `dist/` 有变化则以 `build: update dist [skip ci]` 提交并 push。
- `permissions: contents: write` 已配置；提交信息带 `[skip ci]`，且机器人只改 `dist/`（不在触发路径里），不会循环触发。
- 校验失败时这一步红色失败、**不会提交 dist**——平板上保持旧版本，仓库页面会显示失败的 Actions，点进去看 `ERROR` 行。
- **项目放在仓库子目录**时，把 workflow 里 `env.PROJECT_DIR` 改成该目录名（workflow 文件本身仍要在仓库根的 `.github/workflows/`）。
- 仓库设置里需允许 Actions 写入：Settings → Actions → General → Workflow permissions → *Read and write permissions*（或保持 workflow 里的 `permissions` 声明即可）。

### 3.3 平板 / 其他设备的更新流程

1. 首次：在浏览器打开 `…/dist/beautify.user.js` 的 Raw 链接 → Tampermonkey 安装。
2. 之后：在 GitHub 改规则 → push → 约 1 分钟 Actions 完成 → 设备上 Tampermonkey 检查更新（默认每天；也可手动：面板 → 脚本 → 检查更新）。
   raw.githubusercontent.com 有几分钟缓存，刚构建完立刻检查可能拿到旧版，稍等即可。
3. 用户的开关状态存在每台设备各自的 Tampermonkey 存储里，更新脚本不会丢（前提是规则 `id` 没变，见第 6 节）。

**从旧的单文件版本迁移（一次性）**：旧脚本（≤ 8.3.0）的 `@updateURL` 指向仓库根目录的 `beautify.user.js`。
把根目录那个文件**覆盖成新的 `dist/beautify.user.js`**（内容相同）并 push 一次，旧安装就会自动升级，
之后新头部里的 `@updateURL` 指向 `dist/`，根目录旧文件可以删除。

---

## 4. 规则数据 Schema

所有规则都是 JSON（不能写注释；一条规则一行，方便 diff）。**真正的约束以 `build.py` 为准**，下面是完整说明。

### 4.1 分组 `rules/_groups.json`

```json
[
  { "id": "forum", "name": "论坛", "sites": ["zhihu", "tieba", "nga"] },
  { "id": "bbs",   "name": "论坛", "sites": ["sehuatang", "southplus"] }
]
```

- 数组顺序 = 左栏显示顺序；`sites` 顺序 = 组内显示顺序。名字可以重复（`id` 不能）。
- **每个站点必须且只能出现在一个分组里**，否则构建失败。
- 折叠状态存在 `beautify:ui-group-collapsed:<分组id>`，所以**分组 id 一旦发布就别改**（改了只是丢折叠记忆）。

### 4.2 站点文件 `rules/sites/<id>.json`

```json
{
  "id": "tieba",
  "name": "百度贴吧",
  "hosts": ["tieba.baidu.com"],
  "legacyIds": [],
  "pages": [
    { "id": "home",   "label": "首页", "match": "^tieba\\.baidu\\.com/index/tbwise/feed" },
    { "id": "thread", "label": "帖子", "match": "^tieba\\.baidu\\.com/p/" }
  ],
  "style": [ /* 美化规则，顺序 = CSS 层叠顺序 */ ],
  "block": [ /* 屏蔽规则 */ ]
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | ✓ | 小写字母/数字/连字符；**必须等于文件名**；存储键的一部分，发布后不要改 |
| `name` | ✓ | 左栏显示名 |
| `hosts` | ✓ | 小写主机名数组（不带协议和路径）。匹配「等于它或它的子域名」。**不同站点的 hosts 不能重叠**。构建据此自动生成 `@match` |
| `legacyIds` |  | 旧版本里曾用过的站点 id（目前仅 `115` 有 `["115vod"]`）：沿用旧 id 下保存过的单条开关 |
| `pages` | ✓ | 该站点的**普通页面**（可为空数组）。「全站」`global` 是内置页面，**不要写** |
| `style` / `block` |  | 规则数组 |

**页面 `pages[]`**

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | ✓ | 小写字母开头，字母/数字/连字符；不能是 `global`；站点内唯一 |
| `label` | ✓ | 页签名 |
| `match` | 见下 | 页面地址正则（字符串），见 4.4 |

`match` 的约束：要么**所有页面都写，要么都不写**（混着写会构建失败）。都不写 = 该站点页面规则没有地址约束（单页站点可以这样；
多页面站点会收到构建警告）。

### 4.3 规则

```json
{ "id": "tieba-thread-level", "page": "thread", "sel": ".level-icon", "at": "楼层", "what": "等级" }
{ "id": "tieba-home-width",   "page": "home",   "sel": ".main-page-wrap", "at": "主区", "what": "宽度拉伸", "css": { "max-width": "none" } }
{ "id": "zhihu-corner-ai",    "page": "global", "sel": ".CornerButtonsGroup", "what": "AI 助手", "pos": "右下角" }
{ "id": "sp-pages", "page": "global", "sel": ".pages", "at": "顶部", "what": "翻页栏", "scope": { "only": ["tea", "post"] } }
{ "id": "zhihu-header-width", "page": "global", "script": "zhihu-header-width", "title": "顶栏宽度跟随页面", "sel": "div:has(> header.AppHeader)", "css": { "…": "…" } }
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | ✓ | **规则的唯一身份，也是存储键的一部分**。字母/数字/`_`/`-`，站点内唯一。与选择器、CSS 完全无关，**一旦发布永不修改**。新规则用有意义的短名，如 `<站点>-<页面>-<作用>`；已有的 `rule-xxxx` 是迁移时从旧版哈希原样保留的，也不要动 |
| `page` | ✓ | `"global"`（全站）或本站 `pages` 里的页面 id |
| `sel` | ✓ | CSS 选择器（可用逗号写多个）。script 规则里仅作展示 |
| `css` | style 必填 | `{ "属性": "值" }`，值必须是字符串；注入时自动加 `!important`；可写自定义属性（`--x`）。**block 规则不能有 css** |
| `at` |  | 面板里的目录层级，`"信息流 > 信息"` 表示两层；第一段若与页签名相同会被省略 |
| `what` |  | 一句话说明做了什么；省略时 style 显示默认的「让该区域更充分利用页面空间…」，block 显示「屏蔽该元素」；写 `""` 表示不显示 |
| `pos` |  | 右侧的方位词（如「右下角」） |
| `hosts` |  | 比站点 `hosts` **更窄**时才写（如 zhihu 的全站规则只在 `www.zhihu.com`、不在专栏子站）。与站点 hosts 等价会构建失败（冗余）；不属于站点 hosts 也会失败 |
| `media` |  | 媒体查询，如 `"(min-width: 800px)"`，仅对 style 生效 |
| `off` |  | `true` = 默认关闭（用户可手动打开） |
| `scope` |  | 仅 `page: "global"` 的规则可用：`{"only": [页面id…]}` 白名单 / `{"except": [页面id…]}` 黑名单；引用的页面必须有 `match` |
| `script` + `title` |  | 脚本规则：`script` 是 `SCRIPT_HANDLERS` 里登记的处理器名，必须同时写 `title`（面板显示名）；普通规则**不能写** `title` |
| `note` |  | `true` = 仅展示的说明条目，没有开关、不生效（目前数据里没有使用） |

字段名拼错、类型不对、多余字段都会构建失败。

### 4.4 页面如何限定地址（最重要的约定）

- 每个页面的 `match` 是一条正则，测试串是 **`域名 + 路径 + 参数`**（不含 `#` 之后），例如：
  `www.zhihu.com/search?q=a`、`south-plus.net/simple/index.php?t3123456.html`、`1811790071.share.123pan.cn/123pan/abc?pwd=1`。
  所以一条正则就能分出 **站点 / 子站 / 路径 / 参数** 四个层级。
- **规则绑定页面**：规则的 `page` 指向有 `match` 的页面 → 规则**只在该页面生效**（a 页面的规则不会在 b 页面生效）。
  不需要在每条规则里重复写地址。
- `page: "global"` 的规则默认所有页面生效；只想在其中几个页面生效，用 `scope.only`；想排除某些页面，用 `scope.except`。
- 页面没有 `match`（单页站点）→ 规则没有地址约束，等同全站。

写正则的规矩（前三条由构建检查）。**下面的示例都是「写在 JSON 文件里的样子」：JSON 字符串里每个正则反斜杠要写两个**（正则 `\.` 在 JSON 里写成 `\\.`）。

1. 必须以 `^` 开头，把域名锚住（否则别的网址里带这段文字也会匹配）。
2. 不能带 `g` / `y` 标志（JSON 字符串里本来也写不了标志）。
3. 必须出现本站点某个 host 的转义形式（`tieba.baidu.com` → `tieba\\.baidu\\.com`）——防止写错域名。
4. 不需要转义 `/`。
5. 子域名通配：`^(?:[\\w-]+\\.)*115\\.com/`；精确某个子站：`^zhuanlan\\.zhihu\\.com/`。
6. 区分 `/question` 与 `/questions` 这类前缀问题：路径后加 `/`，或写 `(?:/|\\?|$)`。
7. **参数顺序不固定时**用 `(?:.*&)?`：`^xsijishe\\.com/forum\\.php\\?(?:.*&)?mod=viewthread\\b`。
8. **`index.php?`（问号后面为空）在浏览器里 `location.search` 是空串**，所以「首页」要写成 `…/index\\.php$`，不是 `…\\?$`。

### 4.5 常见操作清单

**新增一条屏蔽 / 美化规则**：在对应站点文件的 `block` / `style` 数组里加一行，给一个新的唯一 `id`，选对 `page`。
`style` 数组的顺序就是 CSS 层叠顺序，新规则放在合适位置，**不要重排已有规则**。

**新增一个页面**：在 `pages` 里加 `{id, label, match}`（该站点其他页面也都要有 `match`），再写规则时 `page` 指向它。

**新增一个网站**：
1. 新建 `rules/sites/<id>.json`（文件名 = id），写 `id/name/hosts/pages/style/block`；
2. 把 `<id>` 加进 `rules/_groups.json` 的某个分组；
3. 不需要改 `@match`（自动生成）、不需要改任何 JS。

**让全站规则排除某些页面**：`"page": "global", "scope": { "except": ["search"] }`（`search` 必须是有 `match` 的页面）。

**删除规则**：直接删这一行。用户设备里该规则的旧开关值会变成孤儿键，无害。

**新增脚本规则**（纯 CSS 做不到时）：
1. 在 `src/50-script-handlers.js` 写工厂函数 `createXxx()`，返回 `{ update(flags) }`（`flags` 形如 `{ [规则id]: 是否生效 }`，每次开关或地址变化都会调用）；
2. 登记到该文件末尾的 `SCRIPT_HANDLERS`；
3. 数据里加 `{ "id": …, "page": …, "script": "处理器名", "title": "…", "sel": "仅展示用" }`。构建会检查处理器名是否已登记。

### 4.6 当前站点一览（快照，以 `rules/` 为准）

| 分组 | id | 名称 | hosts | 页面 | 有地址约束 | 规则数 |
|---|---|---|---|---|---|---|
| 论坛 | `zhihu` | 知乎 | www.zhihu.com, zhuanlan.zhihu.com | 首页(home)、回答(question)、搜索(search)、专栏(zhuanlan) | ✓ | 64 |
| 论坛 | `tieba` | 百度贴吧 | tieba.baidu.com | 首页(home)、帖子(thread) | ✓ | 12 |
| 论坛 | `nga` | NGA 玩家社区 | ngabbs.com | 首页(home)、帖子(detail) | ✓ | 10 |
| 视频 | `bilibili` | 哔哩哔哩 | bilibili.com | 首页(home)、播放(video)、动态(dynamic) | ✗ | 18 |
| 视频 | `douyin` | 抖音 | douyin.com | 首页(home) | — | 5 |
| 视频 | `youtube-mobile` | YouTube | m.youtube.com | 首页(home) | — | 2 |
| 网盘 | `115` | 115 网盘 | 115.com, 115vod.com | 网盘(cloud)、播放(play) | ✓ | 13 |
| 网盘 | `123pan` | 123 云盘 | yun.123pan.cn, share.123pan.cn | 网盘(cloud)、分享(share) | ✓ | 10 |
| 灰产 | `x` | 推特 | x.com | —（只有全站） | — | 4 |
| 灰产 | `v2ex` | V2EX | v2ex.com | 首页(home) | — | 2 |
| 灰产 | `linuxdo` | Linux.do | linux.do | 首页(home) | — | 5 |
| 灰产 | `nodeseek` | NodeSeek | www.nodeseek.com | 首页(home) | — | 4 |
| 聚合 | `javdb` | JAVDB | javdb.com | —（只有全站） | — | 1 |
| 聚合 | `18comic` | 禁漫天堂 | 18comic.vip | 首页(home) | — | 1 |
| 论坛 | `sehuatang` | 98 堂 | sehuatang.net | 区页(forum) | ✓ | 1 |
| 论坛 | `southplus` | 南+ | south-plus.net | 首页(home)、茶馆(tea)、帖子(post) | ✓ | 8 |
| 论坛 | `laowang` | 老王论坛 | laowang.vip | 帖子页(post) | ✓ | 3 |
| 论坛 | `xsijishe` | 司机社 | xsijishe.com | 首页(home)、帖子(post) | ✓ | 9 |

「有地址约束」：✓ = 所有页面都有 `match`；— = 单页站点无需；✗ = 多页面但还没给地址（目前只有哔哩哔哩，规则只按页签归类，不限定地址）。

### 4.7 构建时强制的校验（违反即失败）

站点：文件名 = id；`hosts` 合法且不同站点不重叠；`legacyIds` 不能是现有站点 id；页面 id 唯一、不能是 `global`；`match` 以 `^` 开头、
出现本站 host、能被 JS 编译；页面要么全有 `match` 要么全无；每个站点都在某个分组里。
规则：只允许上表字段；`id` 必填、合法、站点内唯一；`page` 必填且存在；style 必须有非空 `css`（值为字符串）、block 不能有 `css`；
`script` 必须已登记且带 `title`、普通规则不能带 `title`；`hosts` 必须在站点 hosts 范围内且不冗余；`scope` 只用于 global 规则、只能二选一、引用的页面必须有 `match`。
提示（不失败）：多页面站点没有任何 `match`；声明了页面但没有规则。

---

## 5. 运行时架构

加载流程（`@run-at document-start`，此时 `<head>` / `<body>` 可能都还不存在）：

```
DATA → 20-model（buildSite/buildRule）→ sites / groups / currentSite
  └─ 90-boot：
       GM_registerMenuCommand('设置', 打开面板)           ← 所有列表内网站都可用
       if (currentSite) runtime = startRuntime(currentSite)
            ├─ Store.watch：别的标签页改了开关 → 刷新
            ├─ watchRouteChanges：hook pushState/replaceState + popstate/hashchange（地址或参数变化才触发）
            └─ refresh：对每条规则 isActive = 开关打开 && matchesRoute(route, host, path, search)
                          → StyleEngine.mount(css)   （一张 <style>，整张重新生成）
                          → 脚本规则 runner.update(isActive)
```

**规则是否生效 = 站点开关 ∧ 功能（美化/屏蔽）开关 ∧ 规则开关 ∧ 域名匹配 ∧ 地址匹配**（地址匹配见 4.4）。
开关三层优先级：站点总开关 → 功能总开关 → 单条开关；单条没存过则用 `defaultOn`（`!off`）。

### 设置面板（`81-ui-panel.js`）

Shadow DOM 里的弹窗，布局：顶栏 / 左栏（分组可折叠的站点列表，每站一个总开关）/ 页签（全站 + 各页面，没有规则的页签不显示）/ 检测栏 / 规则树。

- 规则树：「美化」「屏蔽」两组，最顶级目录 = 页签名，其下按 `at` 分层，叶子 = 一条规则（第一行选择器 + 作用域徽标，第二行 `what` + `pos`）。
- **作用域徽标**：`全站`、`白名单 · 仅 …`、`黑名单 · 不含 …`；由 `page` 自动绑定的规则不显示（页签已说明）。
- **检测栏 + 状态徽标**（仅在当前网页所属站点上显示，`70-probe.js`）：按顺序判断
  已关闭 → 域名不符 → 路径不符 → 脚本运行（脚本规则只判到这里）→ 媒体不符 → 选择器无效 → **未命中**（开关与地址都满足但页面上没有元素，
  单页规则失效的信号；SPA 里元素晚出现时可能是暂时的，点「重新检测」）→ **生效 · N**（命中 N 个元素）。
  切换路由时自动重测（立即一次 + 600ms 后一次）。

### 存储（`30-store.js`，全部是布尔值）

| 键 | 含义 | 默认 |
|---|---|---|
| `beautify:site-enabled:<siteId>` | 站点总开关 | true |
| `beautify:<feature>-enabled:<siteId>` | 站点的「美化 / 屏蔽」总开关（feature = `style` / `block`） | 回退到旧键，再回退 true |
| `beautify:enabled:<siteId>` | 更早版本的单一总开关（只读，向后兼容） | true |
| `beautify:item:<feature>:<siteId>:<ruleId>` | 单条规则开关 | 规则的 `defaultOn` |
| `beautify:item:<feature>:<legacyId>:<ruleId>` | 站点 `legacyIds` 下旧的单条开关（只读回退） | — |
| `beautify:ui-group-collapsed:<groupId>` | 左栏分组是否折叠（界面状态） | false |

**静态规则数据与运行时状态完全分离**：`rules/` 里没有任何勾选 / 折叠状态；状态只在 GM 存储里，键由「站点 id + 功能 + 规则 id」组成。
所以：**改规则的 `sel` / `css` / `page` / `scope` / `what` 都不影响用户已保存的开关；只有改 `id` 才会丢。**

---

## 6. 关键设计约定与坑点

1. **`id` 永远不变、与选择器解耦。** 旧版本的 id 是用选择器 + hosts + paths + css 等算出来的哈希（`rule-xxxx`），改选择器就会丢开关。
   迁移到 JSON 时把现有 172 条规则的 id 原样固定下来（所以 JSON 里有一批 `rule-…`），今后不再根据内容计算。
   新规则用可读 id。**不要为了「整理」而批量改 id。**
2. **`style` 数组顺序 = CSS 层叠顺序**（同优先级后者覆盖前者）。不要排序、不要按页面重排。`block` 顺序无影响。
3. **document-start**：脚本运行时 `<head>`/`<body>` 可能不存在。`StyleEngine` 会先把 `<style>` 挂到 `<html>`，等 `<head>` 出现再移过去；
   脚本规则的处理器里涉及 `body` 的地方必须等它出现（见 `createZhihuHeaderWidth`）。不要在顶层直接 `document.body.xxx`。
4. **单页应用**：靠 hook `history.pushState/replaceState` + `popstate/hashchange` 感知路由变化，比较的是 `pathname + search`（`#` 部分不参与）。
   只改 `?` 后参数的跳转（如南+）也会重新套用规则。
5. **`location.search` 的空串陷阱**：`index.php?` 与 `index.php` 的 `search` 都是 `""`，无法区分。
6. **页面正则写错 = 规则静默不生效**：构建只能检查语法和「是否出现本站 host」，无法检查是否匹配到你想要的 URL。
   写完用面板的检测栏在真实页面上看「当前页面：… · 页面名」，或在 `tests/js/behavior.test.js` 里加一条 URL 断言。
7. **`hosts` 只在比站点更窄时写**（现有仅知乎部分「全站」规则）。页面规则不需要再写 hosts（页面 `match` 已锚定域名）。
   知乎的专栏是独立子站 `zhuanlan.zhihu.com`：原有的知乎全站美化规则只应在 `www.zhihu.com` 生效，所以它们是 `scope: { "except": ["zhuanlan"] }`（需要在专栏也生效的规则才是不带 scope 的全站规则）。
8. **左栏分组类名**用 `side-group-*`，不要用 `group-*`：后者是规则区「美化 / 屏蔽」分组标题的类名，同名会互相污染样式（旧版曾踩过）。
9. **面板在 Shadow DOM 里**，页面 CSS 影响不到它，面板样式全在 `src/panel.css`；CSS 里不要出现反引号或 `${`（它被内联成 JS 字符串）。
10. **CSS 一律注入 `!important`**，自定义属性（`--x-…`）也一样；`css` 值必须是字符串。
11. **脚本规则**：处理器必须幂等——`update(flags)` 会在每次开关或地址变化时被反复调用；不生效时要还原现场（见 B 站处理器里的「记住原值再还原」）。
12. **构建期校验 ≠ 运行期校验**：运行时不再校验数据（`20-model.js` 假定数据合法），所以数据只能通过 `build.py` 进入产物，不要手改 `dist/`。
13. **孤儿存储键**：删除规则后，用户设备里对应的开关值会残留；脚本没有 `GM_listValues` 授权，不做清理，无害。
14. **`@match` 里的 `*.www.zhihu.com` 之类**是由 hosts 机械生成的（每个 host 生成「本身 + 子域名」两条），冗余但无害。
15. **哔哩哔哩 / 抖音**目前没有提供各页面地址：B 站有多个页签但没有 `match`（构建会提示），规则只按页签归类、不限定地址。补上 `match` 即自动生效。

---

## 7. 测试

- `python3 -m unittest discover tests -v`：构建校验（23 项）——故意写坏数据，确认 `build.py` 会拒绝并给出原因。**新增校验规则时在这里补一条。**
- `npm i && npm test`：先 `build.py --dev`，再用 jsdom 加载 `dist/` 跑行为回归：真实 URL 的页面归属、黑白名单、样式表随地址/参数变化、
  左栏分组与折叠持久化、徽标与状态、存储键兼容。**新增网站 / 页面后，建议在 `behavior.test.js` 的 URL 用例里补上它的真实地址。**
- 这两套测试没有接入 CI（CI 只跑零依赖的 `build.py`）；改 `src/` 后请本地跑一遍。

---

## 8. 历史与迁移记录

- ≤ 8.3.0：单文件 `beautify.user.js`，数据（`SITES`）与逻辑混在一起，规则 id 由内容哈希算出。
- 9.x：拆分为 `rules/` + `src/` + `build.py`；`pages` 与 `routes` 合并为带 `match` 的页面；`page` 改为必填（去掉「默认页面」推断）；
  `paths / except / pathIncludes / exact / scope:'all'` 等旧写法移除（数据里已全部转成页面绑定或 `scope`）；`未细分` 状态移除；
  规则里与站点 hosts 重复的 `hosts` 删除；运行时校验与顶栏 ⚠ 提示改为构建期校验；`@match` 与版本号由 `build.py` 生成。
  迁移时用旧版运行时数据逐条导出并做了全量对比：站点 / 规则 / id / 选择器 / 样式表 / 设置面板内容在代码层面完全一致
  （仅「专栏页上只属于 www 的页面规则」的状态文字从「域名不符」变为同类的「路径不符」）。
- 迁移时顺带修复：8.3.0 里左栏分组的 `.group-head` 与规则分组标题重名造成的样式污染（现为 `.side-group-*`）。
