// 本地浏览器回归。使用独立浏览器上下文，所有请求都由测试夹具处理。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');

const root = path.resolve(__dirname, '..');
const icon = '#st-chapter-toc-icon';
const panel = '#st-chapter-toc-panel';
const bookmark = '#st-chapter-toc-bookmark';
const search = '.st-ctoc-search';
const items = '.st-ctoc-item';
const prefsKey = 'st_chapter_toc_prefs_v1';

async function openFixture(browser, width, height, embedded = false) {
    const page = await browser.newPage({
        viewport: { width, height }, isMobile: width <= 1000, hasTouch: width <= 1000,
    });
    page.setDefaultTimeout(browser.browserType().name() === 'webkit' ? 20000 : 5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
        if (route.request().url() === 'http://toc.test/') {
            return route.fulfill({ path: path.join(__dirname, 'host.html'), contentType: 'text/html; charset=utf-8' });
        }
        errors.push(route.request().url());
        return route.abort();
    });
    const load = async () => {
        await page.goto('http://toc.test/');
        await page.evaluate(() => setChat(20));
        await installPlugin(page, embedded);
    };
    await load();
    await page.waitForSelector(icon);
    const finish = async () => {
        await page.close();
        assert.deepEqual(errors, []);
    };
    return { page, finish, load };
}

async function installPlugin(page, embedded) {
    if (embedded) {
        const pkg = JSON.parse(fs.readFileSync(path.join(root, 'st-chapter-toc.jsr.json'), 'utf8'));
        assert.equal(pkg.enabled, false);
        assert.doesNotMatch(pkg.content, /<!--|<\/?script/i);
        await page.evaluate(content => {
            const frame = document.createElement('iframe');
            frame.hidden = true;
            frame.srcdoc = '<script type="module">' + content + '</script>';
            document.body.appendChild(frame);
        }, pkg.content);
    } else {
        await page.addStyleTag({ path: path.join(root, 'style.css') });
        await page.addScriptTag({ path: path.join(root, 'index.js') });
    }
}

async function benchmark(browser) {
    const { page, finish } = await openFixture(browser, 1440, 900);
    const metrics = await page.evaluate(() => {
        setChat(2100, 2060);
        const start = performance.now();
        document.querySelector('#st-chapter-toc-icon').click();
        const list = document.querySelector('.st-ctoc-list');
        const height = list.scrollHeight;
        const opened = performance.now();
        const observer = new MutationObserver(() => {});
        observer.observe(list, { childList: true });
        context.chat[1].mes = '更新后的正文';
        document.querySelector('[title="刷新目录"]').click();
        const newHeight = list.scrollHeight;
        const refreshed = performance.now();
        const removed = observer.takeRecords().reduce((sum, record) => sum + record.removedNodes.length, 0);
        const middle = list.children[1000];
        middle.focus({ preventScroll: true });
        context.chat[1].mes = '第一处修改';
        context.chat[2099].mes = '第二处修改';
        document.querySelector('[title="刷新目录"]').click();
        const batchRemoved = observer.takeRecords().reduce((sum, record) => sum + record.removedNodes.length, 0);
        observer.disconnect();
        return { removed, batchRemoved, focused: document.activeElement === middle,
            openMs: opened - start, refreshMs: refreshed - opened, height, newHeight };
    });
    assert.equal(metrics.removed, 1, '更新单楼不应移除其他任何楼层');
    assert.equal(metrics.batchRemoved, 2);
    assert.ok(metrics.focused, '相隔很远的两处编辑应保留中间目录项的焦点');
    assert.match(await page.locator(items).last().textContent(), /第二处修改/);
    assert.equal(await page.locator(items).count(), 2100);
    assert.equal(await page.locator('.st-ctoc-pager').isVisible(), false);
    console.log('2100 楼', metrics);
    await page.evaluate(() => setChat(2202, 2175));
    await page.waitForSelector('.st-ctoc-pager.is-visible');
    const select = page.locator('.st-ctoc-page-select');
    assert.equal(await select.inputValue(), '3');
    const retained = await select.evaluate(el => {
        const option = el.options[3];
        context.chat.push({ mes: '新楼层' });
        document.querySelector('[title="刷新目录"]').click();
        return option === el.options[3];
    });
    assert.ok(retained, '追加消息后应复用原有页码选项');
    assert.match(await select.locator('option').last().textContent(), /#2100–#2202/);
    assert.equal(await page.locator(items).last().getAttribute('data-mesid'), '2202');
    await select.selectOption('1');
    assert.equal(await page.locator(items).first().getAttribute('data-mesid'), '700');
    await page.fill(search, '2200');
    await page.waitForSelector('.is-floor-match');
    assert.equal(await page.locator(items).first().getAttribute('data-mesid'), '2200');
    await page.fill(search, '');
    assert.equal(await select.inputValue(), '1');
    await page.click('.fa-crosshairs');
    assert.equal(await select.inputValue(), '3');
    await page.evaluate(() => {
        const chat = document.querySelector('#chat');
        const target = chat.querySelector('[mesid="2187"]');
        const placeholder = document.createElement('div');
        placeholder.className = 'mes';
        placeholder.style.minHeight = '300px';
        target.previousElementSibling.hidden = true;
        target.before(placeholder);
        chat.scrollTop += placeholder.getBoundingClientRect().top - chat.getBoundingClientRect().top;
    });
    await page.waitForSelector('.st-ctoc-item.is-active[data-mesid="2187"]');
    await finish();
}

async function checkControls(page) {
    const outside = await page.locator(panel).evaluate(root => {
        const box = root.getBoundingClientRect();
        return [...root.querySelectorAll('button:not(.st-ctoc-item), input, select')].filter(el => {
            const r = el.getBoundingClientRect();
            return r.width && (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom);
        }).map(el => el.outerHTML);
    });
    assert.deepEqual(outside, []);
}

async function layout(browser, width, height, embedded) {
    const { page, finish } = await openFixture(browser, width, height, embedded);
    await page.click(icon);
    const toggle = page.locator('.fa-up-down-left-right');
    const getBounds = () => page.locator(panel).boundingBox();
    const docked = await getBounds();
    const button = await page.locator('.st-ctoc-actions button').first().boundingBox();
    // WebKit 的动态视口宽度可能差一个布局单位（1/64 CSS 像素）。
    const expectedWidth = width <= 1000 ? width : Math.max(240, width * 0.225);
    assert.ok(Math.abs(docked.width - expectedWidth) < 0.1, `面板宽度 ${docked.width}，预期 ${expectedWidth}`);
    assert.equal(docked.y, width <= 1000 ? 45 : 0);
    assert.ok(button.height >= (width <= 1000 ? 36 : 24));
    await checkControls(page);
    await page.click(width <= 1000 ? '.fa-rectangle-list' : '.fa-table-columns');
    assert.equal((await getBounds()).x, 0);
    assert.equal(await page.locator('body.st-ctoc-replace-left').count(), 1);
    assert.equal(await page.locator('body.st-ctoc-replace-right').count(), width <= 1000 ? 1 : 0);
    await toggle.click();
    const before = await getBounds();
    await page.mouse.move(before.x + 8, before.y + 12);
    await page.mouse.down();
    await page.mouse.move(width - 1, height - 1, { steps: 3 });
    await page.mouse.up();
    const after = await getBounds();
    assert.ok(after.x >= 0 && after.y >= 0 && after.x + after.width <= width && after.y + after.height <= height);
    await checkControls(page);
    if (width === 390) {
        // 模拟软键盘只改变可视视口，不改变布局视口。
        await page.evaluate(() => {
            Object.defineProperty(visualViewport, 'height', { value: 320, configurable: true });
            visualViewport.dispatchEvent(new Event('resize'));
        });
        await page.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().bottom <= 320);
        await checkControls(page);
        await page.evaluate(() => {
            delete visualViewport.height;
            visualViewport.dispatchEvent(new Event('resize'));
        });
        await page.waitForFunction(() => document.querySelector('aside').offsetHeight === 520);
        await page.setViewportSize({ width: 844, height: 390 });
        await page.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().bottom <= 390);
        await page.setViewportSize({ width, height });
        await page.waitForFunction(() => document.querySelector('aside').offsetHeight === 520);
    }
    if (embedded) {
        await page.evaluate(() => document.querySelector('iframe').remove());
        await page.waitForSelector(panel, { state: 'detached' });
        assert.equal(await page.locator('#st-chapter-toc-style').count(), 0);
    }
    console.log(width, height, embedded ? 'JSON' : '原生', '布局通过');
    await finish();
}

