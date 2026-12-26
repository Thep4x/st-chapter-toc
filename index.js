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
    const HIT_OVERLAY_ID = 'st-chapter-toc-hit-overlay';
    const HIT_HIGHLIGHT_NAME = 'st-ctoc-hit';
    const STYLE_ID = 'st-chapter-toc-style';
    const CSS_HANDOFF_KEY = '__stChapterTocCss';
    const CLEANUP_KEY = '__stChapterTocCleanup';
    const VALID_MODES = ['left', 'right', 'float'];
    const VALID_DOCK_SIDES = ['left', 'right'];
    const VALID_ENTRY_POS = ['topbar', 'bookmark', 'quickbar'];
    const VALID_BOOKMARK_EDGES = ['top', 'bottom', 'left', 'right'];
    const VALID_ROLE_FILTERS = ['all', 'user', 'char'];
    const DEFAULT_PREFS = {
        mode: 'right', lastDockSide: 'right', entryPos: 'topbar',
        bookmarkEdge: 'right', bookmarkOffset: 0.42, roleFilter: 'all',
        onlyHeadings: false, showTail: false, reverseOrder: false,
        x: null, y: null, width: 340, height: 520,
    };

    const { max, min, abs, round, floor, ceil } = Math;
    const { isFinite: isFin, isInteger: isInt } = Number;
    const pf = parseFloat;
    const clamp = (val, lo, hi) => max(lo, min(hi, val));
    const setAttr = (node, k, v) => node?.setAttribute(k, v);
    const hasCls = (node, c) => Boolean(node?.classList.contains(c));
    const togCls = (node, c, f) => node?.classList.toggle(c, f);
    const setAriaTitle = (node, title) => { node.title = title; setAttr(node, 'aria-label', title); };

    const hostWin = (() => {
        try { if (window.parent && window.parent !== window && window.parent.document) return window.parent; } catch (_) {}
        return window;
    })();
    const hostDoc = hostWin.document;
    const byId = (id) => hostDoc.getElementById(id);
    const qs = (sel, root = hostDoc) => root?.querySelector?.(sel) || null;
    const getRect = (node) => node?.getBoundingClientRect?.() || null;
    const narrowScreen = hostWin.matchMedia('(max-width: 1000px)');
    const touch = hostWin.matchMedia('(pointer: coarse)').matches;
    const PAGE_THRESHOLD = touch ? 1000 : 2100;
    const PAGE_SIZE = touch ? 350 : 700;
    const isEmbeddedIframe = hostWin !== window;

    const injectedCss = typeof window[CSS_HANDOFF_KEY] === 'string' ? window[CSS_HANDOFF_KEY] : null;
    if (injectedCss !== null) {
        try { delete window[CSS_HANDOFF_KEY]; } catch (_) { window[CSS_HANDOFF_KEY] = undefined; }
    }

    if (typeof hostWin[CLEANUP_KEY] === 'function') {
        try { hostWin[CLEANUP_KEY](); } catch (err) { console.warn('[ChapterTOC] 清理旧实例失败:', err); }
    }

    let ownedStyleEl = null;
    if (injectedCss !== null) {
        byId(STYLE_ID)?.remove();
        ownedStyleEl = hostDoc.createElement('style');
        ownedStyleEl.id = STYLE_ID;
        ownedStyleEl.textContent = injectedCss;
        (hostDoc.head || hostDoc.documentElement).append(ownedStyleEl);
    }

    const FLOAT_STYLE_KEYS = ['width', 'height', 'left', 'top'];
    const BG_PROPS = [['Size', 'sz'], ['Position', 'pos'], ['Repeat', 'rep'], ['Origin', 'ori'], ['Clip', 'clp']];
    const BUBBLE_VARS = ['bg', 'img', 'sz', 'pos', 'rep', 'ori', 'clp', 'blr', 'shd', 'bd', 'fg'];
    const CHROME_SKIP_TAG_RE = /^(?:SCRIPT|STYLE|LINK|META|IFRAME|DIALOG|TEMPLATE|AUDIO|VIDEO)$/;
    const CHROME_SKIP_ID_RE = /^(?:(?:top-bar|top-settings-holder|sheld|chat|bg1|bg_custom|bg_tabs|preloader|toast-container|shadow_popup|dialogue_popup|movingDivs|character_popup|world_popup|floatingPrompt)$|st-chapter-toc-)/;
    const CHROME_SKIP_SEL = '.drawer-content,.popup,.modal,.modal-backdrop,.ui-dialog,.select2-container,.toast-container';
    const POPUP_Z_SEL = '#character_popup,#world_popup,#options,#extensionsMenu,#character_context_menu';

    let disposed = false, isOpen = false, activeMesId = null;
    let refreshTimer = null, searchTimer = null, resizeSaveTimer = null, flashTimer = null, keywordHighlightTimer = null, indexReleaseTimer = null;
    let flashTarget = null, keywordHighlightOverlay = null, keywordSummaryTarget = null, keywordOverlayCleanup = null;
    let scrollRaf = null, resizeRaf = null, mountRetryTimer = null, quickBarSyncTimer = null;
    let mountObserver = null, panelResizeObserver = null, chromeResizeObserver = null;
    let iconClassObserver = null, coveringDrawerObserver = null, quickBarObserver = null;
    let isDragging = false, isBookmarkDragging = false, windowResizePending = false;
    let chatScrollEl = null, searchQuery = '', jumpSeq = 0, activeJumpAbort = null, suppressScrollSyncUntil = 0;
    let cachedChapters = 0, boundEvents = [], domListeners = [], currentEntries = [], lastMatches = [], lastMatchState = null;
    let browsePage = 0, filteredPage = 0, browsePageInitialized = false, renderedRangeStart = 0;
    let lastWindowWidth = hostWin.innerWidth, bookmarkWidth = 0, bookmarkHeight = 0;
    let safeBounds = { left: 0, top: 0, right: hostWin.innerWidth, bottom: hostWin.innerHeight, width: hostWin.innerWidth, height: hostWin.innerHeight };
    let floatBounds = { ...safeBounds };
    let chromeBoxesCache = [];
    let chromeZ = { veil: '', hit: '' };
    let themeDirty = true;
    const themeSynced = { user: false, bot: false, selection: false };
    let itemNodeCache = new Map(), highlightedItem = null;
    let itemNodeCacheTail = false, itemNodeCacheQuery = '', itemNodeCacheReverse = false;

    const prefs = loadPrefs();
    let drawerEl, iconEl, bookmarkEl, qrBarEl, qrGroupEl, qrBtnEl, panelEl, veilEl;
    let listEl, pagerEl, pagePrevBtn, pageSelectEl, pageNextBtn, searchInputEl;
    let userFilterBtn, charFilterBtn, headingFilterBtn, jumpTopBtn, jumpBottomBtn, sortOrderBtn, tailToggleBtn;
    let statusEl, dockModeBtn, floatModeBtn, entryPosButtons = {};

    function getContext() {
        try { return hostWin.SillyTavern?.getContext?.() || null; } catch (_) { return null; }
    }

    function loadPrefs() {
        const m = { ...DEFAULT_PREFS };
        try {
            const p = JSON.parse(hostWin.localStorage.getItem(STORAGE_KEY) || '');
            if (!p || typeof p !== 'object') return m;
            for (const [k, valid] of [
                ['mode', VALID_MODES], ['lastDockSide', VALID_DOCK_SIDES],
                ['entryPos', VALID_ENTRY_POS], ['bookmarkEdge', VALID_BOOKMARK_EDGES], ['roleFilter', VALID_ROLE_FILTERS],
            ]) if (valid.includes(p[k])) m[k] = p[k];
            if (!VALID_DOCK_SIDES.includes(p.lastDockSide) && m.mode !== 'float') m.lastDockSide = m.mode;
            for (const k of ['onlyHeadings', 'showTail', 'reverseOrder']) if (typeof p[k] === 'boolean') m[k] = p[k];
            if (isFin(p.bookmarkOffset)) m.bookmarkOffset = clamp(p.bookmarkOffset, 0.04, 0.96);
            if (isFin(p.x)) m.x = p.x;
            if (isFin(p.y)) m.y = p.y;
            if (isFin(p.width) && p.width >= 240) m.width = round(p.width);
            if (isFin(p.height) && p.height >= 220) m.height = round(p.height);
        } catch (_) {}
        return m;
    }

    function savePrefs() {
        clearTimeout(resizeSaveTimer);
        resizeSaveTimer = null;
        try { hostWin.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch (_) {}
    }

    function addDomListener(target, event, handler, options) {
        if (!target?.addEventListener) return;
        target.addEventListener(event, handler, options);
        domListeners.push({ target, event, handler, options });
    }

    function setStyleVar(target, prop, value) {
        if (!target) return;
        const st = target.style;
        if (st.getPropertyValue(prop) === value) return;
        if (value) st.setProperty(prop, value);
        else st.removeProperty(prop);
    }

    const setPanelVar = (name, value) => setStyleVar(panelEl, `--${name}`, value);

    function notifyInfo(message) {
        if (hostWin.toastr?.info) hostWin.toastr.info(message);
        else if (statusEl) statusEl.textContent = message;
    }

    // ─── 主题样式同步与四边固定栏/遮罩探测 ──────────────────────────────────

    function readComputed(node, pseudo) {
        if (!node) return null;
        try { return hostWin.getComputedStyle(node, pseudo) || null; } catch (_) { return null; }
    }

    function copyBoxStyles(src, dst, props) {
        for (const p of props) if (src[p]) dst[p] = src[p];
        for (const p of ['padding', 'margin']) {
            const vals = ['Top', 'Right', 'Bottom', 'Left'].map(s => src[p + s]);
            const v = src[p] || (vals.every(Boolean) ? vals.join(' ') : '');
            if (v) dst[p] = v;
        }
    }

    const isVisibleColor = (c) => Boolean(c && c !== 'transparent' && !/(?:^rgba\([^)]*,\s*0(?:\.0+)?|\/\s*0(?:\.0+)?%?)\)$/i.test(c));
    const hasBgImage = (cs) => Boolean(cs?.backgroundImage && cs.backgroundImage !== 'none');
    const hasSurface = (cs) => isVisibleColor(cs?.backgroundColor) || hasBgImage(cs);
    const isElementVisible = (cs) => Boolean(cs && cs.display !== 'none' && cs.visibility !== 'hidden' && pf(cs.opacity) > 0.01);
    const hasPseudoText = (pcs) => Boolean(pcs?.content && !/^(?:none|normal|""|'')$/.test(pcs.content));

    function parseColorInfo(color) {
        if (!color) return null;
        let r, g, b, a = 1;
        const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+)(%?))?\s*\)$/i.exec(color);
        if (m) {
            [r, g, b] = [+m[1], +m[2], +m[3]];
            if (m[4] !== undefined) a = m[5] ? +m[4] / 100 : +m[4];
        } else {
            const h = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.exec(color)?.[1];
            if (!h) return null;
            const n = h.length <= 4 ? [...h].map(c => parseInt(c + c, 16)) : [0, 2, 4, 6].map(i => parseInt(h.slice(i, i + 2), 16));
            [r, g, b] = n;
            if (isFin(n[3])) a = n[3] / 255;
        }
        return a > 0.05 ? { r: round(r), g: round(g), b: round(b), a, luma: 0.299 * r + 0.587 * g + 0.114 * b } : null;
    }

    const alphaColor = (info, alpha, fallback) => info ? `rgba(${info.r},${info.g},${info.b},${alpha})` : fallback;

    function pickBorderColor(cs, sides = ['Top', 'Left', 'Right', 'Bottom']) {
        if (!cs) return '';
        for (const s of sides) {
            if (pf(cs[`border${s}Width`]) > 0 && cs[`border${s}Style`] !== 'none' && isVisibleColor(cs[`border${s}Color`])) {
                return cs[`border${s}Color`];
            }
        }
        return '';
    }

    function hasChromeSurface(cs) {
        const bd = cs?.backdropFilter || cs?.webkitBackdropFilter;
        return Boolean(cs && (hasSurface(cs) || pickBorderColor(cs) || (bd && bd !== 'none') || (cs.boxShadow && cs.boxShadow !== 'none')));
    }

    const readZIndex = (cs) => {
        const z = cs && cs.zIndex !== 'auto' ? parseInt(cs.zIndex, 10) : NaN;
        return isFin(z) ? z : 0;
    };

    // chrome box 紧凑元组：[left, top, right, bottom, zIndex, flags, minThick]
    // flags: 1=来自顶栏/按钮栏, 2=pointer-events:none, 4=强制横栏, 8=强制竖栏
    function computePseudoBox(pcs, parentRect, vw, vh, requireFixed) {
        if (!pcs || !pcs.content || pcs.content === 'none' || pcs.content === 'normal' || !isElementVisible(pcs)) return null;
        const isFixed = pcs.position === 'fixed';
        if (requireFixed ? !isFixed : (!isFixed && pcs.position !== 'absolute')) return null;
        if (!hasChromeSurface(pcs) && !hasPseudoText(pcs)) return null;
        const ref = isFixed ? { left: 0, top: 0, right: vw, bottom: vh } : parentRect;
        if (!ref) return null;

        const sum = (ks) => ks.reduce((a, k) => a + (pf(pcs[k]) || 0), 0);
        const bb = pcs.boxSizing === 'border-box';
        const span = (r0, r1, a, b, sz) => isFin(a) ? [r0 + a, sz > 0 ? r0 + a + sz : (isFin(b) ? r1 - b : r0 + a)]
            : isFin(b) ? [r1 - b - sz, r1 - b] : [r0, r0 + sz];
        const rawW = pf(pcs.width), rawH = pf(pcs.height);
        const w = isFin(rawW) ? rawW + (bb ? 0 : sum(['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'])) : 0;
        const h = isFin(rawH) ? rawH + (bb ? 0 : sum(['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'])) : 0;
        const [l, r] = span(ref.left, ref.right, pf(pcs.left), pf(pcs.right), w);
        const [t, b] = span(ref.top, ref.bottom, pf(pcs.top), pf(pcs.bottom), h);
        if (r <= l || b <= t) return null;

        let tx = 0, ty = 0;
        const tm = /^matrix(3d)?\(([^)]+)\)/.exec(pcs.transform || '');
        if (tm) {
            const p = tm[2].split(',').map(pf);
            [tx, ty] = tm[1] ? [p[12] || 0, p[13] || 0] : [p[4] || 0, p[5] || 0];
        }
        let top = t + ty, bot = b + ty;
        if (!requireFixed && !isFixed && parentRect.top <= 48 && top <= parentRect.bottom + 8 && bot > parentRect.top) {
            top = min(top, parentRect.top);
        }
        return [l + tx, top, r + tx, bot, readZIndex(pcs), (requireFixed ? 0 : 1) | (pcs.pointerEvents === 'none' ? 2 : 0), requireFixed ? 8 : 0];
    }

    function collectChromeBoxes(vw, vh) {
        const boxes = [];
        let sheldZ = 0;
        for (const id of ['sheld', 'chat', 'form_sheld']) sheldZ = max(sheldZ, readZIndex(readComputed(byId(id))));

        const pushPseudos = (node, rect, requireFixed) => {
            for (const p of ['::before', '::after']) {
                const box = computePseudoBox(readComputed(node, p), rect, vw, vh, requireFixed);
                if (box) boxes.push(box);
            }
        };

        const inspectTop = (node, isHolder) => {
            const cs = readComputed(node);
            if (!isElementVisible(cs)) return;
            const r = getRect(node);
            if (!r || r.width <= 0 || r.height <= 0) return;
            const surf = hasChromeSurface(cs), horiz = r.width >= r.height;
            let span = null;
            if (isHolder && !surf) {
                let l = Infinity, ri = -Infinity, t = Infinity, b = -Infinity;
                for (const c of node.children) {
                    if (!isElementVisible(readComputed(c))) continue;
                    const pr = getRect(qs(':scope > .drawer-toggle, :scope > .drawer-header, :scope > .drawer-icon', c) || c);
                    if (pr?.width > 0 && pr.height > 0) { l = min(l, pr.left); ri = max(ri, pr.right); t = min(t, pr.top); b = max(b, pr.bottom); }
                }
                if (ri > l) span = [l, t, ri, b];
            }
            if (surf || span) {
                const f = 1 | (cs.pointerEvents === 'none' ? 2 : 0) | (isHolder ? (horiz ? 4 : 8) : 0);
                boxes.push([
                    surf || !horiz ? r.left : span[0], surf || horiz ? r.top : span[1],
                    surf || !horiz ? r.right : span[2], surf || horiz ? r.bottom : span[3],
                    readZIndex(cs), f, 0,
                ]);
            }
            pushPseudos(node, r, false);
        };

        inspectTop(byId('top-bar'), false);
        inspectTop(byId('top-settings-holder'), true);
        for (const rootEl of [hostDoc.body, hostDoc.documentElement]) if (rootEl) pushPseudos(rootEl, null, true);

        for (const child of hostDoc.body?.children || []) {
            if (CHROME_SKIP_TAG_RE.test(child.tagName) || CHROME_SKIP_ID_RE.test(child.id || '') || child.matches?.(CHROME_SKIP_SEL)) continue;
            const cs = readComputed(child);
            if (!isElementVisible(cs) || cs.position !== 'fixed' || (!hasChromeSurface(cs) && !child.childElementCount)) continue;
            const r = getRect(child);
            if (r?.width > 0 && r.height > 0) boxes.push([r.left, r.top, r.right, r.bottom, readZIndex(cs), cs.pointerEvents === 'none' ? 2 : 0, 8]);
        }
        boxes.sort((a, b) => a[1] - b[1]);
        return { boxes, sheldZ };
    }

    function resolveChromeInsets(boxes, bounds, spanL, spanR, wideTopOnly = false) {
        let top = 0, bottom = 0, left = 0, right = 0, barZ = 0, maskZ = 0;
        const { left: sL, top: sT, right: sR, bottom: sB, width: sW, height: sH } = bounds;
        const vw = hostWin.innerWidth, vh = hostWin.innerHeight;
        const maxTop = min(260, sH * 0.42), maxBot = min(200, sH * 0.35), maxSide = min(180, sW * 0.35);
        const minBarW = min(180, vw * 0.25), minRailH = min(180, sH * 0.35);

        // boxes 已按顶边升序排列，允许紧邻主顶栏下方的多层固定顶栏顺延避让
        for (const [l, t, r, b, z, f, minT] of boxes) {
            const w = r - l, h = b - t;
            if (w <= 0 || h <= 0) continue;
            const horiz = f & 4 ? true : f & 8 ? false : w > h;
            if (horiz) {
                if (min(r, spanR) - max(l, spanL) <= 12 || (!(f & 1) && w < minBarW)) continue;
                const nearTop = t <= sT + ((f & 1) ? top + 32 : (top ? top + 8 : 32));
                if (nearTop && b > sT) {
                    const gap = b - sT;
                    if (gap >= minT && gap <= maxTop) {
                        barZ = max(barZ, z);
                        if (!wideTopOnly || w >= vw * 0.6) top = max(top, ceil(gap));
                    } else if ((f & 2) && z > 0 && !(w >= vw * 0.9 && h >= vh * 0.9)) {
                        // 全屏非交互氛围滤镜（暗角/颗粒）不计入 maskZ，避免面板反压酒馆原生弹窗
                        maskZ = max(maskZ, z);
                    }
                } else if (b >= sB - 32 && t < sB) {
                    const gap = sB - t;
                    if (gap >= minT && gap <= maxBot) { barZ = max(barZ, z); bottom = max(bottom, ceil(gap)); }
                }
            } else {
                if (min(b, sB) - max(t, sT) <= 20 || (!(f & 1) && h < minRailH)) continue;
                if (l <= sL + 24 && r > sL) {
                    const gap = r - sL;
                    if (gap >= minT && gap <= maxSide) { barZ = max(barZ, z); left = max(left, ceil(gap)); }
                } else if (r >= sR - 24 && l < sR) {
                    const gap = sR - l;
                    if (gap >= minT && gap <= maxSide) { barZ = max(barZ, z); right = max(right, ceil(gap)); }
                }
            }
        }
        return { top, bottom, left, right, barZ, maskZ };
    }

    function syncTopIconMetrics() {
        if (!iconEl) return;
        const holder = getTopBarHolder();
        if (!holder) return;

        const icons = Array.from(holder.querySelectorAll('.drawer-icon')).filter(n => n.id !== ICON_ID);
        const refIcon = byId('rightNavDrawerIcon') || byId('leftNavDrawerIcon') || icons[0];
        if (!refIcon) return;
        const closedRef = icons.find(n => hasCls(n, 'closedIcon')) || refIcon;

        try {
            const toggleWrap = iconEl.parentElement, refToggle = refIcon.parentElement;
            const tcs = readComputed(refToggle);
            if (toggleWrap && tcs) {
                const ts = toggleWrap.style;
                copyBoxStyles(tcs, ts, ['display', 'alignItems', 'justifyContent']);
                ts.borderRadius = tcs.borderRadius || '';
                const tr = getRect(refToggle), dr = getRect(refToggle.parentElement);
                ts.height = tr && tr.height > 0 && tr.height <= 80 ? `${round(tr.height * 10) / 10}px` : '';
                ts.width = tr && dr && dr.width > 0 && tr.width >= dr.width - 1 ? '100%' : '';
            }

            const cs = readComputed(refIcon), ccs = readComputed(closedRef);
            if (!cs) return;
            const is = iconEl.style;
            copyBoxStyles(cs, is, ['display', 'lineHeight', 'verticalAlign', 'alignItems', 'justifyContent']);
            if (pf(cs.fontSize) > 0) is.fontSize = cs.fontSize;
            is.textShadow = cs.textShadow || '';
            is.filter = cs.filter || '';
            setStyleVar(iconEl, '--c-ico-fg', isVisibleColor(ccs?.color) ? ccs.color : '');

            const rect = getRect(refIcon);
            if (rect?.width > 0 && rect.height > 0) {
                const labeled = hasPseudoText(readComputed(refIcon, '::after'));
                const isBox = cs.display?.includes('flex') || cs.display?.includes('grid');
                if (isBox && !labeled && rect.width <= rect.height * 1.6) {
                    is.width = `${round(rect.width * 10) / 10}px`;
                    is.height = `${round(rect.height * 10) / 10}px`;
                    is.minWidth = '';
                } else if (isBox && labeled) {
                    is.width = is.height = 'auto';
                    is.minWidth = cs.minWidth || '';
                } else {
                    is.width = is.height = is.minWidth = '';
                }
                is.transform = '';
                const myRect = getRect(iconEl);
                if (myRect?.height > 0) {
                    const dy = (rect.top + rect.height / 2) - (myRect.top + myRect.height / 2);
                    if (abs(dy) >= 0.5 && abs(dy) <= 16) is.transform = `translateY(${round(dy * 2) / 2}px)`;
                }
            }
        } catch (_) {}
    }

    function findSurface(...elements) {
        for (const node of elements) {
            const cs = readComputed(node);
            if (hasSurface(cs)) return cs;
        }
        return null;
    }

    function mirrorSurface(cs, ...targets) {
        const image = hasBgImage(cs), color = isVisibleColor(cs?.color) ? cs.color : '';
        const backdrop = cs?.backdropFilter || cs?.webkitBackdropFilter || '', shadow = cs?.textShadow || '';
        for (const target of targets) {
            if (!target) continue;
            const st = target.style;
            st.backgroundColor = cs?.backgroundColor || '';
            st.backgroundImage = image ? cs.backgroundImage : '';
            for (const [key] of BG_PROPS) st['background' + key] = image ? cs['background' + key] : '';
            st.backdropFilter = st.webkitBackdropFilter = backdrop;
            st.color = color;
            st.textShadow = shadow;
        }
        return color;
    }

    function syncPanelSurfaceStyles() {
        if (!panelEl) return;
        const leftPanel = byId('left-nav-panel'), rightPanel = byId('right-nav-panel');
        const useLeft = narrowScreen.matches && prefs.mode !== 'float'
            ? hasCls(leftPanel, 'openDrawer') : prefs.mode === 'left';
        const surface = findSurface(
            ...(useLeft ? [leftPanel, rightPanel] : [rightPanel, leftPanel]),
            qs('.drawer-content.openDrawer'), byId('chat'), hostDoc.body,
        );
        const fg = mirrorSurface(surface, panelEl, bookmarkEl);
        setPanelVar('c-fg', fg);

        let border = pickBorderColor(surface), muted = '';
        const bgInfo = parseColorInfo(surface?.backgroundColor);
        const fgInfo = parseColorInfo(fg);
        if (bgInfo && bgInfo.a >= 0.4 && fg) {
            const pcs = readComputed(panelEl);
            if (!border) {
                const bdInfo = parseColorInfo(pcs?.getPropertyValue('--SmartThemeBorderColor').trim());
                if (bdInfo && abs(bdInfo.luma - bgInfo.luma) < 32) {
                    border = alphaColor(fgInfo, 0.22, 'color-mix(in srgb, var(--c-fg) 22%, transparent)');
                }
            }
            const emInfo = parseColorInfo(pcs?.getPropertyValue('--SmartThemeEmColor').trim());
            if (emInfo && abs(emInfo.luma - bgInfo.luma) < 42) {
                muted = alphaColor(fgInfo, 0.64, 'color-mix(in srgb, var(--c-fg) 64%, transparent)');
            }
        }
        setPanelVar('c-bd', border);
        setPanelVar('c-muted', muted);
        setStyleVar(bookmarkEl, '--c-bm-bd', border);
    }

    function syncOneBubbleRole(isUser, prefix) {
        if (!panelEl) return false;
        const mesEl = qs(`#chat .mes[is_user="${isUser}"]:not(.smallSysMes)`);
        if (!mesEl) {
            for (const name of BUBBLE_VARS) setPanelVar(`${prefix}-${name}`, '');
            return false;
        }

        const mesBlock = qs('.mes_block', mesEl), mesText = qs('.mes_text', mesEl);
        const mesPara = qs(':scope > p', mesText) || qs('p', mesText);
        const layers = [mesText, mesBlock, mesEl].map(n => readComputed(n)).filter(Boolean);
        const bgCs = layers.find(hasSurface), vars = {};

        if (bgCs) {
            vars.bg = bgCs.backgroundColor;
            if (hasBgImage(bgCs)) {
                vars.img = bgCs.backgroundImage;
                for (const [k, vk] of BG_PROPS) vars[vk] = bgCs['background' + k];
            }
        } else {
            // 正文消息本身无独立气泡底色时保持透明，直接透出目录面板背景，避免强行绘制横幅块
            vars.bg = 'transparent';
        }

        const panelBlr = panelEl.style.backdropFilter || panelEl.style.webkitBackdropFilter || readComputed(panelEl)?.backdropFilter;
        const panelHasBlur = Boolean(panelBlr && panelBlr !== 'none');
        for (const cs of layers) {
            const bd = cs.backdropFilter || cs.webkitBackdropFilter;
            if (!panelHasBlur && bd && bd !== 'none') vars.blr ||= bd;
            if (cs.boxShadow && cs.boxShadow !== 'none') vars.shd ||= cs.boxShadow;
            // 无底色平铺主题常仅设 border-bottom/top 作为分隔线，仅镜像含左右盒边框的样式，避免套出四边方框
            vars.bd ||= pickBorderColor(cs, bgCs ? undefined : ['Left', 'Right']);
        }

        const fgLayers = mesPara ? [readComputed(mesPara), ...layers] : layers;
        let fg = fgLayers.find(cs => isVisibleColor(cs?.color))?.color;
        if (!bgCs && fg) {
            // 透明消息落在明暗相反的侧栏（如白纸正文+深色侧栏）时，若对比度不足则回退面板可读字色
            const pBg = parseColorInfo(panelEl.style.backgroundColor), fInfo = parseColorInfo(fg);
            if (pBg && pBg.a >= 0.4 && fInfo && abs(fInfo.luma - pBg.luma) < 55) fg = '';
        }
        vars.fg = fg;
        for (const name of BUBBLE_VARS) setPanelVar(`${prefix}-${name}`, vars[name] || '');
        return true;
    }

    function syncBubbleStyles() {
        if (!themeSynced.user) themeSynced.user = syncOneBubbleRole(true, 'u');
        if (!themeSynced.bot) themeSynced.bot = syncOneBubbleRole(false, 'b');
    }

    function setRootHighlightVars(bg, fg) {
        setStyleVar(hostDoc.documentElement, '--st-ctoc-hit-bg', bg);
        setStyleVar(hostDoc.documentElement, '--st-ctoc-hit-fg', fg);
    }

    function syncSelectionHighlightColors() {
        if (!panelEl) return false;
        const mesText = qs('#chat .mes_text'), probe = mesText || byId('chat') || hostDoc.body;
        if (!probe) return false;
        try {
            const sel = readComputed(probe, '::selection'), hasBg = isVisibleColor(sel?.backgroundColor);
            const bg = hasBg ? sel.backgroundColor : '';
            const rawFg = hasBg ? (isVisibleColor(sel?.color) ? sel.color : readComputed(probe)?.color) : '';
            const fg = isVisibleColor(rawFg) ? rawFg : '';
            setPanelVar('c-mbg', bg);
            setPanelVar('c-mfg', fg);
            setRootHighlightVars(bg, fg);
        } catch (_) {}
        return Boolean(mesText);
    }

    function syncThemeStyles(force = false) {
        if (force || themeDirty) {
            themeDirty = false;
            themeSynced.user = themeSynced.bot = themeSynced.selection = false;
            syncPanelSurfaceStyles();
        }
        if (!themeSynced.selection) themeSynced.selection = syncSelectionHighlightColors();
        syncBubbleStyles();
    }

    // ─── Markdown 小说目录解析与全文检索索引 ─────────────────────────────────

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
        const parts = [], stack = [], fence = { char: '', len: 0 };
        let cursor = 0, openAt = -1, openedInFence = false;
        for (const match of s.matchAll(BLOCK_TOKEN_RE)) {
            if (match[3]) {
                updateFenceState(match[0], fence);
                if (!fence.char && openedInFence) stack.length = 0;
                continue;
            }
            if (fence.char && stack.length && !openedInFence) continue;
            const name = match[2]?.toLowerCase() || 'comment', top = stack[stack.length - 1];
            if (match[1] || match[0] === '-->') {
                if (name !== top) continue;
                stack.pop();
                if (!stack.length) { parts.push(s.slice(cursor, openAt)); cursor = match.index + match[0].length; }
            } else if (match[2] && match[0].endsWith('/>')) {
                if (!stack.length && !fence.char) {
                    parts.push(s.slice(cursor, match.index));
                    cursor = match.index + match[0].length;
                }
            } else {
                if (top === 'comment' || top === 'style' || top === 'script') continue;
                if (!stack.length) { openAt = match.index; openedInFence = Boolean(fence.char); }
                stack.push(name);
            }
        }
        const unclosed = stack.length > 0 && !openedInFence;
        parts.push(s.slice(cursor, unclosed ? openAt : s.length));
        const text = parts.join('');
        const pendingThink = unclosed && !text.trim() && !['comment', 'style', 'script'].includes(stack[0]);
        return { text: pendingThink ? '' : text, pendingThink };
    }

    const decodeBasicEntities = (t) => t && t.includes('&') ? t.replace(ENTITY_RE, (_, k) => ENTITY_MAP[k.toLowerCase()]) : String(t ?? '');

    function stripInlineMarkdown(text) {
        const s = String(text ?? '');
        if (!INLINE_MD_HINT_RE.test(s)) return s;
        return s
            .replace(/!?\[([^\[\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '$1')
            .replace(/`([^`\n]+)`/g, '$1')
            .replace(/\*\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*\*/g, '$1')
            .replace(/\*\*([^\s*](?:(?:[^*\n]|\*(?!\*))*[^\s*])?)\*\*/g, '$1')
            .replace(/\*([^\s*](?:[^*\n]*?[^\s*])?)\*/g, '$1')
            .replace(/~~([^~\n]+)~~/g, '$1')
            .replace(/(^|[\s(（【\[])(_{1,2})([^_\n]+)\2(?=[\s)）】\],.;:!?。，；：！？]|$)/g, '$1$3');
    }

    function safeSlice(str, start, end) {
        let s = max(0, start), e = min(str.length, end);
        if (s > 0 && s < str.length && str.charCodeAt(s) >= 0xDC00 && str.charCodeAt(s) <= 0xDFFF) s++;
        if (e > s && e < str.length && str.charCodeAt(e - 1) >= 0xD800 && str.charCodeAt(e - 1) <= 0xDBFF) e--;
        return str.slice(s, e);
    }

    const truncateText = (t, maxLen) => {
        const s = String(t ?? '').trim();
        return s.length <= maxLen ? s : safeSlice(s, 0, maxLen).trimEnd() + '…';
    };

    function toPlainLines(raw) {
        let s = String(raw ?? '');
        if (s.includes('<')) {
            s = s.replace(/<br\s*\/?>/gi, '\n')
                .replace(/<\/(?:p|div|li|h[1-6]|blockquote)>/gi, '\n')
                .replace(HTML_TAG_RE, '');
        }
        return decodeBasicEntities(s).split(/\r?\n/).map(line =>
            stripInlineMarkdown(line)
                .replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/, '')
                .replace(/[ \t]+/g, ' ')
                .trim(),
        ).filter(Boolean);
    }

    const extractPlainPreview = (raw) => truncateText(toPlainLines(safeSlice(raw, 0, 2400).replace(FENCE_BLOCK_RE, ' [代码块] ')).join('\n'), 180);
    const cleanInlineText = (text) => stripInlineMarkdown(decodeBasicEntities(text.replace(HTML_TAG_RE, ''))).trim();

    function getFullPlainText(entry) {
        if (entry.fullPlainText !== null) return entry.fullPlainText;
        const plain = toPlainLines(stripNonVisibleBlocks(entry.rawMes).text).join('\n');
        entry.fullPlainText = plain;
        entry.fullPlainLower = plain.toLowerCase();
        return plain;
    }

    function updateFenceState(line, state) {
        const fm = FENCE_MARKER_RE.exec(line);
        if (!fm) return false;
        const m = fm[1];
        if (!state.char) { state.char = m[0]; state.len = m.length; }
        else if (m[0] === state.char && m.length >= state.len) { state.char = ''; state.len = 0; }
        return true;
    }

    function extractTailFromLines(lines) {
        let lastPara = '', count = 0;
        for (let end = lines.length; end > 0 && count < 2; end -= 24) {
            const chunk = toPlainLines(lines.slice(max(0, end - 24), end).join('\n'));
            for (let i = chunk.length - 1; i >= 0 && count < 2; i--) {
                if (!lastPara) lastPara = chunk[i];
                count++;
            }
        }
        return { lastPara, hasMultiple: count >= 2 };
    }

    function getTailPreview(entry) {
        if (entry.tail !== null) return entry.tail;
        if (!entry.rawMes || (entry.quoteStartLine < 0 && !entry.rawMes.includes('\n') && !entry.rawMes.includes('<'))) {
            return (entry.tail = '');
        }
        const { text: stripped } = stripNonVisibleBlocks(entry.rawMes);
        if (!stripped) return (entry.tail = '');
        const lines = stripped.split(/\r?\n/), outside = [], fence = { char: '', len: 0 };
        const skip = i => i === entry.headingLine || (i >= entry.quoteStartLine && i < entry.quoteEndLine);
        for (let i = 0; i < lines.length; i++) {
            if (skip(i) || updateFenceState(lines[i], fence)) continue;
            if (!fence.char && !HR_LINE_RE.test(lines[i].trim())) outside.push(lines[i]);
        }
        let res = extractTailFromLines(outside);
        if (!res.lastPara) res = extractTailFromLines(lines.filter((l, i) => !skip(i) && !FENCE_MARKER_RE.test(l) && !HR_LINE_RE.test(l.trim())));
        return (entry.tail = res.hasMultiple || entry.quoteStartLine >= 0 ? truncateText(res.lastPara, 140) : '');
    }

    function parseFloorEntry(message, index, prev) {
        const msg = message || {}, isUser = Boolean(msg.is_user), isSystem = Boolean(msg.is_system);
        const sender = String(msg.name || (isUser ? '我' : '角色')), rawMes = String(msg.mes ?? '');
        const hasMedia = Boolean(msg?.extra?.image || (Array.isArray(msg?.extra?.media) && msg.extra.media.length > 0));
        if (prev && prev.index === index && prev.rawMes === rawMes && prev.sender === sender &&
            prev.isUser === isUser && prev.isSystem === isSystem && prev.hasMedia === hasMedia) return prev;

        const { text: stripped, pendingThink } = stripNonVisibleBlocks(rawMes);
        let headingLine = -1, headingLevel = 0, title = sender, detail = '', quoteStartLine = -1, quoteEndLine = -1;

        if (pendingThink && !stripped) {
            detail = '（思考中…）';
        } else if (stripped) {
            const lines = stripped.split(/\r?\n/), fence = { char: '', len: 0 };
            let heading = null;
            for (let i = 0; i < lines.length; i++) {
                if (updateFenceState(lines[i], fence) || fence.char) continue;
                const hm = ATX_HEADING_RE.exec(lines[i].trimEnd());
                const rawTitle = hm?.[2].replace(/(?:^|[ \t]+)#+$/, '').trim();
                if (rawTitle) { heading = { lineIndex: i, level: hm[1].length, rawTitle }; break; }
            }
            if (heading) {
                headingLine = heading.lineIndex;
                headingLevel = heading.level;
                title = cleanInlineText(heading.rawTitle) || heading.rawTitle;
                let idx = heading.lineIndex + 1;
                while (idx < lines.length && !lines[idx].trim()) idx++;
                if (idx < lines.length && BLOCKQUOTE_RE.test(lines[idx])) {
                    const qStart = idx, quoteLines = [];
                    while (idx < lines.length) {
                        const qm = BLOCKQUOTE_RE.exec(lines[idx]);
                        if (!qm) break;
                        quoteLines.push(cleanInlineText(qm[1].replace(/^(?:[ \t]*>)+[ \t]?/, '')));
                        idx++;
                    }
                    detail = truncateText(quoteLines.join('\n'), 260);
                    if (detail) { quoteStartLine = qStart; quoteEndLine = idx; }
                }
                if (!detail) {
                    detail = extractPlainPreview(lines.slice(idx).join('\n')) ||
                        extractPlainPreview(lines.slice(0, heading.lineIndex).concat(lines.slice(heading.lineIndex + 1)).join('\n'));
                }
            } else {
                detail = extractPlainPreview(stripped);
            }
        }
        if (!detail) detail = hasMedia ? '[图片/媒体]' : '（无文字内容）';

        return {
            index, isUser, isSystem, hasMedia, sender,
            senderLower: headingLevel ? sender.toLowerCase() : '',
            rawMes, fullPlainText: null, fullPlainLower: null, tail: null,
            headingLine, headingLevel, title, titleLower: title.toLowerCase(),
            detail, quoteStartLine, quoteEndLine,
        };
    }

    function buildSearchSnippets(entry, queryLower, maxMatches = 3) {
        const text = getFullPlainText(entry), lower = entry.fullPlainLower, qLen = queryLower.length;
        const hits = [], multiGap = max(qLen, 24);
        for (let cursor = 0; cursor < lower.length && hits.length < maxMatches;) {
            const pos = lower.indexOf(queryLower, cursor);
            if (pos === -1) break;
            hits.push(pos);
            cursor = pos + multiGap;
        }
        if (!hits.length) return [];
        const before = hits.length === 1 ? 40 : 12, after = hits.length === 1 ? 96 : 36;
        let start = max(0, hits[0] - before), prevEnd = 0;
        return hits.map((pos, i) => {
            const nextStart = i + 1 < hits.length ? max(pos + qLen, hits[i + 1] - before) : text.length;
            const end = min(nextStart, pos + qLen + after);
            let snippet = safeSlice(text, start, end).replace(/\s+/g, ' ').trim();
            if (start > prevEnd) snippet = '…' + snippet;
            if (end < nextStart) snippet += '…';
            prevEnd = end;
            start = nextStart;
            return { text: snippet, pos };
        });
    }

    function appendHighlightedText(container, text, queryLower) {
        const source = String(text ?? '');
        if (!queryLower) { container.textContent = source; return; }
        const lower = source.toLowerCase(), qLen = queryLower.length;
        let cursor = 0, marks = 0;
        while (cursor < source.length && marks < 20) {
            const hit = lower.indexOf(queryLower, cursor);
            if (hit === -1) break;
            if (hit > cursor) container.append(source.slice(cursor, hit));
            container.append(el('mark', 'st-ctoc-mark', source.slice(hit, hit + qLen)));
            cursor = hit + qLen;
            marks++;
        }
        if (cursor < source.length) container.append(source.slice(cursor));
    }

    // ─── UI 构建 ──────────────────────────────────────────────────────────────

    function el(tag, className, text, attrs) {
        const node = hostDoc.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        if (attrs) {
            for (const [k, v] of Object.entries(attrs)) {
                if (k === 'id' || k === 'type' || k === 'title') node[k] = v;
                else node.setAttribute(k, v);
            }
        }
        return node;
    }

    function offEvent(eventSource, name, handler) {
        try { (eventSource.removeListener || eventSource.off)?.call(eventSource, name, handler); } catch (_) {}
    }

    function makeButton({ className, icon, label, title, onClick }) {
        const btn = el('button', className, icon ? undefined : label, { type: 'button', title, 'aria-label': title });
        if (icon) btn.append(el('i', `fa-solid fa-${icon}`));
        addDomListener(btn, 'click', (e) => { e.stopPropagation(); onClick(e); });
        return btn;
    }

    const makeIconButton = (icon, title, onClick) => makeButton({ className: 'st-ctoc-btn', icon, title, onClick });
    const makeFilterButton = (label, title, onClick) => makeButton({ className: 'st-ctoc-filter-btn', label, title, onClick });

    function toggleOpen(e) {
        e?.stopPropagation();
        if (coveringDrawerObserver) restoreDockedPanel();
        else setOpen(!isOpen);
        if (isOpen && e?.detail === 0) searchInputEl.focus({ preventScroll: true });
    }

    const setPressed = (btn, active) => { togCls(btn, 'is-active', active); setAttr(btn, 'aria-pressed', String(active)); };

    function syncFilterButtonsUI() {
        setPressed(userFilterBtn, prefs.roleFilter === 'user');
        setPressed(charFilterBtn, prefs.roleFilter === 'char');
        setPressed(headingFilterBtn, prefs.onlyHeadings);
    }

    function syncSortButtonUI() {
        if (!sortOrderBtn) return;
        const rev = prefs.reverseOrder;
        if (sortOrderBtn.firstElementChild) sortOrderBtn.firstElementChild.className = `fa-solid fa-arrow-down-${rev ? '9-1' : '1-9'}`;
        setAriaTitle(sortOrderBtn, rev ? '当前：倒序显示（最新→0楼，点击切换正序）' : '当前：正序显示（0楼→最新，点击切换倒序）');
        setPressed(sortOrderBtn, rev);
        if (jumpTopBtn) setAriaTitle(jumpTopBtn, rev ? '跳到最新楼层（顶部）' : '跳到 0 楼');
        if (jumpBottomBtn) setAriaTitle(jumpBottomBtn, rev ? '跳到 0 楼（底部）' : '跳到最新楼层');
    }

    function syncEntryOpenVisuals() {
        const visible = isOpen && !coveringDrawerObserver;
        for (const btn of [iconEl, bookmarkEl, qrBtnEl]) setAttr(btn, 'aria-expanded', String(visible));
        togCls(iconEl, 'openIcon', visible);
        togCls(iconEl, 'closedIcon', !visible);
        togCls(bookmarkEl, 'is-open', visible);
        togCls(qrBtnEl, 'is-open', visible);
    }

    const getTopBarHolder = () => byId('top-settings-holder') || byId('top-bar');

    function hasOtherVisibleQrContent(node) {
        if (!node || node === qrGroupEl) return false;
        const cs = readComputed(node);
        if (cs?.display === 'none' || cs?.visibility === 'hidden') return false;
        if (node.id !== 'qr--bar' && !hasCls(node, 'qr--buttons')) {
            return node.matches('button, .qr--button, [role="button"]') || node.childElementCount > 0 || Boolean(node.textContent.trim());
        }
        for (const child of node.children) if (hasOtherVisibleQrContent(child)) return true;
        return false;
    }

    function canStackInside(container) {
        const cs = readComputed(container);
        return !cs || (!cs.display.includes('grid') && !(cs.display.includes('flex') && cs.flexDirection.startsWith('row') && cs.flexWrap === 'nowrap'));
    }

    function mountQuickBar(qrBar, sendForm, nonQr, formSheld) {
        if (hasOtherVisibleQrContent(qrBar)) {
            qrBarEl.remove();
            if (qrGroupEl.parentElement !== qrBar) qrBar.append(qrGroupEl);
        } else {
            const anchor = nonQr && canStackInside(nonQr.parentElement) ? nonQr : sendForm;
            const container = anchor?.parentElement || formSheld;
            if (!container) return false;
            if (qrGroupEl.parentElement !== qrBarEl) qrBarEl.append(qrGroupEl);
            if (anchor && qrBarEl.nextElementSibling !== anchor) container.insertBefore(qrBarEl, anchor);
            else if (!anchor && qrBarEl.parentElement !== container) container.prepend(qrBarEl);
            const surface = hasSurface(readComputed(container)) ? null : findSurface(
                sendForm, nonQr, qrBar, formSheld, byId('chat'), byId('sheld'), hostDoc.body,
            );
            mirrorSurface(surface, qrBarEl);
        }
        qrBtnEl.classList.remove('is-fallback-surface');
        const cs = readComputed(qrBtnEl);
        togCls(qrBtnEl, 'is-fallback-surface', !hasSurface(cs) && !pickBorderColor(cs));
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
        detachQuickBarObserver();
        if (disposed || prefs.entryPos !== 'quickbar') return;
        const formSheld = byId('form_sheld'), sendForm = byId('send_form');
        const nonQr = byId('nonQRFormItems'), qrBar = byId('qr--bar');
        const container = formSheld || sendForm?.parentElement;
        if (mountQuickBar(qrBar, sendForm, nonQr, formSheld)) {
            drawerEl.remove();
        } else {
            const holder = getTopBarHolder();
            if (holder && drawerEl.parentElement !== holder) { holder.append(drawerEl); syncTopIconMetrics(); }
        }

        quickBarObserver ??= new hostWin.MutationObserver(scheduleQuickBarSync);
        const attributeFilter = ['style', 'class', 'hidden'];
        if (!container) {
            quickBarObserver.observe(hostDoc.body, { childList: true });
            const sheld = byId('sheld');
            if (sheld) quickBarObserver.observe(sheld, { childList: true, subtree: true });
        } else {
            if (container.parentElement) quickBarObserver.observe(container.parentElement, { childList: true });
            for (const t of new Set([container, sendForm, nonQr?.parentElement])) {
                if (t) quickBarObserver.observe(t, { childList: true, attributeFilter });
            }
            if (nonQr) quickBarObserver.observe(nonQr, { attributeFilter });
        }
        if (qrBar) quickBarObserver.observe(qrBar, { childList: true, subtree: true, attributeFilter });
    }

    function setPosition(target, x, y) {
        const left = `${round(x)}px`, top = `${round(y)}px`;
        if (target.style.left !== left) target.style.left = left;
        if (target.style.top !== top) target.style.top = top;
    }

    function setBoxRect(target, left, top, width, height) {
        setPosition(target, left, top);
        target.style.width = `${round(width)}px`;
        target.style.height = `${round(height)}px`;
    }

    function bindPointerDrag(handle, { threshold, canStart, onStart, onMove, onEnd }) {
        let startX = 0, startY = 0, moved = false, activePointerId = null;
        addDomListener(handle, 'pointerdown', (e) => {
            if (activePointerId !== null || (e.button !== 0 && e.pointerType === 'mouse') || (canStart && !canStart(e))) return;
            activePointerId = e.pointerId;
            startX = e.clientX;
            startY = e.clientY;
            moved = false;
            try { handle.setPointerCapture(e.pointerId); } catch (_) {}
            onStart?.(e, false);
        });
        addDomListener(handle, 'pointermove', (e) => {
            if (activePointerId === null || e.pointerId !== activePointerId) return;
            const dx = e.clientX - startX, dy = e.clientY - startY;
            if (!moved) {
                if (Math.hypot(dx, dy) < threshold) return;
                moved = true;
                onStart?.(e, true);
            }
            onMove(dx, dy, e);
        });
        const finish = (e) => {
            if (activePointerId === null || (e?.pointerId !== undefined && e.pointerId !== activePointerId)) return;
            const wasMoved = moved;
            activePointerId = null;
            moved = false;
            onEnd(wasMoved, e);
        };
        for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) addDomListener(handle, ev, finish);
    }

    function applyBookmarkPosition() {
        if (!bookmarkEl?.isConnected || isBookmarkDragging) return;
        const ratio = prefs.bookmarkOffset;
        let edge = prefs.bookmarkEdge;
        const spanL = edge === 'left' ? safeBounds.left : edge === 'right' ? safeBounds.right - 34
            : clamp(safeBounds.left + ratio * safeBounds.width - 23, safeBounds.left, safeBounds.right - 46);
        const spanR = edge === 'left' ? safeBounds.left + 34 : edge === 'right' ? safeBounds.right : spanL + 46;
        const bc = resolveChromeInsets(chromeBoxesCache, safeBounds, spanL, spanR);
        const left = safeBounds.left + bc.left, top = safeBounds.top + bc.top;
        const width = max(1, safeBounds.width - bc.left - bc.right);
        const height = max(1, safeBounds.height - bc.top - bc.bottom);

        let minY = top + 6, maxY = top + height - 6;
        if (isOpen && !coveringDrawerObserver && prefs.mode !== 'float') {
            if (edge === 'bottom' || edge === 'top') {
                const panel = getRect(panelEl);
                const center = safeBounds.left + ratio * safeBounds.width;
                if (panel && center + 23 >= panel.left && center - 23 <= panel.right) {
                    edge = narrowScreen.matches ? (ratio < 0.5 ? 'left' : 'right') : prefs.mode;
                }
            }
            if (narrowScreen.matches || edge === prefs.mode) {
                const list = getRect(listEl);
                if (list) { minY = max(minY, list.top); maxY = min(maxY, list.bottom); }
            }
        }
        if (!hasCls(bookmarkEl, `edge-${edge}`)) {
            bookmarkEl.classList.remove('edge-top', 'edge-bottom', 'edge-left', 'edge-right');
            bookmarkEl.classList.add(`edge-${edge}`);
            bookmarkWidth = 0;
        }
        if (!bookmarkWidth) { bookmarkWidth = bookmarkEl.offsetWidth; bookmarkHeight = bookmarkEl.offsetHeight; }
        const bw = bookmarkWidth, bh = bookmarkHeight;
        const cramped = isOpen && !coveringDrawerObserver && prefs.mode !== 'float' &&
            (edge === 'left' || edge === 'right') && maxY - minY < bh;
        const visibility = cramped ? 'hidden' : '';
        if (bookmarkEl.style.visibility !== visibility) bookmarkEl.style.visibility = visibility;
        if (cramped) return;
        const x = edge === 'left' ? left : edge === 'right' ? left + width - bw
            : clamp(safeBounds.left + ratio * safeBounds.width - bw / 2, left + 6, max(left + 6, left + width - bw - 6));
        const y = edge === 'top' ? top : edge === 'bottom' ? top + height - bh
            : clamp(safeBounds.top + ratio * safeBounds.height - bh / 2, minY, max(minY, maxY - bh));
        setPosition(bookmarkEl, x, y);
    }

    function bindBookmarkDrag(btn) {
        let origLeft = 0, origTop = 0, dragW = 0, dragH = 0, dragX = 0, dragY = 0, suppressClickUntil = 0;
        addDomListener(btn, 'click', (e) => {
            e.stopPropagation();
            if (Date.now() < suppressClickUntil) { suppressClickUntil = 0; return; }
            toggleOpen(e);
        });
        bindPointerDrag(btn, {
            threshold: 6,
            onStart(_, started) {
                if (!started) { const r = getRect(btn); origLeft = dragX = r.left; origTop = dragY = r.top; return; }
                isBookmarkDragging = true;
                btn.classList.add('is-dragging');
                btn.classList.remove('edge-top', 'edge-bottom', 'edge-left', 'edge-right');
                dragW = btn.offsetWidth;
                dragH = btn.offsetHeight;
                setPosition(btn, origLeft, origTop);
            },
            onMove(dx, dy) {
                const { left, top, width, height } = safeBounds;
                dragX = clamp(round(origLeft + dx), left, left + width - dragW);
                dragY = clamp(round(origTop + dy), top, top + height - dragH);
                btn.style.transform = `translate3d(${dragX - origLeft}px,${dragY - origTop}px,0)`;
            },
            onEnd(wasMoved, e) {
                if (!wasMoved) return;
                isBookmarkDragging = false;
                suppressClickUntil = Date.now() + 120;
                const { left, top, width: vw, height: vh } = safeBounds;
                const cx = dragX + dragW / 2 - left, cy = dragY + dragH / 2 - top;
                btn.style.transform = '';
                btn.classList.remove('is-dragging');
                if (e?.type === 'pointercancel') { applyBookmarkPosition(); return; }
                const edge = [['left', cx], ['right', vw - cx], ['top', cy], ['bottom', vh - cy]].sort((a, b) => a[1] - b[1])[0][0];
                prefs.bookmarkEdge = edge;
                prefs.bookmarkOffset = clamp(edge === 'top' || edge === 'bottom' ? cx / vw : cy / vh, 0.04, 0.96);
                applyBookmarkPosition();
                savePrefs();
            },
        });
    }

    function applyEntryPosUI() {
        for (const [pos, btn] of Object.entries(entryPosButtons)) setPressed(btn, pos === prefs.entryPos);
        if (prefs.entryPos !== 'quickbar') { detachQuickBarObserver(); qrGroupEl.remove(); qrBarEl.remove(); }
        if (prefs.entryPos !== 'bookmark') bookmarkEl.remove();
        if (prefs.entryPos === 'topbar') {
            const holder = getTopBarHolder();
            if (holder && drawerEl.parentElement !== holder) holder.append(drawerEl);
            syncTopIconMetrics();
        } else if (prefs.entryPos === 'bookmark') {
            drawerEl.remove();
            if (bookmarkEl.parentElement !== hostDoc.body) hostDoc.body.append(bookmarkEl);
            syncPanelSurfaceStyles();
            syncViewport();
        } else {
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
        if (isOpen && !disposed) renderList(false, true);
    }

    function bindSearch() {
        Object.assign(searchInputEl, { type: 'search', placeholder: '搜索全文 / 楼层号…', enterKeyHint: 'search' });
        setAttr(searchInputEl, 'aria-label', '搜索全文或楼层号，回车跳到本页首条结果');
        let composing = false;
        addDomListener(searchInputEl, 'compositionstart', () => { composing = true; clearTimeout(searchTimer); });
        addDomListener(searchInputEl, 'compositionend', () => { composing = false; commitSearch(); });
        addDomListener(searchInputEl, 'input', e => {
            if (composing || e.isComposing) return;
            clearTimeout(searchTimer);
            if (searchInputEl.value.trim()) {
                const delay = currentEntries.length > 800 ? 140 : currentEntries.length > 300 ? 100 : 60;
                searchTimer = setTimeout(commitSearch, delay);
            } else {
                commitSearch();
            }
        });
        addDomListener(searchInputEl, 'keydown', e => {
            if (e.key !== 'Enter' || composing || e.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.repeat) return;
            commitSearch();
            const first = lastMatches[renderedRangeStart];
            if (searchQuery && first) {
                jumpToFloor(first.index, first.index === numericQuery() ? null : buildKeywordJumpTarget(first.index));
            }
        });
    }

    function buildUI() {
        drawerEl = el('div', 'drawer', undefined, { id: DRAWER_ID });
        const toggleWrap = el('div', 'drawer-header st-ctoc-toggle', undefined, { title: '章节目录 (Chapter TOC)' });
        iconEl = el('div', 'drawer-icon fa-solid fa-list-ol fa-fw closedIcon', undefined, {
            id: ICON_ID, role: 'button', tabindex: '0', 'aria-label': '章节目录', 'aria-controls': PANEL_ID,
        });
        toggleWrap.append(iconEl);
        drawerEl.append(toggleWrap);
        addDomListener(toggleWrap, 'click', toggleOpen);
        addDomListener(iconEl, 'keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleOpen(e); } });

        bookmarkEl = el('button', 'st-ctoc-bookmark', undefined, {
            id: BOOKMARK_ID, type: 'button', title: '章节目录（点击开关，拖动可停靠上下左右边缘）',
            'aria-label': '章节目录', 'aria-controls': PANEL_ID,
        });
        bookmarkEl.append(el('i', 'fa-solid fa-list-ol'));
        bindBookmarkDrag(bookmarkEl);

        qrBarEl = el('div', 'st-ctoc-qr-bar', undefined, { id: QR_BAR_ID });
        qrGroupEl = el('div', 'st-ctoc-qr-group', undefined, { id: QR_GROUP_ID });
        qrBtnEl = el('button', 'menu_button st-ctoc-qr-btn', undefined, {
            id: QR_BTN_ID, type: 'button', title: '打开/关闭章节目录', 'aria-label': '章节目录', 'aria-controls': PANEL_ID,
        });
        qrBtnEl.append(el('i', 'fa-solid fa-list-ol'), el('span', '', '目录'));
        addDomListener(qrBtnEl, 'click', toggleOpen);
        qrGroupEl.append(qrBtnEl);

        panelEl = el('aside', '', undefined, { id: PANEL_ID, 'aria-label': '小说章节目录' });

        const header = el('div', 'st-ctoc-header');
        const titleWrap = el('div', 'st-ctoc-title-wrap');
        titleWrap.append(el('i', 'fa-solid fa-book-open'), el('span', 'st-ctoc-title-text', '章节目录'));

        const actions = el('div', 'st-ctoc-actions');
        for (const [pos, icon, title] of [
            ['topbar', 'window-maximize', '入口位置：顶栏功能栏'],
            ['bookmark', 'bookmark', '入口位置：可停靠边缘书签'],
            ['quickbar', 'keyboard', '入口位置：输入框上方快捷栏'],
        ]) entryPosButtons[pos] = makeIconButton(icon, title, () => setEntryPos(pos));
        dockModeBtn = makeIconButton('table-columns', '替代右侧角色栏显示', () => {
            if (prefs.mode === 'float') setMode(prefs.lastDockSide);
            else if (!narrowScreen.matches) setMode(prefs.mode === 'left' ? 'right' : 'left');
        });
        dockModeBtn.classList.add('st-ctoc-dock');
        floatModeBtn = makeIconButton('up-down-left-right', '悬浮可拖拽模式', () => setMode('float'));
        actions.append(
            ...Object.values(entryPosButtons), el('span', 'st-ctoc-sep'),
            dockModeBtn, floatModeBtn, el('span', 'st-ctoc-sep'),
            makeIconButton('rotate-right', '刷新目录', () => refreshList(false, true)),
            makeIconButton('xmark', '关闭', () => setOpen(false)),
        );
        header.append(titleWrap, actions);

        const toolbar = el('div', 'st-ctoc-toolbar');
        searchInputEl = el('input', 'st-ctoc-search text_pole');
        bindSearch();
        const applyFilter = () => { filteredPage = 0; syncFilterButtonsUI(); savePrefs(); renderList(false, true); };
        userFilterBtn = makeFilterButton('U', '仅显示用户楼层 (User)', () => { prefs.roleFilter = prefs.roleFilter === 'user' ? 'all' : 'user'; applyFilter(); });
        charFilterBtn = makeFilterButton('C', '仅显示角色楼层 (Character)', () => { prefs.roleFilter = prefs.roleFilter === 'char' ? 'all' : 'char'; applyFilter(); });
        headingFilterBtn = makeFilterButton('#', '仅显示包含 Markdown 标题的章节', () => { prefs.onlyHeadings = !prefs.onlyHeadings; applyFilter(); });
        syncFilterButtonsUI();
        toolbar.append(searchInputEl, userFilterBtn, charFilterBtn, headingFilterBtn);

        listEl = el('div', 'st-ctoc-list');
        addDomListener(listEl, 'click', (e) => {
            const item = e.target.closest?.('.st-ctoc-item');
            if (!item || !listEl.contains(item)) return;
            const mesid = Number(item.dataset.mesid);
            if (!isInt(mesid) || mesid < 0) return;
            const snippetLine = e.target.closest?.('.st-ctoc-snippet-line');
            const rawPos = snippetLine?.dataset.hitPos ?? item.dataset.hitPos;
            const hitPos = rawPos !== undefined ? Number(rawPos) : null;
            jumpToFloor(mesid, !snippetLine && mesid === numericQuery() ? null : buildKeywordJumpTarget(mesid, isInt(hitPos) ? hitPos : null));
        });

        pagerEl = el('div', 'st-ctoc-pager');
        pagePrevBtn = makeIconButton('chevron-left', '上一页', () => goToPage(getActivePageIndex() - 1));
        pageSelectEl = el('select', 'st-ctoc-page-select', undefined, { 'aria-label': '选择目录页码' });
        addDomListener(pageSelectEl, 'change', () => { const n = Number(pageSelectEl.value); if (isInt(n)) goToPage(n); });
        pageNextBtn = makeIconButton('chevron-right', '下一页', () => goToPage(getActivePageIndex() + 1));
        pagerEl.append(pagePrevBtn, pageSelectEl, pageNextBtn);

        const footer = el('div', 'st-ctoc-footer');
        statusEl = el('span', 'st-ctoc-status', '共 0 楼', { role: 'status' });
        const footerActions = el('div', 'st-ctoc-footer-actions');
        jumpTopBtn = makeIconButton('angles-up', '跳到 0 楼', () => {
            if (currentEntries.length) jumpToFloor(prefs.reverseOrder ? currentEntries[currentEntries.length - 1].index : 0);
        });
        jumpBottomBtn = makeIconButton('angles-down', '跳到最新楼层', () => {
            if (currentEntries.length) jumpToFloor(prefs.reverseOrder ? 0 : currentEntries[currentEntries.length - 1].index);
        });
        sortOrderBtn = makeIconButton('arrow-down-1-9', '切换楼层正序/倒序显示', () => {
            prefs.reverseOrder = !prefs.reverseOrder;
            syncSortButtonUI();
            savePrefs();
            browsePage = filteredPage = 0;
            browsePageInitialized = currentEntries.length > PAGE_THRESHOLD;
            renderList(false, true);
        });
        syncSortButtonUI();
        tailToggleBtn = makeButton({
            className: 'st-ctoc-footer-toggle',
            label: '结尾',
            title: '开启后在楼层预览第 3 行显示该层最后一段开头内容',
            onClick: () => { prefs.showTail = !prefs.showTail; setPressed(tailToggleBtn, prefs.showTail); savePrefs(); renderCurrentPage(); },
        });
        setPressed(tailToggleBtn, prefs.showTail);
        footerActions.append(
            jumpTopBtn,
            makeIconButton('crosshairs', '定位当前阅读楼层', () => { syncActiveFloor(); scrollTocToActive(true); }),
            jumpBottomBtn,
            sortOrderBtn, tailToggleBtn,
        );
        footer.append(statusEl, footerActions);
        panelEl.append(header, toolbar, listEl, pagerEl, footer);

        addDomListener(panelEl, 'keydown', (e) => {
            if (e.key === 'Escape' && isOpen && !e.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
                [iconEl, bookmarkEl, qrBtnEl].find(b => b.isConnected)?.focus({ preventScroll: true });
            }
        });

        bindFloatDrag(header);
        bindResizeObservers();

        addDomListener(hostDoc, 'click', (e) => {
            if (!isOpen || !e.target?.closest) return;
            if (e.target.closest('.mes_hide, .mes_unhide')) { debouncedRefresh(); return; }
            if (prefs.mode === 'float' || coveringDrawerObserver) return;
            const navSel = '#leftNavDrawerIcon, #rightNavDrawerIcon';
            const navIcon = e.target.closest(navSel) || e.target.closest('.drawer-toggle, .drawer-header')?.querySelector(navSel);
            const preventIfOpen = (node) => {
                if (hasCls(node, 'openDrawer') && !node.hidden && node.style.display !== 'none') {
                    e.stopPropagation();
                    e.preventDefault();
                }
            };
            if (navIcon) {
                const side = navIcon.id === 'leftNavDrawerIcon' ? 'left' : 'right';
                if (!narrowScreen.matches && prefs.mode !== side) return;
                const nativePanel = byId(`${side}-nav-panel`);
                if (!nativePanel) return;
                preventIfOpen(nativePanel);
                if (narrowScreen.matches) setOpen(false);
                else showNativeDrawer(nativePanel);
            } else if (narrowScreen.matches && !e.target.closest(`#${DRAWER_ID}`)) {
                const otherDrawer = e.target.closest('#top-settings-holder :is(.drawer-toggle, .drawer-header, .drawer-icon)')?.closest('.drawer');
                if (otherDrawer) { preventIfOpen(qs('.drawer-content.openDrawer', otherDrawer)); setOpen(false); }
            }
        }, true);

        addDomListener(narrowScreen, 'change', syncDockControls);
        addDomListener(hostWin, 'pagehide', flushFloatResize);
        for (const ev of ['resize', 'pageshow', 'orientationchange']) addDomListener(hostWin, ev, scheduleViewportSync);
        addDomListener(hostWin.visualViewport, 'resize', scheduleViewportSync);
        addDomListener(hostWin.visualViewport, 'scroll', scheduleViewportSync, { passive: true });

        hostDoc.body.append(panelEl);

        iconClassObserver = new hostWin.MutationObserver(() => {
            if (disposed || !iconEl) return;
            const open = isOpen && !coveringDrawerObserver;
            if (hasCls(iconEl, 'openIcon') !== open) togCls(iconEl, 'openIcon', open);
            if (hasCls(iconEl, 'closedIcon') === open) togCls(iconEl, 'closedIcon', !open);
        });
        iconClassObserver.observe(iconEl, { attributes: true, attributeFilter: ['class'] });

        applyModeUI();
        applyEntryPosUI();
    }

    function applyAdaptiveZ(sheldZ, barZ, maskZ) {
        const dockBase = narrowScreen.matches ? 3004 : 3002;
        const minFloor = max(dockBase, sheldZ + 2);
        let popupCap = 29980;
        for (const pop of hostDoc.querySelectorAll(POPUP_Z_SEL)) {
            const cs = readComputed(pop), z = readZIndex(cs);
            if (isElementVisible(cs) && z > minFloor && getRect(pop)?.height > 0) popupCap = min(popupCap, z - 1);
        }
        const cap = (z) => min(popupCap, z);
        const dockZ = cap(max(minFloor, maskZ ? maskZ + 1 : 0));
        const floatZ = cap(max(3020, sheldZ + 10, barZ ? barZ + 2 : 0, maskZ ? maskZ + 2 : 0));
        const bmZ = cap(max(3025, floatZ + 5)), bmoZ = min(bmZ - 1, max(3019, floatZ - 1));
        setPanelVar('c-dock-z', dockZ !== dockBase ? String(dockZ) : '');
        setPanelVar('c-float-z', floatZ !== 3020 ? String(floatZ) : '');
        setStyleVar(bookmarkEl, '--c-bm-z', bmZ !== 3025 ? String(bmZ) : '');
        setStyleVar(bookmarkEl, '--c-bmo-z', bmoZ !== 3019 ? String(bmoZ) : '');
        chromeZ.veil = sheldZ >= 3001 ? String(cap(sheldZ + 1)) : '';
        chromeZ.hit = sheldZ >= 3000 ? String(cap(sheldZ + 1)) : '';
        setStyleVar(veilEl, '--c-veil-z', chromeZ.veil);
        setStyleVar(keywordHighlightOverlay, '--c-hit-z', chromeZ.hit);
    }

    function syncViewport() {
        const vv = hostWin.visualViewport;
        const useVisual = vv && abs(vv.scale - 1) < 0.01 && vv.height > 0;
        const height = useVisual ? floor(vv.height) : hostWin.innerHeight;
        const top = useVisual ? ceil(vv.offsetTop) : 0, vw = hostWin.innerWidth;
        const bookmark = prefs.entryPos === 'bookmark', floating = isOpen && prefs.mode === 'float', visible = isOpen && !coveringDrawerObserver;
        const cs = readComputed(visible ? panelEl : bookmarkEl);
        const inset = side => ceil(pf(cs?.getPropertyValue(`--st-ctoc-safe-${side}`)) || 0);
        const safeTop = inset('top'), safeLeft = inset('left'), safeRight = inset('right');
        const active = hostDoc.activeElement;
        const keyboard = useVisual && hostWin.innerHeight - height > max(80, hostWin.innerHeight * 0.15) &&
            (active?.isContentEditable || active?.matches('textarea, input:not([type=button], [type=checkbox], [type=radio], [type=range])'));
        const safeBottom = keyboard ? 0 : inset('bottom');
        const safeHeight = max(1, height - safeTop - safeBottom);
        safeBounds = {
            left: safeLeft, top: top + safeTop, right: max(safeLeft + 1, vw - safeRight),
            bottom: top + safeTop + safeHeight, width: max(1, vw - safeLeft - safeRight), height: safeHeight,
        };

        const { boxes, sheldZ } = (visible || bookmark) ? collectChromeBoxes(vw, hostWin.innerHeight) : { boxes: [], sheldZ: 0 };
        chromeBoxesCache = boxes;
        let maxBarZ = 0, maxMaskZ = 0;

        if (visible) {
            const narrow = narrowScreen.matches;
            const sheldRect = !narrow ? getRect(byId('sheld')) : null;
            const validSheld = Boolean(sheldRect && sheldRect.width > 100 && sheldRect.height > 100);

            if (floating) {
                const fc = resolveChromeInsets(boxes, safeBounds, safeBounds.left, safeBounds.right, !narrow);
                maxBarZ = fc.barZ; maxMaskZ = fc.maskZ;
                const fw = max(1, safeBounds.width - fc.left - fc.right), fh = max(1, safeBounds.height - fc.top - fc.bottom);
                floatBounds = { left: safeBounds.left + fc.left, top: safeBounds.top + fc.top, width: fw, height: fh };
                setPanelVar('c-fw', `${max(1, fw - 12)}px`);
                setPanelVar('c-fmax', `${max(1, fh - (narrow ? 8 : 12))}px`);
            } else {
                const leftSide = prefs.mode === 'left';
                const estW = validSheld ? max(240, leftSide ? sheldRect.left : vw - sheldRect.right) : max(240, vw * 0.25);
                const dc = resolveChromeInsets(boxes, safeBounds, narrow ? safeBounds.left : (leftSide ? 0 : max(0, vw - estW)), narrow ? safeBounds.right : (leftSide ? min(vw, estW) : vw));
                maxBarZ = dc.barZ; maxMaskZ = dc.maskZ;

                if (!narrow) {
                    const nativePanel = byId(`${prefs.mode}-nav-panel`), ncs = readComputed(nativePanel);
                    if (ncs?.position === 'fixed') {
                        const nr = getRect(nativePanel), maxTop = min(260, safeBounds.height * 0.42);
                        const bump = (cur, d, lim) => (d > 0 && d <= lim ? max(cur, ceil(d)) : cur);
                        if (nr?.width > 0 && nr.height > 0) {
                            dc.top = bump(dc.top, nr.top - safeBounds.top, maxTop);
                            dc.bottom = bump(dc.bottom, safeBounds.bottom - nr.bottom, min(200, safeBounds.height * 0.35));
                            const maxSide = min(180, safeBounds.width * 0.35);
                            if (leftSide) dc.left = bump(dc.left, nr.left - safeBounds.left, maxSide);
                            else dc.right = bump(dc.right, safeBounds.right - nr.right, maxSide);
                        }
                    }
                }

                const dockTop = narrow || dc.top > 0 ? safeTop + dc.top : 0;
                const dockBot = dc.bottom > 0 ? safeBottom + dc.bottom : 0;
                const dockLeft = dc.left > 0 ? safeLeft + dc.left : 0;
                const dockRight = dc.right > 0 ? safeRight + dc.right : 0;
                setPanelVar('c-dtop', `${dockTop}px`);
                setPanelVar('c-dbot', `${dockBot}px`);
                setPanelVar('c-dleft', `${dockLeft}px`);
                setPanelVar('c-dright', `${dockRight}px`);
                let dockW = '';
                if (!narrow && validSheld) {
                    const space = max(0, leftSide ? sheldRect.left - dockLeft : (vw - dockRight) - sheldRect.right);
                    const rawSW = readComputed(hostDoc.documentElement)?.getPropertyValue('--sheldWidth').trim() || '50vw';
                    const swPx = /px$/i.test(rawSW) ? pf(rawSW) : /(?:vw|%)$/i.test(rawSW) ? vw * pf(rawSW) / 100 : NaN;
                    if (!isFin(swPx) || abs(space - (vw - swPx) / 2) >= 2) dockW = `${space.toFixed(2)}px`;
                }
                setPanelVar('c-dock-w', dockW);
            }

            setPanelVar('c-vt', `${top}px`);
            setPanelVar('c-vh', `${height}px`);
            togCls(panelEl, 'st-ctoc-keyboard', Boolean(keyboard));
            togCls(panelEl, 'st-ctoc-compact', safeHeight < 340 && (touch || narrow));
            if (floating && !isDragging) applyFloatBounds();
        } else if (bookmark) {
            const bc = resolveChromeInsets(boxes, safeBounds, safeBounds.left, safeBounds.right);
            maxBarZ = bc.barZ; maxMaskZ = bc.maskZ;
        }

        if (visible || bookmark) applyAdaptiveZ(sheldZ, maxBarZ, maxMaskZ);
        if (bookmark) applyBookmarkPosition();
    }

    function scheduleViewportSync(event) {
        if (event?.currentTarget === hostWin && hostWin.innerWidth !== lastWindowWidth) {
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
                if (isOpen) syncThemeStyles(true);
                else if (prefs.entryPos === 'bookmark') syncPanelSurfaceStyles();
                scheduleQuickBarSync();
            }
            if (isOpen || prefs.entryPos === 'bookmark') syncViewport();
        });
    }

    function clampFloatPos(x, y, rect) {
        const { left: minX, width, height, top } = floatBounds;
        return [
            clamp(round(x), minX, max(minX, floor(minX + width - rect.width))),
            clamp(round(y), top, max(top, floor(top + height - rect.height))),
        ];
    }

    const placeFloat = (x, y, rect) => setPosition(panelEl, ...clampFloatPos(x, y, rect));

    function bindFloatDrag(handle) {
        let origin = null, dragX = 0, dragY = 0;
        bindPointerDrag(handle, {
            threshold: 3,
            canStart: (e) => prefs.mode === 'float' && !isDragging && !e.target.closest?.('button, input, select, textarea, a'),
            onStart(e, started) {
                if (started) return;
                origin = getRect(panelEl);
                dragX = origin.left;
                dragY = origin.top;
                isDragging = true;
                panelEl.classList.add('st-ctoc-dragging');
                e.preventDefault();
            },
            onMove(dx, dy) {
                [dragX, dragY] = clampFloatPos(origin.left + dx, origin.top + dy, origin);
                panelEl.style.transform = `translate3d(${dragX - origin.left}px,${dragY - origin.top}px,0)`;
            },
            onEnd(wasMoved, e) {
                if (!isDragging) return;
                isDragging = false;
                panelEl.style.transform = '';
                panelEl.classList.remove('st-ctoc-dragging');
                if (wasMoved && e?.type !== 'pointercancel') {
                    setPosition(panelEl, dragX, dragY);
                    prefs.x = dragX - safeBounds.left;
                    prefs.y = dragY - safeBounds.top;
                    savePrefs();
                }
                syncViewport();
            },
        });
    }

    function bindResizeObservers() {
        if (!hostWin.ResizeObserver) return;
        panelResizeObserver = new hostWin.ResizeObserver(captureFloatResize);
        panelResizeObserver.observe(panelEl);

        const lastSizes = new WeakMap();
        chromeResizeObserver = new hostWin.ResizeObserver((entries) => {
            if (disposed || (!isOpen && prefs.entryPos !== 'bookmark')) return;
            let changed = false;
            for (const entry of entries) {
                const key = entry.target.id === 'sheld'
                    ? `${round(entry.contentRect.width)}`
                    : `${round(entry.contentRect.width)}x${round(entry.contentRect.height)}`;
                if (lastSizes.get(entry.target) !== key) { lastSizes.set(entry.target, key); changed = true; }
            }
            if (changed) scheduleViewportSync();
        });
        for (const id of ['top-bar', 'top-settings-holder', 'sheld']) {
            const node = byId(id);
            if (node) chromeResizeObserver.observe(node);
        }
    }

    function captureFloatResize() {
        if (!isOpen || prefs.mode !== 'float' || isDragging) return;
        const w = max(240, round(pf(panelEl.style.width))), h = max(220, round(pf(panelEl.style.height)));
        if (!isFin(w) || !isFin(h) || (w === prefs.width && h === prefs.height)) return;
        const rect = getRect(panelEl);
        placeFloat(rect.left, rect.top, rect);
        prefs.width = w;
        prefs.height = h;
        prefs.x = pf(panelEl.style.left) - safeBounds.left;
        prefs.y = pf(panelEl.style.top) - safeBounds.top;
        clearTimeout(resizeSaveTimer);
        resizeSaveTimer = setTimeout(savePrefs, 220);
    }

    function flushFloatResize() {
        captureFloatResize();
        if (resizeSaveTimer !== null) savePrefs();
    }

    function applyFloatBounds() {
        if (!isOpen) return;
        const rect = getRect(panelEl);
        const defaultLeft = max(6, safeBounds.width - rect.width - 24);
        const defaultTop = clamp(56, 6, max(6, safeBounds.height - rect.height - 6));
        placeFloat(safeBounds.left + (prefs.x ?? defaultLeft), safeBounds.top + (prefs.y ?? defaultTop), rect);
    }

    function showNativeDrawer(drawer) {
        let wasOpen = hasCls(drawer, 'openDrawer');
        let wasHidden = drawer.hidden || drawer.style.display === 'none';
        coveringDrawerObserver = new hostWin.MutationObserver(() => {
            const open = hasCls(drawer, 'openDrawer');
            const hidden = drawer.hidden || drawer.style.display === 'none';
            if (!drawer.isConnected || (!wasHidden && hidden) || (wasOpen && !open)) restoreDockedPanel();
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
        const floating = prefs.mode === 'float', left = (floating ? prefs.lastDockSide : prefs.mode) === 'left';
        dockModeBtn.firstElementChild.className = `fa-solid fa-${narrowScreen.matches ? 'rectangle-list' : 'table-columns'}`;
        const side = left ? '左侧预设栏' : '右侧角色栏';
        setAriaTitle(
            dockModeBtn,
            narrowScreen.matches
                ? (floating ? '切换为全宽目录' : '当前：全宽目录')
                : (floating ? `切换为替代${side}显示` : `当前：替代${side}（点击切至${left ? '右侧角色栏' : '左侧预设栏'}）`),
        );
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
            for (const key of FLOAT_STYLE_KEYS) panelEl.style[key] = '';
        }
        if (isOpen) syncViewport();
        if (isOpen || prefs.entryPos === 'bookmark') syncPanelSurfaceStyles();
    }

    function syncPanelVisibility() {
        const visible = isOpen && !coveringDrawerObserver;
        togCls(panelEl, 'st-ctoc-open', visible);
        syncEntryOpenVisuals();
        const body = hostDoc.body;
        if (!body) return;
        const docked = visible && prefs.mode !== 'float';
        for (const side of VALID_DOCK_SIDES) {
            togCls(body, `st-ctoc-replace-${side}`, docked && (narrowScreen.matches || prefs.mode === side));
        }
    }

    function clearFloatDragging() {
        if (!isDragging) return;
        isDragging = false;
        panelEl.style.transform = '';
        panelEl.classList.remove('st-ctoc-dragging');
    }

    function setMode(nextMode) {
        if (!VALID_MODES.includes(nextMode) || prefs.mode === nextMode) return;
        captureFloatResize();
        clearFloatDragging();
        prefs.mode = nextMode;
        if (nextMode !== 'float') prefs.lastDockSide = nextMode;
        savePrefs();
        applyModeUI();
    }

    function setOpen(nextOpen) {
        if (!panelEl) return;
        if (!nextOpen) { flushFloatResize(); clearFloatDragging(); stopWatchingDrawer(); }
        isOpen = Boolean(nextOpen);

        if (isOpen) {
            clearTimeout(indexReleaseTimer);
            indexReleaseTimer = null;
            // 先写入主题变量再显面板，避免显示后触发整棵目录树样式失效重排
            syncThemeStyles(true);
            syncPanelVisibility();
            attachChatScrollListener();
            if (prefs.entryPos === 'quickbar') syncQuickEntry();
            if (prefs.entryPos === 'topbar') syncTopIconMetrics();
            syncViewport();
            refreshList(true, false);
            scrollTocToActive(false);
        } else {
            syncPanelVisibility();
            detachChatScrollListener();
            if (prefs.entryPos === 'bookmark') syncViewport();
            commitSearch();
            if (!searchQuery) {
                clearTimeout(indexReleaseTimer);
                indexReleaseTimer = setTimeout(() => {
                    indexReleaseTimer = null;
                    if (!isOpen && !disposed && !searchQuery) {
                        for (const entry of currentEntries) {
                            entry.fullPlainText = entry.fullPlainLower = null;
                            if (!prefs.showTail) entry.tail = null;
                        }
                    }
                }, 60000);
            }
        }
    }

    // ─── 目录渲染、全文搜索与实时同步 ───────────────────────────────────────

    function resetPaginationState() {
        lastMatches = [];
        lastMatchState = null;
        browsePage = filteredPage = renderedRangeStart = 0;
        browsePageInitialized = false;
        itemNodeCache = new Map();
        highlightedItem = null;
    }

    const isFilteredView = () => Boolean(searchQuery) || prefs.roleFilter !== 'all' || prefs.onlyHeadings;
    const getActivePageIndex = () => isFilteredView() ? filteredPage : browsePage;
    const numericQuery = () => /^\d+$/.test(searchQuery) ? Number(searchQuery) : null;

    function setActivePageIndex(nextPage) {
        if (isFilteredView()) filteredPage = nextPage;
        else { browsePage = nextPage; browsePageInitialized = true; }
    }

    function findMatchIndexByMesId(mesid) {
        if (!isInt(mesid) || mesid < 0 || !lastMatches.length) return -1;
        if (!isFilteredView()) {
            const idx = prefs.reverseOrder ? lastMatches.length - 1 - mesid : mesid;
            if (lastMatches[idx]?.index === mesid) return idx;
        }
        return lastMatches.findIndex(e => e.index === mesid);
    }

    function ensurePageForMesId(mesid) {
        if (lastMatches.length <= PAGE_THRESHOLD) return false;
        const matchIdx = findMatchIndexByMesId(mesid);
        if (matchIdx === -1) return false;
        const targetPage = floor(matchIdx / PAGE_SIZE);
        if (targetPage === getActivePageIndex()) return false;
        setActivePageIndex(targetPage);
        renderCurrentPage(false);
        return true;
    }

    function goToPage(nextPage) {
        if (lastMatches.length <= PAGE_THRESHOLD) return;
        const clamped = clamp(nextPage, 0, max(1, ceil(lastMatches.length / PAGE_SIZE)) - 1);
        if (clamped === getActivePageIndex()) return;
        setActivePageIndex(clamped);
        renderCurrentPage(true);
    }

    function syncPagerUI(isPaginated, activePage, totalPages) {
        if (!pagerEl) return;
        togCls(pagerEl, 'is-visible', isPaginated);
        if (!isPaginated) return;
        const filtered = isFilteredView(), options = pageSelectEl.options;
        if (options.length > totalPages) options.length = totalPages;
        for (let p = 0; p < totalPages; p++) {
            const start = p * PAGE_SIZE, end = min(lastMatches.length, start + PAGE_SIZE);
            const range = filtered ? `${start + 1}–${end} 项` : `#${lastMatches[start].index}–#${lastMatches[end - 1].index}`;
            const text = `第 ${p + 1}/${totalPages} 页 · ${range}`;
            if (!options[p]) pageSelectEl.add(new hostWin.Option(text, String(p)));
            else if (options[p].textContent !== text) options[p].textContent = text;
        }
        pageSelectEl.selectedIndex = activePage;
        pagePrevBtn.disabled = activePage <= 0;
        pageNextBtn.disabled = activePage >= totalPages - 1;
    }

    function refreshList(ensureActivePage = false, forceTheme = false) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
        if (forceTheme) {
            if (prefs.entryPos === 'quickbar') syncQuickEntry();
            if (prefs.entryPos === 'topbar') syncTopIconMetrics();
            if (isOpen) syncViewport();
        }
        syncThemeStyles(forceTheme);
        const chat = Array.isArray(getContext()?.chat) ? getContext().chat : [];
        let changed = chat.length !== currentEntries.length, chapters = 0;

        for (let i = 0; i < chat.length; i++) {
            const prev = currentEntries[i], entry = parseFloorEntry(chat[i], i, prev);
            if (entry !== prev) { currentEntries[i] = entry; changed = true; }
            if (entry.headingLevel) chapters++;
        }
        if (changed) lastMatchState = null;
        currentEntries.length = chat.length;
        cachedChapters = chapters;
        const detected = detectVisibleFloorId();
        if (currentEntries[detected]) activeMesId = detected;
        else if (!currentEntries[activeMesId]) activeMesId = null;
        if (flashTarget && !flashTarget.isConnected) clearFlashHighlight();
        if (keywordSummaryTarget && !keywordSummaryTarget.isConnected) clearKeywordHighlight();
        const cacheFresh = !changed && Boolean(listEl.firstChild) && lastMatches.length > 0 &&
            itemNodeCacheQuery === searchQuery && itemNodeCacheTail === (!searchQuery && prefs.showTail) &&
            itemNodeCacheReverse === prefs.reverseOrder;
        if (cacheFresh) {
            if (ensureActivePage && !isFilteredView() && lastMatches.length > PAGE_THRESHOLD && activeMesId !== null) {
                ensurePageForMesId(activeMesId);
            }
            updateActiveHighlight();
        } else if (changed || ensureActivePage || !listEl.firstChild || itemNodeCacheQuery !== searchQuery) {
            renderList(ensureActivePage, false);
        } else {
            updateActiveHighlight();
        }
    }

    function matchEntry(entry, queryLower, numericTarget) {
        if ((prefs.roleFilter === 'user' && !entry.isUser) || (prefs.roleFilter === 'char' && entry.isUser)) return false;
        if (prefs.onlyHeadings && !entry.headingLevel) return false;
        if (!queryLower || entry.index === numericTarget || entry.titleLower.includes(queryLower) || entry.senderLower.includes(queryLower)) return true;
        getFullPlainText(entry);
        return entry.fullPlainLower.includes(queryLower);
    }

    function renderList(ensureActivePage = false, scrollTop = false) {
        if (!listEl || !statusEl) return;
        const numericTarget = numericQuery();
        if (isFilteredView()) {
            const matched = [], rev = prefs.reverseOrder, prev = lastMatchState;
            const canRefine = Boolean(
                prev && prev.rev === rev && (prev.role === 'all' || prev.role === prefs.roleFilter) &&
                (!prev.headings || prefs.onlyHeadings) &&
                prev.query && !/^\d+$/.test(prev.query) && numericTarget === null && searchQuery.includes(prev.query),
            );
            if (canRefine) {
                for (const entry of lastMatches) if (matchEntry(entry, searchQuery, null)) matched.push(entry);
            } else {
                for (let i = rev ? currentEntries.length - 1 : 0; rev ? i >= 0 : i < currentEntries.length; i += rev ? -1 : 1) {
                    if (matchEntry(currentEntries[i], searchQuery, numericTarget)) matched.push(currentEntries[i]);
                }
            }
            lastMatches = matched;
        } else {
            lastMatches = prefs.reverseOrder ? currentEntries.slice().reverse() : currentEntries;
        }
        if (numericTarget !== null) {
            const idx = findMatchIndexByMesId(numericTarget);
            if (idx > 0) lastMatches.unshift(lastMatches.splice(idx, 1)[0]);
        }
        lastMatchState = { query: searchQuery, role: prefs.roleFilter, headings: prefs.onlyHeadings, rev: prefs.reverseOrder };

        if (!isFilteredView() && lastMatches.length > PAGE_THRESHOLD && (!browsePageInitialized || ensureActivePage)) {
            const totalPages = ceil(lastMatches.length / PAGE_SIZE);
            const activeIdx = activeMesId !== null ? findMatchIndexByMesId(activeMesId) : -1;
            if (activeIdx !== -1) { browsePage = floor(activeIdx / PAGE_SIZE); browsePageInitialized = true; }
            else if (!browsePageInitialized) { browsePage = prefs.reverseOrder ? 0 : totalPages - 1; browsePageInitialized = true; }
        }
        renderCurrentPage(scrollTop);
    }

    function omitRepeatedTail(text, tail) {
        const breakAt = text.lastIndexOf('\n');
        if (breakAt < 0) return text;
        const last = text.slice(breakAt + 1).replace(/…$/, ''), end = tail.replace(/…$/, '');
        return (last.length >= 8 ? end.startsWith(last.slice(0, 24)) : last === end) && last ? text.slice(0, breakAt) : text;
    }

    function buildListItem(entry, queryLower, numericTarget) {
        const item = el('button', `st-ctoc-item ${entry.isUser ? 'is-user' : 'is-assistant'}`, undefined, { type: 'button' });
        item.dataset.mesid = String(entry.index);
        if (entry.headingLevel) { item.classList.add('is-heading'); item.dataset.level = String(entry.headingLevel); }
        if (entry.isSystem) item.classList.add('is-hidden-mes');

        const head = el('div', 'st-ctoc-item-head');
        const floorEl = el('span', 'st-ctoc-floor', `#${entry.index}`);
        if (entry.index === numericTarget) floorEl.classList.add('is-floor-match');
        const title = el('span', 'st-ctoc-item-title', undefined, { title: entry.title });
        appendHighlightedText(title, entry.title, queryLower);
        head.append(floorEl, title);
        if (entry.isSystem) head.append(el('span', 'st-ctoc-badge', '隐', { title: '该楼层对 AI 隐藏' }));
        else if (entry.headingLevel) head.append(el('span', 'st-ctoc-badge', `H${entry.headingLevel}`));

        const detail = el('div', 'st-ctoc-item-detail');
        item.append(head, detail);

        const snippets = queryLower ? buildSearchSnippets(entry, queryLower) : null;
        if (snippets?.length) {
            item.dataset.hitPos = String(snippets[0].pos);
            if (snippets.length === 1) {
                appendHighlightedText(detail, snippets[0].text, queryLower);
            } else {
                detail.classList.add('is-multi-snippet');
                for (const seg of snippets) {
                    const lineEl = el('div', 'st-ctoc-snippet-line');
                    lineEl.dataset.hitPos = String(seg.pos);
                    appendHighlightedText(lineEl, seg.text, queryLower);
                    detail.append(lineEl);
                }
            }
        } else {
            const isQuote = entry.quoteStartLine >= 0;
            if (isQuote) detail.classList.add('is-quote');
            const tail = !queryLower && prefs.showTail ? getTailPreview(entry) : '';
            if (tail) { detail.classList.add('has-tail'); item.append(el('div', 'st-ctoc-item-tail', tail)); }
            appendHighlightedText(detail, tail && !isQuote ? omitRepeatedTail(entry.detail, tail) : entry.detail, queryLower);
        }
        return item;
    }

    function syncListItems(nextCache, reused) {
        if (!reused) { listEl.replaceChildren(...nextCache.values()); return; }
        for (const [entry, node] of itemNodeCache) if (!nextCache.has(entry)) node.remove();
        let cursor = listEl.firstElementChild;
        for (const node of nextCache.values()) {
            if (node === cursor) cursor = cursor.nextElementSibling;
            else listEl.insertBefore(node, cursor);
        }
    }

    function syncItemTail(item, entry, showTail) {
        const detail = item.children[1];
        if (!detail) return;
        const tail = showTail ? getTailPreview(entry) : '';
        const tailEl = item.children[2];
        if (!tail && !tailEl) return;
        togCls(detail, 'has-tail', Boolean(tail));
        if (tail) {
            if (tailEl) { if (tailEl.textContent !== tail) tailEl.textContent = tail; }
            else item.append(el('div', 'st-ctoc-item-tail', tail));
        } else {
            tailEl.remove();
        }
        if (entry.quoteStartLine < 0) {
            const nextText = tail ? omitRepeatedTail(entry.detail, tail) : entry.detail;
            if (detail.textContent !== nextText) detail.textContent = nextText;
        }
    }

    function renderCurrentPage(scrollTop = false) {
        if (!listEl || !statusEl) return;
        const queryLower = searchQuery, total = currentEntries.length, shown = lastMatches.length;
        const isPaginated = shown > PAGE_THRESHOLD;
        const totalPages = isPaginated ? ceil(shown / PAGE_SIZE) : 1;
        const activePage = isPaginated ? clamp(getActivePageIndex(), 0, totalPages - 1) : 0;
        if (isPaginated) setActivePageIndex(activePage);
        const startIdx = activePage * PAGE_SIZE, endIdx = isPaginated ? min(shown, startIdx + PAGE_SIZE) : shown;

        renderedRangeStart = startIdx;
        const pagerChanged = isPaginated !== hasCls(pagerEl, 'is-visible');
        syncPagerUI(isPaginated, activePage, totalPages);
        if (pagerChanged && prefs.entryPos === 'bookmark' && prefs.mode !== 'float') applyBookmarkPosition();

        const numericTarget = numericQuery(), showTail = !queryLower && prefs.showTail;
        const orderChanged = itemNodeCacheReverse !== prefs.reverseOrder;
        const tailChanged = !queryLower && itemNodeCacheTail !== showTail;
        const prevCache = itemNodeCacheQuery === queryLower ? itemNodeCache : null;
        const nextCache = new Map();
        if (!shown) {
            listEl.replaceChildren(el('div', 'st-ctoc-empty',
                !total ? '当前暂无聊天楼层' : queryLower ? '未找到匹配的楼层或文本'
                    : prefs.onlyHeadings ? '当前筛选下没有包含 Markdown 标题的章节' : '当前筛选下暂无楼层'));
        } else {
            let reused = false;
            for (let mIdx = startIdx; mIdx < endIdx; mIdx++) {
                const entry = lastMatches[mIdx];
                let item = prevCache?.get(entry);
                if (item) {
                    reused = true;
                    if (tailChanged) syncItemTail(item, entry, showTail);
                } else {
                    item = buildListItem(entry, queryLower, numericTarget);
                }
                nextCache.set(entry, item);
            }
            syncListItems(nextCache, reused && !orderChanged);
        }
        itemNodeCache = nextCache;
        itemNodeCacheTail = showTail;
        itemNodeCacheQuery = queryLower;
        itemNodeCacheReverse = prefs.reverseOrder;

        updateActiveHighlight();
        if (scrollTop) listEl.scrollTop = 0;
        const counts = [`共 ${total} 楼`, `${cachedChapters} 章`];
        if (shown !== total) counts.push(`匹配 ${shown}`);
        if (statusEl.textContent !== counts.join('')) statusEl.replaceChildren(...counts.map(t => el('span', '', t)));
    }

    function debouncedRefresh() {
        if (!isOpen || disposed) return;
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => { refreshTimer = null; if (isOpen && !disposed) refreshList(); }, 150);
    }

    function onChatScroll() {
        if (!isOpen || scrollRaf !== null || Date.now() < suppressScrollSyncUntil) return;
        scrollRaf = hostWin.requestAnimationFrame(() => {
            scrollRaf = null;
            if (Date.now() >= suppressScrollSyncUntil) syncActiveFloor(true);
        });
    }

    function attachChatScrollListener() {
        const nextChat = byId('chat');
        if (nextChat === chatScrollEl) return;
        detachChatScrollListener();
        if (nextChat) { chatScrollEl = nextChat; chatScrollEl.addEventListener('scroll', onChatScroll, { passive: true }); }
    }

    function detachChatScrollListener() {
        if (chatScrollEl) { chatScrollEl.removeEventListener('scroll', onChatScroll); chatScrollEl = null; }
        if (scrollRaf !== null) { hostWin.cancelAnimationFrame(scrollRaf); scrollRaf = null; }
    }

    function getChatVisibleTop(chatRect) {
        let visTop = chatRect.top;
        const maxBottom = min(chatRect.top + 260, chatRect.bottom - 80);
        const minBarW = min(180, hostWin.innerWidth * 0.25);
        for (const [l, t, r, b, , f] of chromeBoxesCache) {
            const w = r - l, h = b - t;
            if (w <= 0 || h <= 0 || !(f & 4 ? true : f & 8 ? false : w > h) || (!(f & 1) && w < minBarW)) continue;
            if (t <= (visTop > chatRect.top ? visTop + 8 : chatRect.top + 24) && b > visTop && b <= maxBottom &&
                min(r, chatRect.right) - max(l, chatRect.left) > 20) visTop = b;
        }
        return visTop;
    }

    function detectVisibleFloorId() {
        const chatEl = byId('chat'), mesNodes = chatEl?.getElementsByClassName('mes');
        if (!mesNodes?.length) return null;
        const containerRect = getRect(chatEl), visTop = getChatVisibleTop(containerRect);
        const anchorY = visTop + min(140, max(1, containerRect.bottom - visTop) * 0.25);
        const rectAt = (i) => {
            const node = mesNodes[i];
            if (!node.hasAttribute('mesid')) return null;
            const r = getRect(node);
            return r.height === 0 && r.width === 0 ? null : r;
        };

        let lo = 0, hi = mesNodes.length, found = -1;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            let j = mid, r = null;
            while (j < hi && !(r = rectAt(j))) j++;
            if (!r) hi = mid;
            else if (r.bottom > anchorY) { found = j; hi = mid; }
            else lo = j + 1;
        }
        if (found === -1) for (let i = mesNodes.length - 1; i >= 0; i--) if (rectAt(i)) { found = i; break; }
        if (found === -1) return null;
        const chosen = Number(mesNodes[found].getAttribute('mesid'));
        return isInt(chosen) ? chosen : null;
    }

    function syncActiveFloor(followPageOnScroll = false) {
        if (!listEl) return;
        const chosen = detectVisibleFloorId();
        if (chosen === null || chosen === activeMesId) return;
        const wasOnPage = itemNodeCache.has(currentEntries[activeMesId]);
        activeMesId = chosen;
        if (followPageOnScroll && !isFilteredView() && lastMatches.length > PAGE_THRESHOLD && wasOnPage && ensurePageForMesId(chosen)) return;
        updateActiveHighlight();
    }

    function updateActiveHighlight() {
        const next = itemNodeCache.get(currentEntries[activeMesId]) || null;
        if (highlightedItem === next) return;
        highlightedItem?.classList.remove('is-active');
        highlightedItem?.removeAttribute('aria-current');
        highlightedItem = next;
        highlightedItem?.classList.add('is-active');
        setAttr(highlightedItem, 'aria-current', 'location');
    }

    function scrollTocToActive(ensurePage = false) {
        if (!listEl || activeMesId === null) return;
        if (ensurePage) ensurePageForMesId(activeMesId);
        highlightedItem?.scrollIntoView({ block: 'nearest' });
    }

    // ─── 无滚动等待的瞬时淡入淡出跳转 ────────────────────────────────────────

    const waitMs = (ms) => new Promise(resolve => setTimeout(resolve, ms));
    const waitNextFrame = () => new Promise(resolve => hostWin.requestAnimationFrame(() => resolve()));

    function ensureJumpVeil(chatEl) {
        if (!veilEl) {
            veilEl = byId(VEIL_ID) || el('div', '', undefined, { id: VEIL_ID, 'aria-hidden': 'true' });
            if (!veilEl.isConnected) hostDoc.body.append(veilEl);
        }
        const r = getRect(chatEl);
        setBoxRect(veilEl, r.left, r.top, r.width, r.height);
        let bg = '';
        for (const n of [chatEl, byId('sheld'), hostDoc.body]) {
            const c = readComputed(n)?.backgroundColor;
            if (isVisibleColor(c)) { bg = c; break; }
        }
        veilEl.style.backgroundColor = bg;
        setStyleVar(veilEl, '--c-veil-z', chromeZ.veil);
        return veilEl;
    }

    async function hideJumpVeil(mySeq, fast = false) {
        if (!veilEl || veilEl.style.display === 'none' || mySeq !== jumpSeq) return;
        const ms = fast ? 170 : 260;
        veilEl.style.transition = `opacity ${ms}ms ease-out`;
        veilEl.style.opacity = '0';
        await waitMs(ms + 10);
        if (!disposed && mySeq === jumpSeq && veilEl) { veilEl.style.display = 'none'; veilEl.style.transition = ''; }
    }

    function cancelActiveJump() {
        jumpSeq++;
        if (activeJumpAbort) { const a = activeJumpAbort; activeJumpAbort = null; a(); }
        if (veilEl) { veilEl.style.transition = ''; veilEl.style.opacity = '0'; veilEl.style.display = 'none'; }
    }

    function waitForMoreMessagesLoaded(ctx, timeoutMs = 2500) {
        const es = ctx?.eventSource, evName = ctx?.event_types?.MORE_MESSAGES_LOADED;
        if (!es || !evName || typeof es.on !== 'function') return waitMs(60);
        return new Promise((resolve) => {
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                if (activeJumpAbort === finish) activeJumpAbort = null;
                offEvent(es, evName, finish);
                resolve();
            };
            activeJumpAbort = finish;
            const timer = setTimeout(finish, timeoutMs);
            es.on(evName, finish);
        });
    }

    async function loadFloorIntoDOM(mesid, mySeq, startChat) {
        const stale = () => disposed || mySeq !== jumpSeq || (startChat && getContext()?.chat !== startChat);
        const query = () => qs(`#chat .mes[mesid="${mesid}"]`);
        if (stale()) return null;
        let target = query();
        if (target) return target;

        const ctx = getContext(), chatLen = Array.isArray(ctx?.chat) ? ctx.chat.length : 0;
        if (mesid < 0 || mesid >= chatLen) return null;

        for (let step = 0, stall = 0, maxSteps = min(500, max(80, chatLen)); step < maxSteps; step++) {
            if (stale()) return null;
            const btn = byId('show_more_messages'), cs = readComputed(btn);
            const firstId = Number(qs('#chat .mes[mesid]')?.getAttribute('mesid'));
            if (!btn || btn.closest('.mes') || cs?.display === 'none' || cs?.visibility === 'hidden' ||
                (isFin(firstId) && firstId <= mesid)) break;

            const wasDisabled = Boolean(btn.disabled);
            const loaded = waitForMoreMessagesLoaded(ctx, wasDisabled ? 1500 : 2500);
            if (!wasDisabled) btn.click();
            await loaded;
            await waitNextFrame();
            if (stale()) return null;
            if ((target = query())) return target;

            const nextFirstId = Number(qs('#chat .mes[mesid]')?.getAttribute('mesid'));
            if (isFin(nextFirstId) && (!isFin(firstId) || nextFirstId < firstId)) stall = 0;
            else if ((wasDisabled && btn.disabled) || ++stall >= 4) break;
        }
        return stale() ? null : query();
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

    const SKIP_DOM_TAGS = new Set('SCRIPT,STYLE,NOSCRIPT,TEMPLATE,TEXTAREA,SELECT,OPTION,SVG,IFRAME,THINK,THINKING,THOUGHT,REASONING'.split(','));
    const BLOCK_DOM_TAGS = new Set('ADDRESS,ARTICLE,ASIDE,BLOCKQUOTE,DD,DETAILS,DIALOG,DIV,DL,DT,FIELDSET,FIGCAPTION,FIGURE,FOOTER,FORM,H1,H2,H3,H4,H5,H6,HEADER,HGROUP,HR,LI,MAIN,NAV,OL,P,PRE,SECTION,SUMMARY,TABLE,TBODY,TD,TFOOT,TH,THEAD,TR,UL'.split(','));

    const readMatchContext = (lower, pos, qLen) => ({
        before: lower.slice(max(0, pos - 36), pos).replace(/\s+/g, ' '),
        after: lower.slice(pos + qLen, pos + qLen + 36).replace(/\s+/g, ' '),
    });

    function buildKeywordJumpTarget(mesid, preferredHitPos = null) {
        const entry = searchQuery ? currentEntries[mesid] : null;
        if (!entry) return null;
        getFullPlainText(entry);
        const lower = entry.fullPlainLower || '';
        const pos = isInt(preferredHitPos) && preferredHitPos >= 0 && preferredHitPos < lower.length
            ? preferredHitPos : lower.indexOf(searchQuery);
        if (pos < 0) return null;
        const ctx = readMatchContext(lower, pos, searchQuery.length);
        return { query: searchQuery, beforeCtx: ctx.before, afterCtx: ctx.after, ratio: pos / max(1, lower.length) };
    }

    const isInlineSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\u00A0';

    function collectFloorTextMap(scanRoot) {
        const lowerParts = [], segments = [];
        let vLen = 0, prevWasSpace = true, lastWasBreak = true;

        const pushBreak = () => { if (!lastWasBreak && vLen > 0) { lowerParts.push('\n'); vLen++; prevWasSpace = lastWasBreak = true; } };
        const pushSeg = (node, low, nStart, nEnd) => {
            segments.push({ node, vStart: vLen, vEnd: vLen + low.length, nStart, nEnd });
            lowerParts.push(low);
            vLen += low.length;
        };

        function walk(node) {
            if (node.nodeType === 3) {
                const raw = node.data;
                for (let i = 0, len = raw.length; i < len;) {
                    const ch = raw[i];
                    if (ch === '\r' || ch === '\n') {
                        if (ch === '\r' && raw[i + 1] === '\n') i++;
                        pushBreak();
                        i++;
                    } else if (isInlineSpace(ch)) {
                        const s = i;
                        while (i < len && isInlineSpace(raw[i])) i++;
                        if (!prevWasSpace) { pushSeg(node, ' ', s, i); prevWasSpace = true; lastWasBreak = false; }
                    } else {
                        const s = i;
                        while (i < len && raw[i] !== '\r' && raw[i] !== '\n' && !isInlineSpace(raw[i])) i++;
                        const slice = raw.slice(s, i), low = slice.toLowerCase();
                        if (low.length === slice.length) pushSeg(node, low, s, i);
                        else for (let k = 0; k < slice.length; k++) { const cl = slice[k].toLowerCase(); if (cl) pushSeg(node, cl, s + k, s + k + 1); }
                        prevWasSpace = lastWasBreak = false;
                    }
                }
                return;
            }
            if (node.nodeType !== 1) return;
            const tag = node.tagName;
            if (SKIP_DOM_TAGS.has(tag) || node.hidden || node.style?.display === 'none' ||
                hasCls(node, 'mes_reasoning_details') || hasCls(node, 'mes_reasoning')) return;
            if (tag === 'BR') { pushBreak(); return; }
            const isBlock = BLOCK_DOM_TAGS.has(tag);
            if (isBlock) pushBreak();
            for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
            if (isBlock) pushBreak();
        }
        walk(scanRoot);
        return { lower: lowerParts.join(''), segments };
    }

    function createRangeFromMap(segments, vStart, vEnd) {
        if (!segments.length || vEnd <= vStart) return null;
        let lo = 0, hi = segments.length - 1, startIdx = -1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (segments[mid].vEnd > vStart) { startIdx = mid; hi = mid - 1; } else lo = mid + 1;
        }
        if (startIdx === -1 || segments[startIdx].vStart >= vEnd) return null;
        let endIdx = startIdx;
        if (vEnd > segments[startIdx].vEnd) {
            for (lo = startIdx + 1, hi = segments.length - 1; lo <= hi;) {
                const mid = (lo + hi) >> 1;
                if (segments[mid].vStart < vEnd) { endIdx = mid; lo = mid + 1; } else hi = mid - 1;
            }
        }
        const off = (seg, vPos, isEnd) => seg.vEnd - seg.vStart === seg.nEnd - seg.nStart
            ? seg.nStart + (isEnd ? min(seg.vEnd - seg.vStart, vPos - seg.vStart) : max(0, vPos - seg.vStart))
            : (isEnd ? seg.nEnd : seg.nStart);
        const sSeg = segments[startIdx], eSeg = segments[endIdx];
        try {
            const range = hostDoc.createRange();
            range.setStart(sSeg.node, clamp(off(sSeg, vStart, false), 0, sSeg.node.data.length));
            range.setEnd(eSeg.node, clamp(off(eSeg, vEnd, true), 0, eSeg.node.data.length));
            return range;
        } catch (_) { return null; }
    }

    const isElementHiddenByVisibility = (node) => {
        const cs = readComputed(node);
        return Boolean(cs && (cs.visibility === 'hidden' || cs.visibility === 'collapse'));
    };

    function findKeywordInFloor(target, keywordTarget) {
        const query = keywordTarget?.query;
        if (!query) return null;
        const scanRoot = qs('.mes_text', target) || target;
        const { lower, segments } = collectFloorTextMap(scanRoot);
        if (!lower || !segments.length) return null;

        const qLen = query.length, positions = [];
        for (let cursor = 0; cursor <= lower.length - qLen && positions.length < 5000;) {
            const pos = lower.indexOf(query, cursor);
            if (pos === -1) break;
            positions.push(pos);
            cursor = pos + qLen;
        }
        if (!positions.length) return null;

        const commonEdge = (a, b, end) => {
            let n = 0, len = min(a.length, b.length);
            while (n < len && (end ? a[a.length - 1 - n] === b[b.length - 1 - n] : a[n] === b[n])) n++;
            return n;
        };
        const candidates = positions.length === 1
            ? [{ pos: positions[0], ctxScore: 0, ratioDiff: 0 }]
            : positions.map((pos) => {
                const ctx = readMatchContext(lower, pos, qLen);
                const ctxScore = commonEdge(ctx.before, keywordTarget.beforeCtx || '', true) + commonEdge(ctx.after, keywordTarget.afterCtx || '', false);
                return { pos, ctxScore, ratioDiff: abs(pos / max(1, lower.length) - (keywordTarget.ratio ?? 0)) };
            }).sort((a, b) => (b.ctxScore - a.ctxScore) || (a.ratioDiff - b.ratioDiff) || (a.pos - b.pos));

        let bestClosed = null;
        for (let i = 0, maxChecks = min(candidates.length, 60); i < maxChecks; i++) {
            const cand = candidates[i];
            const range = createRangeFromMap(segments, cand.pos, cand.pos + qLen);
            if (!range) continue;
            const cur = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
            let closed = null;
            for (let n = cur; n && n !== scanRoot; n = n.parentElement) {
                const p = n.parentElement;
                if (p?.tagName === 'DETAILS' && !p.open && n !== qs(':scope > summary', p)) closed = p;
            }
            if (closed) {
                if (!bestClosed) {
                    const summaryEl = qs(':scope > summary', closed) || closed, sRect = getRect(summaryEl);
                    if (sRect?.width > 0 && sRect.height > 0 && !isElementHiddenByVisibility(summaryEl)) {
                        bestClosed = { ctxScore: cand.ctxScore, result: { range: null, rect: sRect, summaryEl } };
                    }
                }
                continue;
            }
            const rects = Array.from(range.getClientRects()).filter(r => r.width > 0 && r.height > 0);
            if (rects.length && !isElementHiddenByVisibility(cur)) {
                return bestClosed && bestClosed.ctxScore >= cand.ctxScore + 4 ? bestClosed.result : { range, rect: rects[0], summaryEl: null };
            }
        }
        return bestClosed ? bestClosed.result : null;
    }

    function clearKeywordHighlight() {
        clearTimeout(keywordHighlightTimer);
        keywordHighlightTimer = null;
        try { hostWin.CSS?.highlights?.delete?.(HIT_HIGHLIGHT_NAME); } catch (_) {}
        if (keywordSummaryTarget) { keywordSummaryTarget.classList.remove('st-ctoc-hit-summary'); keywordSummaryTarget = null; }
        if (keywordOverlayCleanup) { const fn = keywordOverlayCleanup; keywordOverlayCleanup = null; fn(); }
        if (keywordHighlightOverlay) { keywordHighlightOverlay.remove(); keywordHighlightOverlay = null; }
    }

    function showKeywordOverlay(range, chatEl) {
        const chatRect = getRect(chatEl), rects = Array.from(range.getClientRects()).filter(r => r.width > 0 && r.height > 0);
        if (!rects.length) return false;
        const overlay = el('div', '', undefined, { id: HIT_OVERLAY_ID, 'aria-hidden': 'true' });
        setBoxRect(overlay, chatRect.left, chatRect.top, chatRect.width, chatRect.height);
        setStyleVar(overlay, '--c-hit-z', chromeZ.hit);
        for (const r of rects) {
            const box = el('div', 'st-ctoc-hit-box');
            setBoxRect(box, r.left - chatRect.left - 1, r.top - chatRect.top - 1, r.width + 2, r.height + 2);
            overlay.append(box);
        }
        hostDoc.body.append(overlay);
        keywordHighlightOverlay = overlay;
        const startTop = chatEl.scrollTop;
        const onScroll = () => { if (abs(chatEl.scrollTop - startTop) >= 2) clearKeywordHighlight(); };
        chatEl.addEventListener('scroll', onScroll, { passive: true });
        hostWin.addEventListener('resize', clearKeywordHighlight, { passive: true, once: true });
        keywordOverlayCleanup = () => {
            chatEl.removeEventListener('scroll', onScroll);
            hostWin.removeEventListener('resize', clearKeywordHighlight);
        };
        return true;
    }

    function showKeywordHighlight(match, chatEl, reducedMotion) {
        clearKeywordHighlight();
        if (!match) return;
        const duration = reducedMotion ? 1500 : 1850;
        if (match.summaryEl) {
            keywordSummaryTarget = match.summaryEl;
            match.summaryEl.classList.add('st-ctoc-hit-summary');
            keywordHighlightTimer = setTimeout(clearKeywordHighlight, duration);
            return;
        }
        if (!match.range) return;
        let shown = false;
        if (typeof hostWin.Highlight === 'function' && typeof hostWin.CSS?.highlights?.set === 'function') {
            try { hostWin.CSS.highlights.set(HIT_HIGHLIGHT_NAME, new hostWin.Highlight(match.range)); shown = true; } catch (_) {}
        }
        if (shown || showKeywordOverlay(match.range, chatEl)) keywordHighlightTimer = setTimeout(clearKeywordHighlight, duration);
    }

    async function jumpToFloor(mesid, keywordTarget = null) {
        const chatEl = byId('chat');
        if (!chatEl) { notifyInfo(`未能定位到第 #${mesid} 楼：未找到聊天容器`); return; }
        if (narrowScreen.matches && prefs.mode !== 'float') setOpen(false);

        const startChat = getContext()?.chat || null;
        cancelActiveJump();
        clearKeywordHighlight();
        const mySeq = jumpSeq;
        const reducedMotion = Boolean(hostWin.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
        const aborted = () => disposed || mySeq !== jumpSeq || (startChat && getContext()?.chat !== startChat);
        const inDom = Boolean(qs(`#chat .mes[mesid="${mesid}"]`));

        try {
            if (!reducedMotion) {
                const veil = ensureJumpVeil(chatEl), fadeIn = inDom ? 55 : 110;
                veil.style.transition = '';
                veil.style.opacity = '0';
                veil.style.display = 'block';
                void veil.offsetWidth;
                veil.style.transition = `opacity ${fadeIn}ms ease-out`;
                veil.style.opacity = inDom ? '0.45' : '0.62';
                await waitMs(fadeIn + 5);
            }
            if (aborted()) { cancelActiveJump(); return; }

            const target = await loadFloorIntoDOM(mesid, mySeq, startChat);
            if (aborted()) { cancelActiveJump(); return; }
            if (!target) {
                await hideJumpVeil(mySeq, inDom);
                if (!disposed && mySeq === jumpSeq) notifyInfo(`未能定位到第 #${mesid} 楼，可能尚未渲染或索引无效`);
                return;
            }
            if (readComputed(target)?.display === 'none') {
                await hideJumpVeil(mySeq, inDom);
                if (!disposed && mySeq === jumpSeq) notifyInfo(`第 #${mesid} 楼当前被隐藏，无法滚动定位`);
                return;
            }

            const elRect = getRect(target), chatRect = getRect(chatEl);
            const visTop = getChatVisibleTop(chatRect), visH = max(1, chatRect.bottom - visTop);
            const floorScrollTop = max(0, elRect.top - visTop + chatEl.scrollTop - 10);
            const keywordMatch = keywordTarget ? findKeywordInFloor(target, keywordTarget) : null;
            let scrollTop = floorScrollTop;
            if (keywordMatch?.rect) {
                const ctxOff = round(clamp(visH * 0.22, min(72, visH * 0.32), 180));
                scrollTop = max(floorScrollTop, keywordMatch.rect.top - visTop + chatEl.scrollTop - ctxOff);
            }
            suppressScrollSyncUntil = Date.now() + 240;
            try {
                chatEl.scrollTo({ top: scrollTop, behavior: 'instant' });
            } catch (_) {
                const st = chatEl.style, val = st.getPropertyValue('scroll-behavior'), pri = st.getPropertyPriority('scroll-behavior');
                try { st.setProperty('scroll-behavior', 'auto', 'important'); chatEl.scrollTop = scrollTop; }
                finally { st.setProperty('scroll-behavior', val, pri); }
            }

            activeMesId = mesid;
            if (isFilteredView()) {
                if (currentEntries.length > PAGE_THRESHOLD) {
                    const idx = prefs.reverseOrder ? currentEntries.length - 1 - mesid : mesid;
                    browsePage = clamp(floor(idx / PAGE_SIZE), 0, ceil(currentEntries.length / PAGE_SIZE) - 1);
                    browsePageInitialized = true;
                }
                updateActiveHighlight();
            } else {
                if (!ensurePageForMesId(mesid)) updateActiveHighlight();
                if (isOpen) scrollTocToActive();
            }

            clearFlashHighlight();
            flashTarget = target;
            const origBg = readComputed(target)?.backgroundColor;
            if (isVisibleColor(origBg)) target.style.setProperty('--st-ctoc-flash-base', origBg);
            void target.offsetWidth;
            target.classList.add('st-ctoc-flash');
            flashTimer = setTimeout(clearFlashHighlight, 1250);
            if (keywordMatch) showKeywordHighlight(keywordMatch, chatEl, reducedMotion);

            await hideJumpVeil(mySeq, inDom);
        } catch (err) {
            console.warn('[ChapterTOC] 跳转楼层异常:', err);
            await hideJumpVeil(mySeq, inDom);
        }
    }

    // ─── 酒馆事件绑定与生命周期 ──────────────────────────────────────────────

    function bindTavernEvents() {
        const ctx = getContext(), es = ctx?.eventSource, et = ctx?.event_types;
        if (!es || !et || typeof es.on !== 'function') return false;

        const onChatChange = () => {
            clearTimeout(indexReleaseTimer);
            indexReleaseTimer = null;
            cancelActiveJump();
            suppressScrollSyncUntil = 0;
            activeMesId = null;
            currentEntries = [];
            resetPaginationState();
            cachedChapters = 0;
            clearFlashHighlight();
            clearKeywordHighlight();
            listEl?.replaceChildren();
            pagerEl?.classList.remove('is-visible');
            if (statusEl && isOpen) statusEl.textContent = '加载中…';
            themeDirty = true;
            if (isOpen) attachChatScrollListener();
            if (prefs.entryPos === 'quickbar') scheduleQuickBarSync();
            debouncedRefresh();
        };
        const onMore = () => {
            if (isOpen && !disposed) {
                syncBubbleStyles();
                if (Date.now() >= suppressScrollSyncUntil) syncActiveFloor();
            }
        };
        const onSettings = () => {
            if (disposed) return;
            themeDirty = true;
            windowResizePending = true;
            scheduleViewportSync();
        };

        const seen = new Set();
        const add = (key, fn) => {
            const name = et[key];
            if (!name || seen.has(name)) return;
            seen.add(name);
            es.on(name, fn);
            boundEvents.push({ eventSource: es, name, handler: fn });
        };
        for (const k of ['CHAT_CHANGED', 'CHAT_LOADED']) add(k, onChatChange);
        add('MORE_MESSAGES_LOADED', onMore);
        add('SETTINGS_UPDATED', onSettings);
        for (const k of [
            'MESSAGE_SENT', 'MESSAGE_RECEIVED', 'MESSAGE_EDITED', 'MESSAGE_DELETED',
            'MESSAGE_UPDATED', 'MESSAGE_SWIPED', 'MESSAGE_SWIPE_DELETED',
            'CHARACTER_FIRST_MESSAGE_SELECTED', 'CHARACTER_MESSAGE_RENDERED',
            'USER_MESSAGE_RENDERED', 'GENERATION_ENDED', 'GENERATION_STOPPED',
        ]) add(k, debouncedRefresh);
        return true;
    }

    function teardown() {
        if (disposed) return;
        flushFloatResize();
        disposed = true;
        isDragging = isBookmarkDragging = false;
        suppressScrollSyncUntil = 0;
        cancelActiveJump();
        detachQuickBarObserver();
        for (const t of [refreshTimer, searchTimer, mountRetryTimer, quickBarSyncTimer, resizeSaveTimer, indexReleaseTimer]) clearTimeout(t);
        if (resizeRaf !== null) { hostWin.cancelAnimationFrame(resizeRaf); resizeRaf = null; }
        clearFlashHighlight();
        clearKeywordHighlight();
        setRootHighlightVars('', '');
        detachChatScrollListener();
        for (const o of [mountObserver, panelResizeObserver, chromeResizeObserver, iconClassObserver, coveringDrawerObserver, quickBarObserver]) o?.disconnect();
        coveringDrawerObserver = null;
        if (isEmbeddedIframe) window.removeEventListener('pagehide', teardown);

        for (const { eventSource, name, handler } of boundEvents) offEvent(eventSource, name, handler);
        boundEvents = [];
        for (const { target, event, handler, options } of domListeners) {
            try { target.removeEventListener(event, handler, options); } catch (_) {}
        }
        domListeners = [];

        hostDoc.body?.classList.remove('st-ctoc-replace-left', 'st-ctoc-replace-right');
        for (const n of [drawerEl, bookmarkEl, qrGroupEl, qrBarEl, panelEl, veilEl, ownedStyleEl]) n?.remove();
        veilEl = ownedStyleEl = null;
        resetPaginationState();
        if (hostWin[CLEANUP_KEY] === teardown) delete hostWin[CLEANUP_KEY];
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
                mountRetryTimer = setTimeout(() => { mountObserver?.disconnect(); mountObserver = null; }, 15000);
            }
            return;
        }

        buildUI();
        if (!bindTavernEvents()) {
            let retries = 0;
            const retryBind = () => {
                if (disposed || retries++ >= 12) return;
                if (bindTavernEvents()) { if (isOpen) debouncedRefresh(); }
                else mountRetryTimer = setTimeout(retryBind, 500);
            };
            mountRetryTimer = setTimeout(retryBind, 500);
        }
    }

    hostWin[CLEANUP_KEY] = teardown;
    if (isEmbeddedIframe) window.addEventListener('pagehide', teardown, { once: true });
    if (hostDoc.readyState === 'loading') addDomListener(hostDoc, 'DOMContentLoaded', mountWhenReady, { once: true });
    else mountWhenReady();
})();
