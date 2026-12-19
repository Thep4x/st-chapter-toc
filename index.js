(() => {
    'use strict';

    const STORAGE_KEY = 'st_chapter_toc_prefs_v1';
    const DRAWER_ID = 'st-chapter-toc-drawer';
    const ICON_ID = 'st-chapter-toc-icon';
    const PANEL_ID = 'st-chapter-toc-panel';
    const VEIL_ID = 'st-chapter-toc-veil';
    const STYLE_ID = 'st-chapter-toc-style';
    const CLEANUP_KEY = '__stChapterTocCleanup';
    const VALID_MODES = ['left', 'right', 'float'];
    const VALID_ROLE_FILTERS = ['all', 'user', 'char'];
    const DEFAULT_PREFS = {
        mode: 'right',
        roleFilter: 'all',
        onlyHeadings: false,
        x: null,
        y: null,
        width: 340,
        height: 520,
    };

    const hostWin = resolveHostWindow();
    const hostDoc = hostWin.document;
    const isEmbeddedIframe = hostWin !== window;

    // 热重载或重复挂载前清理旧实例，避免残留监听和 DOM
    if (typeof hostWin[CLEANUP_KEY] === 'function') {
        try {
            hostWin[CLEANUP_KEY]();
        } catch (err) {
            console.warn('[ChapterTOC] 清理旧实例失败:', err);
        }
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
    let isDragging = false;
    let chatScrollEl = null;
    let searchQuery = '';
    let jumpSeq = 0;
    let savedScrollBehavior = null;
    let cachedChapters = 0;
    let boundEvents = [];
    let domListeners = [];
    let currentEntries = [];

    const prefs = loadPrefs();
    let drawerEl = null;
    let iconEl = null;
    let panelEl = null;
    let veilEl = null;
    let listEl = null;
    let searchInputEl = null;
    let userFilterBtn = null;
    let charFilterBtn = null;
    let headingFilterBtn = null;
    let statusEl = null;
    let modeButtons = {};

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
                if (VALID_ROLE_FILTERS.includes(parsed.roleFilter)) merged.roleFilter = parsed.roleFilter;
                if (typeof parsed.onlyHeadings === 'boolean') merged.onlyHeadings = parsed.onlyHeadings;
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
        if (!iconEl || typeof hostWin.getComputedStyle !== 'function') return;
        const holder = hostDoc.getElementById('top-settings-holder') || hostDoc.getElementById('top-bar');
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
        return Boolean(color && color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent');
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

    function clearMirroredSurfaceStyles() {
        if (!panelEl) return;
        panelEl.style.backgroundColor = '';
        panelEl.style.backgroundImage = '';
        for (const [styleKey] of BG_PROPS) panelEl.style[styleKey] = '';
        panelEl.style.backdropFilter = '';
        panelEl.style.webkitBackdropFilter = '';
        panelEl.style.color = '';
        panelEl.style.removeProperty('--st-ctoc-fg');
    }

    function syncPanelSurfaceStyles() {
        if (!panelEl || typeof hostWin.getComputedStyle !== 'function') return;

        // 优先镜像当前模式对应的原生栏（左侧预设栏 #left-nav-panel / 右侧角色栏 #right-nav-panel）
        const leftPanel = hostDoc.getElementById('left-nav-panel');
        const rightPanel = hostDoc.getElementById('right-nav-panel');
        const openDrawer = hostDoc.querySelector('.drawer-content.openDrawer');
        const chatEl = hostDoc.getElementById('chat');
        const preferred = prefs.mode === 'left'
            ? [leftPanel, rightPanel, openDrawer, chatEl, hostDoc.body]
            : [rightPanel, leftPanel, openDrawer, chatEl, hostDoc.body];

        const matched = pickSurfaceBg(preferred.map(readComputed));
        clearMirroredSurfaceStyles();
        if (!matched) return;

        if (isVisibleColor(matched.backgroundColor)) {
            panelEl.style.backgroundColor = matched.backgroundColor;
        }
        if (hasBgImage(matched)) {
            panelEl.style.backgroundImage = matched.backgroundImage;
            for (const [styleKey] of BG_PROPS) {
                if (matched[styleKey]) panelEl.style[styleKey] = matched[styleKey];
            }
        }
        if (matched.backdropFilter) panelEl.style.backdropFilter = matched.backdropFilter;
        if (matched.webkitBackdropFilter) panelEl.style.webkitBackdropFilter = matched.webkitBackdropFilter;
        if (isVisibleColor(matched.color)) {
            panelEl.style.color = matched.color;
            panelEl.style.setProperty('--st-ctoc-fg', matched.color);
        }
    }

    function clearBubbleVars(prefix) {
        if (!panelEl) return;
        for (const name of BUBBLE_VAR_NAMES) {
            panelEl.style.removeProperty(`--st-ctoc-${prefix}-${name}`);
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

    function syncOneBubbleRole(isUser, prefix) {
        clearBubbleVars(prefix);
        if (!panelEl || typeof hostWin.getComputedStyle !== 'function') return;

        const mesEl = hostDoc.querySelector(`#chat .mes[is_user="${isUser}"]:not(.smallSysMes)`);
        if (!mesEl) return;

        const mesBlock = mesEl.querySelector?.('.mes_block') || null;
        const mesText = mesEl.querySelector?.('.mes_text') || null;
        const mesPara = mesText?.querySelector?.('p') || null;

        // 每个节点仅调用一次 getComputedStyle，避免重复计算
        const layerStyles = [mesText, mesBlock, mesEl].filter(Boolean).map(readComputed).filter(Boolean);
        const bgCs = pickSurfaceBg(layerStyles);

        const setVar = (name, value) => panelEl.style.setProperty(`--st-ctoc-${prefix}-${name}`, value);
        const setVarOnce = (name, value) => {
            if (value && !panelEl.style.getPropertyValue(`--st-ctoc-${prefix}-${name}`)) setVar(name, value);
        };

        if (bgCs) {
            if (isVisibleColor(bgCs.backgroundColor)) setVar('bg-color', bgCs.backgroundColor);
            if (hasBgImage(bgCs)) {
                setVar('bg-image', bgCs.backgroundImage);
                for (const [styleKey, varKey] of BG_PROPS) {
                    if (bgCs[styleKey]) setVar(varKey, bgCs[styleKey]);
                }
            }
        }

        for (const cs of layerStyles) {
            const backdrop = cs.backdropFilter || cs.webkitBackdropFilter;
            if (backdrop && backdrop !== 'none') setVarOnce('backdrop', backdrop);
            if (cs.boxShadow && cs.boxShadow !== 'none') setVarOnce('shadow', cs.boxShadow);
            const borderColor = pickBorderColor(cs);
            if (borderColor) setVarOnce('border', borderColor);
        }

        // 字体颜色优先取正文段落 p，再复用已缓存的 .mes_text / .mes_block / .mes 样式
        const fgStyles = mesPara ? [readComputed(mesPara), ...layerStyles] : layerStyles;
        for (const cs of fgStyles) {
            if (isVisibleColor(cs?.color)) {
                setVar('fg', cs.color);
                break;
            }
        }
    }

    function syncBubbleStyles() {
        syncOneBubbleRole(true, 'user');
        syncOneBubbleRole(false, 'bot');
    }

    function syncSelectionHighlightColors() {
        if (!panelEl || typeof hostWin.getComputedStyle !== 'function') return;
        const probe =
            hostDoc.querySelector('#chat .mes_text') ||
            hostDoc.getElementById('chat') ||
            hostDoc.body;
        if (!probe) return;

        try {
            const sel = hostWin.getComputedStyle(probe, '::selection');
            if (isVisibleColor(sel?.backgroundColor)) {
                panelEl.style.setProperty('--st-ctoc-mark-bg', sel.backgroundColor);
                if (isVisibleColor(sel?.color)) {
                    panelEl.style.setProperty('--st-ctoc-mark-fg', sel.color);
                }
            } else {
                panelEl.style.removeProperty('--st-ctoc-mark-bg');
                panelEl.style.removeProperty('--st-ctoc-mark-fg');
            }
        } catch (_) {
            // 不支持伪元素样式探测时自动回退 CSS Highlight/HighlightText
        }
    }

    // ─── Markdown 小说目录解析与全文检索索引 ─────────────────────────────────

    const TAG_BLOCK_RE = new RegExp('<(style|script)\\b[^>]*>[\\s\\S]*?<\\/\\1>', 'gi');
    const THINK_BLOCK_RE = new RegExp('<(think|thought)\\b[^>]*>[\\s\\S]*?<\\/\\1>', 'gi');
    const THINK_OPEN_RE = /<(think|thought)\b[^>]*>/i;
    const HTML_COMMENT_RE = new RegExp('<' + '!--[\\s\\S]*?-->', 'g');
    const HTML_TAG_RE = /<[^>]+>/g;
    const ATX_HEADING_RE = /^[ \t]*(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?$/;
    const BLOCKQUOTE_RE = /^[ \t]*>[ \t]?(.*)$/;
    const FENCE_MARKER_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;
    const FENCE_BLOCK_RE = /```[\s\S]*?(?:```|$)/g;

    function stripNonVisibleBlocks(raw) {
        let s = String(raw ?? '').replace(/^\uFEFF/, '');
        s = s.replace(HTML_COMMENT_RE, '');
        s = s.replace(TAG_BLOCK_RE, '');
        s = s.replace(THINK_BLOCK_RE, '');

        let pendingThink = false;
        const openThink = THINK_OPEN_RE.exec(s);
        if (openThink) {
            const before = s.slice(0, openThink.index);
            if (!before.trim()) {
                pendingThink = true;
                s = '';
            } else {
                s = before;
            }
        }

        const unclosedComment = s.indexOf('<' + '!--');
        if (unclosedComment !== -1) {
            s = s.slice(0, unclosedComment);
        }

        return { text: s, pendingThink };
    }

    function decodeBasicEntities(text) {
        return text
            .replace(/&nbsp;/gi, ' ')
            .replace(/&lt;/gi, '<')
            .replace(/&gt;/gi, '>')
            .replace(/&quot;/gi, '"')
            .replace(/&#39;|&apos;/gi, "'")
            .replace(/&amp;/gi, '&');
    }

    function stripInlineMarkdown(text) {
        let s = String(text ?? '');
        s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
        s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
        s = s.replace(/`([^`]+)`/g, '$1');
        s = s.replace(/\*\*\*([^*\n]+)\*\*\*/g, '$1');
        s = s.replace(/\*\*([^*\n]+)\*\*/g, '$1');
        s = s.replace(/\*([^*\n]+)\*/g, '$1');
        s = s.replace(/~~([^~\n]+)~~/g, '$1');
        s = s.replace(/(^|[\s(（【\[])__([^_\n]+)__(?=[\s)）】\],.;:!?。，；：！？]|$)/g, '$1$2');
        s = s.replace(/(^|[\s(（【\[])_([^_\n]+)_(?=[\s)）】\],.;:!?。，；：！？]|$)/g, '$1$2');
        return s;
    }

    function truncateText(text, maxLen) {
        const s = String(text ?? '').trim();
        if (s.length <= maxLen) return s;
        return s.slice(0, maxLen).trimEnd() + '…';
    }

    function toPlainLines(raw) {
        let s = String(raw ?? '');
        s = s.replace(TAG_BLOCK_RE, ' ');
        s = s.replace(HTML_COMMENT_RE, ' ');
        s = s.replace(/<br\s*\/?>/gi, '\n');
        s = s.replace(/<\/(?:p|div|li|h[1-6]|blockquote)>/gi, '\n');
        s = s.replace(HTML_TAG_RE, '');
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

    function findFirstHeadingLine(lines) {
        let fenceChar = '';
        let fenceLen = 0;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const fm = FENCE_MARKER_RE.exec(line);
            if (fm) {
                const marker = fm[1];
                if (!fenceChar) {
                    fenceChar = marker[0];
                    fenceLen = marker.length;
                } else if (marker[0] === fenceChar && marker.length >= fenceLen) {
                    fenceChar = '';
                    fenceLen = 0;
                }
                continue;
            }
            if (fenceChar) continue;

            const hm = ATX_HEADING_RE.exec(line.trimEnd());
            if (hm) {
                return { lineIndex: i, level: hm[1].length, rawTitle: hm[2] };
            }
        }
        return null;
    }

    function hasMessageMedia(msg) {
        return Boolean(msg?.extra?.image || (Array.isArray(msg?.extra?.media) && msg.extra.media.length > 0));
    }

    function parseFloorEntry(message, index) {
        const msg = message || {};
        const isUser = Boolean(msg.is_user);
        const isSystem = Boolean(msg.is_system);
        const sender = String(msg.name || (isUser ? '我' : '角色'));
        const rawMes = String(msg.mes ?? '');
        const hasMedia = hasMessageMedia(msg);
        const { text: stripped, pendingThink } = stripNonVisibleBlocks(rawMes);

        let hasHeading = false;
        let headingLevel = 0;
        let title = sender;
        let detail = '';
        let detailSource = 'text';

        if (pendingThink && !stripped) {
            detail = '（思考中…）';
        } else if (stripped) {
            const lines = stripped.split(/\r?\n/);
            // 扫描全文，提取文章内第一个 Markdown 标题（忽略代码块内注释行）
            const heading = findFirstHeadingLine(lines);
            if (heading) {
                hasHeading = true;
                headingLevel = heading.level;
                const cleanHeading = stripInlineMarkdown(heading.rawTitle).trim();
                title = cleanHeading || heading.rawTitle.trim();

                let idx = heading.lineIndex + 1;
                while (idx < lines.length && lines[idx].trim() === '') idx++;

                if (idx < lines.length && BLOCKQUOTE_RE.test(lines[idx])) {
                    const quoteLines = [];
                    while (idx < lines.length) {
                        const qm = BLOCKQUOTE_RE.exec(lines[idx]);
                        if (!qm) break;
                        let content = qm[1];
                        while (BLOCKQUOTE_RE.test(content)) {
                            content = content.replace(BLOCKQUOTE_RE, '$1');
                        }
                        quoteLines.push(stripInlineMarkdown(content).trim());
                        idx++;
                    }
                    while (quoteLines.length && quoteLines[0] === '') quoteLines.shift();
                    while (quoteLines.length && quoteLines[quoteLines.length - 1] === '') quoteLines.pop();
                    if (quoteLines.length > 0) {
                        detailSource = 'quote';
                        detail = truncateText(quoteLines.join('\n'), 260);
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
                    detailSource = 'text';
                }
            } else {
                detail = extractPlainPreview(stripped, 180);
                detailSource = 'text';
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
            hasHeading,
            headingLevel,
            title,
            titleLower: title.toLowerCase(),
            detail,
            detailSource,
        };
    }

    function buildSearchSnippet(sourceText, queryLower) {
        const text = String(sourceText ?? '');
        const lower = text.toLowerCase();
        const pos = lower.indexOf(queryLower);
        if (pos === -1) return '';

        const start = Math.max(0, pos - 40);
        const end = Math.min(text.length, pos + queryLower.length + 96);
        let snippet = text.slice(start, end).replace(/\s+/g, ' ').trim();
        if (start > 0) snippet = '…' + snippet;
        if (end < text.length) snippet = snippet + '…';
        return snippet;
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

    function makeButton({ className, iconClass, label, title, onClick }) {
        const btn = hostDoc.createElement('button');
        btn.type = 'button';
        btn.className = className;
        btn.title = title;
        btn.setAttribute('aria-label', title);
        if (iconClass) {
            const icon = hostDoc.createElement('i');
            icon.className = iconClass;
            btn.appendChild(icon);
        } else {
            btn.textContent = label;
        }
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

    function syncFilterButtonsUI() {
        userFilterBtn?.classList.toggle('is-active', prefs.roleFilter === 'user');
        charFilterBtn?.classList.toggle('is-active', prefs.roleFilter === 'char');
        headingFilterBtn?.classList.toggle('is-active', prefs.onlyHeadings);
    }

    function buildUI() {
        // 顶栏入口按钮：不加 .drawer-toggle 以免卷入酒馆原生互斥逻辑，通过运行时测量对齐其他图标尺寸
        drawerEl = hostDoc.createElement('div');
        drawerEl.id = DRAWER_ID;
        drawerEl.className = 'drawer';

        const toggleWrap = hostDoc.createElement('div');
        toggleWrap.className = 'drawer-header st-ctoc-toggle';
        toggleWrap.title = '章节目录 (Chapter TOC)';

        iconEl = hostDoc.createElement('div');
        iconEl.id = ICON_ID;
        iconEl.className = 'drawer-icon fa-solid fa-list-ol fa-fw closedIcon';
        iconEl.setAttribute('role', 'button');
        iconEl.setAttribute('tabindex', '0');
        iconEl.setAttribute('aria-label', '章节目录');
        toggleWrap.appendChild(iconEl);
        drawerEl.appendChild(toggleWrap);

        addDomListener(toggleWrap, 'click', (e) => {
            e.stopPropagation();
            setOpen(!isOpen);
        });
        addDomListener(iconEl, 'keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setOpen(!isOpen);
            }
        });

        // 目录主面板
        panelEl = hostDoc.createElement('aside');
        panelEl.id = PANEL_ID;
        panelEl.setAttribute('aria-label', '小说章节目录');

        // 顶栏（兼悬浮拖拽手柄）
        const header = hostDoc.createElement('div');
        header.className = 'st-ctoc-header';

        const titleWrap = hostDoc.createElement('div');
        titleWrap.className = 'st-ctoc-title-wrap';
        const titleIcon = hostDoc.createElement('i');
        titleIcon.className = 'fa-solid fa-book-open';
        const titleText = hostDoc.createElement('span');
        titleText.className = 'st-ctoc-title-text';
        titleText.textContent = '章节目录';
        titleWrap.appendChild(titleIcon);
        titleWrap.appendChild(titleText);

        const actions = hostDoc.createElement('div');
        actions.className = 'st-ctoc-actions';

        modeButtons = {
            left: makeIconButton('fa-solid fa-table-columns fa-flip-horizontal', '替代左侧预设栏显示', () => setMode('left')),
            float: makeIconButton('fa-solid fa-up-down-left-right', '悬浮可拖拽模式', () => setMode('float')),
            right: makeIconButton('fa-solid fa-table-columns', '替代右侧角色栏显示', () => setMode('right')),
        };
        actions.appendChild(modeButtons.left);
        actions.appendChild(modeButtons.float);
        actions.appendChild(modeButtons.right);

        const sep = hostDoc.createElement('span');
        sep.className = 'st-ctoc-sep';
        actions.appendChild(sep);

        actions.appendChild(makeIconButton('fa-solid fa-rotate-right', '刷新目录', () => refreshList()));
        actions.appendChild(makeIconButton('fa-solid fa-xmark', '关闭', () => setOpen(false)));

        header.appendChild(titleWrap);
        header.appendChild(actions);
        panelEl.appendChild(header);

        // 搜索与紧凑筛选栏：输入框、U（仅用户）、C（仅角色）、#（仅章节）
        const toolbar = hostDoc.createElement('div');
        toolbar.className = 'st-ctoc-toolbar';

        searchInputEl = hostDoc.createElement('input');
        searchInputEl.type = 'search';
        searchInputEl.className = 'st-ctoc-search text_pole';
        searchInputEl.placeholder = '搜索全文 / 楼层号…';
        addDomListener(searchInputEl, 'input', () => {
            clearTimeout(searchTimer);
            const nextQuery = searchInputEl.value.trim().toLowerCase();
            if (!nextQuery) {
                searchQuery = '';
                renderList();
                return;
            }
            searchTimer = setTimeout(() => {
                searchTimer = null;
                searchQuery = nextQuery;
                renderList();
            }, 60);
        });

        userFilterBtn = makeFilterButton('U', '仅显示用户楼层 (User)', () => {
            prefs.roleFilter = prefs.roleFilter === 'user' ? 'all' : 'user';
            syncFilterButtonsUI();
            savePrefs();
            renderList();
        });
        charFilterBtn = makeFilterButton('C', '仅显示角色楼层 (Character)', () => {
            prefs.roleFilter = prefs.roleFilter === 'char' ? 'all' : 'char';
            syncFilterButtonsUI();
            savePrefs();
            renderList();
        });
        headingFilterBtn = makeFilterButton('#', '仅显示包含 Markdown 标题的章节', () => {
            prefs.onlyHeadings = !prefs.onlyHeadings;
            syncFilterButtonsUI();
            savePrefs();
            renderList();
        });
        syncFilterButtonsUI();

        toolbar.appendChild(searchInputEl);
        toolbar.appendChild(userFilterBtn);
        toolbar.appendChild(charFilterBtn);
        toolbar.appendChild(headingFilterBtn);
        panelEl.appendChild(toolbar);

        // 目录列表容器（事件委托，轻量高效）
        listEl = hostDoc.createElement('div');
        listEl.className = 'st-ctoc-list';
        addDomListener(listEl, 'click', (e) => {
            const item = e.target.closest?.('.st-ctoc-item');
            if (!item || !listEl.contains(item)) return;
            const mesid = Number(item.dataset.mesid);
            if (Number.isInteger(mesid) && mesid >= 0) {
                jumpToFloor(mesid);
            }
        });
        panelEl.appendChild(listEl);

        // 底部状态与快速定位
        const footer = hostDoc.createElement('div');
        footer.className = 'st-ctoc-footer';
        statusEl = hostDoc.createElement('span');
        statusEl.textContent = '共 0 楼';

        const footerActions = hostDoc.createElement('div');
        footerActions.className = 'st-ctoc-footer-actions';
        footerActions.appendChild(makeIconButton('fa-solid fa-angles-up', '跳到 0 楼', () => {
            if (currentEntries.length > 0) jumpToFloor(0);
        }));
        footerActions.appendChild(makeIconButton('fa-solid fa-crosshairs', '定位当前阅读楼层', () => {
            syncActiveFloor();
            scrollTocToActive();
        }));
        footerActions.appendChild(makeIconButton('fa-solid fa-angles-down', '跳到最新楼层', () => {
            if (currentEntries.length > 0) jumpToFloor(currentEntries[currentEntries.length - 1].index);
        }));

        footer.appendChild(statusEl);
        footer.appendChild(footerActions);
        panelEl.appendChild(footer);

        // Escape 仅在焦点位于面板内时关闭，不干扰酒馆弹窗
        addDomListener(panelEl, 'keydown', (e) => {
            if (e.key === 'Escape' && isOpen) {
                e.stopPropagation();
                setOpen(false);
            }
        });

        bindFloatDrag(header);
        bindFloatResizeObserver();

        // 若用户在替换模式下主动点击原左侧/右侧图标，关闭目录面板；若原生栏本已打开则拦截本次点击以避免误关
        // 同时监听楼层隐藏/取消隐藏按钮点击（酒馆 hideChatMessageRange 不触发 eventSource 事件）
        addDomListener(hostDoc, 'click', (e) => {
            if (!isOpen || !e.target?.closest) return;
            if (e.target.closest('.mes_hide, .mes_unhide')) {
                debouncedRefresh();
                return;
            }
            if (prefs.mode === 'float') return;
            const isLeft = prefs.mode === 'left';
            const iconSelector = isLeft ? '#leftNavDrawerIcon' : '#rightNavDrawerIcon';
            if (!e.target.closest(iconSelector)) return;
            const nativePanel = hostDoc.getElementById(isLeft ? 'left-nav-panel' : 'right-nav-panel');
            if (nativePanel?.classList?.contains('openDrawer')) {
                e.stopPropagation();
                e.preventDefault();
            }
            setOpen(false);
        }, true);

        addDomListener(hostWin, 'resize', () => {
            syncTopIconMetrics();
            if (isOpen) {
                syncPanelSurfaceStyles();
                syncBubbleStyles();
                if (prefs.mode === 'float') {
                    applyFloatBounds();
                }
            }
        });

        // 挂载到酒馆 DOM；气泡与选中配色同步推迟到首次打开时执行
        const holder = hostDoc.getElementById('top-settings-holder') || hostDoc.getElementById('top-bar');
        holder.appendChild(drawerEl);
        hostDoc.body.appendChild(panelEl);

        syncTopIconMetrics();
        applyModeUI();
    }

    function bindFloatDrag(handle) {
        let startX = 0;
        let startY = 0;
        let origLeft = 0;
        let origTop = 0;
        let activePointerId = null;

        addDomListener(handle, 'pointerdown', (e) => {
            if (prefs.mode !== 'float') return;
            if (e.button !== 0 && e.pointerType === 'mouse') return;
            if (e.target.closest?.('button, input, select, textarea, a')) return;

            const rect = panelEl.getBoundingClientRect();
            isDragging = true;
            activePointerId = e.pointerId;
            startX = e.clientX;
            startY = e.clientY;
            origLeft = rect.left;
            origTop = rect.top;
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
            const vw = hostWin.innerWidth || 1280;
            const vh = hostWin.innerHeight || 720;
            const rect = panelEl.getBoundingClientRect();
            const maxLeft = Math.max(0, vw - Math.min(rect.width, vw - 40));
            const maxTop = Math.max(0, vh - 44);
            const nextLeft = clamp(origLeft + (e.clientX - startX), 0, maxLeft);
            const nextTop = clamp(origTop + (e.clientY - startY), 0, maxTop);
            panelEl.style.left = `${Math.round(nextLeft)}px`;
            panelEl.style.top = `${Math.round(nextTop)}px`;
            prefs.x = Math.round(nextLeft);
            prefs.y = Math.round(nextTop);
        });

        function endDrag(e) {
            if (!isDragging || (e && e.pointerId !== undefined && e.pointerId !== activePointerId)) return;
            isDragging = false;
            activePointerId = null;
            panelEl.classList.remove('st-ctoc-dragging');
            savePrefs();
        }

        addDomListener(handle, 'pointerup', endDrag);
        addDomListener(handle, 'pointercancel', endDrag);
    }

    function bindFloatResizeObserver() {
        if (typeof hostWin.ResizeObserver !== 'function') return;
        panelResizeObserver = new hostWin.ResizeObserver(() => {
            if (!isOpen || prefs.mode !== 'float' || isDragging) return;
            const w = Math.round(panelEl.offsetWidth);
            const h = Math.round(panelEl.offsetHeight);
            if (w < 240 || h < 220) return;
            if (w === prefs.width && h === prefs.height) return;
            clearTimeout(resizeSaveTimer);
            resizeSaveTimer = setTimeout(() => {
                if (!disposed && isOpen && prefs.mode === 'float') {
                    prefs.width = Math.round(panelEl.offsetWidth);
                    prefs.height = Math.round(panelEl.offsetHeight);
                    savePrefs();
                }
            }, 220);
        });
        panelResizeObserver.observe(panelEl);
    }

    function applyFloatBounds() {
        const vw = hostWin.innerWidth || 1280;
        const vh = hostWin.innerHeight || 720;
        const width = clamp(prefs.width || 340, 240, Math.max(240, vw - 12));
        const height = clamp(prefs.height || 520, 220, Math.max(220, vh - 12));
        const defaultLeft = Math.max(12, vw - width - 24);
        const defaultTop = clamp(56, 12, Math.max(12, vh - height - 12));
        const left = clamp(prefs.x ?? defaultLeft, 0, Math.max(0, vw - Math.min(width, vw - 40)));
        const top = clamp(prefs.y ?? defaultTop, 0, Math.max(0, vh - 44));

        panelEl.style.width = `${Math.round(width)}px`;
        panelEl.style.height = `${Math.round(height)}px`;
        panelEl.style.left = `${Math.round(left)}px`;
        panelEl.style.top = `${Math.round(top)}px`;
        panelEl.style.right = 'auto';
        panelEl.style.bottom = 'auto';
    }

    function clearFloatInlineStyles() {
        for (const key of FLOAT_STYLE_KEYS) panelEl.style[key] = '';
    }

    function applyModeUI() {
        if (!panelEl) return;
        panelEl.classList.remove('st-ctoc-mode-left', 'st-ctoc-mode-right', 'st-ctoc-mode-float');
        panelEl.classList.add(`st-ctoc-mode-${prefs.mode}`);

        for (const [m, btn] of Object.entries(modeButtons)) {
            btn.classList.toggle('is-active', m === prefs.mode);
        }

        if (prefs.mode === 'float') {
            applyFloatBounds();
        } else {
            clearFloatInlineStyles();
        }

        if (isOpen) {
            syncPanelSurfaceStyles();
        }
        syncBodyReplaceClasses();
    }

    function syncBodyReplaceClasses() {
        const body = hostDoc.body;
        if (!body) return;
        body.classList.toggle('st-ctoc-replace-left', isOpen && prefs.mode === 'left');
        body.classList.toggle('st-ctoc-replace-right', isOpen && prefs.mode === 'right');
    }

    function setMode(nextMode) {
        if (!VALID_MODES.includes(nextMode) || prefs.mode === nextMode) return;
        prefs.mode = nextMode;
        savePrefs();
        applyModeUI();
    }

    function setOpen(nextOpen) {
        if (!panelEl || !iconEl) return;
        isOpen = Boolean(nextOpen);
        panelEl.classList.toggle('st-ctoc-open', isOpen);
        iconEl.classList.toggle('openIcon', isOpen);
        iconEl.classList.toggle('closedIcon', !isOpen);
        syncBodyReplaceClasses();

        if (isOpen) {
            syncTopIconMetrics();
            syncPanelSurfaceStyles();
            if (prefs.mode === 'float') {
                applyFloatBounds();
            }
            attachChatScrollListener();
            refreshList();
            scrollTocToActive();
        } else {
            detachChatScrollListener();
            // 面板关闭且未在搜索时释放全文检索字符串缓存，降低超长对话空闲内存占用
            if (!searchQuery) {
                for (let i = 0; i < currentEntries.length; i++) {
                    currentEntries[i].fullPlainText = null;
                    currentEntries[i].fullPlainLower = null;
                }
            }
        }
    }

    // ─── 目录渲染、全文搜索与实时同步 ───────────────────────────────────────

    function refreshList() {
        syncBubbleStyles();
        syncSelectionHighlightColors();
        const ctx = getContext();
        const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
        const prevEntries = currentEntries;
        let chapters = 0;

        // 按消息关键字段增量复用未变化楼层的解析结果（含懒加载全文索引缓存）
        currentEntries = chat.map((msg, i) => {
            const m = msg || {};
            const isUser = Boolean(m.is_user);
            const isSystem = Boolean(m.is_system);
            const sender = String(m.name || (isUser ? '我' : '角色'));
            const rawMes = String(m.mes ?? '');
            const hasMedia = hasMessageMedia(m);
            const prev = prevEntries[i];
            const entry =
                prev &&
                prev.index === i &&
                prev.rawMes === rawMes &&
                prev.isUser === isUser &&
                prev.isSystem === isSystem &&
                prev.sender === sender &&
                prev.hasMedia === hasMedia
                    ? prev
                    : parseFloorEntry(m, i);
            if (entry.hasHeading) chapters++;
            return entry;
        });
        cachedChapters = chapters;
        if (activeMesId !== null && activeMesId >= currentEntries.length) {
            activeMesId = null;
        }
        if (flashTarget && flashTarget.isConnected === false) {
            clearFlashHighlight();
        }
        renderList();
        syncActiveFloor();
    }

    function matchEntry(entry, queryLower, numericTarget) {
        if (prefs.roleFilter === 'user' && !entry.isUser) return null;
        if (prefs.roleFilter === 'char' && entry.isUser) return null;
        if (prefs.onlyHeadings && !entry.hasHeading) return null;

        if (!queryLower) {
            return { entry, isFloorMatch: false, snippet: null };
        }

        const isFloorMatch = numericTarget !== null && entry.index === numericTarget;
        const titleHit = entry.titleLower.includes(queryLower);
        const senderHit = entry.senderLower.includes(queryLower);

        const plain = getFullPlainText(entry);
        const plainHit = entry.fullPlainLower.includes(queryLower);

        if (!isFloorMatch && !titleHit && !senderHit && !plainHit) {
            return null;
        }

        const snippet = plainHit ? buildSearchSnippet(plain, queryLower) : null;

        return { entry, isFloorMatch, snippet };
    }

    function renderList() {
        if (!listEl || !statusEl) return;
        const queryLower = searchQuery;
        const numericTarget = queryLower && /^\d+$/.test(queryLower) ? Number(queryLower) : null;

        const matches = [];
        for (let i = 0; i < currentEntries.length; i++) {
            const hit = matchEntry(currentEntries[i], queryLower, numericTarget);
            if (hit) matches.push(hit);
        }

        // 数字搜索时将精确匹配的楼层置顶，方便直接跳转
        if (numericTarget !== null && matches.length > 1) {
            matches.sort((a, b) => {
                if (a.isFloorMatch !== b.isFloorMatch) return a.isFloorMatch ? -1 : 1;
                return a.entry.index - b.entry.index;
            });
        }

        const total = currentEntries.length;
        const shown = matches.length;

        const frag = hostDoc.createDocumentFragment();
        if (matches.length === 0) {
            const empty = hostDoc.createElement('div');
            empty.className = 'st-ctoc-empty';
            if (currentEntries.length === 0) {
                empty.textContent = '当前暂无聊天楼层';
            } else if (queryLower) {
                empty.textContent = '未找到匹配的楼层或文本';
            } else if (prefs.onlyHeadings) {
                empty.textContent = '当前筛选下没有以 Markdown 标题开头的章节';
            } else {
                empty.textContent = '当前筛选下暂无楼层';
            }
            frag.appendChild(empty);
        } else {
            for (const { entry, isFloorMatch, snippet } of matches) {
                const item = hostDoc.createElement('button');
                item.type = 'button';
                item.className = 'st-ctoc-item';
                item.dataset.mesid = String(entry.index);
                item.classList.add(entry.isUser ? 'is-user' : 'is-assistant');
                if (entry.hasHeading) {
                    item.classList.add('is-heading');
                    item.dataset.level = String(entry.headingLevel);
                }
                if (entry.isSystem) item.classList.add('is-hidden-mes');
                if (activeMesId === entry.index) item.classList.add('is-active');

                const head = hostDoc.createElement('div');
                head.className = 'st-ctoc-item-head';

                const floor = hostDoc.createElement('span');
                floor.className = 'st-ctoc-floor';
                if (isFloorMatch) floor.classList.add('is-floor-match');
                floor.textContent = `#${entry.index}`;
                head.appendChild(floor);

                const title = hostDoc.createElement('span');
                title.className = 'st-ctoc-item-title';
                title.title = entry.title;
                if (queryLower) {
                    appendHighlightedText(title, entry.title, queryLower);
                } else {
                    title.textContent = entry.title;
                }
                head.appendChild(title);

                if (entry.isSystem) {
                    const badge = hostDoc.createElement('span');
                    badge.className = 'st-ctoc-badge';
                    badge.textContent = '隐';
                    badge.title = '该楼层对 AI 隐藏';
                    head.appendChild(badge);
                } else if (entry.hasHeading) {
                    const badge = hostDoc.createElement('span');
                    badge.className = 'st-ctoc-badge';
                    badge.textContent = `H${entry.headingLevel}`;
                    head.appendChild(badge);
                }

                const detail = hostDoc.createElement('div');
                detail.className = 'st-ctoc-item-detail';
                if (queryLower && snippet !== null) {
                    appendHighlightedText(detail, snippet, queryLower);
                } else {
                    if (entry.detailSource === 'quote') {
                        detail.classList.add('is-quote');
                    }
                    if (queryLower) {
                        appendHighlightedText(detail, entry.detail, queryLower);
                    } else {
                        detail.textContent = entry.detail;
                    }
                }

                item.appendChild(head);
                item.appendChild(detail);
                frag.appendChild(item);
            }
        }

        listEl.replaceChildren(frag);
        const filterPart = shown !== total ? `（匹配 ${shown}）` : '';
        statusEl.textContent = `共 ${total} 楼 · ${cachedChapters} 章${filterPart}`;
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
        if (!isOpen || scrollRaf !== null) return;
        scrollRaf = hostWin.requestAnimationFrame(() => {
            scrollRaf = null;
            syncActiveFloor();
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

    function syncActiveFloor() {
        const chatEl = hostDoc.getElementById('chat');
        if (!chatEl || !listEl) return;
        const mesNodes = chatEl.querySelectorAll('.mes[mesid]');
        if (!mesNodes.length) return;

        const containerRect = chatEl.getBoundingClientRect();
        const anchorY = containerRect.top + Math.min(140, containerRect.height * 0.25);
        let chosen = null;

        for (let i = 0; i < mesNodes.length; i++) {
            const node = mesNodes[i];
            const rect = node.getBoundingClientRect();
            if (rect.height === 0 && rect.width === 0) continue;
            if (rect.bottom > anchorY) {
                chosen = Number(node.getAttribute('mesid'));
                break;
            }
            chosen = Number(node.getAttribute('mesid'));
        }

        if (!Number.isInteger(chosen) || chosen === activeMesId) return;
        activeMesId = chosen;
        updateActiveHighlight();
    }

    function updateActiveHighlight() {
        if (!listEl) return;
        const prev = listEl.querySelector('.st-ctoc-item.is-active');
        if (prev) prev.classList.remove('is-active');
        if (activeMesId === null) return;
        const next = listEl.querySelector(`.st-ctoc-item[data-mesid="${activeMesId}"]`);
        if (next) next.classList.add('is-active');
    }

    function scrollTocToActive() {
        if (!listEl || activeMesId === null) return;
        const activeEl = listEl.querySelector(`.st-ctoc-item[data-mesid="${activeMesId}"]`);
        if (activeEl) {
            activeEl.scrollIntoView({ block: 'nearest' });
        }
    }

    // ─── 无滚动等待的瞬时淡入淡出跳转 ────────────────────────────────────────

    function waitMs(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function restoreScrollBehaviorNow() {
        if (!savedScrollBehavior) return;
        savedScrollBehavior.el.style.scrollBehavior = savedScrollBehavior.value;
        savedScrollBehavior = null;
    }

    function probeChatSurfaceColor(chatEl) {
        if (typeof hostWin.getComputedStyle !== 'function') return '';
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

        const surfaceBg = probeChatSurfaceColor(chatEl);
        if (surfaceBg) {
            veilEl.style.backgroundColor = surfaceBg;
        } else {
            veilEl.style.backgroundColor = '';
        }
        return veilEl;
    }

    async function hideJumpVeil(mySeq) {
        if (!veilEl || mySeq !== jumpSeq) return;
        veilEl.style.transition = 'opacity 260ms ease-out';
        veilEl.style.opacity = '0';
        await waitMs(270);
        if (!disposed && mySeq === jumpSeq && veilEl) {
            veilEl.style.display = 'none';
            veilEl.style.transition = '';
        }
    }

    function waitNextFrame() {
        if (typeof hostWin.requestAnimationFrame === 'function') {
            return new Promise((resolve) => hostWin.requestAnimationFrame(() => resolve()));
        }
        return waitMs(16);
    }

    function waitForMoreMessagesLoaded(ctx, timeoutMs = 350) {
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
                try {
                    if (typeof eventSource.removeListener === 'function') {
                        eventSource.removeListener(evName, finish);
                    } else if (typeof eventSource.off === 'function') {
                        eventSource.off(evName, finish);
                    }
                } catch (_) {
                    // 忽略移除异常
                }
                resolve();
            };
            const timer = setTimeout(finish, timeoutMs);
            eventSource.on(evName, finish);
        });
    }

    async function loadFloorIntoDOM(mesid, mySeq) {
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
            const showMoreBtn = hostDoc.getElementById('show_more_messages');
            const firstMes = hostDoc.querySelector('#chat .mes[mesid]');
            const firstId = firstMes ? Number(firstMes.getAttribute('mesid')) : NaN;
            if (!showMoreBtn || (Number.isFinite(firstId) && firstId <= mesid)) break;

            const loadedPromise = waitForMoreMessagesLoaded(ctx, 350);
            showMoreBtn.click();
            await loadedPromise;
            await waitNextFrame();
            if (disposed || mySeq !== jumpSeq) return null;

            target = hostDoc.querySelector(`#chat .mes[mesid="${mesid}"]`);
            if (target) return target;

            const nextFirstMes = hostDoc.querySelector('#chat .mes[mesid]');
            const nextFirstId = nextFirstMes ? Number(nextFirstMes.getAttribute('mesid')) : NaN;
            if (Number.isFinite(firstId) && Number.isFinite(nextFirstId) && nextFirstId >= firstId) {
                stallCount++;
                if (stallCount >= 4) break;
            } else {
                stallCount = 0;
            }
        }

        return hostDoc.querySelector(`#chat .mes[mesid="${mesid}"]`);
    }

    function clearFlashHighlight() {
        clearTimeout(flashTimer);
        flashTimer = null;
        if (flashTarget) {
            flashTarget.classList.remove('st-ctoc-flash');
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
        if ((hostWin.innerWidth || 1280) <= 1000 && prefs.mode !== 'float') {
            setOpen(false);
        }

        const mySeq = ++jumpSeq;
        const veil = ensureJumpVeil(chatEl);

        try {
            // 1. 使用与当前正文背景同色的轻柔遮罩淡入（避免改写 #chat opacity 触发 backdrop-filter 闪跳）
            veil.style.transition = '';
            veil.style.opacity = '0';
            veil.style.display = 'block';
            void veil.offsetWidth;
            veil.style.transition = 'opacity 110ms ease-out';
            veil.style.opacity = '0.62';
            await waitMs(115);
            if (disposed || mySeq !== jumpSeq) return;

            // 2. 如目标楼层尚未渲染，在柔和遮罩期间按批次顺序静默加载
            const target = await loadFloorIntoDOM(mesid, mySeq);
            if (disposed || mySeq !== jumpSeq) return;

            if (!target) {
                await hideJumpVeil(mySeq);
                if (!disposed && mySeq === jumpSeq) {
                    notifyInfo(`未能定位到第 #${mesid} 楼，可能尚未渲染或索引无效`);
                }
                return;
            }

            const style = hostWin.getComputedStyle?.(target);
            if (style && style.display === 'none') {
                await hideJumpVeil(mySeq);
                if (!disposed && mySeq === jumpSeq) {
                    notifyInfo(`第 #${mesid} 楼当前被隐藏，无法滚动定位`);
                }
                return;
            }

            // 3. 绕过 smooth 滚动，瞬时定位到目标楼层
            if (!savedScrollBehavior || savedScrollBehavior.el !== chatEl) {
                restoreScrollBehaviorNow();
                savedScrollBehavior = { el: chatEl, value: chatEl.style.scrollBehavior };
            }
            chatEl.style.scrollBehavior = 'auto';
            const elRect = target.getBoundingClientRect();
            const chatRect = chatEl.getBoundingClientRect();
            const scrollTop = Math.max(0, elRect.top - chatRect.top + chatEl.scrollTop - 10);
            chatEl.scrollTop = scrollTop;
            restoreScrollBehaviorNow();

            activeMesId = mesid;
            updateActiveHighlight();

            // 4. 柔和淡出遮罩，并对目标楼层施加极淡的背景提示（跟踪定时器防止连点提前清除）
            clearFlashHighlight();
            flashTarget = target;
            void target.offsetWidth;
            target.classList.add('st-ctoc-flash');
            flashTimer = setTimeout(clearFlashHighlight, 1250);

            await hideJumpVeil(mySeq);
        } catch (err) {
            console.warn('[ChapterTOC] 跳转楼层异常:', err);
            restoreScrollBehaviorNow();
            await hideJumpVeil(mySeq);
        }
    }

    // ─── 酒馆事件绑定与生命周期 ──────────────────────────────────────────────

    function bindTavernEvents() {
        const ctx = getContext();
        const eventSource = ctx?.eventSource;
        const et = ctx?.event_types;
        if (!eventSource || !et || typeof eventSource.on !== 'function') return false;

        const names = [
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
        ].filter(Boolean);

        for (const name of names) {
            let handler;
            if (name === et.CHAT_CHANGED || name === et.CHAT_LOADED) {
                handler = () => {
                    activeMesId = null;
                    currentEntries = [];
                    cachedChapters = 0;
                    clearFlashHighlight();
                    if (isOpen) {
                        attachChatScrollListener();
                        syncPanelSurfaceStyles();
                    }
                    debouncedRefresh();
                };
            } else if (name === et.MORE_MESSAGES_LOADED) {
                handler = () => {
                    if (isOpen && !disposed) {
                        syncBubbleStyles();
                        syncActiveFloor();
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
        disposed = true;
        jumpSeq++;
        clearTimeout(refreshTimer);
        clearTimeout(searchTimer);
        clearTimeout(resizeSaveTimer);
        clearTimeout(mountRetryTimer);
        clearFlashHighlight();
        detachChatScrollListener();
        restoreScrollBehaviorNow();

        if (mountObserver) {
            mountObserver.disconnect();
            mountObserver = null;
        }
        if (panelResizeObserver) {
            panelResizeObserver.disconnect();
            panelResizeObserver = null;
        }

        for (const { eventSource, name, handler } of boundEvents) {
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
        panelEl?.remove();
        veilEl?.remove();
        veilEl = null;

        if (isEmbeddedIframe) {
            hostDoc.getElementById(STYLE_ID)?.remove();
        }

        if (hostWin[CLEANUP_KEY] === teardown) {
            delete hostWin[CLEANUP_KEY];
        }
    }

    function mountWhenReady() {
        if (disposed) return;
        const holder = hostDoc.getElementById('top-settings-holder') || hostDoc.getElementById('top-bar');
        if (!holder || !hostDoc.body) {
            if (!mountObserver && typeof hostWin.MutationObserver === 'function') {
                mountObserver = new hostWin.MutationObserver(() => {
                    const readyHolder = hostDoc.getElementById('top-settings-holder') || hostDoc.getElementById('top-bar');
                    if (readyHolder && hostDoc.body) {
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
                if (!bindTavernEvents()) {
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