async function mobileViewport(browser, embedded) {
    const { page, finish } = await openFixture(browser, 390, 844, embedded);
    const bounds = selector => page.locator(selector).boundingBox();
    const saved = () => page.evaluate(key => localStorage.getItem(key), prefsKey);
    // 模拟宿主开放的安全区域，页面滚动和键盘调整均不触发布局视口 resize。
    await page.addStyleTag({ content: panel + ',' + bookmark + ` {
        --st-ctoc-safe-top: 50px; --st-ctoc-safe-bottom: 24px;
        --st-ctoc-safe-left: 32px; --st-ctoc-safe-right: 20px;
    }` });
    const viewport = (height, offsetTop) => page.evaluate(async ([height, offsetTop]) => {
        for (const [key, value] of Object.entries({ height, offsetTop })) {
            Object.defineProperty(visualViewport, key, { value, configurable: true });
        }
        visualViewport.dispatchEvent(new Event('resize'));
        visualViewport.dispatchEvent(new Event('scroll'));
        await new Promise(requestAnimationFrame);
    }, [height, offsetTop]);
    await page.tap(icon);
    assert.equal((await bounds(panel)).y, 50);
    await page.tap('.fa-bookmark');
    await page.tap(bookmark);
    const original = await bounds(bookmark);
    assert.equal(original.x + original.width, 370);
    assert.ok(await page.locator(bookmark).evaluate(el => {
        const r = el.getBoundingClientRect();
        return document.elementFromPoint(r.left - 8, r.top + r.height / 2) === el;
    }), '触屏书签向屏幕内侧额外提供点击区域');
    const drag = async (selector, x, y) => {
        const start = await bounds(selector);
        await page.mouse.move(start.x + 8, start.y + 12);
        await page.mouse.down();
        await page.mouse.move(x, y, { steps: 4 });
        await page.mouse.up();
    };
    await drag(bookmark, 4, 400);
    assert.equal((await bounds(bookmark)).x, 32);
    await drag(bookmark, 180, 2);
    assert.equal((await bounds(bookmark)).y, 50);
    await drag(bookmark, 202, 842);
    const bottom = await bounds(bookmark);
    assert.equal(bottom.y + bottom.height, 820);
    const pref = await saved();
    await viewport(365, 60);
    const plain = await bounds(bookmark);
    assert.equal(plain.y + plain.height, 401, '没有输入焦点时保留底部安全区');
    await page.evaluate(() => {
        const input = document.createElement('textarea');
        document.querySelector('#send_form').appendChild(input);
        input.focus({ preventScroll: true });
    });
    await viewport(360, 60);
    const raised = await bounds(bookmark);
    assert.equal(raised.y + raised.height, 420, '键盘上方不重复预留 Home 条');
    await viewport(805, 0);
    assert.equal((await bounds(bookmark)).y + raised.height, 781, '地址栏小幅变化仍保留安全区');
    await viewport(844, 0);
    assert.deepEqual(await bounds(bookmark), bottom);
    assert.equal(await saved(), pref);
    await drag(bookmark, 389, 64);
    await page.tap(bookmark);
    const close = await bounds('.fa-xmark');
    assert.ok((await bounds(bookmark)).y >= close.y + close.height);
    await viewport(153, 0);
    assert.equal(await page.locator(bookmark).isVisible(), false);
    await viewport(844, 0);
    assert.ok(await page.locator(bookmark).isVisible());
    await page.tap('.fa-up-down-left-right');
    await drag('.st-ctoc-header', 0, 1);
    const float = await bounds(panel);
    assert.equal(float.x, 32);
    assert.equal(float.y, 50);
    assert.ok(float.x + float.width <= 370);
    const floatPref = await saved();
    await page.focus(search);
    await viewport(314, 75);
    const resized = await bounds(panel);
    assert.equal(resized.y, 125);
    assert.equal(resized.height, 314 - 50 - 8);
    await checkControls(page);
    await viewport(844, 0);
    assert.deepEqual(await bounds(panel), float);
    assert.equal(await saved(), floatPref);
    await page.tap('.fa-xmark');
    assert.equal(await page.locator(panel).isVisible(), false);
    console.log(embedded ? 'JSON' : '原生', '四边安全区、键盘避让、关闭按钮和偏好恢复通过');
    await finish();
}

async function touchPagination(browser) {
    const { page, finish } = await openFixture(browser, 390, 844, true);
    await page.evaluate(() => setChat(1000, 970));
    await page.tap(icon);
    assert.equal(await page.locator(items).count(), 1000);
    await page.evaluate(() => setChat(2100, 2060));
    const select = page.locator('.st-ctoc-page-select');
    await select.waitFor();
    assert.equal(await select.inputValue(), '5');
    assert.equal(await page.locator(items).count(), 350);
    await select.selectOption('1');
    await page.setViewportSize({ width: 844, height: 390 });
    await page.focus(search);
    await page.evaluate(() => {
        document.querySelector('aside').style.setProperty('--st-ctoc-safe-bottom', '20px');
        Object.defineProperty(visualViewport, 'height', { value: 185, configurable: true });
        visualViewport.dispatchEvent(new Event('resize'));
    });
    await page.waitForSelector('.st-ctoc-compact');
    await checkControls(page);
    assert.equal(await page.locator(panel).evaluate(el => el.scrollHeight - el.clientHeight), 0);
    assert.equal(await page.locator('.st-ctoc-footer').evaluate(el => el.getBoundingClientRect().bottom), 185);
    assert.ok((await page.locator('.st-ctoc-list').boundingBox()).height >= 44);
    await page.fill(search, '1888');
    await page.waitForSelector('.is-floor-match');
    assert.equal(await page.locator(items).first().getAttribute('data-mesid'), '1888');
    await page.fill(search, '');
    assert.equal(await select.inputValue(), '1');
    assert.equal(await page.locator(items).first().getAttribute('data-mesid'), '350');
    await page.tap('.fa-crosshairs');
    assert.equal(await select.inputValue(), '5');
    console.log('触屏分页、横屏紧凑布局、跨页搜索和阅读定位通过');
    await finish();
}

async function compactControls(browser) {
    const { page, finish } = await openFixture(browser, 620, 390, true);
    await page.addStyleTag({ content: panel + ` {
        --st-ctoc-safe-left: 59px; --st-ctoc-safe-right: 59px;
    }` });
    await page.tap(icon);
    await page.evaluate(() => {
        Object.defineProperty(visualViewport, 'height', { value: 185, configurable: true });
        visualViewport.dispatchEvent(new Event('resize'));
    });
    await page.waitForSelector('.st-ctoc-compact');
    for (const width of [620, 667, 844]) {
        await page.setViewportSize({ width, height: 390 });
        await checkControls(page);
        const metrics = await page.evaluate(() => {
            const rect = s => document.querySelector(s).getBoundingClientRect();
            const actions = rect('.st-ctoc-actions');
            const footer = rect('.st-ctoc-footer-actions');
            return {
                gap: rect('.st-ctoc-search').left - actions.right,
                bookGap: actions.left - rect('.fa-book-open').right,
                center: footer.left + footer.width / 2,
            };
        });
        assert.ok(metrics.gap > 0 && metrics.bookGap > 0, JSON.stringify(metrics));
        assert.ok(Math.abs(metrics.center - width / 2) < 1);
    }
    await page.tap('.fa-up-down-left-right');
    await page.evaluate(() => {
        delete visualViewport.height;
        document.querySelector('#top-settings-holder').style.height = '64px';
        document.querySelector('aside').style.width = '240px';
        visualViewport.dispatchEvent(new Event('resize'));
    });
    await page.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().top === 64);
    await checkControls(page);
    assert.equal((await page.locator(panel).boundingBox()).width, 240);
    // 底栏主题应从底部避让而非压扁顶边，竖排侧栏主题保持全高且不遮挡侧栏。
    await page.tap('.fa-rectangle-list');
    await page.evaluate(async () => {
        document.querySelector('#top-settings-holder').style.cssText = 'position:fixed;inset:auto 0 0;height:45px;width:100%';
        visualViewport.dispatchEvent(new Event('resize'));
        await new Promise(requestAnimationFrame);
    });
    await page.waitForFunction(() => {
        const r = document.querySelector('aside').getBoundingClientRect();
        return r.top === 0 && r.height === 345;
    });
    await checkControls(page);
    await page.evaluate(async () => {
        document.querySelector('#top-settings-holder').style.cssText = 'position:fixed;inset:0 auto 0 0;width:45px;height:100vh';
        visualViewport.dispatchEvent(new Event('resize'));
        await new Promise(requestAnimationFrame);
    });
    await page.waitForFunction(() => {
        const r = document.querySelector('aside').getBoundingClientRect();
        return r.top === 0 && r.height === 390;
    });
    await page.evaluate(async () => {
        document.querySelector('aside').style.setProperty('--st-ctoc-safe-left', '0px');
        visualViewport.dispatchEvent(new Event('resize'));
        await new Promise(requestAnimationFrame);
    });
    await page.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().left === 45);
    await checkControls(page);
    console.log('横屏两列布局、无分页底栏居中、最窄浮窗和自定义/底栏/竖栏通过');
    await finish();
}

async function tabletBookmark(browser) {
    const { page, finish, load } = await openFixture(browser, 768, 900);
    await page.evaluate(key => localStorage.setItem(key, JSON.stringify({
        entryPos: 'bookmark', bookmarkEdge: 'top', bookmarkOffset: 0.91,
    })), prefsKey);
    await page.setViewportSize({ width: 1440, height: 900 });
    await load();
    await page.addStyleTag({ content: panel + ',' + bookmark + ` {
        --st-ctoc-safe-top: 24px; --st-ctoc-safe-bottom: 20px;
        --st-ctoc-safe-left: 40px; --st-ctoc-safe-right: 40px;
    }` });
    await page.click(bookmark);
    await page.waitForSelector(bookmark + '.edge-right');
    await page.click('#rightNavDrawerIcon');
    await page.waitForSelector(bookmark + '.edge-top');
    await page.evaluate(() => document.querySelector('#right-nav-panel').classList.remove('openDrawer'));
    await page.waitForSelector(bookmark + '.edge-right');
    for (const width of [1440, 1024]) {
        await page.setViewportSize({ width, height: 900 });
        for (const side of ['right', 'left']) {
            const doc = await page.locator('#sheld').boundingBox();
            const box = await page.locator(panel).boundingBox();
            assert.equal(box.y, 0);
            assert.equal(box.height, 900);
            assert.ok((await page.locator('.st-ctoc-header').boundingBox()).y >= 24);
            const foot = await page.locator('.st-ctoc-footer').boundingBox();
            assert.ok(foot.y + foot.height <= 880);
            assert.ok(Math.abs(side === 'right' ? box.x - doc.x - doc.width : box.x + box.width - doc.x) < 1);
            await checkControls(page);
            await page.click('.fa-table-columns');
        }
    }
    console.log('平板四边安全区、正文边界和原生侧栏书签恢复通过');
    await finish();
}

