# 章节目录 (Chapter TOC) — SillyTavern 轻量楼层跳转插件

零运行时依赖、纯原生 JS + 作用域 CSS 的 SillyTavern 小说式章节目录与楼层跳转插件，桌面端、iPhone、iPad 与安卓通用。

同时支持 **SillyTavern 原生 Git 扩展安装** 与 **酒馆助手 (JS-Slash-Runner) 单文件 JSON 导入**，任选其一即可使用（请勿同时开启两种方式以免重复挂载）。

## 快速安装

### 方式一：SillyTavern 原生扩展（推荐，无需额外依赖且支持一键更新）
1. 打开 SillyTavern → 顶部 **扩展** 面板 → 点击 **安装扩展**。
2. 粘贴以下 Git 仓库地址并点击安装：
   ```text
   https://github.com/Thep4x/st-chapter-toc
   ```
3. 安装完成后刷新页面，点击顶栏新增的列表图标即可使用。后续可直接在扩展列表中点击更新。

### 方式二：酒馆助手 (JS-Slash-Runner) 单文件 JSON 导入
1. 下载本仓库根目录的 [st-chapter-toc.jsr.json](st-chapter-toc.jsr.json)（[直链下载](https://raw.githubusercontent.com/Thep4x/st-chapter-toc/main/st-chapter-toc.jsr.json)）。
2. 打开 SillyTavern 中的「酒馆助手」面板 → **脚本库** → **导入**，目标选择「全局脚本」，选中下载的 `st-chapter-toc.jsr.json`。
3. 导入后手动开启该脚本的启用开关（并确认顶部「全局脚本」总开关已开启）。
4. 点击顶栏新增的列表图标即可使用。

## 功能说明（v1.2.7）

- **三种可选入口位置**（在面板顶部操作栏一键切换，按设备保存在 `localStorage`）：
  - **顶栏功能栏（默认）**：挂载于 `#top-settings-holder`，运行时自动同步相邻原生按钮及其外层容器的布局流、高度、圆角与图标色并做垂直中心微调（相邻图标附带 `::after` 文字标签时保持纯图标紧凑宽度），对 `fa-list-ol` 字形做 `0.86` 缩放，不改动酒馆自带抽屉互斥逻辑。
  - **可停靠边缘书签按钮**：小型书签式浮动按钮，按住拖动可随时吸附到视口上/下/左/右任意边缘并按比例记忆位置，同步当前主题底色与毛玻璃效果。
  - **输入框上方快捷栏**。原生 `#qr--bar` 有可见按钮时，目录与它们同行。否则目录在 `#nonQRFormItems` 上方单独居中，沿用输入区背景。遇到不换行的横向 Flex 或 Grid 布局时，快捷栏改放到 `#send_form` 前面，外层透明时镜像输入区背景。输入区样式、窗口宽度或原生按钮变化时会重新判断位置。
- **面板显示模式与背景镜像**（面板顶部操作栏切换）：
  - **桌面停靠**。点击停靠按钮可在左侧预设栏与右侧角色栏之间切换。图标中的小格表示当前停靠侧，悬浮时显示双栏图标。打开同侧原生栏时目录暂时让位，原生栏关闭后自动回到原来的搜索结果和滚动位置。再次点击插件入口也能直接返回目录。主动关闭目录后不会自动重开。插件不改写酒馆的 `openDrawer` 或 `pinnedOpen` 状态。
  - **主题固定栏与遮罩通用适配**：自动探测通栏/多层顶栏（含 `#top-bar` / `#top-settings-holder` 及其 `::before`/`::after` 垂挂装饰）、底部固定状态栏/导航栏（含 `body::before`/`body::after` 与扩展固定栏）、左右竖排侧栏以及原生 `.fillLeft`/`.fillRight` 与 `#sheld` 实际边界，在桌面停靠、窄屏全宽、悬浮窗口与边缘书签模式下统一避让，避免菜单被固定遮罩挡住或反向盖住主题栏位；遇到高 `z-index` 顶栏或超高非交互装饰遮罩时动态抬升层级（同时低于酒馆弹窗/通知层），并监听顶栏尺寸与 `SETTINGS_UPDATED` 实时重算。
  - **预设/角色栏背景镜像与样式隔离**：默认变量对齐酒馆 `.drawer-content`（`--SmartThemeBlurTintColor`），并在打开、切换模式、切换聊天、切换主题、手动刷新与窗口宽度变化时镜像对应原生栏的 `backgroundColor`、`backgroundImage`、`backdropFilter`、`borderColor`、`textShadow` 与 `color`；未同步 `--SmartTheme*` 变量的纯 CSS 美化会自动推导可读边框与次要字色，并通过作用域样式隔离主题全局 `button`/`input`/`select` 覆写。
  - **悬浮模式**。按住顶栏移动，拖动右下角调整大小。关闭、切换模式和重载前会保存手动调整的尺寸与位置。横屏和软键盘造成的临时缩小不会写入首选尺寸。
  - **手机与窄屏（宽度 ≤ 1000px）**。停靠时统一显示全宽目录，点击入口即可覆盖预设栏或角色栏。点击任一原生栏或顶栏其他原生抽屉入口会自动让出画面，跳转楼层后目录自动收起。切换回宽屏会沿用上次选择的桌面停靠侧。
  - **键盘与屏幕安全区**。触屏或窄屏的安全可视高度不足 340px 时，工具栏缩小并暂时隐藏底部统计。输入框聚焦且可视高度明显缩小时，目录、浮窗和书签不再额外预留键盘下方的手势条空间。窄屏浮窗会避开酒馆顶栏。桌面、iPhone、iPad 和安卓共用同一个导入文件。
  - **书签避让**。打开目录时，挡住操作栏的顶部和底部书签暂时移到列表侧边。空间不足时书签暂时隐藏，仍可用右上角的关闭按钮收起目录。切回原生侧栏或收起目录后，书签恢复到保存的位置。
- **滚动条、对话气泡与高亮风格继承**：
  - 目录列表不覆写 `scrollbar-width`，完全继承正文/全局滚动条美化。
  - **对话气泡样式镜像**：目录卡片按用户/角色分别镜像 `#chat` 中对应 `.mes`（`.mes_text` → `.mes_block` → `.mes`）的背景色、渐变/纹理图、毛玻璃、阴影、边框色以及字体颜色（优先读取 `.mes_text p`）；文档/扁平主题将 `.mes` 设为透明时自动回退 `#chat` 纯底色（不带装饰背景图），尚无已渲染消息时回退 `--SmartThemeUserMesBlurTintColor` / `--SmartThemeBotMesBlurTintColor`。
  - 搜索高亮复用正文 `::selection` 选中配色（未自定义时回退系统 `Highlight` / `HighlightText`）。
- **小说目录解析规则**：
  - 自动跳过 `<think>` / `<thinking>` / `<thought>` / `<reasoning>` 推理块、`<style>` / `<script>` 与 HTML 注释，支持嵌套推理标签。仅有未闭合推理块时显示「思考中…」。
  - **扫描全文提取第一个 ATX Markdown 标题**（`#` ～ `######` + 空格，忽略代码块内 `#` 注释行）作为楼层名并标注层级（`H1`～`H6`）。
  - 标题紧跟 `>` 引用块时，详情区域显示引用内容（带左侧强调线）；否则显示正文纯文本预览。
  - 全文无标题时，显示发送者名称与正文预览。
  - 全部动态内容与搜索高亮均使用安全 DOM 节点（`textContent` / `<mark>`）渲染，避免 XSS。
- **强化全文搜索与紧凑筛选栏**：
  - 工具栏从左到右：`搜索框`、`U`（仅用户）、`C`（仅角色）、`#`（仅章节）；`U` 与 `C` 互斥，可与 `#` 组合。
  - 懒加载索引**完整楼层文本**（不再受 2400 字预览截断限制）；同一楼层多次命中搜索词时，**至多 3 行展示至多 3 处**命中前后文，中途略过的内容以省略号 `…` 表示并高亮关键词。
  - **纯数字查询**：同时返回对应楼层号（置顶并高亮楼层徽章）以及全文中包含该数字的所有楼层。
  - **键盘操作**。用回车或空格打开入口时自动聚焦搜索框。输入关键词后按回车可跳到本页首条结果，中文输入法选词期间不会跳转。在面板内按 Esc 关闭并把焦点还给入口。
- **无滚动等待淡入淡出跳转与「结尾」预览**：
  - 绕过酒馆自带的慢速 `smooth` 滚动：点击后在 `#chat` 区域上方覆盖与当前正文背景同色的轻柔遮罩（`#st-chapter-toc-veil`）淡入，按批次顺序等待 `MORE_MESSAGES_LOADED` 与渲染帧补加载缺失楼层（防止大对话并发加载堆积内存）并瞬时定位 `scrollTop`，随后柔和淡出遮罩并对目标楼层施加极淡的背景提示。
  - **搜索关键词精准定位与短暂高亮**：搜索态下点击结果卡片、多命中条目的某一行片段或按回车，会跨标签定位该楼层对应关键词在正文中的实际位置，滚动至视口靠上并保留少量上文（关键词贴近楼层开头时不向上露出上一楼；仅在折叠 `<details>` 内命中时定位至对应标题行）；跳转后优先通过无 DOM 侵入的 CSS Custom Highlight API 短暂高亮关键词（不支持时回退浮层高亮），约 1.5 秒后自动消退。纯数字搜索置顶的楼层号匹配项直接点击或回车时仍跳至该楼层顶部。
  - 被隐藏（`display: none`）的楼层会收起遮罩并给出提示；完整同步删楼、删/切多 roll（swipe）、切换多开场白、隐藏/取消隐藏与续写/重 roll 等酒馆操作。
  - 实时跟随 `#chat` 滚动高亮当前阅读楼层，底部提供跳到 0 楼 / 定位当前 / 最新楼层按钮、**正序/倒序切换**按钮（单按钮在 `0楼→最新` 与 `最新→0楼` 之间切换并自动记忆状态，同步作用于长对话分页与筛选结果），以及右下角「**结尾**」开关（开启后楼层预览第 3 行单行显示该层最后一自然段开头内容，超出不显示）。
  - **长对话分页**。插件加载时按主要指针类型选择分页规则。触屏等粗指针设备超过 1000 条结果后每页 350 条，其他设备超过 2100 条后每页 700 条。旋转屏幕或分屏不会改变每页条数。打开时定位到阅读楼层所在页，全文搜索和 `U/C/#` 筛选覆盖全部楼层，清空筛选可回到原浏览页。
  - 多条消息同时更新时，保留未变的目录项、键盘焦点和页码选项。仅为当前页生成搜索片段。系统开启「减少动态效果」时，跳转会跳过遮罩动画和淡入等待。

## 数据与权限

插件从当前酒馆页面读取对话和主题，在内存里解析目录和全文索引。插件自身只向 `localStorage` 的 `st_chapter_toc_prefs_v1` 写入入口、位置、尺寸、筛选、排序及预览偏好，不保存聊天正文或搜索词。隐藏推理块属于显示规则，不会删除酒馆中的原文。标记为「对 AI 隐藏」的楼层仍在目录中显示，并带有「隐」标记。

两种安装方式都需要访问酒馆页面。主题镜像会沿用宿主的背景图片设置，加载历史楼层时会触发酒馆原有的加载流程。

## 导入方案对比：酒馆助手 JSON vs 独立 Git 扩展

| 维度 | `st-chapter-toc.jsr.json`（酒馆助手导入） | 独立 Git 仓库（酒馆原生扩展） |
| --- | --- | --- |
| 是否需要开 Git 仓库 | **不需要**，直接导入单个 `.json` 文件 | 需要（或手动拷贝文件夹到酒馆 `extensions/third-party/`） |
| 依赖前提 | 需要安装并启用 [JS-Slash-Runner](https://github.com/N0VI028/JS-Slash-Runner) 及其全局脚本开关 | **无依赖**，纯原生 SillyTavern 即可运行 |
| 运行环境 | 隐藏 `iframe`（经同源 `window.parent` 访问酒馆 DOM 与 `SillyTavern.getContext()`） | 直接运行在酒馆主页面 |
| 清理与重载 | 已显式监听 `pagehide`，禁用/重载时完整卸载 DOM、样式与事件 | 随酒馆扩展管理启停，支持扩展列表一键更新 |
| 推荐场景 | 个人自用、快速分享单个 JSON、已在用酒馆助手 | 不装酒馆助手、需要长期公开分发与自动更新 |

> 注：按 `N0VI028/JS-Slash-Runner` 源码（`src/panel/script/Toolbar.vue`），导入 JSON 时会被强制设为关闭状态（`enabled: false`），导入后请手动打开该脚本开关，并确保顶部「全局脚本」开关已开启。

## 文件说明

- [manifest.json](manifest.json)：SillyTavern 原生扩展清单
- [index.js](index.js)：核心逻辑（同时兼容原生扩展与酒馆助手环境）
- [style.css](style.css)：轻量作用域样式，复用 `--SmartTheme*` 主题变量
- [st-chapter-toc.jsr.json](st-chapter-toc.jsr.json)：已打包好、可直接导入酒馆助手脚本库的单文件 JSON
- [build-jsr.ps1](build-jsr.ps1)：修改 `style.css` / `index.js` 后重新生成 `st-chapter-toc.jsr.json` 的构建脚本
- [tests/browser.cjs](tests/browser.cjs) 和 [tests/host.html](tests/host.html) 用虚构对话测试两种安装方式，无需安装到酒馆。

## 开发与构建

### 重新构建 JSON 包
修改 `index.js` 或 `style.css` 后，在本目录运行以下命令。第一行安装发布包使用的压缩工具，只需在本地安装一次。直接导入 JSON 或使用原生扩展都无需安装它。

```powershell
npm install --no-save --package-lock=false --ignore-scripts esbuild@0.28.2
powershell -NoProfile -ExecutionPolicy Bypass -File .\build-jsr.ps1
```

也可以跳过第一行离线构建。没有本地 esbuild 时，Node 会执行基础压缩。没有 Node 时，脚本会用纯 PowerShell 生成未压缩的导入包。

### 浏览器回归测试

测试需要 Node.js、Playwright 和 Chromium。在项目根目录安装测试工具并重新构建 JSON，确保同时验证原生源码和压缩后的导入包。

```powershell
npm install --no-save --package-lock=false playwright esbuild@0.28.2
npx playwright install chromium
powershell -NoProfile -ExecutionPolicy Bypass -File .\build-jsr.ps1
node tests/browser.cjs
```

也可以在安装 Playwright 的 WebKit 后运行同一套测试，检查两种浏览器引擎的布局和交互差异。

```powershell
npx playwright install webkit
node tests/browser.cjs --webkit
```

已有本地 Chrome 时可用 `$env:TOC_BROWSER` 指定其可执行文件路径，跳过 Chromium 下载。测试覆盖手机和桌面布局、模拟软键盘、入口迁移、标题与隐藏块解析、检索、分页、跳转及卸载。输出的耗时来自模拟宿主，图标使用占位字形。实际主题、真机输入法及其他扩展之间的交互仍需在目标酒馆环境中确认。
