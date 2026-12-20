// 此脚本工具免费发布于Discord服务器，使用 Ver 4.13.1 JS-Slash-Runner 酒馆助手 导入。请勿商用。
// 作者：CLOVE@njqxe3a 和 GPT/GEMINI
// 酒馆版本：SillyTavern 1.19.1 'release' (72aa6b3e6)
// 版本：1.2.7
// 说明：楼层章节目录式预览工具，内含搜索跳转等功能。支持顶栏、边缘书签、输入快捷栏三种入口。页面跟随主题与气泡样式。

(() => {
    'use strict';

    const STORAGE_KEY = 'st_chapter_toc_prefs_v1';
    const DRAWER_ID = 'st-chapter-toc-drawer';
    const ICON_ID = 'st-chapter-toc-icon';
    const BOOKMARK_ID = 'st-chapter-toc-bookmark';
    const QR_BAR_ID = 'st-chapter-toc-qr-bar';
    const QR_GROUP_ID = 'st-chapter-toc-qr-group';
    const QR_BTN_ID = 'st-chapter-toc-qr-btn';
    const PANEL_ID = 'st-chapter-toc-panel';
    const VEIL_ID = 'st-chapter-toc-veil';
    const STYLE_ID = 'st-chapter-toc-style';
    const CSS_HANDOFF_KEY = '__stChapterTocCss';
    const CLEANUP_KEY = '__stChapterTocCleanup';
    const VALID_MODES = ['left', 'right', 'float'];
    const VALID_DOCK_SIDES = ['left', 'right'];
    const VALID_ENTRY_POS = ['topbar', 'bookmark', 'quickbar'];
    const VALID_BOOKMARK_EDGES = ['top', 'bottom', 'left', 'right'];
    const VALID_ROLE_FILTERS = ['all', 'user', 'char'];
    const DEFAULT_PREFS = {
        mode: 'right',
        lastDockSide: 'right',
        entryPos: 'topbar',
        bookmarkEdge: 'right',
        bookmarkOffset: 0.42,
        roleFilter: 'all',
        onlyHeadings: false,
        showTail: false,
        x: null,
        y: null,
        width: 340,
        height: 520,
    };

    const hostWin = resolveHostWindow();
    const hostDoc = hostWin.document;
    const narrowScreen = hostWin.matchMedia('(max-width: 1000px)');
    // 按主要输入设备选择分页参数，旋转或分屏时不改变页码含义。
    const touch = hostWin.matchMedia('(pointer: coarse)').matches;
    const PAGE_THRESHOLD = touch ? 1000 : 2100;
    const PAGE_SIZE = touch ? 350 : 700;
    const isEmbeddedIframe = hostWin !== window;

    // 读取构建包装器传递的 CSS（读取后立刻清除，待清理完旧实例后再注入，避免旧 teardown 删掉新样式）
    const injectedCss = typeof window[CSS_HANDOFF_KEY] === 'string' ? window[CSS_HANDOFF_KEY] : null;
    if (injectedCss !== null) {
        try {
            delete window[CSS_HANDOFF_KEY];
        } catch (_) {
            window[CSS_HANDOFF_KEY] = undefined;
        }
    }

    // 热重载或重复挂载前清理旧实例，避免残留监听和 DOM
    if (typeof hostWin[CLEANUP_KEY] === 'function') {
        try {
            hostWin[CLEANUP_KEY]();
        } catch (err) {
            console.warn('[ChapterTOC] 清理旧实例失败:', err);
        }
    }

    let ownedStyleEl = null;
    if (injectedCss !== null) {
        hostDoc.getElementById(STYLE_ID)?.remove();
        ownedStyleEl = hostDoc.createElement('style');
        ownedStyleEl.id = STYLE_ID;
        ownedStyleEl.textContent = injectedCss;
        (hostDoc.head || hostDoc.documentElement).appendChild(ownedStyleEl);
    }

    const FLOAT_STYLE_KEYS = ['width', 'height', 'left', 'top', 'right', 'bottom'];
    const BG_PROPS = [
        ['backgroundSize', 'bg-size'],
        ['backgroundPosition', 'bg-position'],
        ['backgroundRepeat', 'bg-repeat'],
        ['backgroundOrigin', 'bg-origin'],
        ['backgroundClip', 'bg-clip'],
    ];
    const BUBBLE_VAR_NAMES = [
        'bg-color', 'bg-image', 'bg-size', 'bg-position', 'bg-repeat',
        'bg-origin', 'bg-clip', 'backdrop', 'shadow', 'border', 'fg',
    ];

    let disposed = false;
    let isOpen = false;
    let activeMesId = null;
    let refreshTimer = null;
    let searchTimer = null;
    let resizeSaveTimer = null;
    let flashTimer = null;
    let flashTarget = null;
    let scrollRaf = null;
    let mountObserver = null;
    let mountRetryTimer = null;
    let panelResizeObserver = null;
    let iconClassObserver = null;
    // 桌面原生栏临时占用目录位置时，目录仍保持打开，等原生栏关闭再显示。
    let coveringDrawerObserver = null;
    let quickBarObserver = null;
    let quickBarSyncTimer = null;
    let isDragging = false;
    let isBookmarkDragging = false;
    let chatScrollEl = null;
    let searchQuery = '';
    let jumpSeq = 0;
    let activeJumpAbort = null;
    let suppressScrollSyncUntil = 0;
    let cachedChapters = 0;
    let boundEvents = [];
    let domListeners = [];
    let currentEntries = [];
    let lastMatches = [];
    let browsePage = 0;
    let filteredPage = 0;
    let browsePageInitialized = false;
    let renderedRangeStart = 0;
    let renderedRangeEnd = 0;
    let resizeRaf = null;
    let windowResizePending = false;
    let lastWindowWidth = hostWin.innerWidth;
    let safeBounds = { left: 0, top: 0, width: hostWin.innerWidth, height: hostWin.innerHeight };
    let barGap = 0;
    let bookmarkWidth = 0;
    let bookmarkHeight = 0;
    // 主题样式采样状态：面板背景 / 选中配色仅在打开、切换聊天、缩放、手动刷新时重采；气泡在采到对应角色楼层前持续重试
    let themeDirty = true;
    const themeSynced = { user: false, bot: false, selection: false };
    // 缓存仅保留当前页，搜索词和预览设置相同时复用未变化楼层。
    let itemNodeCache = new Map();
    let highlightedItem = null;
    let itemNodeCacheTail = false;
    let itemNodeCacheQuery = '';

    const prefs = loadPrefs();
    let drawerEl = null;
    let iconEl = null;
    let bookmarkEl = null;
    let qrBarEl = null;
    let qrGroupEl = null;
    let qrBtnEl = null;
    let panelEl = null;
    let veilEl = null;
    let listEl = null;
    let pagerEl = null;
    let pagePrevBtn = null;
    let pageSelectEl = null;
    let pageNextBtn = null;
    let searchInputEl = null;
    let userFilterBtn = null;
    let charFilterBtn = null;
    let headingFilterBtn = null;
    let tailToggleBtn = null;
    let statusEl = null;
    let dockModeBtn = null;
    let floatModeBtn = null;
    let entryPosButtons = {};

    function resolveHostWindow() {
        try {
            if (window.parent && window.parent !== window && window.parent.document) {
                return window.parent;
            }
        } catch (_) {
            // 跨域隔离时回退自身窗口
        }
        return window;
    }

    function getContext() {
        try {
            return hostWin.SillyTavern?.getContext?.() || null;
        } catch (_) {
            return null;
        }
    }

    function loadPrefs() {
        const merged = { ...DEFAULT_PREFS };
        try {
            const raw = hostWin.localStorage.getItem(STORAGE_KEY);
            if (!raw) return merged;
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                if (VALID_MODES.includes(parsed.mode)) merged.mode = parsed.mode;
                if (VALID_DOCK_SIDES.includes(parsed.lastDockSide)) {
                    merged.lastDockSide = parsed.lastDockSide;
                } else if (merged.mode !== 'float') {
                    merged.lastDockSide = merged.mode;
                }
                if (VALID_ENTRY_POS.includes(parsed.entryPos)) merged.entryPos = parsed.entryPos;
                if (VALID_BOOKMARK_EDGES.includes(parsed.bookmarkEdge)) merged.bookmarkEdge = parsed.bookmarkEdge;
                if (Number.isFinite(parsed.bookmarkOffset)) {
                    merged.bookmarkOffset = clamp(parsed.bookmarkOffset, 0.04, 0.96);
                }
                if (VALID_ROLE_FILTERS.includes(parsed.roleFilter)) merged.roleFilter = parsed.roleFilter;
                if (typeof parsed.onlyHeadings === 'boolean') merged.onlyHeadings = parsed.onlyHeadings;
                if (typeof parsed.showTail === 'boolean') merged.showTail = parsed.showTail;
                if (Number.isFinite(parsed.x)) merged.x = parsed.x;
                if (Number.isFinite(parsed.y)) merged.y = parsed.y;
                if (Number.isFinite(parsed.width) && parsed.width >= 240) merged.width = Math.round(parsed.width);
                if (Number.isFinite(parsed.height) && parsed.height >= 220) merged.height = Math.round(parsed.height);
            }
        } catch (_) {
            // localStorage 不可用时使用默认配置
        }
        return merged;
    }

    function savePrefs() {
        clearTimeout(resizeSaveTimer);
        resizeSaveTimer = null;
        try {
            hostWin.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
        } catch (_) {
            // 忽略存储配额或隐私模式错误
        }
    }

    function addDomListener(target, event, handler, options) {
        if (!target || typeof target.addEventListener !== 'function') return;
        target.addEventListener(event, handler, options);
        domListeners.push({ target, event, handler, options });
    }

    function clamp(val, min, max) {
        return Math.max(min, Math.min(max, val));
    }

    function notifyInfo(message) {
        if (hostWin.toastr?.info) {
            hostWin.toastr.info(message);
        } else if (statusEl) {
            statusEl.textContent = message;
        }
    }

    // ─── 主题样式同步（顶栏图标尺寸 + 正文选中高亮配色） ─────────────────────

    function readBoxShorthand(cs, prop) {
        if (!cs) return '';
        if (cs[prop]) return cs[prop];
        const t = cs[`${prop}Top`];
        const r = cs[`${prop}Right`];
        const b = cs[`${prop}Bottom`];
        const l = cs[`${prop}Left`];
        if (t !== undefined && r !== undefined && b !== undefined && l !== undefined) {
            return `${t} ${r} ${b} ${l}`;
        }
        return '';
    }

    function syncTopIconMetrics() {
        if (!iconEl) return;
        const holder = getTopBarHolder();
        if (!holder) return;

        const refIcon =
            hostDoc.getElementById('rightNavDrawerIcon') ||
            hostDoc.getElementById('leftNavDrawerIcon') ||
            Array.from(holder.querySelectorAll('.drawer-icon')).find((el) => el.id !== ICON_ID);
        if (!refIcon) return;

        try {
            // 同步外层容器（.drawer-header）排布，确保与原生图标处于完全一致的布局流与基线
            const toggleWrap = iconEl.parentElement;
            const refToggle = refIcon.parentElement;
            if (toggleWrap && refToggle) {
                const tcs = readComputed(refToggle);
                if (tcs) {
                    if (tcs.display) toggleWrap.style.display = tcs.display;
                    if (tcs.alignItems) toggleWrap.style.alignItems = tcs.alignItems;
                    if (tcs.justifyContent) toggleWrap.style.justifyContent = tcs.justifyContent;
                    const tPad = readBoxShorthand(tcs, 'padding');
                    const tMargin = readBoxShorthand(tcs, 'margin');
                    if (tPad) toggleWrap.style.padding = tPad;
                    if (tMargin) toggleWrap.style.margin = tMargin;
                }
            }

            const cs = hostWin.getComputedStyle(refIcon);
            if (cs.display) iconEl.style.display = cs.display;
            if (cs.fontSize && parseFloat(cs.fontSize) > 0) iconEl.style.fontSize = cs.fontSize;
            if (cs.lineHeight) iconEl.style.lineHeight = cs.lineHeight;
            if (cs.verticalAlign) iconEl.style.verticalAlign = cs.verticalAlign;
            if (cs.alignItems) iconEl.style.alignItems = cs.alignItems;
            if (cs.justifyContent) iconEl.style.justifyContent = cs.justifyContent;
            const pad = readBoxShorthand(cs, 'padding');
            const margin = readBoxShorthand(cs, 'margin');
            if (pad) iconEl.style.padding = pad;
            if (margin) iconEl.style.margin = margin;

            const rect = refIcon.getBoundingClientRect?.();
            if (rect && rect.width > 0 && rect.height > 0) {
                if (cs.display && (cs.display.includes('flex') || cs.display.includes('grid'))) {
                    iconEl.style.width = `${Math.round(rect.width * 10) / 10}px`;
                    iconEl.style.height = `${Math.round(rect.height * 10) / 10}px`;
                } else {
                    iconEl.style.width = '';
                    iconEl.style.height = '';
                }
                // 再按相邻图标的实际垂直中心做亚像素微调，兜底自定义主题的定位偏移
                iconEl.style.transform = '';
                const myRect = iconEl.getBoundingClientRect?.();
                if (myRect && myRect.height > 0) {
                    const dy = (rect.top + rect.height / 2) - (myRect.top + myRect.height / 2);
                    if (Math.abs(dy) >= 0.5 && Math.abs(dy) <= 16) {
                        iconEl.style.transform = `translateY(${Math.round(dy * 2) / 2}px)`;
                    }
                }
            }
        } catch (_) {
            // 忽略样式探测异常，保持 CSS 默认值
        }
    }

    function isVisibleColor(color) {
        return Boolean(color && color !== 'transparent' && !/(?:^rgba\([^)]*,\s*0|\/\s*0%?)\)$/i.test(color));
    }

    function readComputed(el) {
        if (!el) return null;
        try {
            return hostWin.getComputedStyle(el) || null;
        } catch (_) {
            return null;
        }
    }

    function hasBgImage(cs) {
        return Boolean(cs?.backgroundImage && cs.backgroundImage !== 'none');
    }

    function pickSurfaceBg(styles) {
        for (const cs of styles) {
            if (cs && (isVisibleColor(cs.backgroundColor) || hasBgImage(cs))) return cs;
        }
        return null;
    }

    function setPanelVar(name, value) {
        const prop = `--st-ctoc-${name}`;
        if (panelEl.style.getPropertyValue(prop) !== value) panelEl.style.setProperty(prop, value);
    }

    function syncPanelSurfaceStyles() {
        if (!panelEl) return;

        // 优先镜像当前模式对应的原生栏（左侧预设栏 #left-nav-panel / 右侧角色栏 #right-nav-panel）
        const leftPanel = hostDoc.getElementById('left-nav-panel');
        const rightPanel = hostDoc.getElementById('right-nav-panel');
        const openDrawer = hostDoc.querySelector('.drawer-content.openDrawer');
        const chatEl = hostDoc.getElementById('chat');
        const useLeft = narrowScreen.matches && prefs.mode !== 'float'
            ? leftPanel?.classList.contains('openDrawer')
            : prefs.mode === 'left';
        const preferred = useLeft
            ? [leftPanel, rightPanel, openDrawer, chatEl, hostDoc.body]
            : [rightPanel, leftPanel, openDrawer, chatEl, hostDoc.body];

        const matched = pickSurfaceBg(preferred.map(readComputed));
        const image = hasBgImage(matched);
        const color = isVisibleColor(matched?.color) ? matched.color : '';
        setPanelVar('fg', color);
        for (const target of [panelEl, bookmarkEl]) {
            if (!target) continue;
            const style = target.style;
            style.backgroundColor = matched?.backgroundColor || '';
            style.backgroundImage = image ? matched.backgroundImage : '';
            for (const [key] of BG_PROPS) style[key] = image ? matched[key] : '';
            const backdrop = matched?.backdropFilter || matched?.webkitBackdropFilter || '';
            style.backdropFilter = backdrop;
            style.webkitBackdropFilter = backdrop;
            style.color = color;
        }
    }

    function pickBorderColor(cs) {
        if (!cs) return '';
        const sides = [
            [cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor],
            [cs.borderLeftWidth, cs.borderLeftStyle, cs.borderLeftColor],
            [cs.borderRightWidth, cs.borderRightStyle, cs.borderRightColor],
            [cs.borderBottomWidth, cs.borderBottomStyle, cs.borderBottomColor],
        ];
        for (const [w, style, color] of sides) {
            if (parseFloat(w) > 0 && style && style !== 'none' && isVisibleColor(color)) {
                return color;
            }
        }
        return '';
    }

    // 返回 true 表示已采到该角色的真实楼层样式；未找到楼层时回退默认变量并返回 false 以便下次重试
    function syncOneBubbleRole(isUser, prefix) {
        if (!panelEl) return false;

        const mesEl = hostDoc.querySelector(`#chat .mes[is_user="${isUser}"]:not(.smallSysMes)`);
        if (!mesEl) {
            for (const name of BUBBLE_VAR_NAMES) setPanelVar(`${prefix}-${name}`, '');
            return false;
        }

        const mesBlock = mesEl.querySelector?.('.mes_block') || null;
        const mesText = mesEl.querySelector?.('.mes_text') || null;
        // 优先取 .mes_text 直接子级 <p>，避免误采正则前端卡片内部嵌套装饰元素的文字颜色
        const mesPara = mesText?.querySelector(':scope > p') || mesText?.querySelector('p');

        // 每个节点仅调用一次 getComputedStyle，避免重复计算
        const layerStyles = [mesText, mesBlock, mesEl].filter(Boolean).map(readComputed).filter(Boolean);
        const bgCs = pickSurfaceBg(layerStyles);

        const vars = {};
        if (bgCs) {
            vars['bg-color'] = bgCs.backgroundColor;
            if (hasBgImage(bgCs)) {
                vars['bg-image'] = bgCs.backgroundImage;
                for (const [styleKey, varKey] of BG_PROPS) vars[varKey] = bgCs[styleKey];
            }
        }

        for (const cs of layerStyles) {
            const backdrop = cs.backdropFilter || cs.webkitBackdropFilter;
            if (backdrop && backdrop !== 'none') vars.backdrop ||= backdrop;
            if (cs.boxShadow && cs.boxShadow !== 'none') vars.shadow ||= cs.boxShadow;
            vars.border ||= pickBorderColor(cs);
        }

        // 字体颜色优先取正文段落 p，再复用已缓存的 .mes_text / .mes_block / .mes 样式
        const fgStyles = mesPara ? [readComputed(mesPara), ...layerStyles] : layerStyles;
        vars.fg = fgStyles.find(cs => isVisibleColor(cs?.color))?.color;
        // 避免先清空再写回继承变量，导致整个目录重复计算样式。
        for (const name of BUBBLE_VAR_NAMES) setPanelVar(`${prefix}-${name}`, vars[name] || '');
        return true;
    }

    function syncBubbleStyles() {
        if (!themeSynced.user) themeSynced.user = syncOneBubbleRole(true, 'user');
        if (!themeSynced.bot) themeSynced.bot = syncOneBubbleRole(false, 'bot');
    }

    // 返回 true 表示已从正文 .mes_text 采样；仅采到 #chat / body 兜底时返回 false 以便楼层渲染后重试
    function syncSelectionHighlightColors() {
        if (!panelEl) return false;
        const mesText = hostDoc.querySelector('#chat .mes_text');
        const probe = mesText || hostDoc.getElementById('chat') || hostDoc.body;
        if (!probe) return false;

        try {
            const sel = hostWin.getComputedStyle(probe, '::selection');
            const hasBg = isVisibleColor(sel?.backgroundColor);
            setPanelVar('mark-bg', hasBg ? sel.backgroundColor : '');
            setPanelVar('mark-fg', hasBg && isVisibleColor(sel?.color) ? sel.color : '');
        } catch (_) {
            // 不支持伪元素样式探测时自动回退 CSS Highlight/HighlightText
        }
        return Boolean(mesText);
    }

    function syncThemeStyles({ force = false } = {}) {
        if (force || themeDirty) {
            themeDirty = false;
            themeSynced.user = false;
            themeSynced.bot = false;
            themeSynced.selection = false;
            syncPanelSurfaceStyles();
        }
        if (!themeSynced.selection) themeSynced.selection = syncSelectionHighlightColors();
        syncBubbleStyles();
    }

    // ─── Markdown 小说目录解析与全文检索索引 ─────────────────────────────────

    // 拆开注释起始符，避免内联到酒馆助手时触发 HTML 脚本状态切换。
    const BLOCK_TOKEN_RE = /<!(?:--)|-->|<(\/?)(style|script|think|thinking|thought|reasoning)\b[^<>]*>|^([ \t]{0,3}(?:`{3,}|~{3,})[^\r\n]*)/gim;
    const HTML_TAG_RE = /<\/?[a-zA-Z][a-zA-Z0-9:_-]*(?:\s[^\n<>]*)?\/?>/g;
    const ATX_HEADING_RE = /^[ \t]*(#{1,6})[ \t]+(.+)$/;
    const BLOCKQUOTE_RE = /^[ \t]*>[ \t]?(.*)$/;
    const FENCE_MARKER_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;
    const FENCE_BLOCK_RE = /```[\s\S]*?(?:```|$)/g;
    const HR_LINE_RE = /^[-*_]{3,}$/;
    const INLINE_MD_HINT_RE = /[!*_`~\[]/;
    const ENTITY_RE = /&(nbsp|lt|gt|quot|#39|apos|amp);/gi;
    const ENTITY_MAP = { nbsp: ' ', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", amp: '&' };

    function stripNonVisibleBlocks(raw) {
        const s = String(raw ?? '').replace(/^\uFEFF/, '');
        if (!s.includes('<')) return { text: s, pendingThink: false };
        const parts = [];
        const stack = [];
        const fence = { char: '', len: 0 };
        let cursor = 0;
        let openAt = -1;
        let openedInFence = false;
        for (const match of s.matchAll(BLOCK_TOKEN_RE)) {
            // 示例标签只在同一代码块内配对，不能关闭外层推理块或吞掉围栏后的正文。
            if (match[3]) {
                updateFenceState(match[0], fence);
                if (!fence.char && openedInFence) stack.length = 0;
                continue;
            }
            if (fence.char && stack.length && !openedInFence) continue;

            // 同名推理块可以嵌套。注释、样式和脚本内部只识别自身的结束符。
            const name = match[2]?.toLowerCase() || 'comment';
            const top = stack[stack.length - 1];
            if (match[1] || match[0] === '-->') {
                if (name !== top) continue;
                stack.pop();
                if (!stack.length) {
                    parts.push(s.slice(cursor, openAt));
                    cursor = match.index + match[0].length;
                }
            } else {
                if (top === 'comment' || top === 'style' || top === 'script') continue;
                if (!stack.length) {
                    openAt = match.index;
                    openedInFence = Boolean(fence.char);
                }
                stack.push(name);
            }
        }
        const unclosed = stack.length > 0 && !openedInFence;
        parts.push(s.slice(cursor, unclosed ? openAt : s.length));
        const text = parts.join('');
        const pendingThink = unclosed && !text.trim() && !['comment', 'style', 'script'].includes(stack[0]);
        return { text: pendingThink ? '' : text, pendingThink };
    }

    function decodeBasicEntities(text) {
        if (!text || !text.includes('&')) return String(text ?? '');
        return text.replace(ENTITY_RE, (_, key) => ENTITY_MAP[key.toLowerCase()]);
    }

    function stripInlineMarkdown(text) {
        let s = String(text ?? '');
        if (!INLINE_MD_HINT_RE.test(s)) return s;
        s = s.replace(/!?\[([^\[\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '$1');
        s = s.replace(/`([^`\n]+)`/g, '$1');
        s = s.replace(/\*\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*\*/g, '$1');
        s = s.replace(/\*\*([^\s*](?:(?:[^*\n]|\*(?!\*))*[^\s*])?)\*\*/g, '$1');
        s = s.replace(/\*([^\s*](?:[^*\n]*?[^\s*])?)\*/g, '$1');
        s = s.replace(/~~([^~\n]+)~~/g, '$1');
        s = s.replace(/(^|[\s(（【\[])(_{1,2})([^_\n]+)\2(?=[\s)）】\],.;:!?。，；：！？]|$)/g, '$1$3');
        return s;
    }

    function safeSlice(str, start, end) {
        let s = Math.max(0, start);
        let e = Math.min(str.length, end);
        if (s > 0 && s < str.length) {
            const code = str.charCodeAt(s);
            if (code >= 0xDC00 && code <= 0xDFFF) s++;
        }
        if (e > s && e < str.length) {
            const code = str.charCodeAt(e - 1);
            if (code >= 0xD800 && code <= 0xDBFF) e--;
        }
        return str.slice(s, e);
    }

    function truncateText(text, maxLen) {
        const s = String(text ?? '').trim();
        if (s.length <= maxLen) return s;
        return safeSlice(s, 0, maxLen).trimEnd() + '…';
    }

    function toPlainLines(raw) {
        let s = String(raw ?? '');
        if (s.includes('<')) {
            s = s.replace(/<br\s*\/?>/gi, '\n');
            s = s.replace(/<\/(?:p|div|li|h[1-6]|blockquote)>/gi, '\n');
            s = s.replace(HTML_TAG_RE, '');
        }
        s = decodeBasicEntities(s);

        return s
            .split(/\r?\n/)
            .map((line) =>
                stripInlineMarkdown(line)
                    .replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/, '')
                    .replace(/[ \t]+/g, ' ')
                    .trim(),
            )
            .filter(Boolean);
    }

    function extractPlainPreview(raw, maxLen) {
        const sample = String(raw ?? '').slice(0, 2400).replace(FENCE_BLOCK_RE, ' [代码块] ');
        return truncateText(toPlainLines(sample).join('\n'), maxLen);
    }

    function getFullPlainText(entry) {
        if (entry.fullPlainText !== null) return entry.fullPlainText;
        const { text: visible } = stripNonVisibleBlocks(entry.rawMes);
        // 保留全文全部可见段落与代码块内文字，排除 style / script / think 与 HTML 标签属性
        const plain = toPlainLines(visible).join('\n');
        entry.fullPlainText = plain;
        entry.fullPlainLower = plain.toLowerCase();
        return plain;
    }

    function updateFenceState(line, state) {
        const fm = FENCE_MARKER_RE.exec(line);
        if (!fm) return false;
        const marker = fm[1];
        if (!state.char) {
            state.char = marker[0];
            state.len = marker.length;
        } else if (marker[0] === state.char && marker.length >= state.len) {
            state.char = '';
            state.len = 0;
        }
        return true;
    }

    function extractTailFromLines(lines) {
        let lastPara = '';
        let count = 0;
        // 从末尾按 24 行倒序解析，避免超长楼层为了末段把整章全部跑一遍 toPlainLines
        for (let end = lines.length; end > 0 && count < 2; end -= 24) {
            const start = Math.max(0, end - 24);
            const chunk = toPlainLines(lines.slice(start, end).join('\n'));
            for (let i = chunk.length - 1; i >= 0 && count < 2; i--) {
                if (!lastPara) lastPara = chunk[i];
                count++;
            }
        }
        return { lastPara, hasMultiple: count >= 2 };
    }

    function getTailPreview(entry) {
        if (entry.tail !== null) return entry.tail;
        const { text: stripped } = stripNonVisibleBlocks(entry.rawMes);
        if (!stripped) {
            entry.tail = '';
            return '';
        }
        const lines = stripped.split(/\r?\n/);
        // 复用首次解析记录的标题与引用行号，不再扫描一次标题或复制整份正文。
        const outsideFence = [];
        const fence = { char: '', len: 0 };
        const skip = i => i === entry.headingLine || (i >= entry.quoteStartLine && i < entry.quoteEndLine);
        for (let i = 0; i < lines.length; i++) {
            if (skip(i)) continue;
            const line = lines[i];
            if (updateFenceState(line, fence)) continue;
            if (!fence.char && !HR_LINE_RE.test(line.trim())) {
                outsideFence.push(line);
            }
        }
        let { lastPara, hasMultiple } = extractTailFromLines(outsideFence);
        if (!lastPara) {
            // 正文全部位于代码块内时，回退到去掉围栏标记的文字。
            const fallbackLines = lines.filter(
                (line, i) => !skip(i) && !FENCE_MARKER_RE.test(line) && !HR_LINE_RE.test(line.trim()),
            );
            ({ lastPara, hasMultiple } = extractTailFromLines(fallbackLines));
        }
        // 仅含 1 个自然段时开头预览已展示该段，不重复输出
        entry.tail = hasMultiple || entry.quoteStartLine >= 0 ? truncateText(lastPara, 140) : '';
        return entry.tail;
    }

    function findFirstHeadingLine(lines) {
        const fence = { char: '', len: 0 };
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (updateFenceState(line, fence) || fence.char) continue;
            const hm = ATX_HEADING_RE.exec(line.trimEnd());
            if (hm) {
                const rawTitle = hm[2].replace(/(?:^|[ \t]+)#+$/, '').trim();
                if (rawTitle) {
                    return { lineIndex: i, level: hm[1].length, rawTitle };
                }
            }
        }
        return null;
    }

    function hasMessageMedia(msg) {
        return Boolean(msg?.extra?.image || (Array.isArray(msg?.extra?.media) && msg.extra.media.length > 0));
    }

    function parseFloorEntry(message, index, prev) {
        const msg = message || {};
        const isUser = Boolean(msg.is_user);
        const isSystem = Boolean(msg.is_system);
        const sender = String(msg.name || (isUser ? '我' : '角色'));
        const rawMes = String(msg.mes ?? '');
        const hasMedia = hasMessageMedia(msg);
        if (prev && prev.index === index && prev.rawMes === rawMes && prev.sender === sender &&
            prev.isUser === isUser && prev.isSystem === isSystem && prev.hasMedia === hasMedia) {
            return prev;
        }
        const { text: stripped, pendingThink } = stripNonVisibleBlocks(rawMes);

        let headingLine = -1;
        let headingLevel = 0;
        let title = sender;
        let detail = '';
        let quoteStartLine = -1;
        let quoteEndLine = -1;

        if (pendingThink && !stripped) {
            detail = '（思考中…）';
        } else if (stripped) {
            const lines = stripped.split(/\r?\n/);
            // 扫描全文，提取文章内第一个 Markdown 标题（忽略代码块内注释行）
            const heading = findFirstHeadingLine(lines);
            if (heading) {
                headingLine = heading.lineIndex;
                headingLevel = heading.level;
                const cleanHeading = stripInlineMarkdown(
                    decodeBasicEntities(heading.rawTitle.replace(HTML_TAG_RE, '')),
                ).trim();
                title = cleanHeading || heading.rawTitle;

                let idx = heading.lineIndex + 1;
                while (idx < lines.length && lines[idx].trim() === '') idx++;

                if (idx < lines.length && BLOCKQUOTE_RE.test(lines[idx])) {
                    const qStart = idx;
                    const quoteLines = [];
                    while (idx < lines.length) {
                        const qm = BLOCKQUOTE_RE.exec(lines[idx]);
                        if (!qm) break;
                        const content = qm[1].replace(/^(?:[ \t]*>)+[ \t]?/, '');
                        quoteLines.push(
                            stripInlineMarkdown(decodeBasicEntities(content.replace(HTML_TAG_RE, ''))).trim(),
                        );
                        idx++;
                    }
                    detail = truncateText(quoteLines.join('\n'), 260);
                    if (detail) {
                        quoteStartLine = qStart;
                        quoteEndLine = idx;
                    }
                }

                if (!detail) {
                    const afterHeading = lines.slice(idx).join('\n');
                    detail = extractPlainPreview(afterHeading, 180);
                    if (!detail) {
                        const withoutHeading = lines
                            .slice(0, heading.lineIndex)
                            .concat(lines.slice(heading.lineIndex + 1))
                            .join('\n');
                        detail = extractPlainPreview(withoutHeading, 180);
                    }
                }
            } else {
                detail = extractPlainPreview(stripped, 180);
            }
        }

        if (!detail) {
            detail = hasMedia ? '[图片/媒体]' : '（无文字内容）';
        }

        return {
            index,
            isUser,
            isSystem,
            hasMedia,
            sender,
            senderLower: sender.toLowerCase(),
            rawMes,
            fullPlainText: null,
            fullPlainLower: null,
            tail: null,
            headingLine,
            headingLevel,
            title,
            titleLower: title.toLowerCase(),
            detail,
            quoteStartLine,
            quoteEndLine,
        };
    }

    function buildSearchSnippets(entry, queryLower, maxMatches = 3) {
        const text = getFullPlainText(entry);
        const lower = entry.fullPlainLower;
        const qLen = queryLower.length;

        const hits = [];
        let cursor = 0;
        const multiGap = Math.max(qLen, 24);
        while (cursor < lower.length && hits.length < maxMatches) {
            const pos = lower.indexOf(queryLower, cursor);
            if (pos === -1) break;
            hits.push(pos);
            cursor = pos + multiGap;
        }
        if (hits.length === 0) return [];

        // 单处命中时保持宽上下文（可自动折行至多 3 行）
        if (hits.length === 1) {
            const pos = hits[0];
            const start = Math.max(0, pos - 40);
            const end = Math.min(text.length, pos + qLen + 96);
            let snippet = safeSlice(text, start, end).replace(/\s+/g, ' ').trim();
            if (start > 0) snippet = '…' + snippet;
            if (end < text.length) snippet = snippet + '…';
            return [snippet];
        }

        // 多处命中（至多 3 处）：每处占 1 行展示前后文，中间略过的内容以省略号表示
        const starts = [];
        for (let i = 0; i < hits.length; i++) {
            const prevLimit = i > 0 ? hits[i - 1] + qLen : 0;
            starts.push(Math.max(prevLimit, hits[i] - 12));
        }
        const ends = [];
        for (let i = 0; i < hits.length; i++) {
            const nextLimit = i + 1 < hits.length ? starts[i + 1] : text.length;
            ends.push(Math.min(nextLimit, hits[i] + qLen + 36));
        }

        const snippets = [];
        for (let i = 0; i < hits.length; i++) {
            let snippet = safeSlice(text, starts[i], ends[i]).replace(/\s+/g, ' ').trim();
            if (starts[i] > 0 && (i === 0 || starts[i] > ends[i - 1])) {
                snippet = '…' + snippet;
            }
            if (ends[i] < text.length && (i === hits.length - 1 || ends[i] < starts[i + 1])) {
                snippet = snippet + '…';
            }
            if (snippet) snippets.push(snippet);
        }
        return snippets;
    }

    function appendHighlightedText(container, text, queryLower) {
        const source = String(text ?? '');
        if (!queryLower) {
            container.textContent = source;
            return;
        }
        const lower = source.toLowerCase();
        const qLen = queryLower.length;
        let cursor = 0;
        let marks = 0;

        while (cursor < source.length && marks < 20) {
            const hit = lower.indexOf(queryLower, cursor);
            if (hit === -1) break;
            if (hit > cursor) {
                container.appendChild(hostDoc.createTextNode(source.slice(cursor, hit)));
            }
            const mark = hostDoc.createElement('mark');
            mark.className = 'st-ctoc-mark';
            mark.textContent = source.slice(hit, hit + qLen);
            container.appendChild(mark);
            cursor = hit + qLen;
            marks++;
        }
        if (cursor < source.length) {
            container.appendChild(hostDoc.createTextNode(source.slice(cursor)));
        }
    }

    // ─── UI 构建 ──────────────────────────────────────────────────────────────

    function el(tag, className, text) {
        const node = hostDoc.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function offEvent(eventSource, name, handler) {
        try {
            if (typeof eventSource.removeListener === 'function') {
                eventSource.removeListener(name, handler);
            } else if (typeof eventSource.off === 'function') {
                eventSource.off(name, handler);
            }
        } catch (_) {
            // 忽略卸载时事件库差异
        }
    }

    function makeButton({ className, iconClass, label, title, onClick }) {
        const btn = el('button', className, iconClass ? undefined : label);
        btn.type = 'button';
        btn.title = title;
        btn.setAttribute('aria-label', title);
        if (iconClass) btn.appendChild(el('i', iconClass));
        addDomListener(btn, 'click', (e) => {
            e.stopPropagation();
            onClick(e);
        });
        return btn;
    }

    const makeIconButton = (iconClass, title, onClick) =>
        makeButton({ className: 'st-ctoc-btn', iconClass, title, onClick });

    const makeFilterButton = (label, title, onClick) =>
        makeButton({ className: 'st-ctoc-filter-btn', label, title, onClick });

    function toggleOpen(e) {
        e?.stopPropagation();
        if (coveringDrawerObserver) restoreDockedPanel();
        else setOpen(!isOpen);
        if (isOpen && e?.detail === 0) searchInputEl.focus({ preventScroll: true });
    }

    function setPressed(btn, active) {
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
    }

    function syncFilterButtonsUI() {
        setPressed(userFilterBtn, prefs.roleFilter === 'user');
        setPressed(charFilterBtn, prefs.roleFilter === 'char');
        setPressed(headingFilterBtn, prefs.onlyHeadings);
    }

    function syncTailButtonUI() {
        setPressed(tailToggleBtn, prefs.showTail);
    }

    function syncEntryPosButtonsUI() {
        for (const [pos, btn] of Object.entries(entryPosButtons)) {
            setPressed(btn, pos === prefs.entryPos);
        }
    }

    function syncEntryOpenVisuals() {
        const visible = isOpen && !coveringDrawerObserver;
        for (const btn of [iconEl, bookmarkEl, qrBtnEl]) {
            btn.setAttribute('aria-controls', PANEL_ID);
            btn.setAttribute('aria-expanded', String(visible));
        }
        iconEl?.classList.toggle('openIcon', visible);
        iconEl?.classList.toggle('closedIcon', !visible);
        bookmarkEl?.classList.toggle('is-open', visible);
        qrBtnEl?.classList.toggle('is-open', visible);
    }

    function getTopBarHolder() {
        return hostDoc.getElementById('top-settings-holder') || hostDoc.getElementById('top-bar');
    }

    function hasOtherVisibleQrContent(qrBar) {
        if (!qrBar || !qrBar.isConnected) return false;
        const cs = readComputed(qrBar);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
        for (const child of qrBar.children) {
            if (child === qrGroupEl) continue;
            const childCs = readComputed(child);
            if (childCs && (childCs.display === 'none' || childCs.visibility === 'hidden')) continue;
            if (child.childElementCount > 0 || (child.textContent && child.textContent.trim().length > 0)) {
                return true;
            }
        }
        return false;
    }

    function syncQuickBarMount() {
        if (disposed || prefs.entryPos !== 'quickbar' || !qrGroupEl || !qrBarEl) return false;

        const qrBar = hostDoc.getElementById('qr--bar');
        if (hasOtherVisibleQrContent(qrBar)) {
            if (qrBarEl.parentElement) qrBarEl.remove();
            if (qrGroupEl.parentElement !== qrBar) {
                qrBar.appendChild(qrGroupEl);
            }
            return true;
        }

        // 若无原生快捷回复栏（或为空/隐藏），在 #form_sheld 中紧邻输入框上方独立挂载，不干扰其他快捷栏插件
        if (qrGroupEl.parentElement !== qrBarEl) {
            qrBarEl.appendChild(qrGroupEl);
        }
        const formSheld = hostDoc.getElementById('form_sheld');
        const nonQr = hostDoc.getElementById('nonQRFormItems');
        const anchor = formSheld && nonQr?.parentElement === formSheld ? nonQr : hostDoc.getElementById('send_form');
        const container = (anchor && anchor.parentElement) || formSheld;
        if (!container) return false;

        if (qrBarEl.parentElement !== container) {
            if (anchor && anchor.parentElement === container) {
                container.insertBefore(qrBarEl, anchor);
            } else {
                container.prepend(qrBarEl);
            }
        }
        return true;
    }

    function scheduleQuickBarSync() {
        if (disposed || prefs.entryPos !== 'quickbar') return;
        clearTimeout(quickBarSyncTimer);
        quickBarSyncTimer = setTimeout(syncQuickEntry, 50);
    }

    function detachQuickBarObserver() {
        clearTimeout(quickBarSyncTimer);
        quickBarSyncTimer = null;
        quickBarObserver?.disconnect();
    }

    function syncQuickEntry() {
        // 自己迁移按钮时暂停监听，避免挂载操作触发第二轮同步。
        detachQuickBarObserver();
        if (disposed || prefs.entryPos !== 'quickbar') return;
        if (syncQuickBarMount()) {
            drawerEl.remove();
        } else {
            const holder = getTopBarHolder();
            if (holder && drawerEl.parentElement !== holder) {
                holder.appendChild(drawerEl);
                syncTopIconMetrics();
            }
        }

        const container = hostDoc.getElementById('form_sheld') || hostDoc.getElementById('send_form')?.parentElement;
        const qrBar = hostDoc.getElementById('qr--bar');

        quickBarObserver ??= new hostWin.MutationObserver(scheduleQuickBarSync);
        if (!container) {
            // 冷启动时若 #form_sheld 尚未挂载（可能位于 #sheld 内部或稍后插入 body），暂监听挂载链路并在就绪后切回窄范围监听
            quickBarObserver.observe(hostDoc.body, { childList: true });
            const sheld = hostDoc.getElementById('sheld');
            if (sheld) quickBarObserver.observe(sheld, { childList: true, subtree: true });
        } else {
            quickBarObserver.observe(container, { childList: true });
            if (container.parentElement) {
                quickBarObserver.observe(container.parentElement, { childList: true });
            }
        }
        if (qrBar) {
            quickBarObserver.observe(qrBar, { childList: true, subtree: true, attributeFilter: ['style', 'class', 'hidden'] });
        }
    }

    function setPosition(el, x, y) {
        const left = `${Math.round(x)}px`;
        const top = `${Math.round(y)}px`;
        if (el.style.left !== left) el.style.left = left;
        if (el.style.top !== top) el.style.top = top;
    }

    function applyBookmarkPosition() {
        if (!bookmarkEl?.isConnected || isBookmarkDragging) return;
        const { left, top, width, height } = safeBounds;
        const ratio = prefs.bookmarkOffset;
        let edge = prefs.bookmarkEdge;
        // 目录展开时，贴在目录一侧的书签暂时避开操作栏，收起后恢复原边和比例。
        let minY = top + 6;
        let maxY = top + height - 6;
        if (isOpen && !coveringDrawerObserver && prefs.mode !== 'float') {
            if (edge === 'bottom' || edge === 'top') {
                const panel = panelEl.getBoundingClientRect();
                const center = left + ratio * width;
                if (center + 23 >= panel.left && center - 23 <= panel.right) {
                    edge = narrowScreen.matches ? (ratio < 0.5 ? 'left' : 'right') : prefs.mode;
                }
            }
            if (narrowScreen.matches || edge === prefs.mode) {
                const list = listEl.getBoundingClientRect();
                minY = Math.max(minY, list.top);
                maxY = Math.min(maxY, list.bottom);
            }
        }
        if (!bookmarkEl.classList.contains(`edge-${edge}`)) {
            bookmarkEl.classList.remove('edge-top', 'edge-bottom', 'edge-left', 'edge-right');
            bookmarkEl.classList.add(`edge-${edge}`);
            bookmarkWidth = 0;
        }
        if (!bookmarkWidth) {
            bookmarkWidth = bookmarkEl.offsetWidth;
            bookmarkHeight = bookmarkEl.offsetHeight;
        }
        const bw = bookmarkWidth;
        const bh = bookmarkHeight;
        // 极矮视口下优先保留关闭按钮和翻页栏，收起后恢复书签。
        const cramped = isOpen && !coveringDrawerObserver && prefs.mode !== 'float' &&
            (edge === 'left' || edge === 'right') && maxY - minY < bh;
        const visibility = cramped ? 'hidden' : '';
        if (bookmarkEl.style.visibility !== visibility) bookmarkEl.style.visibility = visibility;
        if (cramped) return;
        const x = edge === 'left' ? left : edge === 'right' ? left + width - bw
            : clamp(left + ratio * width - bw / 2, left + 6, left + width - bw - 6);
        const y = edge === 'top' ? top : edge === 'bottom' ? top + height - bh
            : clamp(top + ratio * height - bh / 2, minY, maxY - bh);
        setPosition(bookmarkEl, x, y);
    }

    function bindBookmarkDrag(btn) {
        let startX = 0;
        let startY = 0;
        let origLeft = 0;
        let origTop = 0;
        let dragWidth, dragHeight;
        let moved = false;
        let suppressClickUntil = 0;
        let activePointerId = null;

        addDomListener(btn, 'click', (e) => {
            e.stopPropagation();
            if (Date.now() < suppressClickUntil) {
                suppressClickUntil = 0;
                return;
            }
            toggleOpen(e);
        });

        addDomListener(btn, 'pointerdown', (e) => {
            if (activePointerId !== null || (e.button !== 0 && e.pointerType === 'mouse')) return;
            const rect = btn.getBoundingClientRect();
            activePointerId = e.pointerId;
            startX = e.clientX;
            startY = e.clientY;
            origLeft = rect.left;
            origTop = rect.top;
            moved = false;
            try {
                btn.setPointerCapture(e.pointerId);
            } catch (_) {
                // 忽略不支持 pointer capture 的环境
            }
        });

        addDomListener(btn, 'pointermove', (e) => {
            if (activePointerId === null || e.pointerId !== activePointerId) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            if (!moved) {
                if (Math.hypot(dx, dy) < 6) return;
                moved = true;
                isBookmarkDragging = true;
                btn.classList.add('is-dragging');
                btn.classList.remove('edge-top', 'edge-bottom', 'edge-left', 'edge-right');
                dragWidth = btn.offsetWidth;
                dragHeight = btn.offsetHeight;
            }
            const { left, top, width, height } = safeBounds;
            const nextLeft = clamp(origLeft + dx, left, left + width - dragWidth);
            const nextTop = clamp(origTop + dy, top, top + height - dragHeight);
            setPosition(btn, nextLeft, nextTop);
        });

        function finishDrag(e) {
            if (activePointerId === null || (e && e.pointerId !== undefined && e.pointerId !== activePointerId)) return;
            const wasMoved = moved;
            activePointerId = null;
            moved = false;
            if (!wasMoved) return;

            isBookmarkDragging = false;
            suppressClickUntil = Date.now() + 120;
            const { left, top, width: vw, height: vh } = safeBounds;
            const rect = btn.getBoundingClientRect();
            const cx = rect.left + rect.width / 2 - left;
            const cy = rect.top + rect.height / 2 - top;
            btn.classList.remove('is-dragging');
            if (e.type === 'pointercancel') {
                applyBookmarkPosition();
                return;
            }

            const distances = [
                ['left', cx],
                ['right', vw - cx],
                ['top', cy],
                ['bottom', vh - cy],
            ];
            distances.sort((a, b) => a[1] - b[1]);
            const nearestEdge = distances[0][0];
            prefs.bookmarkEdge = nearestEdge;
            prefs.bookmarkOffset = clamp(
                nearestEdge === 'top' || nearestEdge === 'bottom' ? cx / vw : cy / vh,
                0.04,
                0.96,
            );
            applyBookmarkPosition();
            savePrefs();
        }

        addDomListener(btn, 'pointerup', finishDrag);
        addDomListener(btn, 'pointercancel', finishDrag);
        addDomListener(btn, 'lostpointercapture', finishDrag);
    }

    function applyEntryPosUI() {
        syncEntryPosButtonsUI();
        const holder = getTopBarHolder();

        if (prefs.entryPos === 'topbar') {
            detachQuickBarObserver();
            bookmarkEl?.remove();
            qrGroupEl?.remove();
            qrBarEl?.remove();
            if (holder && drawerEl && drawerEl.parentElement !== holder) {
                holder.appendChild(drawerEl);
            }
            syncTopIconMetrics();
        } else if (prefs.entryPos === 'bookmark') {
            detachQuickBarObserver();
            drawerEl?.remove();
            qrGroupEl?.remove();
            qrBarEl?.remove();
            if (hostDoc.body && bookmarkEl && bookmarkEl.parentElement !== hostDoc.body) {
                hostDoc.body.appendChild(bookmarkEl);
            }
            syncPanelSurfaceStyles();
            syncViewport();
        } else if (prefs.entryPos === 'quickbar') {
            bookmarkEl?.remove();
            syncQuickEntry();
        }
        syncEntryOpenVisuals();
    }

    function setEntryPos(nextPos) {
        if (!VALID_ENTRY_POS.includes(nextPos) || prefs.entryPos === nextPos) return;
        prefs.entryPos = nextPos;
        savePrefs();
        applyEntryPosUI();
    }

    function commitSearch() {
        clearTimeout(searchTimer);
        searchTimer = null;
        const next = searchInputEl.value.trim().toLowerCase();
        if (next === searchQuery) return;
        searchQuery = next;
        filteredPage = 0;
        if (isOpen && !disposed) renderList({ scrollTop: true });
    }

    function bindSearch() {
        searchInputEl.type = 'search';
        searchInputEl.placeholder = '搜索全文 / 楼层号…';
        searchInputEl.enterKeyHint = 'search';
        searchInputEl.setAttribute('aria-label', '搜索全文或楼层号，回车跳到本页首条结果');
        let composing = false;
        addDomListener(searchInputEl, 'compositionstart', () => {
            composing = true;
            clearTimeout(searchTimer);
        });
        addDomListener(searchInputEl, 'compositionend', () => {
            composing = false;
            commitSearch();
        });
        addDomListener(searchInputEl, 'input', e => {
            if (composing || e.isComposing) return;
            clearTimeout(searchTimer);
            if (searchInputEl.value.trim()) searchTimer = setTimeout(commitSearch, 60);
            else commitSearch();
        });
        addDomListener(searchInputEl, 'keydown', e => {
            if (e.key !== 'Enter' || composing || e.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.repeat) return;
            commitSearch();
            const first = lastMatches[renderedRangeStart];
            if (searchQuery && first) jumpToFloor(first.index);
        });
    }

    function buildUI() {
        // 顶栏入口按钮：不加 .drawer-toggle 以免卷入酒馆原生互斥逻辑，通过运行时测量对齐其他图标尺寸
        drawerEl = el('div', 'drawer');
        drawerEl.id = DRAWER_ID;

        const toggleWrap = el('div', 'drawer-header st-ctoc-toggle');
        toggleWrap.title = '章节目录 (Chapter TOC)';

        iconEl = el('div', 'drawer-icon fa-solid fa-list-ol fa-fw closedIcon');
        iconEl.id = ICON_ID;
        iconEl.setAttribute('role', 'button');
        iconEl.setAttribute('tabindex', '0');
        iconEl.setAttribute('aria-label', '章节目录');
        toggleWrap.appendChild(iconEl);
        drawerEl.appendChild(toggleWrap);

        addDomListener(toggleWrap, 'click', toggleOpen);
        addDomListener(iconEl, 'keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleOpen(e);
            }
        });

        // 入口 2：可靠上下左右边缘停靠的小型书签按钮
        bookmarkEl = el('button', 'st-ctoc-bookmark');
        bookmarkEl.type = 'button';
        bookmarkEl.id = BOOKMARK_ID;
        bookmarkEl.title = '章节目录（点击开关，拖动可停靠上下左右边缘）';
        bookmarkEl.setAttribute('aria-label', '章节目录');
        bookmarkEl.appendChild(el('i', 'fa-solid fa-list-ol'));
        bindBookmarkDrag(bookmarkEl);

        // 入口 3：输入框上方快捷栏按钮（兼容原生 #qr--bar 与其他第三方快捷栏）
        qrBarEl = el('div', 'st-ctoc-qr-bar');
        qrBarEl.id = QR_BAR_ID;
        qrGroupEl = el('div', 'st-ctoc-qr-group');
        qrGroupEl.id = QR_GROUP_ID;

        qrBtnEl = el('button', 'menu_button st-ctoc-qr-btn');
        qrBtnEl.type = 'button';
        qrBtnEl.id = QR_BTN_ID;
        qrBtnEl.title = '打开/关闭章节目录';
        qrBtnEl.setAttribute('aria-label', '章节目录');
        qrBtnEl.appendChild(el('i', 'fa-solid fa-list-ol'));
        qrBtnEl.appendChild(el('span', '', '目录'));
        addDomListener(qrBtnEl, 'click', toggleOpen);
        qrGroupEl.appendChild(qrBtnEl);

        // 目录主面板
        panelEl = el('aside');
        panelEl.id = PANEL_ID;
        panelEl.setAttribute('aria-label', '小说章节目录');

        // 顶栏（兼悬浮拖拽手柄）
        const header = el('div', 'st-ctoc-header');
        const titleWrap = el('div', 'st-ctoc-title-wrap');
        titleWrap.appendChild(el('i', 'fa-solid fa-book-open'));
        titleWrap.appendChild(el('span', 'st-ctoc-title-text', '章节目录'));

        const actions = el('div', 'st-ctoc-actions');

        // 入口按钮位置切换（顶栏 / 边缘书签 / 输入框上方快捷栏）
        entryPosButtons = {
            topbar: makeIconButton('fa-solid fa-window-maximize', '入口位置：顶栏功能栏', () => setEntryPos('topbar')),
            bookmark: makeIconButton('fa-solid fa-bookmark', '入口位置：可停靠边缘书签', () => setEntryPos('bookmark')),
            quickbar: makeIconButton('fa-solid fa-keyboard', '入口位置：输入框上方快捷栏', () => setEntryPos('quickbar')),
        };
        actions.appendChild(entryPosButtons.topbar);
        actions.appendChild(entryPosButtons.bookmark);
        actions.appendChild(entryPosButtons.quickbar);
        actions.appendChild(el('span', 'st-ctoc-sep'));

        // 窄屏只切换全宽与悬浮，保留桌面上次选择的停靠侧。
        dockModeBtn = makeIconButton('fa-solid fa-table-columns', '替代右侧角色栏显示', () => {
            if (prefs.mode === 'float') setMode(prefs.lastDockSide);
            else if (!narrowScreen.matches) setMode(prefs.mode === 'left' ? 'right' : 'left');
        });
        dockModeBtn.classList.add('st-ctoc-dock');
        floatModeBtn = makeIconButton('fa-solid fa-up-down-left-right', '悬浮可拖拽模式', () => setMode('float'));
        actions.appendChild(dockModeBtn);
        actions.appendChild(floatModeBtn);
        actions.appendChild(el('span', 'st-ctoc-sep'));
        actions.appendChild(makeIconButton('fa-solid fa-rotate-right', '刷新目录', () => refreshList({ forceTheme: true })));
        actions.appendChild(makeIconButton('fa-solid fa-xmark', '关闭', () => setOpen(false)));

        header.appendChild(titleWrap);
        header.appendChild(actions);
        panelEl.appendChild(header);

        // 搜索与紧凑筛选栏：输入框、U（仅用户）、C（仅角色）、#（仅章节）
        const toolbar = el('div', 'st-ctoc-toolbar');
        searchInputEl = el('input', 'st-ctoc-search text_pole');
        bindSearch();

        const applyFilterChange = () => {
            filteredPage = 0;
            syncFilterButtonsUI();
            savePrefs();
            renderList({ scrollTop: true });
        };
        userFilterBtn = makeFilterButton('U', '仅显示用户楼层 (User)', () => {
            prefs.roleFilter = prefs.roleFilter === 'user' ? 'all' : 'user';
            applyFilterChange();
        });
        charFilterBtn = makeFilterButton('C', '仅显示角色楼层 (Character)', () => {
            prefs.roleFilter = prefs.roleFilter === 'char' ? 'all' : 'char';
            applyFilterChange();
        });
        headingFilterBtn = makeFilterButton('#', '仅显示包含 Markdown 标题的章节', () => {
            prefs.onlyHeadings = !prefs.onlyHeadings;
            applyFilterChange();
        });
        syncFilterButtonsUI();

        toolbar.appendChild(searchInputEl);
        toolbar.appendChild(userFilterBtn);
        toolbar.appendChild(charFilterBtn);
        toolbar.appendChild(headingFilterBtn);
        panelEl.appendChild(toolbar);

        // 目录列表容器（事件委托，轻量高效）
        listEl = el('div', 'st-ctoc-list');
        addDomListener(listEl, 'click', (e) => {
            const item = e.target.closest?.('.st-ctoc-item');
            if (!item || !listEl.contains(item)) return;
            const mesid = Number(item.dataset.mesid);
            if (Number.isInteger(mesid) && mesid >= 0) {
                jumpToFloor(mesid);
            }
        });
        panelEl.appendChild(listEl);

        // 搜索/筛选和普通浏览的页码独立保存。
        pagerEl = el('div', 'st-ctoc-pager');
        pagePrevBtn = makeIconButton('fa-solid fa-chevron-left', '上一页', () => goToPage(getActivePageIndex() - 1));
        pageSelectEl = el('select', 'st-ctoc-page-select');
        pageSelectEl.setAttribute('aria-label', '选择目录页码');
        addDomListener(pageSelectEl, 'change', () => {
            const next = Number(pageSelectEl.value);
            if (Number.isInteger(next)) goToPage(next);
        });
        pageNextBtn = makeIconButton('fa-solid fa-chevron-right', '下一页', () => goToPage(getActivePageIndex() + 1));
        pagerEl.appendChild(pagePrevBtn);
        pagerEl.appendChild(pageSelectEl);
        pagerEl.appendChild(pageNextBtn);
        panelEl.appendChild(pagerEl);

        // 底部状态与快速定位
        const footer = el('div', 'st-ctoc-footer');
        statusEl = el('span', 'st-ctoc-status', '共 0 楼');
        statusEl.setAttribute('role', 'status');

        const footerActions = el('div', 'st-ctoc-footer-actions');
        footerActions.appendChild(makeIconButton('fa-solid fa-angles-up', '跳到 0 楼', () => {
            if (currentEntries.length > 0) jumpToFloor(0);
        }));
        footerActions.appendChild(makeIconButton('fa-solid fa-crosshairs', '定位当前阅读楼层', () => {
            syncActiveFloor();
            scrollTocToActive({ ensurePage: true });
        }));
        footerActions.appendChild(makeIconButton('fa-solid fa-angles-down', '跳到最新楼层', () => {
            if (currentEntries.length > 0) jumpToFloor(currentEntries[currentEntries.length - 1].index);
        }));
        tailToggleBtn = makeButton({
            className: 'st-ctoc-footer-toggle',
            label: '结尾',
            title: '开启后在楼层预览第 3 行显示该层最后一段开头内容',
            onClick: () => {
                prefs.showTail = !prefs.showTail;
                syncTailButtonUI();
                savePrefs();
                renderCurrentPage();
            },
        });
        syncTailButtonUI();
        footerActions.appendChild(tailToggleBtn);

        footer.appendChild(statusEl);
        footer.appendChild(footerActions);
        panelEl.appendChild(footer);

        // Escape 仅在焦点位于面板内时关闭，不干扰酒馆弹窗
        addDomListener(panelEl, 'keydown', (e) => {
            if (e.key === 'Escape' && isOpen && !e.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
                [iconEl, bookmarkEl, qrBtnEl].find(btn => btn.isConnected)?.focus({ preventScroll: true });
            }
        });

        bindFloatDrag(header);
        bindFloatResizeObserver();

        // 窄屏切换整个页面，桌面仅临时让出同侧位置。原生栏已打开时避免本次点击将其误关。
        // 同时监听楼层隐藏/取消隐藏按钮点击（酒馆 hideChatMessageRange 不触发 eventSource 事件）
        addDomListener(hostDoc, 'click', (e) => {
            if (!isOpen || !e.target?.closest) return;
            if (e.target.closest('.mes_hide, .mes_unhide')) {
                debouncedRefresh();
                return;
            }
            if (prefs.mode === 'float' || coveringDrawerObserver) return;
            const selector = '#leftNavDrawerIcon, #rightNavDrawerIcon';
            const icon = e.target.closest(selector) ||
                e.target.closest('.drawer-toggle, .drawer-header')?.querySelector(selector);
            if (!icon) return;
            const side = icon.id === 'leftNavDrawerIcon' ? 'left' : 'right';
            if (!narrowScreen.matches && prefs.mode !== side) return;
            const nativePanel = hostDoc.getElementById(`${side}-nav-panel`);
            if (!nativePanel) return;
            if (nativePanel.classList.contains('openDrawer') && !nativePanel.hidden && nativePanel.style.display !== 'none') {
                e.stopPropagation();
                e.preventDefault();
            }
            if (narrowScreen.matches) setOpen(false);
            else showNativeDrawer(nativePanel);
        }, true);

        addDomListener(narrowScreen, 'change', syncDockControls);
        addDomListener(hostWin, 'pagehide', flushFloatResize);
        addDomListener(hostWin, 'resize', scheduleViewportSync);
        addDomListener(hostWin, 'pageshow', scheduleViewportSync);
        addDomListener(hostWin, 'orientationchange', scheduleViewportSync);
        addDomListener(hostWin.visualViewport, 'resize', scheduleViewportSync);
        addDomListener(hostWin.visualViewport, 'scroll', scheduleViewportSync, { passive: true });

        // 挂载面板与当前所选入口按钮；气泡与选中配色同步推迟到首次打开时执行
        hostDoc.body.appendChild(panelEl);

        // 防止酒馆原生抽屉互斥批量翻转 .openIcon/.closedIcon 导致顶栏图标与目录开合状态脱节
        iconClassObserver = new hostWin.MutationObserver(() => {
            if (disposed || !iconEl) return;
            const shouldOpen = isOpen && !coveringDrawerObserver;
            if (iconEl.classList.contains('openIcon') !== shouldOpen) {
                iconEl.classList.toggle('openIcon', shouldOpen);
            }
            if (iconEl.classList.contains('closedIcon') === shouldOpen) {
                iconEl.classList.toggle('closedIcon', !shouldOpen);
            }
        });
        iconClassObserver.observe(iconEl, { attributes: true, attributeFilter: ['class'] });

        applyModeUI();
        applyEntryPosUI();
    }

    // 软件键盘可能只缩小可视视口。双指缩放时仍由浏览器控制页面平移。
    function syncViewport() {
        const vv = hostWin.visualViewport;
        const useVisual = vv && Math.abs(vv.scale - 1) < 0.01 && vv.height > 0;
        const height = useVisual ? Math.floor(vv.height) : hostWin.innerHeight;
        const top = useVisual ? Math.ceil(vv.offsetTop) : 0;
        const bookmark = prefs.entryPos === 'bookmark';
        const floating = isOpen && prefs.mode === 'float';
        const visible = isOpen && !coveringDrawerObserver;
        const cs = readComputed(visible ? panelEl : bookmarkEl);
        const inset = side => Math.ceil(parseFloat(cs?.getPropertyValue(`--st-ctoc-safe-${side}`)) || 0);
        const safeTop = inset('top');
        // 键盘上方无需再次预留 Home 条。排除缩放、单纯聚焦和小幅地址栏变化。
        const active = hostDoc.activeElement;
        const keyboard = useVisual && hostWin.innerHeight - height > Math.max(80, hostWin.innerHeight * 0.15) &&
            (active?.isContentEditable || active?.matches('textarea, input:not([type=button], [type=checkbox], [type=radio], [type=range])'));
        const safeHeight = Math.max(1, height - safeTop - (keyboard ? 0 : inset('bottom')));
        if (bookmark || floating) {
            const left = inset('left');
            safeBounds = {
                left, top: top + safeTop,
                width: Math.max(1, hostWin.innerWidth - left - inset('right')),
                height: safeHeight,
            };
        }
        if (visible) {
            // 主题可以单独移动按钮栏，背景 #top-bar 的尺寸和位置不一定跟随。
            const bar = narrowScreen.matches ? getTopBarHolder() : null;
            const barRect = bar?.getBoundingClientRect();
            const isTopBar = Boolean(
                barRect && barRect.height > 0 && barRect.width > barRect.height &&
                barRect.top <= top + safeTop + 24 &&
                barRect.bottom - top - safeTop <= 120,
            );
            barGap = isTopBar ? clamp(Math.ceil(barRect.bottom) - top - safeTop, 0, safeHeight - 1) : 0;
            setPanelVar('bar-gap', `${barGap}px`);
            setPanelVar('view-top', `${top}px`);
            setPanelVar('view-height', `${height}px`);
            panelEl.classList.toggle('st-ctoc-keyboard', Boolean(keyboard));
            panelEl.classList.toggle('st-ctoc-compact', safeHeight < 340 && (touch || narrowScreen.matches));
            if (floating && !isDragging) applyFloatBounds();
        }
        if (bookmark) applyBookmarkPosition();
    }

    function scheduleViewportSync(event) {
        if (event.currentTarget === hostWin && hostWin.innerWidth !== lastWindowWidth) {
            lastWindowWidth = hostWin.innerWidth;
            windowResizePending = true;
        }
        if (resizeRaf !== null || (!isOpen && !windowResizePending && prefs.entryPos !== 'bookmark')) return;
        resizeRaf = hostWin.requestAnimationFrame(() => {
            resizeRaf = null;
            if (disposed) return;
            if (windowResizePending) {
                windowResizePending = false;
                bookmarkWidth = 0;
                if (prefs.entryPos === 'topbar') syncTopIconMetrics();
                if (isOpen) syncThemeStyles({ force: true });
            }
            if (isOpen || prefs.entryPos === 'bookmark') syncViewport();
        });
    }

    function placeFloat(x, y, rect) {
        const { left: minX, width, height, top } = safeBounds;
        const left = clamp(Math.round(x), minX, Math.floor(minX + width - rect.width));
        const nextTop = clamp(Math.round(y), top + barGap, Math.floor(top + height - rect.height));
        setPosition(panelEl, left, nextTop);
    }

    function bindFloatDrag(handle) {
        let startX = 0;
        let startY = 0;
        let origin = null;
        let moved = false;
        let activePointerId = null;

        addDomListener(handle, 'pointerdown', (e) => {
            if (prefs.mode !== 'float' || isDragging) return;
            if (e.button !== 0 && e.pointerType === 'mouse') return;
            if (e.target.closest?.('button, input, select, textarea, a')) return;

            origin = panelEl.getBoundingClientRect();
            moved = false;
            isDragging = true;
            activePointerId = e.pointerId;
            startX = e.clientX;
            startY = e.clientY;
            panelEl.classList.add('st-ctoc-dragging');
            try {
                handle.setPointerCapture(e.pointerId);
            } catch (_) {
                // 忽略不支持 pointer capture 的环境
            }
            e.preventDefault();
        });

        addDomListener(handle, 'pointermove', (e) => {
            if (!isDragging || e.pointerId !== activePointerId) return;
            if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) < 3) return;
            moved = true;
            placeFloat(origin.left + e.clientX - startX, origin.top + e.clientY - startY, origin);
        });

        function endDrag(e) {
            if (!isDragging || (e && e.pointerId !== undefined && e.pointerId !== activePointerId)) return;
            isDragging = false;
            activePointerId = null;
            panelEl.classList.remove('st-ctoc-dragging');
            if (moved && e.type !== 'pointercancel') {
                prefs.x = parseFloat(panelEl.style.left) - safeBounds.left;
                prefs.y = parseFloat(panelEl.style.top) - safeBounds.top;
                savePrefs();
            }
            syncViewport();
        }

        addDomListener(handle, 'pointerup', endDrag);
        addDomListener(handle, 'pointercancel', endDrag);
        addDomListener(handle, 'lostpointercapture', endDrag);
    }

    function bindFloatResizeObserver() {
        if (!hostWin.ResizeObserver) return;
        panelResizeObserver = new hostWin.ResizeObserver(captureFloatResize);
        panelResizeObserver.observe(panelEl);
    }

    function captureFloatResize() {
        if (!isOpen || prefs.mode !== 'float' || isDragging) return;
        // 只有原生缩放手柄会修改行内尺寸，键盘和横屏产生的 CSS 限制不写入偏好。
        const w = Math.max(240, Math.round(parseFloat(panelEl.style.width)));
        const h = Math.max(220, Math.round(parseFloat(panelEl.style.height)));
        if (!Number.isFinite(w) || !Number.isFinite(h) || (w === prefs.width && h === prefs.height)) return;
        const rect = panelEl.getBoundingClientRect();
        placeFloat(rect.left, rect.top, rect);
        prefs.width = w;
        prefs.height = h;
        prefs.x = parseFloat(panelEl.style.left) - safeBounds.left;
        prefs.y = parseFloat(panelEl.style.top) - safeBounds.top;
        clearTimeout(resizeSaveTimer);
        resizeSaveTimer = setTimeout(savePrefs, 220);
    }

    // 关闭或重载可能早于下一帧的 ResizeObserver 或延迟写入。
    function flushFloatResize() {
        captureFloatResize();
        if (resizeSaveTimer !== null) savePrefs();
    }

    function applyFloatBounds() {
        if (!isOpen) return;
        const rect = panelEl.getBoundingClientRect();
        const { left, width, height, top } = safeBounds;
        const defaultLeft = Math.max(6, width - rect.width - 24);
        const defaultTop = clamp(56, 6, Math.max(6, height - rect.height - 6));
        placeFloat(left + (prefs.x ?? defaultLeft), top + (prefs.y ?? defaultTop), rect);
    }

    function clearFloatInlineStyles() {
        for (const key of FLOAT_STYLE_KEYS) panelEl.style[key] = '';
    }

    function showNativeDrawer(drawer) {
        let wasOpen = drawer.classList.contains('openDrawer');
        let wasHidden = drawer.hidden || drawer.style.display === 'none';
        coveringDrawerObserver = new hostWin.MutationObserver(() => {
            const open = drawer.classList.contains('openDrawer');
            const hidden = drawer.hidden || drawer.style.display === 'none';
            if (!drawer.isConnected || (!wasHidden && hidden) || (wasOpen && !open)) {
                restoreDockedPanel();
            }
            wasOpen = open;
            wasHidden = hidden;
        });
        syncPanelVisibility();
        if (prefs.entryPos === 'bookmark') applyBookmarkPosition();
        coveringDrawerObserver.observe(drawer, { attributeFilter: ['class', 'style', 'hidden'] });
        coveringDrawerObserver.observe(drawer.parentElement, { childList: true });
    }

    function stopWatchingDrawer() {
        coveringDrawerObserver?.disconnect();
        coveringDrawerObserver = null;
    }

    function restoreDockedPanel() {
        stopWatchingDrawer();
        syncPanelVisibility();
        syncViewport();
    }

    function syncDockControls() {
        stopWatchingDrawer();
        const floating = prefs.mode === 'float';
        const left = (floating ? prefs.lastDockSide : prefs.mode) === 'left';
        const icon = dockModeBtn.firstElementChild;
        let title;
        if (narrowScreen.matches) {
            icon.className = 'fa-solid fa-rectangle-list';
            title = floating ? '切换为全宽目录' : '当前：全宽目录';
        } else {
            icon.className = 'fa-solid fa-table-columns';
            const side = left ? '左侧预设栏' : '右侧角色栏';
            const other = left ? '右侧角色栏' : '左侧预设栏';
            title = floating ? `切换为替代${side}显示` : `当前：替代${side}（点击切至${other}）`;
        }
        dockModeBtn.title = title;
        dockModeBtn.setAttribute('aria-label', title);
        setPressed(dockModeBtn, !floating);
        setPressed(floatModeBtn, floating);
        syncPanelVisibility();
    }

    function applyModeUI() {
        if (!panelEl) return;
        panelEl.classList.remove('st-ctoc-mode-left', 'st-ctoc-mode-right', 'st-ctoc-mode-float');
        panelEl.classList.add(`st-ctoc-mode-${prefs.mode}`);
        syncDockControls();
        if (prefs.mode === 'float') {
            panelEl.style.width = `${prefs.width}px`;
            panelEl.style.height = `${prefs.height}px`;
        } else {
            clearFloatInlineStyles();
        }

        if (isOpen) syncViewport();
        if (isOpen || prefs.entryPos === 'bookmark') {
            syncPanelSurfaceStyles();
        }
    }

    function syncPanelVisibility() {
        const visible = isOpen && !coveringDrawerObserver;
        panelEl.classList.toggle('st-ctoc-open', visible);
        syncEntryOpenVisuals();
        const body = hostDoc.body;
        if (!body) return;
        const docked = visible && prefs.mode !== 'float';
        for (const side of VALID_DOCK_SIDES) {
            body.classList.toggle(`st-ctoc-replace-${side}`, docked && (narrowScreen.matches || prefs.mode === side));
        }
    }

    function setMode(nextMode) {
        if (!VALID_MODES.includes(nextMode) || prefs.mode === nextMode) return;
        captureFloatResize();
        if (isDragging) {
            isDragging = false;
            panelEl?.classList.remove('st-ctoc-dragging');
        }
        prefs.mode = nextMode;
        if (nextMode === 'left' || nextMode === 'right') {
            prefs.lastDockSide = nextMode;
        }
        savePrefs();
        applyModeUI();
    }

    function setOpen(nextOpen) {
        if (!panelEl) return;
        if (!nextOpen) {
            flushFloatResize();
            stopWatchingDrawer();
        }
        isOpen = Boolean(nextOpen);
        syncPanelVisibility();

        if (isOpen) {
            if (prefs.entryPos === 'topbar') {
                syncTopIconMetrics();
            } else if (prefs.entryPos === 'quickbar') {
                syncQuickEntry();
            }
            syncViewport();
            attachChatScrollListener();
            refreshList({ ensureActivePage: true, forceTheme: true });
            scrollTocToActive({ ensurePage: false });
        } else {
            detachChatScrollListener();
            if (prefs.entryPos === 'bookmark') syncViewport();
            commitSearch();
            lastMatches = [];
            // 面板关闭且未在搜索时释放全文检索字符串缓存，降低超长对话空闲内存占用
            if (!searchQuery) {
                for (let i = 0; i < currentEntries.length; i++) {
                    currentEntries[i].fullPlainText = null;
                    currentEntries[i].fullPlainLower = null;
                    if (!prefs.showTail) currentEntries[i].tail = null;
                }
            }
        }
    }

    // ─── 目录渲染、全文搜索与实时同步 ───────────────────────────────────────

    function resetPaginationState() {
        lastMatches = [];
        browsePage = 0;
        filteredPage = 0;
        browsePageInitialized = false;
        renderedRangeStart = 0;
        renderedRangeEnd = 0;
        itemNodeCache = new Map();
        highlightedItem = null;
    }

    function isFilteredView() {
        return Boolean(searchQuery) || prefs.roleFilter !== 'all' || prefs.onlyHeadings;
    }

    function getActivePageIndex() {
        return isFilteredView() ? filteredPage : browsePage;
    }

    function setActivePageIndex(nextPage) {
        if (isFilteredView()) {
            filteredPage = nextPage;
        } else {
            browsePage = nextPage;
            browsePageInitialized = true;
        }
    }

    function findMatchIndexByMesId(mesid) {
        if (!Number.isInteger(mesid) || mesid < 0 || lastMatches.length === 0) return -1;
        if (!isFilteredView() && lastMatches[mesid]?.index === mesid) {
            return mesid;
        }
        return lastMatches.findIndex(entry => entry.index === mesid);
    }

    function ensurePageForMesId(mesid) {
        if (lastMatches.length <= PAGE_THRESHOLD) return false;
        const matchIdx = findMatchIndexByMesId(mesid);
        if (matchIdx === -1) return false;
        const targetPage = Math.floor(matchIdx / PAGE_SIZE);
        if (targetPage === getActivePageIndex()) return false;
        setActivePageIndex(targetPage);
        renderCurrentPage({ scrollTop: false });
        return true;
    }

    function goToPage(nextPage) {
        if (lastMatches.length <= PAGE_THRESHOLD) return;
        const totalPages = Math.max(1, Math.ceil(lastMatches.length / PAGE_SIZE));
        const clamped = clamp(nextPage, 0, totalPages - 1);
        if (clamped === getActivePageIndex()) return;
        setActivePageIndex(clamped);
        renderCurrentPage({ scrollTop: true });
    }

    function syncPagerUI(isPaginated, activePage, totalPages) {
        if (!pagerEl || !pageSelectEl || !pagePrevBtn || !pageNextBtn) return;
        pagerEl.classList.toggle('is-visible', isPaginated);
        if (!isPaginated) return;

        // 复用原有选项，翻页和更新最后一页时保持下拉框状态。
        const filtered = isFilteredView();
        const options = pageSelectEl.options;
        if (options.length > totalPages) options.length = totalPages;
        for (let p = 0; p < totalPages; p++) {
            const start = p * PAGE_SIZE;
            const end = Math.min(lastMatches.length, start + PAGE_SIZE);
            const range = filtered ? `${start + 1}–${end} 项` : `#${start}–#${end - 1}`;
            const text = `第 ${p + 1}/${totalPages} 页 · ${range}`;
            if (!options[p]) pageSelectEl.add(new hostWin.Option(text, String(p)));
            else if (options[p].textContent !== text) options[p].textContent = text;
        }
        pageSelectEl.selectedIndex = activePage;
        pagePrevBtn.disabled = activePage <= 0;
        pageNextBtn.disabled = activePage >= totalPages - 1;
    }

    function refreshList({ ensureActivePage = false, forceTheme = false } = {}) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
        syncThemeStyles({ force: forceTheme });
        const ctx = getContext();
        const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
        let changed = chat.length !== currentEntries.length;
        let chapters = 0;

        // 按消息关键字段增量复用未变化楼层的解析结果（含懒加载全文索引缓存）
        for (let i = 0; i < chat.length; i++) {
            const prev = currentEntries[i];
            const entry = parseFloorEntry(chat[i], i, prev);
            if (entry !== prev) {
                currentEntries[i] = entry;
                changed = true;
            }
            if (entry.headingLevel) chapters++;
        }
        currentEntries.length = chat.length;
        cachedChapters = chapters;
        const detected = detectVisibleFloorId();
        if (currentEntries[detected]) activeMesId = detected;
        else if (!currentEntries[activeMesId]) activeMesId = null;
        if (flashTarget && flashTarget.isConnected === false) {
            clearFlashHighlight();
        }
        // 同一条消息常触发多次事件。内容未变化时只同步主题与当前阅读位置。
        if (changed || ensureActivePage || !listEl.firstChild) renderList({ ensureActivePage });
        else updateActiveHighlight();
    }

    function matchEntry(entry, queryLower, numericTarget) {
        if (prefs.roleFilter === 'user' && !entry.isUser) return false;
        if (prefs.roleFilter === 'char' && entry.isUser) return false;
        if (prefs.onlyHeadings && !entry.headingLevel) return false;
        if (!queryLower || entry.index === numericTarget ||
            entry.titleLower.includes(queryLower) || entry.senderLower.includes(queryLower)) return true;
        getFullPlainText(entry);
        return entry.fullPlainLower.includes(queryLower);
    }

    function numericQuery() {
        return /^\d+$/.test(searchQuery) ? Number(searchQuery) : null;
    }

    function renderList({ ensureActivePage = false, scrollTop = false } = {}) {
        if (!listEl || !statusEl) return;
        const numericTarget = numericQuery();
        lastMatches = isFilteredView()
            ? currentEntries.filter(entry => matchEntry(entry, searchQuery, numericTarget))
            : currentEntries;
        // 只有一条精确楼层匹配需要置顶，其余结果保持楼层顺序。
        if (numericTarget !== null) {
            const idx = findMatchIndexByMesId(numericTarget);
            if (idx > 0) lastMatches.unshift(lastMatches.splice(idx, 1)[0]);
        }

        // 首次进入或重开长对话时直接构建阅读位置所在页。
        if (!isFilteredView() && lastMatches.length > PAGE_THRESHOLD && (!browsePageInitialized || ensureActivePage)) {
            const totalPages = Math.ceil(lastMatches.length / PAGE_SIZE);
            const activeIdx = activeMesId !== null ? findMatchIndexByMesId(activeMesId) : -1;
            if (activeIdx !== -1) {
                browsePage = Math.floor(activeIdx / PAGE_SIZE);
                browsePageInitialized = true;
            } else if (!browsePageInitialized) {
                browsePage = totalPages - 1;
                browsePageInitialized = true;
            }
        }

        renderCurrentPage({ scrollTop });
    }

    // 开头预览已包含末段时去重。短文本需完整匹配，长文本允许预览被截断。
    function omitRepeatedTail(text, tail) {
        const breakAt = text.lastIndexOf('\n');
        if (breakAt < 0) return text;
        const last = text.slice(breakAt + 1).replace(/…$/, '');
        const end = tail.replace(/…$/, '');
        const repeated = last.length >= 8 ? end.startsWith(last.slice(0, 24)) : last === end;
        return repeated && last ? text.slice(0, breakAt) : text;
    }

    function buildListItem(entry, queryLower, numericTarget) {
        const item = el('button', `st-ctoc-item ${entry.isUser ? 'is-user' : 'is-assistant'}`);
        item.type = 'button';
        item.dataset.mesid = String(entry.index);
        if (entry.headingLevel) {
            item.classList.add('is-heading');
            item.dataset.level = String(entry.headingLevel);
        }
        if (entry.isSystem) item.classList.add('is-hidden-mes');

        const head = el('div', 'st-ctoc-item-head');
        const floor = el('span', 'st-ctoc-floor', `#${entry.index}`);
        if (entry.index === numericTarget) floor.classList.add('is-floor-match');
        head.appendChild(floor);

        const title = el('span', 'st-ctoc-item-title');
        title.title = entry.title;
        appendHighlightedText(title, entry.title, queryLower);
        head.appendChild(title);

        if (entry.isSystem) {
            const badge = el('span', 'st-ctoc-badge', '隐');
            badge.title = '该楼层对 AI 隐藏';
            head.appendChild(badge);
        } else if (entry.headingLevel) {
            head.appendChild(el('span', 'st-ctoc-badge', `H${entry.headingLevel}`));
        }

        const detail = el('div', 'st-ctoc-item-detail');
        item.append(head, detail);

        // 筛选覆盖全部楼层，只为实际展示的条目提取高亮片段。
        const snippets = queryLower ? buildSearchSnippets(entry, queryLower) : null;
        if (snippets?.length) {
            if (snippets.length === 1) {
                appendHighlightedText(detail, snippets[0], queryLower);
            } else {
                detail.classList.add('is-multi-snippet');
                for (const seg of snippets) {
                    const lineEl = el('div', 'st-ctoc-snippet-line');
                    appendHighlightedText(lineEl, seg, queryLower);
                    detail.appendChild(lineEl);
                }
            }
        } else {
            const isQuote = entry.quoteStartLine >= 0;
            if (isQuote) detail.classList.add('is-quote');
            const tail = !queryLower && prefs.showTail ? getTailPreview(entry) : '';
            if (tail) {
                detail.classList.add('has-tail');
                item.appendChild(el('div', 'st-ctoc-item-tail', tail));
            }
            const detailText = tail && !isQuote ? omitRepeatedTail(entry.detail, tail) : entry.detail;
            appendHighlightedText(detail, detailText, queryLower);
        }
        return item;
    }

    // 复用的楼层保持原有相对顺序。即使多处同时修改，也不会移除中间未变的节点。
    function syncListItems(nextCache, reused) {
        if (!reused) {
            listEl.replaceChildren(...nextCache.values());
            return;
        }
        for (const [entry, node] of itemNodeCache) {
            if (!nextCache.has(entry)) node.remove();
        }
        let cursor = listEl.firstElementChild;
        for (const node of nextCache.values()) {
            if (node === cursor) cursor = cursor.nextElementSibling;
            else listEl.insertBefore(node, cursor);
        }
    }

    function renderCurrentPage({ scrollTop = false } = {}) {
        if (!listEl || !statusEl) return;
        const queryLower = searchQuery;
        const total = currentEntries.length;
        const shown = lastMatches.length;

        const isPaginated = shown > PAGE_THRESHOLD;
        const totalPages = isPaginated ? Math.ceil(shown / PAGE_SIZE) : 1;
        const activePage = isPaginated ? clamp(getActivePageIndex(), 0, totalPages - 1) : 0;
        if (isPaginated) setActivePageIndex(activePage);
        const startIdx = activePage * PAGE_SIZE;
        const endIdx = isPaginated ? Math.min(shown, startIdx + PAGE_SIZE) : shown;

        renderedRangeStart = startIdx;
        renderedRangeEnd = endIdx;
        const pagerChanged = isPaginated !== pagerEl.classList.contains('is-visible');
        syncPagerUI(isPaginated, activePage, totalPages);
        if (pagerChanged && prefs.entryPos === 'bookmark' && prefs.mode !== 'float') {
            applyBookmarkPosition();
        }

        const numericTarget = numericQuery();
        const showTail = !queryLower && prefs.showTail;
        const prevCache = itemNodeCacheQuery === queryLower && itemNodeCacheTail === showTail ? itemNodeCache : null;
        const nextCache = new Map();
        if (shown === 0) {
            let emptyText = '当前筛选下暂无楼层';
            if (currentEntries.length === 0) {
                emptyText = '当前暂无聊天楼层';
            } else if (queryLower) {
                emptyText = '未找到匹配的楼层或文本';
            } else if (prefs.onlyHeadings) {
                emptyText = '当前筛选下没有包含 Markdown 标题的章节';
            }
            listEl.replaceChildren(el('div', 'st-ctoc-empty', emptyText));
        } else {
            let reused = false;
            for (let mIdx = startIdx; mIdx < endIdx; mIdx++) {
                const entry = lastMatches[mIdx];
                const item = prevCache?.get(entry);
                if (item) reused = true;
                nextCache.set(entry, item || buildListItem(entry, queryLower, numericTarget));
            }
            syncListItems(nextCache, reused);
        }
        itemNodeCache = nextCache;
        itemNodeCacheTail = showTail;
        itemNodeCacheQuery = queryLower;

        updateActiveHighlight();
        if (scrollTop) listEl.scrollTop = 0;
        const counts = [`共 ${total} 楼`, `${cachedChapters} 章`];
        if (shown !== total) counts.push(`匹配 ${shown}`);
        if (statusEl.textContent !== counts.join('')) {
            statusEl.replaceChildren(...counts.map(text => el('span', '', text)));
        }
    }

    function debouncedRefresh() {
        if (!isOpen || disposed) return;
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
            refreshTimer = null;
            if (isOpen && !disposed) refreshList();
        }, 150);
    }

    function onChatScroll() {
        if (!isOpen || scrollRaf !== null || Date.now() < suppressScrollSyncUntil) return;
        scrollRaf = hostWin.requestAnimationFrame(() => {
            scrollRaf = null;
            if (Date.now() < suppressScrollSyncUntil) return;
            syncActiveFloor({ followPageOnScroll: true });
        });
    }

    function attachChatScrollListener() {
        const nextChat = hostDoc.getElementById('chat');
        if (nextChat === chatScrollEl) return;
        detachChatScrollListener();
        if (nextChat) {
            chatScrollEl = nextChat;
            chatScrollEl.addEventListener('scroll', onChatScroll, { passive: true });
        }
    }

    function detachChatScrollListener() {
        if (chatScrollEl) {
            chatScrollEl.removeEventListener('scroll', onChatScroll);
            chatScrollEl = null;
        }
        if (scrollRaf !== null) {
            hostWin.cancelAnimationFrame(scrollRaf);
            scrollRaf = null;
        }
    }

    function detectVisibleFloorId() {
        const chatEl = hostDoc.getElementById('chat');
        if (!chatEl) return null;
        // 使用随 DOM 更新的集合，滚动时无需每帧重新生成整份楼层列表。
        const mesNodes = chatEl.getElementsByClassName('mes');
        if (!mesNodes.length) return null;

        const containerRect = chatEl.getBoundingClientRect();
        const anchorY = containerRect.top + Math.min(140, containerRect.height * 0.25);
        const rectAt = (i) => {
            const node = mesNodes[i];
            if (!node.hasAttribute('mesid')) return null;
            const rect = node.getBoundingClientRect();
            return rect.height === 0 && rect.width === 0 ? null : rect;
        };

        // 楼层按 DOM 顺序自上而下排列，二分查找首个底边越过锚线的可见楼层（跳过被隐藏的零尺寸节点）
        let lo = 0;
        let hi = mesNodes.length;
        let found = -1;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            let j = mid;
            let rect = null;
            while (j < hi && !(rect = rectAt(j))) j++;
            if (!rect) {
                hi = mid;
            } else if (rect.bottom > anchorY) {
                found = j;
                hi = mid;
            } else {
                lo = j + 1;
            }
        }
        // 无楼层越过锚线时取最后一个可见楼层
        if (found === -1) {
            for (let i = mesNodes.length - 1; i >= 0; i--) {
                if (rectAt(i)) {
                    found = i;
                    break;
                }
            }
        }
        if (found === -1) return null;
        const chosen = Number(mesNodes[found].getAttribute('mesid'));
        return Number.isInteger(chosen) ? chosen : null;
    }

    function syncActiveFloor({ followPageOnScroll = false } = {}) {
        if (!listEl) return;
        const chosen = detectVisibleFloorId();
        if (chosen === null || chosen === activeMesId) return;

        // 仅当正文主动跨页滚动且此前激活楼层原本就在当前页时，无感跟随翻页（不打断用户手动翻页浏览）
        const wasOnCurrentPage = activeMesId !== null && activeMesId >= renderedRangeStart && activeMesId < renderedRangeEnd;

        activeMesId = chosen;
        if (followPageOnScroll && !isFilteredView() && lastMatches.length > PAGE_THRESHOLD && wasOnCurrentPage) {
            if (ensurePageForMesId(chosen)) return;
        }
        updateActiveHighlight();
    }

    function updateActiveHighlight() {
        const next = itemNodeCache.get(currentEntries[activeMesId]) || null;
        if (highlightedItem === next) return;
        highlightedItem?.classList.remove('is-active');
        highlightedItem?.removeAttribute('aria-current');
        highlightedItem = next;
        highlightedItem?.classList.add('is-active');
        highlightedItem?.setAttribute('aria-current', 'location');
    }

    function scrollTocToActive({ ensurePage = false } = {}) {
        if (!listEl || activeMesId === null) return;
        if (ensurePage) {
            ensurePageForMesId(activeMesId);
        }
        highlightedItem?.scrollIntoView({ block: 'nearest' });
    }

    // ─── 无滚动等待的瞬时淡入淡出跳转 ────────────────────────────────────────

    function waitMs(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function probeChatSurfaceColor(chatEl) {
        const candidates = [chatEl, hostDoc.getElementById('sheld'), hostDoc.body];
        for (const el of candidates) {
            const bg = readComputed(el)?.backgroundColor;
            if (isVisibleColor(bg)) return bg;
        }
        return '';
    }

    function ensureJumpVeil(chatEl) {
        if (!veilEl) {
            veilEl = hostDoc.getElementById(VEIL_ID);
        }
        if (!veilEl) {
            veilEl = hostDoc.createElement('div');
            veilEl.id = VEIL_ID;
            veilEl.setAttribute('aria-hidden', 'true');
            hostDoc.body.appendChild(veilEl);
        }
        const rect = chatEl.getBoundingClientRect();
        veilEl.style.left = `${Math.round(rect.left)}px`;
        veilEl.style.top = `${Math.round(rect.top)}px`;
        veilEl.style.width = `${Math.round(rect.width)}px`;
        veilEl.style.height = `${Math.round(rect.height)}px`;

        veilEl.style.backgroundColor = probeChatSurfaceColor(chatEl);
        return veilEl;
    }

    async function hideJumpVeil(mySeq) {
        if (!veilEl || veilEl.style.display === 'none' || mySeq !== jumpSeq) return;
        veilEl.style.transition = 'opacity 260ms ease-out';
        veilEl.style.opacity = '0';
        await waitMs(270);
        if (!disposed && mySeq === jumpSeq && veilEl) {
            veilEl.style.display = 'none';
            veilEl.style.transition = '';
        }
    }

    function waitNextFrame() {
        return new Promise((resolve) => hostWin.requestAnimationFrame(() => resolve()));
    }

    function cancelActiveJump() {
        jumpSeq++;
        if (activeJumpAbort) {
            const abort = activeJumpAbort;
            activeJumpAbort = null;
            abort();
        }
        if (veilEl) {
            veilEl.style.transition = '';
            veilEl.style.opacity = '0';
            veilEl.style.display = 'none';
        }
    }

    function waitForMoreMessagesLoaded(ctx, timeoutMs = 2500) {
        const eventSource = ctx?.eventSource;
        const evName = ctx?.event_types?.MORE_MESSAGES_LOADED;
        if (!eventSource || !evName || typeof eventSource.on !== 'function') {
            return waitMs(60);
        }
        return new Promise((resolve) => {
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                if (activeJumpAbort === finish) activeJumpAbort = null;
                offEvent(eventSource, evName, finish);
                resolve();
            };
            activeJumpAbort = finish;
            const timer = setTimeout(finish, timeoutMs);
            eventSource.on(evName, finish);
        });
    }

    async function loadFloorIntoDOM(mesid, mySeq, startChat) {
        if (startChat && getContext()?.chat !== startChat) return null;
        let target = hostDoc.querySelector(`#chat .mes[mesid="${mesid}"]`);
        if (target) return target;

        const ctx = getContext();
        const chatLen = Array.isArray(ctx?.chat) ? ctx.chat.length : 0;
        if (mesid < 0 || mesid >= chatLen) return null;

        // 每次点击 #show_more_messages 后等待 MORE_MESSAGES_LOADED 与渲染帧完成，避免并发堆叠触发内存峰值
        const maxSteps = Math.min(500, Math.max(80, chatLen));
        let stallCount = 0;
        for (let step = 0; step < maxSteps; step++) {
            if (disposed || mySeq !== jumpSeq) return null;
            if (startChat && getContext()?.chat !== startChat) return null;
            const showMoreBtn = hostDoc.getElementById('show_more_messages');
            const smCs = showMoreBtn ? readComputed(showMoreBtn) : null;
            const showMoreHidden = Boolean(smCs && (smCs.display === 'none' || smCs.visibility === 'hidden'));
            const firstMes = hostDoc.querySelector('#chat .mes[mesid]');
            const firstId = firstMes ? Number(firstMes.getAttribute('mesid')) : NaN;
            if (!showMoreBtn || showMoreBtn.closest('.mes') || showMoreHidden || (Number.isFinite(firstId) && firstId <= mesid)) break;

            const wasDisabled = Boolean(showMoreBtn.disabled);
            const loadedPromise = waitForMoreMessagesLoaded(ctx, wasDisabled ? 1500 : 2500);
            if (!wasDisabled) {
                showMoreBtn.click();
            }
            await loadedPromise;
            await waitNextFrame();
            if (disposed || mySeq !== jumpSeq) return null;
            if (startChat && getContext()?.chat !== startChat) return null;

            target = hostDoc.querySelector(`#chat .mes[mesid="${mesid}"]`);
            if (target) return target;

            const nextFirstMes = hostDoc.querySelector('#chat .mes[mesid]');
            const nextFirstId = nextFirstMes ? Number(nextFirstMes.getAttribute('mesid')) : NaN;
            const progressed = Number.isFinite(nextFirstId) && (!Number.isFinite(firstId) || nextFirstId < firstId);
            if (!progressed) {
                stallCount++;
                if ((wasDisabled && showMoreBtn.disabled) || stallCount >= 4) break;
            } else {
                stallCount = 0;
            }
        }

        if (disposed || mySeq !== jumpSeq || (startChat && getContext()?.chat !== startChat)) return null;
        return hostDoc.querySelector(`#chat .mes[mesid="${mesid}"]`);
    }

    function clearFlashHighlight() {
        clearTimeout(flashTimer);
        flashTimer = null;
        if (flashTarget) {
            flashTarget.classList.remove('st-ctoc-flash');
            flashTarget.style.removeProperty('--st-ctoc-flash-base');
            flashTarget = null;
        }
    }

    async function jumpToFloor(mesid) {
        const chatEl = hostDoc.getElementById('chat');
        if (!chatEl) {
            notifyInfo(`未能定位到第 #${mesid} 楼：未找到聊天容器`);
            return;
        }

        // 移动端抽屉占满全屏时，先收起面板再执行淡入淡出跳转
        if (narrowScreen.matches && prefs.mode !== 'float') {
            setOpen(false);
        }

        const startChat = getContext()?.chat || null;
        cancelActiveJump();
        const mySeq = jumpSeq;

        try {
            // 1. 使用与当前正文背景同色的轻柔遮罩淡入（避免改写 #chat opacity 触发 backdrop-filter 闪跳）
            if (!hostWin.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
                const veil = ensureJumpVeil(chatEl);
                veil.style.transition = '';
                veil.style.opacity = '0';
                veil.style.display = 'block';
                void veil.offsetWidth;
                veil.style.transition = 'opacity 110ms ease-out';
                veil.style.opacity = '0.62';
                await waitMs(115);
            }
            if (disposed || mySeq !== jumpSeq) return;
            if (startChat && getContext()?.chat !== startChat) {
                cancelActiveJump();
                return;
            }

            // 2. 如目标楼层尚未渲染，在柔和遮罩期间按批次顺序静默加载
            const target = await loadFloorIntoDOM(mesid, mySeq, startChat);
            if (disposed || mySeq !== jumpSeq) return;
            if (startChat && getContext()?.chat !== startChat) {
                cancelActiveJump();
                return;
            }

            if (!target) {
                await hideJumpVeil(mySeq);
                if (!disposed && mySeq === jumpSeq) {
                    notifyInfo(`未能定位到第 #${mesid} 楼，可能尚未渲染或索引无效`);
                }
                return;
            }

            const style = readComputed(target);
            if (style && style.display === 'none') {
                await hideJumpVeil(mySeq);
                if (!disposed && mySeq === jumpSeq) {
                    notifyInfo(`第 #${mesid} 楼当前被隐藏，无法滚动定位`);
                }
                return;
            }

            // 3. 绕过 smooth 滚动，瞬时定位到目标楼层，并短暂抑制本次程序滚动触发的目录高亮回弹
            const elRect = target.getBoundingClientRect();
            const chatRect = chatEl.getBoundingClientRect();
            const scrollTop = Math.max(0, elRect.top - chatRect.top + chatEl.scrollTop - 10);
            suppressScrollSyncUntil = Date.now() + 240;
            // 仅本次定位使用瞬时滚动，保留宿主原有的滚动样式与优先级。
            try {
                chatEl.scrollTo({ top: scrollTop, behavior: 'instant' });
            } catch (_) {
                // 旧滚动实现可能拒绝 instant。临时覆盖宿主的 smooth，原样还原行内优先级。
                const style = chatEl.style;
                const value = style.getPropertyValue('scroll-behavior');
                const priority = style.getPropertyPriority('scroll-behavior');
                try {
                    style.setProperty('scroll-behavior', 'auto', 'important');
                    chatEl.scrollTop = scrollTop;
                } finally {
                    style.setProperty('scroll-behavior', value, priority);
                }
            }

            activeMesId = mesid;
            if (isFilteredView()) {
                // 搜索/筛选态下显式跳转后同步底层浏览页码（不干扰当前筛选结果页）
                if (currentEntries.length > PAGE_THRESHOLD) {
                    browsePage = clamp(Math.floor(mesid / PAGE_SIZE), 0, Math.ceil(currentEntries.length / PAGE_SIZE) - 1);
                    browsePageInitialized = true;
                }
                updateActiveHighlight();
            } else {
                const switched = ensurePageForMesId(mesid);
                if (!switched) updateActiveHighlight();
                if (isOpen) scrollTocToActive();
            }

            // 4. 柔和淡出遮罩，并对目标楼层施加极淡的背景提示（保留楼层原有底色防闪透）
            clearFlashHighlight();
            flashTarget = target;
            const origBg = readComputed(target)?.backgroundColor;
            if (isVisibleColor(origBg)) {
                target.style.setProperty('--st-ctoc-flash-base', origBg);
            }
            void target.offsetWidth;
            target.classList.add('st-ctoc-flash');
            flashTimer = setTimeout(clearFlashHighlight, 1250);

            await hideJumpVeil(mySeq);
        } catch (err) {
            console.warn('[ChapterTOC] 跳转楼层异常:', err);
            await hideJumpVeil(mySeq);
        }
    }

    // ─── 酒馆事件绑定与生命周期 ──────────────────────────────────────────────

    function bindTavernEvents() {
        const ctx = getContext();
        const eventSource = ctx?.eventSource;
        const et = ctx?.event_types;
        if (!eventSource || !et || typeof eventSource.on !== 'function') return false;

        const names = [...new Set([
            et.CHAT_CHANGED,
            et.CHAT_LOADED,
            et.MESSAGE_SENT,
            et.MESSAGE_RECEIVED,
            et.MESSAGE_EDITED,
            et.MESSAGE_DELETED,
            et.MESSAGE_UPDATED,
            et.MESSAGE_SWIPED,
            et.MESSAGE_SWIPE_DELETED,
            et.CHARACTER_FIRST_MESSAGE_SELECTED,
            et.CHARACTER_MESSAGE_RENDERED,
            et.USER_MESSAGE_RENDERED,
            et.GENERATION_ENDED,
            et.GENERATION_STOPPED,
            et.MORE_MESSAGES_LOADED,
        ].filter(Boolean))];

        for (const name of names) {
            let handler;
            if (name === et.CHAT_CHANGED || name === et.CHAT_LOADED) {
                handler = () => {
                    cancelActiveJump();
                    suppressScrollSyncUntil = 0;
                    activeMesId = null;
                    currentEntries = [];
                    resetPaginationState();
                    cachedChapters = 0;
                    clearFlashHighlight();
                    if (listEl) listEl.replaceChildren();
                    if (pagerEl) pagerEl.classList.remove('is-visible');
                    if (statusEl && isOpen) statusEl.textContent = '加载中…';
                    themeDirty = true;
                    if (isOpen) {
                        attachChatScrollListener();
                    }
                    if (prefs.entryPos === 'quickbar') {
                        scheduleQuickBarSync();
                    }
                    debouncedRefresh();
                };
            } else if (name === et.MORE_MESSAGES_LOADED) {
                handler = () => {
                    if (isOpen && !disposed) {
                        syncBubbleStyles();
                        if (Date.now() >= suppressScrollSyncUntil) {
                            syncActiveFloor();
                        }
                    }
                };
            } else {
                handler = debouncedRefresh;
            }
            eventSource.on(name, handler);
            boundEvents.push({ eventSource, name, handler });
        }
        return true;
    }

    function teardown() {
        if (disposed) return;
        flushFloatResize();
        disposed = true;
        isDragging = false;
        isBookmarkDragging = false;
        suppressScrollSyncUntil = 0;
        cancelActiveJump();
        detachQuickBarObserver();
        clearTimeout(refreshTimer);
        clearTimeout(searchTimer);
        clearTimeout(mountRetryTimer);
        if (resizeRaf !== null) {
            hostWin.cancelAnimationFrame(resizeRaf);
            resizeRaf = null;
        }
        clearFlashHighlight();
        detachChatScrollListener();
        mountObserver?.disconnect();
        panelResizeObserver?.disconnect();
        iconClassObserver?.disconnect();
        if (isEmbeddedIframe) window.removeEventListener('pagehide', teardown);
        stopWatchingDrawer();

        for (const { eventSource, name, handler } of boundEvents) {
            offEvent(eventSource, name, handler);
        }
        boundEvents = [];

        for (const { target, event, handler, options } of domListeners) {
            try {
                target.removeEventListener(event, handler, options);
            } catch (_) {
                // 忽略已销毁节点
            }
        }
        domListeners = [];

        hostDoc.body?.classList.remove('st-ctoc-replace-left', 'st-ctoc-replace-right');
        drawerEl?.remove();
        bookmarkEl?.remove();
        qrGroupEl?.remove();
        qrBarEl?.remove();
        panelEl?.remove();
        veilEl?.remove();
        veilEl = null;

        ownedStyleEl?.remove();
        ownedStyleEl = null;
        resetPaginationState();

        if (hostWin[CLEANUP_KEY] === teardown) {
            delete hostWin[CLEANUP_KEY];
        }
    }

    function mountWhenReady() {
        if (disposed) return;
        if (!getTopBarHolder() || !hostDoc.body) {
            if (!mountObserver) {
                mountObserver = new hostWin.MutationObserver(() => {
                    if (getTopBarHolder() && hostDoc.body) {
                        mountObserver.disconnect();
                        mountObserver = null;
                        clearTimeout(mountRetryTimer);
                        mountWhenReady();
                    }
                });
                mountObserver.observe(hostDoc.documentElement, { childList: true, subtree: true });
                mountRetryTimer = setTimeout(() => {
                    if (mountObserver) {
                        mountObserver.disconnect();
                        mountObserver = null;
                    }
                }, 15000);
            }
            return;
        }

        buildUI();

        if (!bindTavernEvents()) {
            let retries = 0;
            const retryBind = () => {
                if (disposed || retries++ >= 12) return;
                if (bindTavernEvents()) {
                    if (isOpen) debouncedRefresh();
                } else {
                    mountRetryTimer = setTimeout(retryBind, 500);
                }
            };
            mountRetryTimer = setTimeout(retryBind, 500);
        }
    }

    hostWin[CLEANUP_KEY] = teardown;

    // 显式监听 pagehide：既可在酒馆助手禁用/重载脚本时干净回收，也避免其额外注入 Proxy 清理器
    if (isEmbeddedIframe) {
        window.addEventListener('pagehide', teardown, { once: true });
    }

    if (hostDoc.readyState === 'loading') {
        addDomListener(hostDoc, 'DOMContentLoaded', mountWhenReady, { once: true });
    } else {
        mountWhenReady();
    }
})();