async function drawerSwitching(browser, mobile) {
    const { page, finish } = await openFixture(browser, mobile ? 390 : 1440, 844, mobile);
    // 模拟层级高于目录的原生抽屉。右侧初始已开，左侧初始关闭。
    await page.addStyleTag({ content: `
        .drawer-content { display:none; position:fixed; inset:45px 0 0; z-index:99999; }
        .drawer-content.openDrawer { display:block; }
        @media (min-width:1001px) {
            #left-nav-panel { right:80%; }
            #right-nav-panel { left:80%; }
        }
    ` });
    await page.evaluate(() => {
        setChat(100);
        for (const side of ['left', 'right']) {
            const btn = document.getElementById(side + 'NavDrawerIcon');
            const drawer = document.getElementById(side + '-nav-panel');
            btn.parentElement.classList.add('drawer-header');
            btn.parentElement.onclick = () => {
                const opening = drawer.classList.toggle('openDrawer');
                if (opening && innerWidth <= 1000) {
                    document.querySelectorAll('.drawer-content').forEach(other => {
                        if (other !== drawer) other.classList.remove('openDrawer');
                    });
                }
            };
        }
    });
    const visible = () => page.locator(panel).isVisible();
    const front = () => page.evaluate(() => document.elementFromPoint(180, 180).closest('aside,.drawer-content')?.id);
    if (mobile) {
        await page.tap(icon);
        for (const side of ['right', 'left', 'right', 'left']) {
            assert.equal(await front(), 'st-chapter-toc-panel');
            await page.tap('#' + side + 'NavDrawerIcon');
            assert.equal(await visible(), false);
            assert.equal(await front(), side + '-nav-panel');
            await page.tap(icon);
            assert.equal(await front(), 'st-chapter-toc-panel');
        }
        await page.tap('.fa-up-down-left-right');
        assert.equal(await page.locator('body.st-ctoc-replace-left,body.st-ctoc-replace-right').count(), 0);
        await page.locator('.fa-rectangle-list').evaluate(el => el.closest('button').click());
        assert.equal(await front(), 'st-chapter-toc-panel');
    } else {
        await page.click(icon);
        await page.fill(search, '灯塔');
        await page.waitForSelector('.st-ctoc-mark');
        const list = page.locator('.st-ctoc-list');
        await list.evaluate(el => { el.scrollTop = 460; });
        for (const side of ['right', 'left']) {
            const btn = '#' + side + 'NavDrawerIcon';
            const drawer = page.locator('#' + side + '-nav-panel');
            if (side === 'left') await page.click('.fa-table-columns');
            const position = await page.locator('.fa-table-columns').evaluate(el => getComputedStyle(el, '::before').backgroundPositionX);
            assert.equal(position, side === 'left' ? '0%' : '100%');
            await page.click(btn);
            assert.equal(await visible(), false);
            assert.ok(await drawer.isVisible());
            await page.click(btn);
            await page.waitForSelector(panel);
            assert.equal(await page.inputValue(search), '灯塔');
            assert.equal(await list.evaluate(el => el.scrollTop), 460);
            await page.click(btn);
            await drawer.evaluate(el => el.classList.remove('openDrawer'));
            await page.waitForSelector(panel);
            await page.click(btn);
            await page.click(icon);
            assert.equal(await visible(), true);
            assert.equal(await drawer.isVisible(), false);
            await drawer.evaluate(el => el.classList.remove('openDrawer'));
        }
        await page.click('#rightNavDrawerIcon');
        assert.equal(await visible(), true);
        await page.setViewportSize({ width: 768, height: 844 });
        await page.waitForSelector('.fa-rectangle-list');
        assert.equal(await front(), 'st-chapter-toc-panel');
        await page.click('.fa-rectangle-list');
        await page.setViewportSize({ width: 1440, height: 844 });
        await page.waitForSelector('.fa-table-columns');
        assert.equal(await page.locator('body.st-ctoc-replace-left:not(.st-ctoc-replace-right)').count(), 1);
        await page.click('.fa-xmark');
        await page.click('#leftNavDrawerIcon');
        await page.click('#leftNavDrawerIcon');
        assert.equal(await visible(), false);
    }
    console.log(mobile ? '手机全宽覆盖通过' : '桌面左右侧栏让位、自动恢复、主动关闭和跨屏通过');
    await finish();
}

async function positionMemory(browser, embedded) {
    const { page, finish, load } = await openFixture(browser, 1440, 900, embedded);
    const bounds = () => page.locator(panel).boundingBox();
    await page.click(icon);
    await page.click('.fa-up-down-left-right');
    assert.equal(await page.locator('.fa-table-columns').evaluate(el => getComputedStyle(el, '::before').backgroundImage), 'none');
    await page.evaluate(() => {
        const panel = document.querySelector('aside');
        Object.assign(panel.style, { width: '382px', height: '416px' });
        const icon = document.getElementById('st-chapter-toc-icon');
        icon.click();
        icon.click();
    });
    const rect = await bounds();
    assert.equal(rect.width, 382);
    assert.equal(rect.height, 416);
    await page.mouse.move(rect.x + 8, rect.y + 12);
    await page.mouse.down();
    await page.mouse.move(208, 132, { steps: 3 });
    await page.mouse.up();
    assert.deepEqual(await bounds(), { x: 200, y: 120, width: 382, height: 416 });
    assert.equal(await page.locator(panel).evaluate(el => el.style.transform), '', '松手后应清空拖动 transform');
    await page.click('.fa-bookmark');
    const edge = await page.locator(bookmark).boundingBox();
    await page.mouse.move(edge.x + 12, edge.y + 16);
    await page.mouse.down();
    await page.mouse.move(4, 600, { steps: 4 });
    await page.mouse.up();
    const saved = await page.locator(bookmark).boundingBox();
    assert.equal(saved.x, 0);
    assert.equal(await page.locator(bookmark).evaluate(el => el.style.transform), '', '书签松手后应清空拖动 transform');
    await page.evaluate(() => {
        Object.assign(document.querySelector('aside').style, { width: '410px', height: '432px' });
        window.__stChapterTocCleanup();
    });
    await load();
    assert.deepEqual(await page.locator(bookmark).boundingBox(), saved);
    await page.click(bookmark);
    const expected = { x: 200, y: 120, width: 410, height: 432 };
    assert.deepEqual(await bounds(), expected);
    await page.setViewportSize({ width: 360, height: 390 });
    await page.waitForSelector('.fa-rectangle-list');
    await page.locator('.st-ctoc-header').click({ position: { x: 6, y: 12 } });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForSelector('.fa-table-columns');
    assert.deepEqual(await bounds(), expected);
    assert.deepEqual(await page.locator(bookmark).boundingBox(), saved);
    await page.click('.fa-table-columns');
    await page.click('.fa-up-down-left-right');
    assert.deepEqual(await bounds(), expected);
    console.log(embedded ? 'JSON' : '原生', '悬浮尺寸、位置、书签拖动和重载通过');
    await finish();
}

