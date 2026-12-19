// 本地浏览器回归。使用独立浏览器上下文，所有请求都由测试夹具处理。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const icon = '#st-chapter-toc-icon';
const panel = '#st-chapter-toc-panel';
const search = '.st-ctoc-search';
const items = '.st-ctoc-item';
const prefsKey = 'st_chapter_toc_prefs_v1';

async function openFixture(browser, width, height, embedded = false) {
    const page = await browser.newPage({
        viewport: { width, height }, isMobile: width <= 1000, hasTouch: width <= 1000,
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
        if (route.request().url() === 'http://toc.test/') {
            return route.fulfill({ path: path.join(__dirname, 'host.html'), contentType: 'text/html; charset=utf-8' });
        }
        errors.push(route.request().url());
        return route.abort();
    });
    await page.goto('http://toc.test/');
    await page.evaluate(() => setChat(20));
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
    await page.waitForSelector(icon);
    const finish = async () => {
        await page.close();
        assert.deepEqual(errors, []);
    };
    return { page, finish };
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
        observer.disconnect();
        return { removed, openMs: opened - start, refreshMs: refreshed - opened, height, newHeight };
    });
    assert.equal(metrics.removed, 1, '更新单楼不应移除其他任何楼层');
    assert.equal(await page.locator(items).count(), 2100);
    assert.equal(await page.locator('.st-ctoc-pager').isVisible(), false);
    console.log('2100 楼', metrics);
    await page.evaluate(() => setChat(2202, 2175));
    await page.waitForSelector('.st-ctoc-pager.is-visible');
    const select = page.locator('.st-ctoc-page-select');
    assert.equal(await select.inputValue(), '3');
    await select.selectOption('1');
    assert.equal(await page.locator(items).first().getAttribute('data-mesid'), '700');
    await page.fill(search, '2200');
    await page.waitForSelector('.is-floor-match');
    assert.equal(await page.locator(items).first().getAttribute('data-mesid'), '2200');
    await page.fill(search, '');
    assert.equal(await select.inputValue(), '1');
    await page.click('.fa-crosshairs');
    assert.equal(await select.inputValue(), '3');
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
    assert.equal(docked.width, width <= 1000 ? width : Math.max(240, width * 0.225));
    assert.equal(docked.y, width <= 1000 ? 45 : 0);
    assert.ok(button.height >= (width <= 1000 ? 36 : 24));
    await checkControls(page);
    await page.click('.fa-table-columns');
    assert.equal((await getBounds()).x, 0);
    assert.equal(await page.locator('body.st-ctoc-replace-left').count(), 1);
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
        context.chat[7].mes = '<thinking>排除词</thinking><thought>排除词</thought>保留词';
        context.chat[8].mes = '<think>\n~~~\n</think>\n~~~\n# 排除词\n</think>\n## 围栏外标题';
        context.chat[9].mes = '<think>\n```html\n<think>\n```\n</think>\n## 正常标题';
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
    await page.fill(search, '排除词');
    await page.waitForSelector('.st-ctoc-empty');
    await page.fill(search, '远方');
    await page.waitForSelector('.is-multi-snippet');
    assert.equal(await page.locator('.st-ctoc-snippet-line mark').count(), 3);
    await page.fill(search, '12');
    await page.waitForSelector('.is-floor-match');
    assert.equal(await first.getAttribute('data-mesid'), '12');
    assert.equal(await page.locator(items).count(), 2);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.locator(search).evaluate(el => {
        el.dispatchEvent(new CompositionEvent('compositionstart'));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
    });
    assert.equal(await page.locator('.st-ctoc-flash').count(), 0);
    await page.locator(search).dispatchEvent('compositionend');
    await page.press(search, 'Enter');
    await page.waitForSelector('.mes[mesid="12"].st-ctoc-flash');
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

async function entriesAndLifecycle(browser) {
    const { page, finish } = await openFixture(browser, 1440, 900);
    await page.click(icon);
    await page.click('.fa-bookmark');
    const bookmark = '#st-chapter-toc-bookmark';
    await page.click(bookmark);
    assert.equal(await page.locator(panel).isVisible(), false);
    await page.click(bookmark);
    await page.click('.fa-keyboard');
    await page.waitForSelector('#form_sheld #st-chapter-toc-qr-btn');
    await page.evaluate(() => {
        const bar = document.createElement('div');
        bar.id = 'qr--bar';
        bar.appendChild(document.createElement('button')).textContent = '已有快捷按钮';
        document.querySelector('#form_sheld').prepend(bar);
    });
    await page.waitForSelector('#qr--bar #st-chapter-toc-qr-btn');
    await page.evaluate(() => { document.querySelector('#qr--bar').hidden = true; });
    await page.waitForSelector('#st-chapter-toc-qr-bar #st-chapter-toc-qr-btn');
    await page.click('.fa-window-maximize');
    await page.click('#rightNavDrawerIcon');
    assert.equal(await page.locator(panel).isVisible(), false);
    assert.equal(await page.locator('#right-nav-panel.openDrawer').count(), 1);
    await page.addScriptTag({ path: path.join(root, 'index.js') });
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
    console.log('入口迁移、编辑删除、重新挂载及清理通过');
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

(async () => {
    const browser = await chromium.launch({ executablePath: process.env.TOC_BROWSER, headless: true });
    try {
        await benchmark(browser);
        for (const [w, h, embedded] of [[1440, 900], [1024, 768], [1000, 700], [320, 568, true], [844, 390, true], [390, 844]]) {
            await layout(browser, w, h, embedded);
        }
        await contentAndSearch(browser, false);
        await contentAndSearch(browser, true);
        await entriesAndLifecycle(browser);
        await navigation(browser);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
