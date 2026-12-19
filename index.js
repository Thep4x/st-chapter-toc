(() => {
    'use strict';

    const STORAGE_KEY = 'st_chapter_toc_prefs_v1';
    const DRAWER_ID = 'st-chapter-toc-drawer';
    const ICON_ID = 'st-chapter-toc-icon';
    const PANEL_ID = 'st-chapter-toc-panel';
    const STYLE_ID = 'st-chapter-toc-style';
    const CLEANUP_KEY = '__stChapterTocCleanup';
    const VALID_MODES = ['left', 'right', 'float'];
    const DEFAULT_PREFS = {
        mode: 'right',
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

    let disposed = false;
    let isOpen = false;
    let activeMesId = null;
    let refreshTimer = null;
    let resizeSaveTimer = null;
    let scrollRaf = null;
    let mountObserver = null;
    let mountRetryTimer = null;
    let panelResizeObserver = null;
    let isDragging = false;
    let chatScrollEl = null;
    let searchQuery = '';
    let lastStats = { total: 0, chapters: 0, shown: 0 };
    let boundEvents = [];
    let domListeners = [];
    let currentEntries = [];

    const prefs = loadPrefs();
    let drawerEl = null;
    let iconEl = null;
    let panelEl = null;
    let listEl = null;
    let searchInputEl = null;
    let onlyHeadingsBtn = null;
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

    // ─── Markdown 小说目录解析器 ─────────────────────────────────────────────

    const TAG_BLOCK_RE = new RegExp('<(style|script)\\b[^>]*>[\\s\\S]*?<\\/\\1>', 'gi');
    const HTML_TAG_RE = /<[^>]+>/g;
    const ATX_HEADING_RE = /^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
    const BLOCKQUOTE_RE = /^[ \t]*>[ \t]?(.*)$/;
    const FENCE_RE = /```[\s\S]*?(?:```|$)/g;

    function stripLeadingNonContent(raw) {
        let s = String(raw ?? '').replace(/^\uFEFF/, '');
        while (s.length > 0) {
            const trimmedStart = s.replace(/^[ \t\r\n]+/, '');
            if (trimmedStart !== s) {
                s = trimmedStart;
                continue;
            }
            if (s.startsWith('<!--')) {
                const end = s.indexOf('-->', 4);
                if (end === -1) return { text: '', pendingThink: false };
                s = s.slice(end + 3);
                continue;
            }
            const thinkOpen = /^<(think|thought)\b[^>]*>/i.exec(s);
            if (thinkOpen) {
                const closeRe = new RegExp('<\\/' + thinkOpen[1] + '\\s*>', 'i');
                const rest = s.slice(thinkOpen[0].length);
                const closeMatch = closeRe.exec(rest);
                if (!closeMatch) {
                    return { text: '', pendingThink: true };
                }
                s = rest.slice(closeMatch.index + closeMatch[0].length);
                continue;
            }
            break;
        }
        return { text: s, pendingThink: false };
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

    function extractPlainPreview(raw, maxLen) {
        let s = String(raw ?? '').slice(0, 2400);
        s = s.replace(TAG_BLOCK_RE, ' ');
        s = s.replace(/<!--[\s\S]*?-->/g, ' ');
        s = s.replace(FENCE_RE, ' [代码块] ');
        s = s.replace(/<br\s*\/?>/gi, '\n');
        s = s.replace(/<\/(?:p|div|li|h[1-6]|blockquote)>/gi, '\n');
        s = s.replace(HTML_TAG_RE, '');
        s = decodeBasicEntities(s);

        const lines = s
            .split(/\r?\n/)
            .map(line =>
                stripInlineMarkdown(line)
                    .replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/, '')
                    .replace(/[ \t]+/g, ' ')
                    .trim(),
            )
            .filter(Boolean);

        return truncateText(lines.join('\n'), maxLen);
    }

    function parseFloorEntry(message, index) {
        const msg = message || {};
        const isUser = Boolean(msg.is_user);
        const isSystem = Boolean(msg.is_system);
        const sender = String(msg.name || (isUser ? '我' : '角色'));
        const { text: stripped, pendingThink } = stripLeadingNonContent(msg.mes);

        let hasHeading = false;
        let headingLevel = 0;
        let title = sender;
        let detail = '';
        let detailSource = 'text';

        if (pendingThink && !stripped) {
            detail = '（思考中…）';
        } else if (stripped) {
            const sample = stripped.slice(0, 2400);
            const lines = sample.split(/\r?\n/);
            let idx = 0;
            while (idx < lines.length && lines[idx].trim() === '') idx++;

            const headingMatch = idx < lines.length ? ATX_HEADING_RE.exec(lines[idx]) : null;
            if (headingMatch) {
                hasHeading = true;
                headingLevel = headingMatch[1].length;
                const cleanHeading = stripInlineMarkdown(headingMatch[2]).trim();
                title = cleanHeading || headingMatch[2].trim();

                idx++;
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
                    // 去除引用块首尾空行，保留内部段落换行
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
                    detailSource = 'text';
                }
            } else {
                detail = extractPlainPreview(sample, 180);
                detailSource = 'text';
            }
        }

        if (!detail) {
            const hasMedia = Boolean(msg.extra?.image || (Array.isArray(msg.extra?.media) && msg.extra.media.length > 0));
            detail = hasMedia ? '[图片/媒体]' : '（无文字内容）';
        }

        return {
            index,
            isUser,
            isSystem,
            sender,
            hasHeading,
            headingLevel,
            title,
            detail,
            detailSource,
            searchText: `${index} ${sender} ${title} ${detail}`.toLowerCase(),
        };
    }

    // ─── UI 构建 ──────────────────────────────────────────────────────────────

    function makeIconButton(iconClass, title, onClick) {
        const btn = hostDoc.createElement('button');
        btn.type = 'button';
        btn.className = 'st-ctoc-btn';
        btn.title = title;
        btn.setAttribute('aria-label', title);
        const icon = hostDoc.createElement('i');
        icon.className = iconClass;
        btn.appendChild(icon);
        addDomListener(btn, 'click', (e) => {
            e.stopPropagation();
            onClick(e);
        });
        return btn;
    }

    function buildUI() {
        // 顶栏入口按钮：不加 .drawer-toggle 以免卷入酒馆原生互斥逻辑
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

        // 搜索与筛选
        const toolbar = hostDoc.createElement('div');
        toolbar.className = 'st-ctoc-toolbar';

        searchInputEl = hostDoc.createElement('input');
        searchInputEl.type = 'search';
        searchInputEl.className = 'st-ctoc-search text_pole';
        searchInputEl.placeholder = '搜索楼层 / 标题 / 内容…';
        addDomListener(searchInputEl, 'input', () => {
            searchQuery = searchInputEl.value.trim().toLowerCase();
            renderList();
        });

        onlyHeadingsBtn = hostDoc.createElement('button');
        onlyHeadingsBtn.type = 'button';
        onlyHeadingsBtn.className = 'st-ctoc-pill';
        onlyHeadingsBtn.title = '仅显示头部包含 Markdown 标题的楼层';
        onlyHeadingsBtn.textContent = '仅看章节';
        onlyHeadingsBtn.classList.toggle('is-active', prefs.onlyHeadings);
        addDomListener(onlyHeadingsBtn, 'click', () => {
            prefs.onlyHeadings = !prefs.onlyHeadings;
            onlyHeadingsBtn.classList.toggle('is-active', prefs.onlyHeadings);
            savePrefs();
            renderList();
        });

        toolbar.appendChild(searchInputEl);
        toolbar.appendChild(onlyHeadingsBtn);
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

        // 悬浮模式拖拽（Pointer Events 兼容鼠标与触控）
        bindFloatDrag(header);
        bindFloatResizeObserver();

        // 若用户在替换模式下主动点击原左侧/右侧图标，关闭目录面板；若原生栏本已打开则拦截本次点击以避免误关
        addDomListener(hostDoc, 'click', (e) => {
            if (!isOpen) return;
            const target = e.target;
            if (!target?.closest) return;
            if (prefs.mode === 'left' && target.closest('#leftNavDrawerIcon')) {
                const nativePanel = hostDoc.getElementById('left-nav-panel');
                if (nativePanel?.classList?.contains('openDrawer')) {
                    e.stopPropagation();
                    e.preventDefault();
                }
                setOpen(false);
            } else if (prefs.mode === 'right' && target.closest('#rightNavDrawerIcon')) {
                const nativePanel = hostDoc.getElementById('right-nav-panel');
                if (nativePanel?.classList?.contains('openDrawer')) {
                    e.stopPropagation();
                    e.preventDefault();
                }
                setOpen(false);
            }
        }, true);

        addDomListener(hostWin, 'resize', () => {
            if (isOpen && prefs.mode === 'float') {
                applyFloatBounds();
            }
        });

        // 挂载到酒馆 DOM
        const holder = hostDoc.getElementById('top-settings-holder') || hostDoc.getElementById('top-bar');
        holder.appendChild(drawerEl);
        hostDoc.body.appendChild(panelEl);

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
        panelEl.style.width = '';
        panelEl.style.height = '';
        panelEl.style.left = '';
        panelEl.style.top = '';
        panelEl.style.right = '';
        panelEl.style.bottom = '';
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
            if (prefs.mode === 'float') {
                applyFloatBounds();
            }
            attachChatScrollListener();
            refreshList();
            scrollTocToActive();
        } else {
            detachChatScrollListener();
        }
    }

    // ─── 目录渲染与实时同步 ──────────────────────────────────────────────────

    function refreshList() {
        const ctx = getContext();
        const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
        let chapters = 0;
        currentEntries = chat.map((msg, i) => {
            const entry = parseFloorEntry(msg, i);
            if (entry.hasHeading) chapters++;
            return entry;
        });
        lastStats.total = currentEntries.length;
        lastStats.chapters = chapters;
        renderList();
        syncActiveFloor();
    }

    function renderList() {
        if (!listEl || !statusEl) return;
        const filtered = currentEntries.filter((entry) => {
            if (prefs.onlyHeadings && !entry.hasHeading) return false;
            if (searchQuery && !entry.searchText.includes(searchQuery)) return false;
            return true;
        });
        lastStats.shown = filtered.length;

        const frag = hostDoc.createDocumentFragment();
        if (filtered.length === 0) {
            const empty = hostDoc.createElement('div');
            empty.className = 'st-ctoc-empty';
            if (currentEntries.length === 0) {
                empty.textContent = '当前暂无聊天楼层';
            } else if (searchQuery) {
                empty.textContent = '未找到匹配的楼层';
            } else {
                empty.textContent = '当前聊天中还没有以 Markdown 标题开头的章节';
            }
            frag.appendChild(empty);
        } else {
            for (const entry of filtered) {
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
                floor.textContent = `#${entry.index}`;
                head.appendChild(floor);

                const title = hostDoc.createElement('span');
                title.className = 'st-ctoc-item-title';
                title.textContent = entry.title;
                title.title = entry.title;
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
                if (entry.detailSource === 'quote') {
                    detail.classList.add('is-quote');
                }
                detail.textContent = entry.detail;

                item.appendChild(head);
                item.appendChild(detail);
                frag.appendChild(item);
            }
        }

        listEl.replaceChildren(frag);
        const filterPart = lastStats.shown !== lastStats.total ? `（筛选 ${lastStats.shown}）` : '';
        statusEl.textContent = `共 ${lastStats.total} 楼 · ${lastStats.chapters} 章${filterPart}`;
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

    // ─── 楼层跳转（自动兼容截断懒加载） ────────────────────────────────────

    function waitMs(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    async function ensureFloorRendered(mesid) {
        let target = hostDoc.querySelector(`#chat .mes[mesid="${mesid}"]`);
        if (target) return target;

        const ctx = getContext();
        const chatLen = Array.isArray(ctx?.chat) ? ctx.chat.length : 0;
        if (mesid < 0 || mesid >= chatLen) return null;

        // 优先使用酒馆自带的 /chat-jump 一次性加载到目标楼层
        if (ctx?.SlashCommandParser?.commands?.['chat-jump'] && typeof ctx.executeSlashCommandsWithOptions === 'function') {
            try {
                await ctx.executeSlashCommandsWithOptions(`/chat-jump ${mesid}`, { showOutput: false });
                await waitMs(120);
                target = hostDoc.querySelector(`#chat .mes[mesid="${mesid}"]`);
                if (target) return target;
            } catch (_) {
                // 回退至点击 #show_more_messages
            }
        }

        // 回退方案：循环触发加载更多消息，直到目标楼层出现在 DOM
        for (let step = 0; step < 50; step++) {
            const showMoreBtn = hostDoc.getElementById('show_more_messages');
            const firstMes = hostDoc.querySelector('#chat .mes[mesid]');
            const firstId = firstMes ? Number(firstMes.getAttribute('mesid')) : NaN;
            if (!showMoreBtn || (Number.isFinite(firstId) && firstId <= mesid)) break;

            showMoreBtn.click();
            await waitMs(90);
            target = hostDoc.querySelector(`#chat .mes[mesid="${mesid}"]`);
            if (target) return target;

            const nextFirstMes = hostDoc.querySelector('#chat .mes[mesid]');
            const nextFirstId = nextFirstMes ? Number(nextFirstMes.getAttribute('mesid')) : NaN;
            if (Number.isFinite(firstId) && Number.isFinite(nextFirstId) && nextFirstId >= firstId) {
                break;
            }
        }

        return hostDoc.querySelector(`#chat .mes[mesid="${mesid}"]`);
    }

    async function jumpToFloor(mesid) {
        const target = await ensureFloorRendered(mesid);
        const chatEl = hostDoc.getElementById('chat');
        if (!target || !chatEl) {
            notifyInfo(`未能定位到第 #${mesid} 楼，可能尚未渲染或索引无效`);
            return;
        }

        const style = hostWin.getComputedStyle?.(target);
        if (style && style.display === 'none') {
            notifyInfo(`第 #${mesid} 楼当前被隐藏，无法滚动定位`);
            return;
        }

        // 移动端抽屉占满全屏时，跳转后自动收起面板以便查看正文
        if ((hostWin.innerWidth || 1280) <= 1000 && prefs.mode !== 'float') {
            setOpen(false);
        }

        const elRect = target.getBoundingClientRect();
        const chatRect = chatEl.getBoundingClientRect();
        const scrollTop = Math.max(0, elRect.top - chatRect.top + chatEl.scrollTop - 10);
        chatEl.scrollTo({ top: scrollTop, behavior: 'smooth' });

        activeMesId = mesid;
        updateActiveHighlight();

        target.classList.remove('st-ctoc-flash');
        void target.offsetWidth; // 强制重排以重新触发高亮动画
        target.classList.add('st-ctoc-flash');
        setTimeout(() => target.classList.remove('st-ctoc-flash'), 1700);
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
        ].filter(Boolean);

        for (const name of names) {
            const handler = name === et.CHAT_CHANGED || name === et.CHAT_LOADED
                ? () => {
                    activeMesId = null;
                    if (isOpen) attachChatScrollListener();
                    debouncedRefresh();
                }
                : debouncedRefresh;
            eventSource.on(name, handler);
            boundEvents.push({ eventSource, name, handler });
        }
        return true;
    }

    function teardown() {
        disposed = true;
        clearTimeout(refreshTimer);
        clearTimeout(resizeSaveTimer);
        clearTimeout(mountRetryTimer);
        detachChatScrollListener();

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

        // 若是酒馆助手脚本注入的 style，则一并移除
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
            // 若脚本早于 SillyTavern 上下文就绪，短延迟重试一次绑定事件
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
