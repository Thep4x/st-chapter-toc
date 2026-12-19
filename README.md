# 章节目录 (Chapter TOC) — SillyTavern 轻量楼层跳转插件

零外部依赖、纯原生 JS + 作用域 CSS 的 SillyTavern 章节目录与楼层跳转插件，同时提供两种安装形态：

1. **酒馆助手 (JS-Slash-Runner) 单文件 JSON 导入**（无需建 Git 仓库）
2. **SillyTavern 原生第三方扩展**（上传到独立 Git 仓库后通过酒馆「安装扩展」拉取）

## 功能说明

- **顶栏独立入口**：在 `#top-settings-holder` 追加一个列表图标按钮（复用酒馆原生 `.drawer-icon` 样式），不修改酒馆自带抽屉互斥逻辑。
- **三种显示模式**（面板右上角一键切换，配置按设备保存在 `localStorage`）：
  - **替代左侧预设栏**：停靠在 `#left-nav-panel` 位置，仅隐藏原生栏视觉与点击，不改写酒馆的 `openDrawer` / `pinnedOpen` 状态。
  - **替代右侧角色栏（默认）**：停靠在 `#right-nav-panel` 位置，关闭目录或主动点击原角色图标即可恢复原生栏；若原生栏原本就打开，单次点击原图标会直接显出而不会误关。
  - **悬浮可拖拽模式**：按住顶栏拖拽移动、右下角调整大小，自动夹紧在视口内并记忆位置与尺寸。
  - 窄屏/移动端（`≤ 1000px`）下左右停靠模式自动改为顶部全宽抽屉，跳转楼层后自动收起。
- **小说目录解析规则**：
  - 自动跳过楼层开头的 HTML 注释及 `<think>` / `<thought>` 推理块（未闭合时显示「思考中…」）。
  - 头部为 ATX Markdown 标题（`#` ～ `######` + 空格）时，**楼层名直接显示标题文字**并标注层级（`H1`～`H6`）。
  - 标题紧跟 `>` 引用块时，**详情区域显示引用内容**（带左侧强调线）；否则显示正文纯文本预览（剔除代码块 / `<script>` / `<style>` / 标签，避免原样输出 HTML）。
  - 头部无标题时，显示发送者名称与正文预览。
  - 全部动态内容使用 `textContent` 渲染，避免 XSS。
- **楼层跳转与辅助功能**：
  - 支持跳往被 `chat_truncation` 截断尚未渲染的早期楼层（优先调用酒馆自带 `/chat-jump`，不可用时自动回退循环点击 `#show_more_messages`）。
  - 被隐藏（`display: none`）的楼层会给出提示；成功跳转后触发脉冲高亮。
  - 实时跟随 `#chat` 滚动高亮当前阅读楼层；支持关键字搜索、`仅看章节` 筛选及跳到 0 楼 / 当前 / 最新楼层。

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
修改 `index.js` 或 `style.css` 后，在本目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build-jsr.ps1
```