async function contentAndSearch(browser, embedded) {
    const { page, finish } = await openFixture(browser, 1360, 800, embedded);
    await page.evaluate(() => {
        context.chat[0].mes = '<think>排除词<think>内层</think>排除词</think>\n' +
            '<style>排除词</style><!--排除词--><script>排除词</script>\n' +
            '~~~\n# 代码注释\n~~~\n## 灯塔 &lt;img src=x&gt;\n> > 摘要\n第二段\n最后一段';
        context.chat[1].mes = '<reasoning>排除词';
        context.chat[2].mes = '正文'.repeat(1500) + '远方' + '海岸'.repeat(22) + '远方' + '潮汐'.repeat(22) + '远方';
        context.chat[3].mes = '<img src="missing">12';
        context.chat[4].mes = '~~~\n<think>\n~~~\n# 围栏之后';
        context.chat[5].mes = '<!--排除词';
        context.chat[6].mes = '前文<style>排除词';
        context.chat[7].mes = '<thinking>排除词</thinking><thought>排除词</thought><think/>保留词';
        context.chat[8].mes = '<think>\n~~~\n</think>\n~~~\n# 排除词\n</think>\n## 围栏外标题';
        context.chat[9].mes = '<think>\n```html\n<think>\n```\n</think>\n## 正常标题';
        context.chat[10].mes = '## 正文标题\n开头段落\n末段文字\n```\n状态栏\n```';
        context.chat[11].mes = '正文首段\n正文末段';
    });
    await page.focus(icon);
    await page.keyboard.press('Enter');
    assert.equal(await page.locator(search).evaluate(el => el === document.activeElement), true);
    const first = page.locator(items).first();
    assert.equal(await first.locator('.st-ctoc-item-title').textContent(), '灯塔 <img src=x>');
    assert.equal(await first.locator('.is-quote').textContent(), '摘要');
    assert.equal(await page.locator(panel + ' img, ' + panel + ' script').count(), 0);
    assert.ok((await page.locator(items).nth(1).innerText()).includes('思考中'));
    assert.ok((await page.locator(items).nth(4).innerText()).includes('围栏之后'));
    assert.ok((await page.locator(items).nth(7).innerText()).includes('保留词'));
    assert.equal(await page.locator(items).nth(8).locator('.st-ctoc-item-title').textContent(), '围栏外标题');
    assert.equal(await page.locator(items).nth(9).locator('.st-ctoc-item-title').textContent(), '正常标题');
    assert.doesNotMatch(await page.locator('.st-ctoc-list').textContent(), /排除词/);
    await page.click('.st-ctoc-footer-toggle');
    assert.equal(await first.locator('.st-ctoc-item-tail').textContent(), '最后一段');
    assert.equal(await page.locator(items).nth(10).locator('.st-ctoc-item-tail').textContent(), '末段文字');
    assert.equal(await page.locator(items).nth(11).locator('.st-ctoc-item-detail').textContent(), '正文首段');
    assert.equal(await page.locator(items).nth(11).locator('.st-ctoc-item-tail').textContent(), '正文末段');
    // 切换「结尾」应就地更新卡片而不销毁重建按钮节点，关闭后再打开仍能还原正文与结尾
    const inPlaceTail = await page.evaluate(() => {
        const list = document.querySelector('.st-ctoc-list');
        const btn = list.children[11];
        btn.focus({ preventScroll: true });
        const toggle = document.querySelector('.st-ctoc-footer-toggle');
        toggle.click();
        const offDetail = btn.querySelector('.st-ctoc-item-detail').textContent;
        const offHasTail = Boolean(btn.querySelector('.st-ctoc-item-tail'));
        toggle.click();
        return {
            sameNode: list.children[11] === btn,
            keptFocus: document.activeElement === btn,
            offDetail,
            offHasTail,
            onDetail: btn.querySelector('.st-ctoc-item-detail').textContent,
            onTail: btn.querySelector('.st-ctoc-item-tail')?.textContent || '',
        };
    });
    assert.deepEqual(inPlaceTail, {
        sameNode: true, keptFocus: true, offDetail: '正文首段\n正文末段', offHasTail: false, onDetail: '正文首段', onTail: '正文末段',
    });
    // 递增前缀搜索与纯数字前缀搜索边界（"1" -> "12" 必须包含精确 12 楼）
    await page.fill(search, '正文');
    await page.waitForSelector('.st-ctoc-item[data-mesid="11"]');
    await page.fill(search, '正文标题');
    await page.waitForFunction(() => document.querySelectorAll('.st-ctoc-item').length === 1);
    assert.equal(await first.getAttribute('data-mesid'), '10');
    await page.fill(search, '1');
    await page.waitForSelector('.st-ctoc-item[data-mesid="1"] .is-floor-match');
    await page.fill(search, '12');
    await page.waitForSelector('.st-ctoc-item[data-mesid="12"] .is-floor-match');
    await page.fill(search, '排除词');
    await page.waitForSelector('.st-ctoc-empty');
    await page.fill(search, '远方');
    await page.waitForSelector('.is-multi-snippet');
    assert.equal(await page.locator('.st-ctoc-snippet-line mark').count(), 3);
    await page.fill(search, '12');
    await page.waitForSelector('.is-floor-match');
    assert.equal(await first.getAttribute('data-mesid'), '12');
    assert.equal(await page.locator(items).count(), 2);
    await page.evaluate(() => {
        context.chat[3].mes = '旧命中已移除';
        context.chat[5].mes = '新增命中 12';
        document.querySelector('[title="刷新目录"]').click();
        document.querySelector('#chat').style.setProperty('scroll-behavior', 'smooth', 'important');
    });
    assert.deepEqual(await page.locator(items).evaluateAll(nodes => nodes.map(n => n.dataset.mesid)), ['12', '5']);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.locator(search).evaluate(el => {
        el.dispatchEvent(new CompositionEvent('compositionstart'));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
    });
    assert.equal(await page.locator('.st-ctoc-flash').count(), 0);
    await page.locator(search).dispatchEvent('compositionend');
    if (embedded) {
        await page.evaluate(() => {
            document.getElementById('chat').scrollTo = () => { throw new TypeError('unsupported instant'); };
        });
    }
    await page.press(search, 'Enter');
    await page.waitForSelector('.mes[mesid="12"].st-ctoc-flash');
    assert.equal(await page.locator('#chat').evaluate(el => el.style.getPropertyPriority('scroll-behavior')), 'important');
    assert.equal(await page.locator('#chat').evaluate(el => el.style.scrollBehavior), 'smooth');
    assert.equal(await page.locator('.mes[mesid="12"]').evaluate(el => Math.round(el.getBoundingClientRect().top -
        el.parentElement.getBoundingClientRect().top)), 10);
    assert.equal(await page.locator('#st-chapter-toc-veil').count(), 0);
    await page.fill(search, '');
    const filters = page.locator('.st-ctoc-filter-btn');
    await filters.nth(0).click();
    assert.equal(await page.locator('.st-ctoc-item.is-assistant').count(), 0);
    await filters.nth(1).click();
    await filters.nth(2).click();
    assert.equal(await filters.nth(0).getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('.st-ctoc-item:not(.is-heading), .st-ctoc-item.is-user').count(), 0);
    await page.press(search, 'Escape');
    assert.equal(await page.locator(icon).getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator(icon).evaluate(el => el === document.activeElement), true);
    const prefs = await page.evaluate(key => localStorage.getItem(key), prefsKey);
    assert.doesNotMatch(prefs, /最后一段|远方|排除词/);
    console.log(embedded ? 'JSON' : '原生', '解析、搜索、键盘与筛选通过');
    await finish();
}

