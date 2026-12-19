# 章节目录 (Chapter TOC) — SillyTavern 轻量楼层跳转插件

零外部依赖、纯原生 JS + 作用域 CSS 的 SillyTavern 章节目录与楼层跳转插件，同时提供两种安装形态：

1. **酒馆助手 (JS-Slash-Runner) 单文件 JSON 导入**（无需建 Git 仓库）
2. **SillyTavern 原生第三方扩展**（上传到独立 Git 仓库后通过酒馆「安装扩展」拉取）

## 功能说明（v1.1.7）

- **顶栏独立入口**：在 `#top-settings-holder` 追加列表图标按钮，运行时自动同步相邻原生按钮及其外层容器的布局流（`display` / `line-height` / `vertical-align` / `padding` / `margin`）并做垂直中心微调，对 `fa-list-ol` 字形做 `0.86` 缩放，不改动酒馆自带抽屉互斥逻辑。
- **三种显示模式与背景镜像**（面板右上角一键切换，配置按设备保存在 `localStorage`）：
  - **预设/角色栏背景镜像**：默认变量对齐酒馆 `.drawer-content`（`--SmartThemeBlurTintColor`），并在打开、切换模式、切换聊天与 `resize` 时实时镜像对应原生栏（左 `#left-nav-panel` / 右 `#right-nav-panel`）的 `backgroundColor`、`backgroundImage`（渐变/纹理）、`backdropFilter` 与 `color`；若原生栏本身完全透明则依次回退另一侧栏、已打开的 `.drawer-content`、`#chat`、`body`。
  - **替代左侧预设栏 / 右侧角色栏（默认）**：无边框、无圆角、无阴影、无细线间隔，与中间正文栏无缝衔接；仅隐藏原生栏视觉与点击，不改写酒馆的 `openDrawer` / `pinnedOpen` 状态。
  - **悬浮可拖拽模式**：按住顶栏拖拽移动、右下角调整大小，仅此模式保留浮窗边框与阴影；自动夹紧在视口内并记忆位置与尺寸。
  - 窄屏/移动端（`≤ 1000px`）下左右停靠模式自动改为顶部全宽抽屉，跳转楼层后自动收起。
- **滚动条、对话气泡与高亮风格继承**：
  - 目录列表不覆写 `scrollbar-width`，完全继承正文/全局滚动条美化。
  - **对话气泡样式镜像**：目录卡片按用户/角色分别镜像 `#chat` 中对应 `.mes`（`.mes_text` → `.mes_block` → `.mes`）的背景色、渐变/纹理图、毛玻璃、阴影、边框色以及字体颜色（优先读取 `.mes_text p`）；某一方尚无已渲染消息时回退 `--SmartThemeUserMesBlurTintColor` / `--SmartThemeBotMesBlurTintColor`。
  - 搜索高亮复用正文 `::selection` 选中配色（未自定义时回退系统 `Highlight` / `HighlightText`）。
- **小说目录解析规则**：
  - 自动跳过 `<think>` / `<thought>` 推理块、`<style>` / `<script>` 与 HTML 注释（未闭合推理块显示「思考中…」）。
  - **扫描全文提取第一个 ATX Markdown 标题**（`#` ～ `######` + 空格，忽略代码块内 `#` 注释行）作为楼层名并标注层级（`H1`～`H6`）。
  - 标题紧跟 `>` 引用块时，详情区域显示引用内容（带左侧强调线）；否则显示正文纯文本预览。
  - 全文无标题时，显示发送者名称与正文预览。
  - 全部动态内容与搜索高亮均使用安全 DOM 节点（`textContent` / `<mark>`）渲染，避免 XSS。
- **强化全文搜索与紧凑筛选栏**：
  - 工具栏从左到右：`搜索框`、`U`（仅用户）、`C`（仅角色）、`#`（仅章节）；`U` 与 `C` 互斥，可与 `#` 组合。
  - 懒加载索引**完整楼层文本**（不再受 2400 字预览截断限制），命中时详情区自动展示关键词上下文片段并高亮。
  - **纯数字查询**：同时返回对应楼层号（置顶并高亮楼层徽章）以及全文中包含该数字的所有楼层。
- **无滚动等待淡入淡出跳转**：
  - 绕过酒馆自带的慢速 `smooth` 滚动：点击后在 `#chat` 区域上方覆盖与当前正文背景同色的轻柔遮罩（`#st-chapter-toc-veil`）淡入，按批次顺序等待 `MORE_MESSAGES_LOADED` 与渲染帧补加载缺失楼层（防止大对话并发加载堆积内存）并瞬时定位 `scrollTop`，随后柔和淡出遮罩并对目标楼层施加极淡的背景提示。
  - 被隐藏（`display: none`）的楼层会收起遮罩并给出提示；完整同步删楼、删/切多 roll（swipe）、切换多开场白、隐藏/取消隐藏与续写/重 roll 等酒馆操作。
  - 实时跟随 `#chat` 滚动高亮当前阅读楼层，底部提供跳到 0 楼 / 定位当前 / 最新楼层按钮。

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

## 使用方式

### 方式一：导入到酒馆助手（推荐最快体验）
1. 打开 SillyTavern 中的「酒馆助手」面板 → **脚本库** → **导入**，目标选择「全局脚本」。
2. 选择本目录下的 `st-chapter-toc.jsr.json`。
3. 导入后手动开启该脚本的启用开关（并确认「全局脚本」总开关已开）。
4. 点击顶栏新增的列表图标即可使用。

### 方式二：作为原生扩展通过 Git 安装
1. 新建一个 Git 仓库，将 `manifest.json`、`index.js`、`style.css` 推送到仓库根目录。
2. 在 SillyTavern 的 **扩展 → 安装扩展** 中填入仓库 URL 安装即可。

### 重新构建 JSON 包
修改 `index.js` 或 `style.css` 后，在本目录执行（检测到 Node 时自动使用 `JSON.stringify` 输出更精简的 JSON，无 Node 时回退纯 PowerShell）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build-jsr.ps1
```