async function entriesAndLifecycle(browser, embedded) {
    const { page, finish } = await openFixture(browser, 1440, 900, embedded);
    await page.click(icon);
    await page.click('.fa-bookmark');
    await page.click(bookmark);
    assert.equal(await page.locator(panel).isVisible(), false);
    await page.click(bookmark);
    await page.addStyleTag({ content: `
        .menu_button { background: transparent; border: none; color: #3a3d46; }
        #send_form { display: flex; flex-wrap: wrap; align-items: center; background: rgb(235, 228, 218); }
        #nonQRFormItems { display: flex; width: 100%; order: 25; height: 40px; }
        #send_form.column { flex-flow: column nowrap; height: 94px; }
        #send_form.column .menu_button { background: rgb(101, 120, 135); }
        @media (max-width: 1250px) { #send_form { display: grid; } }
    ` });
    const form = page.locator('#send_form');
    const bar = '#st-chapter-toc-qr-bar';
    const btn = '#st-chapter-toc-qr-btn';
    await form.evaluate(el => {
        const row = document.createElement('div');
        row.id = 'nonQRFormItems';
        el.appendChild(row);
    });
    await page.click('.fa-keyboard');
    await page.waitForSelector(`#send_form > ${bar} ${btn}.is-fallback-surface`);
    const metrics = await page.locator(bar).evaluate(el => {
        const row = el.nextElementSibling;
        const br = el.querySelector('button').getBoundingClientRect();
        const fr = el.parentElement.getBoundingClientRect();
        return {
            nextId: row.id,
            above: br.bottom <= row.getBoundingClientRect().top,
            centered: Math.abs(br.left + br.width / 2 - fr.left - fr.width / 2) < 1,
            border: getComputedStyle(el.querySelector('button')).borderTopWidth,
        };
    });
    assert.deepEqual(metrics, { nextId: 'nonQRFormItems', above: true, centered: true, border: '1px' });
    // 只切换样式，不额外插入节点触发监听。固定高度的纵向表单必须保留输入行。
    await form.evaluate(el => el.classList.add('column'));
    await page.waitForSelector(`${btn}:not(.is-fallback-surface)`);
    assert.equal(await page.locator('#nonQRFormItems').evaluate(el => el.offsetHeight), 40);
    assert.equal(await page.locator(btn).evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(101, 120, 135)');
    await form.evaluate(el => {
        el.classList.remove('column');
        el.style.flexWrap = 'nowrap';
        el.style.backgroundImage = 'linear-gradient(red, blue)';
    });
    await page.waitForSelector(`#form_sheld > ${bar} ${btn}.is-fallback-surface`);
    assert.equal(await page.locator(bar).evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(235, 228, 218)');
    assert.match(await page.locator(bar).evaluate(el => el.style.backgroundImage), /linear-gradient/);
    await form.evaluate(el => el.removeAttribute('style'));
    await page.waitForSelector(`#send_form > ${bar}`);
    assert.equal(await page.locator(bar).evaluate(el => el.style.backgroundColor + el.style.backgroundImage), '');
    // 关闭面板时，媒体查询也能在 grid 和换行布局之间来回切换。
    await page.click('.fa-xmark');
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.waitForSelector(`#form_sheld > ${bar}`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForSelector(`#send_form > ${bar}`);
    await page.click(btn);
    await page.evaluate(() => {
        const bar = document.createElement('div');
        bar.id = 'qr--bar';
        const combined = bar.appendChild(document.createElement('div'));
        const group = combined.appendChild(document.createElement('div'));
        combined.className = group.className = 'qr--buttons';
        group.appendChild(document.createElement('button')).textContent = '已有快捷按钮';
        document.querySelector('#send_form').prepend(bar);
    });
    await page.waitForSelector('#qr--bar #st-chapter-toc-qr-btn');
    const native = page.locator('#qr--bar .qr--buttons button');
    await native.evaluate(el => { el.hidden = true; });
    await page.waitForSelector(`#send_form > ${bar} ${btn}`);
    await native.evaluate(el => { el.hidden = false; });
    await page.waitForSelector('#qr--bar #st-chapter-toc-qr-btn');
    await page.evaluate(() => { document.querySelector('#qr--bar').hidden = true; });
    await page.waitForSelector('#st-chapter-toc-qr-bar #st-chapter-toc-qr-btn');
    await page.evaluate(() => document.querySelector('#form_sheld').remove());
    await page.waitForSelector(icon);
    await page.evaluate(() => {
        const form = document.createElement('div');
        form.id = 'form_sheld';
        document.querySelector('#sheld').appendChild(form);
    });
    await page.waitForSelector('#form_sheld #st-chapter-toc-qr-btn');
    assert.equal(await page.locator(icon).count(), 0);
    await page.click('.fa-window-maximize');
    await page.click('#rightNavDrawerIcon');
    assert.equal(await page.locator(panel).isVisible(), false);
    assert.equal(await page.locator('#right-nav-panel.openDrawer').count(), 1);
    if (embedded) {
        await page.evaluate(() => document.querySelector('iframe').remove());
        await page.waitForSelector(icon, { state: 'detached' });
        await installPlugin(page, true);
        await page.waitForSelector(icon);
    } else {
        await page.addScriptTag({ path: path.join(root, 'index.js') });
    }
    assert.equal(await page.locator(icon).count(), 1);
    assert.equal(await page.locator(panel).count(), 1);
    await page.click(icon);
    await page.evaluate(() => {
        context.chat[1].mes = '已编辑';
        emit('MESSAGE_EDITED');
        context.chat.pop();
        emit('MESSAGE_DELETED');
    });
    await page.waitForFunction(() => document.querySelectorAll('.st-ctoc-item').length === 19);
    assert.match(await page.locator(items).nth(1).textContent(), /已编辑/);
    await page.evaluate(() => window.__stChapterTocCleanup());
    assert.equal(await page.locator('[id^="st-chapter-toc-"], body.st-ctoc-replace-right').count(), 0);
    console.log(embedded ? 'JSON' : '原生', '入口迁移、编辑删除、重新挂载及清理通过');
    await finish();
}

async function navigation(browser) {
    const { page, finish } = await openFixture(browser, 375, 812, true);
    await page.evaluate(() => {
        setChat(30);
        const chat = document.querySelector('#chat');
        const missing = Array.from(chat.children).slice(0, 20);
        missing.forEach(node => node.remove());
        const more = document.createElement('button');
        more.id = 'show_more_messages';
        more.dataset.batches = '0';
        more.onclick = () => {
            more.dataset.batches = String(Number(more.dataset.batches) + 1);
            chat.prepend(...missing.splice(-10));
            emit('MORE_MESSAGES_LOADED');
        };
        chat.before(more);
    });
    await page.tap(icon);
    await page.tap('.fa-angles-up');
    await page.waitForSelector('.mes[mesid="0"].st-ctoc-flash');
    assert.equal(await page.locator('#show_more_messages').getAttribute('data-batches'), '2');
    assert.equal(await page.locator(panel).isVisible(), false);
    await page.waitForSelector('#st-chapter-toc-veil', { state: 'hidden' });
    await page.tap(icon);
    await page.evaluate(() => {
        document.querySelector('.fa-angles-down').closest('button').click();
        setChat(2);
    });
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.st-ctoc-flash, #st-chapter-toc-veil:visible').count(), 0);
    await page.tap(icon);
    assert.equal(await page.locator(items).count(), 2);
    console.log('触屏跳转、分批补载、切换对话取消跳转通过');
    await finish();
}

async function keywordJump(browser, embedded) {
    const { page, finish } = await openFixture(browser, 1360, 800, embedded);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => {
        const filler = Array.from({ length: 18 }, (_, i) => `第${i + 1}段日常铺垫文字，海风吹过港口长堤。`);
        const seg1 = '前文铺垫，他*轻***声**说道：去*远*方看海。';
        const seg2 = '海岸边再次提到远方与潮汐的故事。';
        const seg3 = '最终章节末尾终于抵达远方。';
        const detailsRaw = '<details><summary>折叠线索</summary><p>箱底藏着密室钥匙。</p></details>';
        const longMes = [
            '## 长章节 · 港口夜话',
            ...filler,
            seg1,
            ...filler,
            seg2,
            ...filler,
            seg3,
            ...filler,
            detailsRaw,
        ].join('\n');
        setChat(20);
        context.chat[4].mes = longMes;
        context.chat[6].mes = '## 顶部关键词章节\n开头立刻出现锚点词，下面继续叙事。';

        const makeParas = (lines) => lines.map(line => `<p style="margin:24px 0;line-height:28px">${line}</p>`).join('');
        const mes4 = document.querySelector('#chat .mes[mesid="4"]');
        mes4.innerHTML =
            '<details class="mes_reasoning_details"><summary>Thought</summary><div class="mes_reasoning">远方</div></details>' +
            '<div class="mes_text">' +
            '<h2>长章节 · 港口夜话</h2>' +
            '<div style="display:none">隐藏的远方</div>' +
            makeParas(filler) +
            '<p style="margin:24px 0;line-height:28px" data-hit="1">前文铺垫，他<em>轻</em><strong>声</strong>说道：去<em>远</em><span>方</span>看海。</p>' +
            makeParas(filler) +
            '<p style="margin:24px 0;line-height:28px" data-hit="2">海岸边再次提到远方与潮汐的故事。</p>' +
            makeParas(filler) +
            '<p style="margin:24px 0;line-height:28px" data-hit="3">最终章节末尾终于抵达远方。</p>' +
            makeParas(filler) +
            '<details data-folded><summary style="margin:24px 0;line-height:28px">折叠线索</summary><p>箱底藏着密室钥匙。</p></details>' +
            '</div>';

        const mes6 = document.querySelector('#chat .mes[mesid="6"]');
        mes6.innerHTML = '<div class="mes_text"><h2>顶部关键词章节</h2><p>开头立刻出现锚点词，下面继续叙事。</p></div>';
        emit('MESSAGE_EDITED');
    });

    await page.click(icon);
    await page.fill(search, '远方');
    await page.waitForSelector('.st-ctoc-item[data-mesid="4"] .is-multi-snippet');
    const lines = page.locator('.st-ctoc-item[data-mesid="4"] .st-ctoc-snippet-line');
    assert.equal(await lines.count(), 3);

    const readHitMetrics = (hitAttr) => page.evaluate((attr) => {
        const chat = document.getElementById('chat');
        const chatRect = chat.getBoundingClientRect();
        const p = document.querySelector(`#chat .mes[mesid="4"] [data-hit="${attr}"]`);
        const pRect = p.getBoundingClientRect();
        const hl = CSS.highlights?.get('st-ctoc-hit');
        const range = hl ? hl.values().next().value : null;
        const rRect = range ? range.getBoundingClientRect() : null;
        return {
            relTop: Math.round(pRect.top - chatRect.top),
            chatHeight: Math.round(chatRect.height),
            hlText: range ? range.toString() : null,
            hlNearP: rRect ? Math.abs(rRect.top - pRect.top) < 12 : false,
            domMarks: document.querySelectorAll('#chat .mes_text mark').length,
            scrollTop: Math.round(chat.scrollTop),
        };
    }, hitAttr);

    // 1. 点击第 2 条片段：跳到第 2 处，位于视口靠上并保留上文，无侵入高亮正文词
    await lines.nth(1).click();
    const hit2 = await readHitMetrics('2');
    assert.ok(hit2.relTop >= 70 && hit2.relTop <= 210, `第 2 处命中应位于靠上留上文区，实际 ${hit2.relTop}`);
    assert.equal(hit2.hlText, '远方');
    assert.equal(hit2.hlNearP, true);
    assert.equal(hit2.domMarks, 0, '不应向正文 .mes_text 插入 mark 节点');

    // 2. 点击第 1 条片段：跨 <em>远</em><span>方</span> 节点准确命中并向上回跳
    await lines.nth(0).click();
    const hit1 = await readHitMetrics('1');
    assert.ok(hit1.relTop >= 70 && hit1.relTop <= 210, `第 1 处命中应位于靠上留上文区，实际 ${hit1.relTop}`);
    assert.ok(hit1.scrollTop < hit2.scrollTop, '点击第 1 处应滚回第 2 处上方');
    assert.equal(hit1.hlText, '远方');
    assert.equal(hit1.hlNearP, true);

    // 3. 点击第 3 条片段：向下跳到第 3 处
    await lines.nth(2).click();
    const hit3 = await readHitMetrics('3');
    assert.ok(hit3.relTop >= 70 && hit3.relTop <= 210, `第 3 处命中应位于靠上留上文区，实际 ${hit3.relTop}`);
    assert.ok(hit3.scrollTop > hit2.scrollTop, '点击第 3 处应滚到第 2 处下方');
    assert.equal(hit3.hlText, '远方');
    assert.equal(hit3.hlNearP, true);

    // 4. 关键词高亮在短暂持续后自动消失
    await page.waitForFunction(() => !CSS.highlights?.has('st-ctoc-hit'), null, { timeout: 3000 });

    // 5. 关键词位于楼层顶部附近时，不向上越过该楼层顶边露出上一楼
    await page.fill(search, '锚点词');
    await page.waitForSelector('.st-ctoc-item[data-mesid="6"]');
    await page.click('.st-ctoc-item[data-mesid="6"]');
    const topFloor = await page.evaluate(() => {
        const chat = document.getElementById('chat');
        const mes = document.querySelector('#chat .mes[mesid="6"]');
        const hl = CSS.highlights?.get('st-ctoc-hit');
        const range = hl ? hl.values().next().value : null;
        return {
            mesTop: Math.round(mes.getBoundingClientRect().top - chat.getBoundingClientRect().top),
            hlText: range ? range.toString() : null,
        };
    });
    assert.equal(topFloor.mesTop, 10, '楼层开头附近的关键词应停在楼层顶边，不露出上一楼');
    assert.equal(topFloor.hlText, '锚点词');

    // 6. 关键词仅存在于折叠的 <details> 内时，定位并提示其 <summary> 且不强行展开
    await page.fill(search, '密室钥匙');
    await page.waitForSelector('.st-ctoc-item[data-mesid="4"]');
    await page.click('.st-ctoc-item[data-mesid="4"]');
    const folded = await page.evaluate(() => {
        const details = document.querySelector('#chat .mes[mesid="4"] details[data-folded]');
        const summary = details.querySelector('summary');
        const chatRect = document.getElementById('chat').getBoundingClientRect();
        const sRect = summary.getBoundingClientRect();
        return {
            open: details.open,
            highlighted: summary.classList.contains('st-ctoc-hit-summary'),
            inView: sRect.top >= chatRect.top && sRect.bottom <= chatRect.bottom,
        };
    });
    assert.deepEqual(folded, { open: false, highlighted: true, inView: true });

    // 7. 宿主不支持 Custom Highlight API 时，回退浮层高亮并在正文滚动时自动清除
    await page.evaluate(() => {
        Object.defineProperty(window, 'Highlight', { value: undefined, configurable: true });
    });
    await page.fill(search, '远方');
    await page.waitForSelector('.st-ctoc-item[data-mesid="4"] .is-multi-snippet');
    await lines.nth(1).click();
    await page.waitForSelector('#st-chapter-toc-hit-overlay .st-ctoc-hit-box');
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    assert.equal(await page.locator('#st-chapter-toc-hit-overlay .st-ctoc-hit-box').count(), 1, '跳转自身触发的异步 scroll 不应误清浮层');
    await page.evaluate(() => {
        const chat = document.getElementById('chat');
        chat.scrollTop += 12;
        chat.dispatchEvent(new Event('scroll'));
    });
    await page.waitForSelector('#st-chapter-toc-hit-overlay', { state: 'detached' });

    // 8. 卸载清理不残留根样式变量与高亮状态
    await page.evaluate(() => window.__stChapterTocCleanup());
    const rootClean = await page.evaluate(() => ({
        bg: document.documentElement.style.getPropertyValue('--st-ctoc-hit-bg'),
        fg: document.documentElement.style.getPropertyValue('--st-ctoc-hit-fg'),
        overlays: document.querySelectorAll('#st-chapter-toc-hit-overlay, .st-ctoc-hit-summary').length,
    }));
    assert.deepEqual(rootClean, { bg: '', fg: '', overlays: 0 });
    console.log(embedded ? 'JSON' : '原生', '楼层内关键词精准定位、多命中跳转、折叠块与无侵入高亮通过');
    await finish();
}

async function sortOrder(browser, embedded) {
    const { page, finish, load } = await openFixture(browser, 1360, 800, embedded);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const sortBtn = page.locator('.st-ctoc-footer-actions button:has(.fa-arrow-down-1-9, .fa-arrow-down-9-1)');
    const ids = () => page.locator(items).evaluateAll(nodes => nodes.map(n => n.dataset.mesid));

    await page.click(icon);
    assert.equal(await sortBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(await sortBtn.locator('.fa-arrow-down-1-9').count(), 1);
    assert.equal(await page.locator(items).first().getAttribute('data-mesid'), '0');
    assert.equal(await page.locator(items).last().getAttribute('data-mesid'), '19');

    // 先滚到中部，切换倒序后应立即反序并回到列表顶部且写入偏好
    await page.locator('.st-ctoc-list').evaluate(el => { el.scrollTop = 320; });
    await sortBtn.click();
    assert.equal(await sortBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(await sortBtn.locator('.fa-arrow-down-9-1').count(), 1);
    assert.equal(await page.locator(items).first().getAttribute('data-mesid'), '19');
    assert.equal(await page.locator(items).last().getAttribute('data-mesid'), '0');
    assert.equal(await page.locator('.st-ctoc-list').evaluate(el => el.scrollTop), 0);
    assert.equal(await page.evaluate(k => JSON.parse(localStorage.getItem(k)).reverseOrder, prefsKey), true);

    // 重新加载页面后仍保持倒序记忆
    await load();
    await page.click(icon);
    assert.equal(await sortBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(await sortBtn.locator('.fa-arrow-down-9-1').count(), 1);
    assert.equal(await page.locator(items).first().getAttribute('data-mesid'), '19');
    assert.equal(await page.locator(items).last().getAttribute('data-mesid'), '0');

    // 筛选与纯数字检索：精确楼层号保持置顶，其余命中按倒序排列
    await page.evaluate(() => {
        context.chat[5].mes = '提及 12 号港口';
        context.chat[18].mes = '再次提及 12 号灯塔';
        document.querySelector('[title="刷新目录"]').click();
    });
    await page.fill(search, '12');
    await page.waitForSelector('.is-floor-match');
    assert.deepEqual(await ids(), ['12', '18', '5']);
    await page.fill(search, '');
    await page.locator('.st-ctoc-filter-btn').nth(0).click();
    assert.deepEqual((await ids()).slice(0, 3), ['19', '17', '15']);
    await page.locator('.st-ctoc-filter-btn').nth(0).click();

    // 长对话分页：倒序下第 1 页为最新楼层，追加消息增量复用，跳转与定位页码正确
    await page.evaluate(() => setChat(2202, 2175));
    await page.waitForSelector('.st-ctoc-pager.is-visible');
    const select = page.locator('.st-ctoc-page-select');
    assert.equal(await select.inputValue(), '0');
    assert.match(await select.locator('option').first().textContent(), /#2201–#1502/);
    assert.match(await select.locator('option').last().textContent(), /#101–#0/);
    assert.equal(await page.locator(items).first().getAttribute('data-mesid'), '2201');
    assert.equal(await page.locator(items).last().getAttribute('data-mesid'), '1502');

    const appendInfo = await page.evaluate(() => {
        const selectEl = document.querySelector('.st-ctoc-page-select');
        const list = document.querySelector('.st-ctoc-list');
        const firstOpt = selectEl.options[0];
        const observer = new MutationObserver(() => {});
        observer.observe(list, { childList: true });
        context.chat.push({ is_user: false, name: '讲述者', mes: '## 最新章\n新楼层正文' });
        document.querySelector('[title="刷新目录"]').click();
        const removed = observer.takeRecords().reduce((sum, r) => sum + r.removedNodes.length, 0);
        observer.disconnect();
        return { sameOption: firstOpt === selectEl.options[0], removed };
    });
    assert.deepEqual(appendInfo, { sameOption: true, removed: 1 });
    assert.match(await select.locator('option').first().textContent(), /#2202–#1503/);
    assert.equal(await page.locator(items).first().getAttribute('data-mesid'), '2202');

    // 搜索态下跳转到 #12 后清空搜索，应落到倒序中 #12 所在的末页
    await page.evaluate(() => setChat(2203, 0));
    await page.waitForSelector('.st-ctoc-pager.is-visible');
    await page.fill(search, '12');
    await page.waitForSelector('.is-floor-match');
    await page.locator(items).first().click();
    await page.waitForSelector('.mes[mesid="12"].st-ctoc-flash');
    await page.fill(search, '');
    assert.equal(await select.inputValue(), '3');
    assert.equal(await page.locator('.st-ctoc-item.is-active').getAttribute('data-mesid'), '12');

    // 底部快捷跳转：倒序时最上(▲▲)跳最新楼层(首页)，最下(▼▼)跳 0 楼(末页)
    assert.match(await page.locator('.st-ctoc-footer-actions button:has(.fa-angles-up)').getAttribute('title'), /最新/);
    assert.match(await page.locator('.st-ctoc-footer-actions button:has(.fa-angles-down)').getAttribute('title'), /0 楼/);
    await page.click('.fa-angles-up');
    await page.waitForSelector('.mes[mesid="2202"].st-ctoc-flash');
    assert.equal(await select.inputValue(), '0');
    await page.click('.fa-angles-down');
    await page.waitForSelector('.mes[mesid="0"].st-ctoc-flash');
    assert.equal(await select.inputValue(), '3');
    await page.evaluate(() => {
        const chat = document.querySelector('#chat');
        const target = chat.querySelector('[mesid="900"]');
        chat.scrollTop += target.getBoundingClientRect().top - chat.getBoundingClientRect().top - 80;
    });
    await page.click('.fa-crosshairs');
    assert.equal(await select.inputValue(), '1');
    assert.equal(await page.locator('.st-ctoc-item.is-active').getAttribute('data-mesid'), '900');
    await checkControls(page);

    // 再次点击同一按钮切回正序并记住状态，同时最上/最下跳转恢复为 0 楼 / 最新楼层
    await sortBtn.click();
    assert.equal(await sortBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(await sortBtn.locator('.fa-arrow-down-1-9').count(), 1);
    assert.match(await page.locator('.st-ctoc-footer-actions button:has(.fa-angles-up)').getAttribute('title'), /0 楼/);
    assert.match(await page.locator('.st-ctoc-footer-actions button:has(.fa-angles-down)').getAttribute('title'), /最新/);
    assert.equal(await select.inputValue(), '0');
    assert.match(await select.locator('option').first().textContent(), /#0–#699/);
    assert.equal(await page.locator(items).first().getAttribute('data-mesid'), '0');
    await page.click('.fa-angles-down');
    await page.waitForSelector('.mes[mesid="2202"].st-ctoc-flash');
    assert.equal(await select.inputValue(), '3');
    await page.click('.fa-angles-up');
    await page.waitForSelector('.mes[mesid="0"].st-ctoc-flash');
    assert.equal(await select.inputValue(), '0');
    assert.equal(await page.evaluate(k => JSON.parse(localStorage.getItem(k)).reverseOrder, prefsKey), false);
    console.log(embedded ? 'JSON' : '原生', '楼层正序/倒序切换、状态记忆、检索与分页通过');
    await finish();
}

async function themeOverlays(browser, embedded) {
    // 1. Word 文档类主题（通栏高顶栏遮罩 + 底部固定状态栏 + 自定义 #sheld 宽度 + 透明气泡 + 带文字顶栏图标 + 全局控件污染）
    {
        const { page, finish } = await openFixture(browser, 1440, 900, embedded);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.addStyleTag({ content: `
            :root { --SmartThemeBodyColor: #1a1a1a; --SmartThemeEmColor: #595959; --SmartThemeQuoteColor: #2f5496; --SmartThemeBorderColor: #d6d6d6; }
            #top-bar { position: fixed !important; top: 0; left: 0; right: 0; width: 100% !important; height: 128px !important; background: #e8e8e8 !important; z-index: 3005 !important; pointer-events: auto !important; }
            #top-settings-holder { position: fixed; top: 0; left: 0; right: 0; height: 30px !important; z-index: 3006; align-items: center; }
            #top-settings-holder .drawer-icon { display: inline-flex !important; align-items: center; gap: 5px; width: auto !important; height: auto !important; font-size: 13px !important; color: #5c5c5c !important; }
            #top-settings-holder #rightNavDrawerIcon::after { content: "角色"; font-size: 12px; }
            #sheld { position: relative; top: 128px; width: 760px !important; height: calc(100dvh - 153px); }
            #chat { background: #ffffff !important; height: 100%; }
            #chat .mes { background: transparent !important; }
            #chat .mes[is_user="true"] { background: #f2f6fd !important; }
            .drawer-content { background: #f3f3f3 !important; color: #262626 !important; border: 1px solid #c4c4c4 !important; }
            body::after { content: "第 1 页"; position: fixed; left: 0; right: 0; bottom: 0; height: 25px; box-sizing: border-box; background: #f5f5f5; border-top: 1px solid #cfcfcf; z-index: 3005; }
            body button { min-height: 44px; padding: 12px 16px; border-radius: 20px; }
            body select { height: 48px; padding: 12px; }
            body input[type="search"] { height: 48px; padding: 12px; }
        ` });
        await page.evaluate(() => {
            document.getElementById('rightNavDrawerIcon').classList.add('closedIcon');
            window.dispatchEvent(new Event('resize'));
        });
        await page.click(icon);
        await page.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().top === 128);
        const box = await page.locator(panel).boundingBox();
        const sheldBox = await page.locator('#sheld').boundingBox();
        assert.equal(box.y, 128, '桌面停靠应完整避让 128px 通栏顶栏');
        assert.equal(Math.round(box.y + box.height), 875, '桌面停靠应避让 25px body::after 底栏');
        assert.ok(Math.abs(box.x - (sheldBox.x + sheldBox.width)) < 1, '桌面停靠应贴合主题实际 #sheld 宽度');
        await checkControls(page);

        const clickable = await page.evaluate(() => {
            const closeBtn = document.querySelector('#st-chapter-toc-panel .fa-xmark').closest('button');
            const r = closeBtn.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            const iconRect = document.getElementById('st-chapter-toc-icon').getBoundingClientRect();
            const searchH = document.querySelector('.st-ctoc-search').getBoundingClientRect().height;
            const botBg = getComputedStyle(document.querySelector('.st-ctoc-item.is-assistant')).backgroundColor;
            const userBg = getComputedStyle(document.querySelector('.st-ctoc-item.is-user')).backgroundColor;
            return { hitClose: closeBtn.contains(hit), iconWidth: iconRect.width, iconHeight: iconRect.height, iconTop: iconRect.top, searchH, botBg, userBg };
        });
        assert.equal(clickable.hitClose, true, '关闭按钮不应被顶栏遮罩挡住');
        assert.ok(clickable.iconWidth < 36 && clickable.iconHeight <= 30 && clickable.iconTop >= 0, `顶栏纯图标应适配矮标题栏且不被 ::after 文字撑宽: ${JSON.stringify(clickable)}`);
        assert.equal(clickable.searchH, 28, '搜索框高度不应被全局 input 规则撑坏');
        assert.equal(clickable.botBg, 'rgba(0, 0, 0, 0)', '透明无气泡的 .mes 应保持透明融于面板，不强行绘制横幅底色');
        assert.equal(clickable.userBg, 'rgb(242, 246, 253)', '独立设置了气泡底色的用户 .mes 仍应准确镜像');

        await page.click('.fa-up-down-left-right');
        const flt = await page.locator(panel).boundingBox();
        assert.ok(flt.y >= 128 && flt.y + flt.height <= 875, `浮窗应落在通栏与底栏之间: ${JSON.stringify(flt)}`);
        assert.ok(await page.locator(panel).evaluate(el => Number(getComputedStyle(el).zIndex) > 3006));

        await page.click('.fa-bookmark');
        await page.click('.fa-xmark');
        assert.ok(await page.locator(bookmark).evaluate(el => Number(getComputedStyle(el).zIndex) > 3006));

        // 切回顶栏并动态改变顶栏高度（如折叠功能区），目录顶边实时跟随
        await page.click(bookmark);
        await page.click('.fa-window-maximize');
        await page.click('.fa-table-columns');
        await page.evaluate(() => { document.getElementById('top-bar').style.setProperty('height', '58px', 'important'); });
        await page.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().top === 58);

        // 切到窄屏（#top-bar 73px > #top-settings-holder 46px，底栏 22px）
        await page.evaluate(() => { document.getElementById('top-bar').style.removeProperty('height'); });
        await page.addStyleTag({ content: `
            @media (max-width: 1000px) {
                #top-bar { height: 73px !important; }
                #top-settings-holder { height: 46px !important; }
                body::after { height: 22px; }
            }
        ` });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().top === 73);
        const mob = await page.locator(panel).boundingBox();
        assert.equal(mob.y, 73);
        assert.equal(Math.round(mob.y + mob.height), 822);
        await checkControls(page);

        // 移动端点击顶栏其他原生抽屉（非左右栏）时收起全宽目录
        await page.evaluate(() => {
            const holder = document.getElementById('top-settings-holder');
            const d = document.createElement('div');
            d.className = 'drawer';
            d.id = 'ai-config-button';
            d.innerHTML = '<div class="drawer-toggle"><div class="drawer-icon">AI</div></div><div class="drawer-content"></div>';
            holder.appendChild(d);
        });
        await page.click('#ai-config-button .drawer-icon');
        assert.equal(await page.locator(panel).isVisible(), false, '移动端点击其他顶栏抽屉应自动收起目录');
        await finish();
    }

    // 2. 其他形态遮罩：body::before 顶部遮罩、#top-bar::after 垂挂遮罩、自定义固定栏、超高装饰遮罩、浮顶栏跳转与浅色对比度保护
    {
        const { page, finish } = await openFixture(browser, 1440, 900, embedded);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.addStyleTag({ content: `
            :root { --SmartThemeBodyColor: #f0f0f0; --SmartThemeEmColor: #ededed; --SmartThemeBorderColor: #f2f2f2; }
            .drawer-content { background: #ffffff !important; color: #222222 !important; border: none !important; }
            body::before { content: ""; position: fixed; top: 0; left: 0; right: 0; height: 92px; background: linear-gradient(#000, transparent); z-index: 9999; pointer-events: none; }
            #top-bar { position: fixed; top: 0; left: 0; right: 0; height: 45px; background: transparent; pointer-events: none; z-index: 3000; }
            #top-settings-holder { position: fixed; top: 0; left: 0; right: 0; z-index: 3001; }
            #top-bar::after { content: ""; position: absolute; top: 45px; left: 0; right: 0; height: 55px; background: rgba(30,30,40,0.85); z-index: 4000; }
            #chat { position: fixed; top: 0; left: 320px; right: 320px; height: 900px; overflow: auto; }
        ` });
        await page.evaluate(() => {
            const hud = document.createElement('div');
            hud.id = 'custom-theme-hud';
            hud.style.cssText = 'position:fixed;bottom:0;left:0;right:0;height:36px;background:#222;z-index:4500;';
            document.body.appendChild(hud);
        });
        await page.click(icon);
        await page.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().top === 100);
        const box = await page.locator(panel).boundingBox();
        assert.equal(box.y, 100, '应同时识别 #top-bar::after 垂挂遮罩(45+55=100)与 body::before(92)');
        assert.equal(Math.round(box.y + box.height), 864, '应避让自定义固定底栏(36px)');

        const contrastVars = await page.locator(panel).evaluate(el => ({
            muted: el.style.getPropertyValue('--c-muted'),
            bd: el.style.getPropertyValue('--c-bd'),
        }));
        assert.match(contrastVars.muted, /^rgba\(/, '未同步 --SmartThemeEmColor 的浅色美化应以兼容 rgba 自动修复次要字色对比度');
        assert.match(contrastVars.bd, /^rgba\(/, '未同步 --SmartThemeBorderColor 的浅色美化应以兼容 rgba 自动修复边框对比度');

        // 面板已有毛玻璃时避免给每张卡片叠加嵌套 backdrop-filter；面板无毛玻璃时保留气泡毛玻璃镜像
        await page.addStyleTag({ content: `
            #chat .mes { backdrop-filter: blur(6px); }
            .drawer-content { backdrop-filter: blur(8px) !important; }
        ` });
        await page.click('[title="刷新目录"]');
        assert.equal(await page.locator(panel).evaluate(el => el.style.getPropertyValue('--b-blr')), '', '面板已有毛玻璃时卡片不应重复叠加模糊');
        await page.addStyleTag({ content: `.drawer-content { backdrop-filter: none !important; }` });
        await page.click('[title="刷新目录"]');
        assert.equal(await page.locator(panel).evaluate(el => el.style.getPropertyValue('--b-blr')), 'blur(6px)', '面板无毛玻璃时应保留气泡毛玻璃镜像');

        await page.click('.st-ctoc-item[data-mesid="10"]');
        const mesTop = await page.evaluate(() => Math.round(document.querySelector('#chat .mes[mesid="10"]').getBoundingClientRect().top));
        assert.ok(mesTop >= 100, `浮顶栏下跳转楼层应避开 100px 顶栏遮罩，实际 ${mesTop}`);

        await page.addStyleTag({ content: `
            #top-bar::after { display: none !important; }
            body::before { height: 380px !important; z-index: 4200 !important; }
        ` });
        await page.evaluate(() => { window.dispatchEvent(new Event('resize')); });
        await page.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().top === 0);
        const z = await page.locator(panel).evaluate(el => Number(getComputedStyle(el).zIndex));
        assert.ok(z > 4200, `超高非交互装饰遮罩下应抬升目录层级，实际 ${z}`);
        await finish();
    }

    // 3. 审核补强回归：#top-bar-extra 不被误跳过且支持多层叠放跳转、关闭态 fixed 侧栏不留空洞、全屏暗角/低层弹窗不破坏层级、书签收起态跟随主题切换
    {
        const { page, finish } = await openFixture(browser, 1440, 900, embedded);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.addStyleTag({ content: `
            #right-nav-panel { display: none; position: fixed; top: var(--topBarBlockSize); right: 0; width: 300px; height: calc(100dvh - 45px); }
            #right-nav-panel.openDrawer { display: block; }
            body::before { content: ""; position: fixed; inset: 0; background: radial-gradient(transparent 50%, rgba(0,0,0,0.4)); pointer-events: none; z-index: 9999; }
            #character_popup { position: fixed; inset: 100px; z-index: 3500; background: #fff; }
            #options { position: fixed; top: 10px; left: 10px; width: 80px; height: 80px; z-index: 500; background: #fff; }
        ` });
        await page.evaluate(() => {
            document.getElementById('right-nav-panel').classList.remove('openDrawer');
            const pop = document.createElement('div');
            pop.id = 'character_popup';
            const opt = document.createElement('div');
            opt.id = 'options';
            document.body.append(pop, opt);
        });
        await page.click(icon);
        const baseState = await page.locator(panel).evaluate(el => ({
            top: el.getBoundingClientRect().top,
            z: Number(getComputedStyle(el).zIndex),
        }));
        assert.equal(baseState.top, 0, '关闭态 fixed top:45px 原生侧栏且无通栏顶栏时，桌面停靠不应留空洞');
        assert.ok(baseState.z >= 3002 && baseState.z < 3500, `层级应高于基础层(不被低层 #options 拉低)且低于 #character_popup(3500)，实际 ${baseState.z}`);

        // #top-bar-extra（紧贴 45px 顶栏下方叠放）与 #chat-hud 前缀相似但非排除 ID，应正常避让且楼层跳转避开双层顶栏
        await page.addStyleTag({ content: `
            #top-bar { position: fixed; top: 0; left: 0; right: 0; height: 45px; background: #222; z-index: 3005; }
            #top-settings-holder { position: fixed; top: 0; left: 0; right: 0; height: 45px; z-index: 3006; }
            #chat { position: fixed; top: 0; left: 320px; right: 320px; height: 900px; overflow: auto; }
        ` });
        await page.evaluate(() => {
            document.getElementById('character_popup')?.remove();
            document.getElementById('options')?.remove();
            const extra = document.createElement('div');
            extra.id = 'top-bar-extra';
            extra.style.cssText = 'position:fixed;top:45px;left:0;right:0;height:55px;background:#222;z-index:3005;';
            const hud = document.createElement('div');
            hud.id = 'chat-hud';
            hud.style.cssText = 'position:fixed;bottom:0;left:0;right:0;height:30px;background:#222;z-index:3005;';
            document.body.append(extra, hud);
            window.dispatchEvent(new Event('resize'));
        });
        await page.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().top === 100);
        const extraBox = await page.locator(panel).boundingBox();
        assert.equal(Math.round(extraBox.y + extraBox.height), 870, '#chat-hud 固定底栏应被正确避让');
        await page.click('.st-ctoc-item[data-mesid="10"]');
        const stackedJumpTop = await page.evaluate(() => Math.round(document.querySelector('#chat .mes[mesid="10"]').getBoundingClientRect().top));
        assert.ok(stackedJumpTop >= 100, `双层固定顶栏下跳转楼层应避开 100px 遮罩，实际 ${stackedJumpTop}`);

        // 透明平铺消息（仅设 border-bottom 分隔线 + 黑字正文）落在深色侧栏时：保持全透明无方框且字色自动保护为浅色可读
        await page.addStyleTag({ content: `
            .drawer-content { background: rgb(30, 32, 40) !important; color: rgb(240, 240, 240) !important; }
            #chat { background: #ffffff !important; }
            #chat .mes { background: transparent !important; border: none !important; border-bottom: 1px solid #cccccc !important; color: rgb(26, 26, 26) !important; }
        ` });
        await page.click('[title="刷新目录"]');
        const flatTransparent = await page.evaluate(() => {
            const item = document.querySelector('.st-ctoc-item.is-assistant');
            const cs = getComputedStyle(item);
            return {
                bg: cs.backgroundColor,
                bdVar: document.getElementById('st-chapter-toc-panel').style.getPropertyValue('--b-bd'),
                color: cs.color,
            };
        });
        assert.deepEqual(flatTransparent, { bg: 'rgba(0, 0, 0, 0)', bdVar: '', color: 'rgb(240, 240, 240)' });

        // 书签模式在目录关闭态下触发 SETTINGS_UPDATED 时应同步新主题底色
        await page.click('.fa-bookmark');
        await page.click('.fa-xmark');
        await page.addStyleTag({ content: `.drawer-content { background: rgb(245, 240, 230) !important; color: rgb(20, 20, 20) !important; }` });
        await page.evaluate(async () => {
            emit('SETTINGS_UPDATED');
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        });
        assert.equal(await page.locator(bookmark).evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(245, 240, 230)');
        await finish();
    }

    console.log(embedded ? 'JSON' : '原生', '多形态主题固定遮罩、底栏、样式隔离与对比度适配通过');
}

async function runGroup(checks) {
    const browser = process.argv.includes('--webkit')
        ? await webkit.launch({ headless: true })
        : await chromium.launch({ executablePath: process.env.TOC_BROWSER, headless: true });
    console.log(browser.browserType().name(), browser.version());
    try {
        await checks(browser);
    } finally {
        await browser.close();
    }
}

(async () => {
    // 分组释放浏览器进程，避免长对话和多轮视口切换的内存积累。
    await runGroup(async browser => {
        await benchmark(browser);
        for (const embedded of [false, true]) await mobileViewport(browser, embedded);
        await touchPagination(browser);
    });
    await runGroup(async browser => {
        await compactControls(browser);
        await tabletBookmark(browser);
        for (const mobile of [false, true]) await drawerSwitching(browser, mobile);
    });
    await runGroup(async browser => {
        for (const embedded of [false, true]) await positionMemory(browser, embedded);
        await layout(browser, 1440, 900);
        await layout(browser, 1024, 768);
    });
    await runGroup(async browser => {
        await layout(browser, 1000, 700);
        await layout(browser, 320, 568, true);
        await layout(browser, 844, 390, true);
        await layout(browser, 390, 844);
    });
    await runGroup(async browser => {
        await contentAndSearch(browser, false);
        await contentAndSearch(browser, true);
        await sortOrder(browser, false);
        await sortOrder(browser, true);
        await keywordJump(browser, false);
        await keywordJump(browser, true);
        for (const embedded of [false, true]) await themeOverlays(browser, embedded);
        for (const embedded of [false, true]) await entriesAndLifecycle(browser, embedded);
        await navigation(browser);
    });
})().catch(error => { console.error(error); process.exitCode = 1; });
