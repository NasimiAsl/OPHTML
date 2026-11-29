import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, resolve, sep } from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.OPHTML_PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../', import.meta.url));
const hostedPolicy = "default-src 'self'; script-src 'self' 'unsafe-inline'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
const mediaRequests = [];
let server, browser, context, page, origin;

before(async () => {
    server = createServer(async (req, res) => {
        const path = new URL(req.url, 'http://localhost').pathname;
        if (path.endsWith('.html'))
            res.setHeader('Content-Security-Policy', hostedPolicy);
        const file = resolve(root, '.' + decodeURIComponent(path));
        if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) {
            res.writeHead(403).end();
            return;
        }
        try {
            const { size } = await stat(file);
            const type = { '.html': 'text/html', '.htm': 'text/html', '.js': 'text/javascript',
                '.mp4': 'video/mp4', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }[extname(file)];
            res.setHeader('Content-Type', type || 'application/octet-stream');
            res.setHeader('Accept-Ranges', 'bytes');
            const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
            const start = range ? Number(range[1]) : 0;
            const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
            if (path.endsWith('.mp4'))
                mediaRequests.push({ path, range: req.headers.range });
            if (start > end || start >= size) {
                res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
                return;
            }
            res.setHeader('Content-Length', end - start + 1);
            if (range)
                res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${size}` });
            const stream = createReadStream(file, { start, end });
            res.on('close', () => stream.destroy());
            stream.pipe(res);
        } catch {
            res.writeHead(404).end();
        }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true,
        ...(process.env.OPHTML_BROWSER_PATH ? { executablePath: process.env.OPHTML_BROWSER_PATH } : {}) });
});

beforeEach(async () => {
    mediaRequests.length = 0;
    context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    page = await context.newPage();
    page.setDefaultTimeout(10000);
});
afterEach(async () => context.close());
after(async () => {
    await browser?.close();
    await new Promise(resolve => server?.close(resolve));
});

async function openMenu() {
    const response = await page.goto(origin + '/deploy/index.html');
    await page.waitForFunction(() => document.querySelector('#studio-item')?.style.transform);
    return response;
}

async function expectPlaying(section = 'studio') {
    await page.waitForFunction(section => {
        const video = document.querySelector('#' + section + '-video');
        return !video.paused && video.currentTime > 0 &&
            document.querySelector('#' + section + '-background').classList.contains('is-visible');
    }, section).catch(async error => {
        console.error('Playback state', section, await page.evaluate(() => ({
            title: document.querySelector('#menu-title').textContent,
            videos: [...document.querySelectorAll('video')].map(video => ({ id: video.id, src: video.getAttribute('src'),
                paused: video.paused, time: video.currentTime, ready: video.readyState, error: video.error?.message })),
            selected: [...document.querySelectorAll('op-com[data-menu]')].map(item => [item.dataset.menu, item.getAttribute('aria-expanded')]),
            input: window.mobileInputTrace,
        })));
        throw error;
    });
}

async function expectPaused(section = 'studio') {
    await page.waitForFunction(section => document.querySelector('#' + section + '-video').paused &&
        !document.querySelector('#' + section + '-background').classList.contains('is-visible'), section);
}

async function expectMidpoint(section = 'studio') {
    await page.waitForFunction(section => {
        const video = document.querySelector('#' + section + '-video');
        return video.paused && !video.seeking && video.readyState >= 2 &&
            Math.abs(video.currentTime - video.duration / 2) < 0.05 &&
            document.querySelector('#' + section + '-background').classList.contains('is-visible');
    }, section);
}

async function expectCompactLayout() {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => {
        const menu = document.querySelector('#menu-items');
        const items = [...menu.children].filter(element => element.localName === 'op-com');
        const columns = Math.min(items.length, matchMedia('(orientation: landscape)').matches ? 3 : 2);
        const style = getComputedStyle(menu);
        if (style.display !== 'grid' || style.gridTemplateColumns.split(' ').length !== columns ||
            style.gridTemplateRows.split(' ').length !== Math.ceil(items.length / columns))
            return false;
        const visible = ['#app-heading', '#menu-title', '#menu-back', '#brand-mark']
            .map(selector => document.querySelector(selector)).filter(element => element.getClientRects().length);
        const elements = [...visible, ...items];
        const inside = element => {
            const rect = element.getBoundingClientRect();
            return rect.x >= -1 && rect.y >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1;
        };
        if (!elements.every(inside) || !items.every(item => item.style.transform))
            return false;
        const rects = items.map(item => item.getBoundingClientRect());
        for (let a = 0; a < rects.length; a++) {
            for (let b = a + 1; b < rects.length; b++) {
                const width = Math.min(rects[a].right, rects[b].right) - Math.max(rects[a].left, rects[b].left);
                const height = Math.min(rects[a].bottom, rects[b].bottom) - Math.max(rects[a].top, rects[b].top);
                if (width > 1 && height > 1)
                    return false;
            }
        }
        for (const name of ['studio', 'store']) {
            const label = document.querySelector('#' + name + '-item .menu-item-label');
            if (label && label.isConnected && label.getBoundingClientRect().height > parseFloat(getComputedStyle(label).lineHeight) * 1.5)
                return false;
        }
        const root = document.scrollingElement;
        return root.scrollWidth <= innerWidth && root.scrollHeight <= innerHeight;
    }).catch(async error => {
        console.error('Compact layout state', await page.evaluate(() => ({
            viewport: [innerWidth, innerHeight], scroll: [document.scrollingElement.scrollWidth, document.scrollingElement.scrollHeight],
            columns: getComputedStyle(document.querySelector('#menu-items')).gridTemplateColumns,
            rows: getComputedStyle(document.querySelector('#menu-items')).gridTemplateRows,
            size: document.querySelector('#menu-items').style.getPropertyValue('--menu-item-size'),
            elements: [...document.querySelectorAll('#app-heading, #menu-title, #menu-back, #brand-mark, #menu-items > op-com')]
                .filter(element => element.getClientRects().length).map(element => ({ id: element.id, text: element.textContent.trim(),
                    ...element.getBoundingClientRect().toJSON(), labelHeight: element.querySelector('.menu-item-label')?.getBoundingClientRect().height,
                    lineHeight: element.querySelector('.menu-item-label') ? getComputedStyle(element.querySelector('.menu-item-label')).lineHeight : null })),
        })));
        await page.screenshot({ path: '/tmp/ophtml-compact-layout-failure.png' });
        throw error;
    });
}

async function openMobile(viewport) {
    await context.close();
    context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    page = await context.newPage();
    page.setDefaultTimeout(10000);
    await openMenu();
    await expectCompactLayout();
}

test('Studio hover lazily loads a paused midpoint with the requested appearance', async () => {
    await openMenu();
    assert.equal(await page.locator('#studio-video').getAttribute('src'), null);
    assert.equal(mediaRequests.length, 0);
    await page.locator('#studio-item').hover();
    await expectMidpoint();
    assert.equal(await page.locator('#studio-video').evaluate(video => video.videoWidth), 1280);
    assert.deepEqual(await page.locator('#studio-video').evaluate(video =>
        [video.muted, video.loop, video.playsInline]), [true, true, true]);
    assert.deepEqual(await page.locator('#studio-video').evaluate(video => {
        const style = getComputedStyle(video);
        return { opacity: style.opacity, filter: style.filter };
    }), { opacity: '0.15', filter: 'grayscale(1) contrast(1.2)' });
    const midpoint = await page.locator('#studio-video').evaluate(video => video.currentTime);
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#studio-video').evaluate(video => video.currentTime), midpoint);
    await page.mouse.move(0, 0);
    await expectPaused();
    await page.locator('#studio-item').hover();
    await expectMidpoint();
    await page.screenshot({ path: '/tmp/ophtml-studio-desktop.png' });
});

test('the standalone menu renders and navigates under the hosted CSP without violations', async () => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
        window.policyViolations = [];
        document.addEventListener('securitypolicyviolation', event =>
            window.policyViolations.push([event.effectiveDirective, event.blockedURI]));
    });
    const response = await openMenu();
    assert.equal(response.headers()['content-security-policy'], hostedPolicy);
    assert.equal(await page.locator('#menu-items > op-com').count(), 6);
    for (const [selector, progress] of [['#menu-items > op-com:first-child', '15%'], ['#server-item', '35%'], ['#menu-items > op-com:last-child', '95%']]) {
        assert.ok((await page.locator(selector + ' .menu-item-disc').evaluate(element =>
            getComputedStyle(element).backgroundImage)).includes(progress), 'progress arc remains visible at ' + progress);
    }
    const favicon = await page.locator('link[rel="icon"]').getAttribute('href');
    const icon = await page.request.get(new URL(favicon, page.url()).href);
    assert.equal(icon.status(), 200);
    assert.equal(icon.headers()['content-type'], 'image/svg+xml');
    for (const section of ['studio', 'server', 'store']) {
        await page.locator('#' + section + '-item').click();
        await expectPlaying(section);
        await page.locator('#menu-back').click();
        await expectPaused(section);
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.policyViolations), []);
});

test('menu waves fade in and out and ease toward mouse movement', async () => {
    await openMenu();
    const item = page.locator('#menu-items > op-com').nth(2);
    const waves = item.locator('.menu-item-waves');
    const box = await item.boundingBox();
    assert.equal(await waves.evaluate(element => getComputedStyle(element).opacity), '0');
    await item.hover({ position: { x: box.width / 2, y: 18 } });
    await page.waitForFunction(() => {
        const opacity = Number(getComputedStyle(document.querySelector('#menu-items > op-com:nth-child(3) .menu-item-waves')).opacity);
        return opacity > 0 && opacity < 0.95;
    });
    await page.waitForFunction(() =>
        getComputedStyle(document.querySelector('#menu-items > op-com:nth-child(3) .menu-item-waves')).opacity === '1');
    const before = await item.evaluate(element => ({
        x: element.style.getPropertyValue('--wave-x'),
        y: element.style.getPropertyValue('--wave-y'),
        profile: element.style.getPropertyValue('--wave-duration-a'),
        translate: getComputedStyle(element.querySelector('.menu-item-waves'), '::before').translate,
    }));
    assert.ok(before.profile, 'hover creates a varied wave profile');
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.65);
    await page.waitForFunction(before => {
        const style = document.querySelector('#menu-items > op-com:nth-child(3)').style;
        return style.getPropertyValue('--wave-x') !== before.x || style.getPropertyValue('--wave-y') !== before.y;
    }, before);
    await page.waitForFunction(translate => getComputedStyle(
        document.querySelector('#menu-items > op-com:nth-child(3) .menu-item-waves'), '::before').translate !== translate,
    before.translate);
    const moved = await item.evaluate(element => ({
        x: parseFloat(element.style.getPropertyValue('--wave-x')),
        y: parseFloat(element.style.getPropertyValue('--wave-y')),
        profile: element.style.getPropertyValue('--wave-duration-a'),
        color: getComputedStyle(element.querySelector('.menu-item-label')).color,
    }));
    assert.equal(moved.profile, before.profile, 'moving across inner elements keeps the current animation profile');
    assert.ok(Math.abs(moved.x) <= 18 && Math.abs(moved.y) <= 16);
    assert.equal(moved.color, 'rgb(255, 255, 255)');
    await page.mouse.move(0, 0);
    await page.waitForFunction(() => {
        const opacity = Number(getComputedStyle(document.querySelector('#menu-items > op-com:nth-child(3) .menu-item-waves')).opacity);
        return opacity > 0 && opacity < 1;
    });
    await page.waitForFunction(() =>
        getComputedStyle(document.querySelector('#menu-items > op-com:nth-child(3) .menu-item-waves')).opacity === '0');
    assert.equal(await item.evaluate(element => element.style.getPropertyValue('--wave-x')), '0px');
    assert.equal(await waves.evaluate(element => getComputedStyle(element, '::before').animationPlayState), 'paused, paused');
});

test('wave controls work after submenu navigation and respect motion preferences', async () => {
    await openMenu();
    await page.keyboard.press('Tab');
    assert.ok(await page.locator('#studio-item').evaluate(element =>
        element.matches(':focus-visible') && element.style.getPropertyValue('--wave-duration-a')));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#menu-items').children.length === 2 &&
        [...document.querySelectorAll('#menu-items > op-com')].every(item => item.style.transform));
    const item = page.locator('#menu-items > op-com').first();
    await item.hover();
    await page.waitForFunction(() =>
        document.querySelector('#menu-items > op-com').style.getPropertyValue('--wave-x'));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() =>
        document.querySelector('#menu-items > op-com').style.getPropertyValue('--wave-x') === '0px');
    const box = await item.boundingBox();
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2);
    assert.equal(await item.locator('.menu-item-waves').evaluate(element =>
        getComputedStyle(element, '::before').animationName), 'none');
    assert.equal(await item.evaluate(element => element.style.getPropertyValue('--wave-x')), '0px');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
    await page.waitForFunction(() =>
        document.querySelector('#menu-items > op-com').style.getPropertyValue('--wave-x') !== '0px');
    await page.locator('#menu-back').click();
    await expectPaused();
});

for (const section of ['server', 'store']) {
test(section + ' black video pixels leave the page unchanged while light details remain visible', async () => {
    await openMenu();
    await page.locator('#' + section + '-item').click();
    await expectPlaying(section);
    await page.locator('#' + section + '-video').evaluate(video => video.pause());
    await page.waitForFunction(section => !document.querySelector('#' + section + '-video').seeking, section);
    await page.addStyleTag({ content: '#app-shell, body > .fixed { visibility: hidden; }' +
        '.menu-video-background { transition: none !important; }' });

    const points = await page.locator('#' + section + '-video').evaluate(video => {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext('2d');
        context.drawImage(video, 0, 0);
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        const rect = video.getBoundingClientRect();
        const points = {};
        for (let y = Math.max(4, Math.ceil(-rect.y) + 4); y < Math.min(canvas.height, innerHeight - rect.y) - 4; y += 4) {
            for (let x = Math.max(4, Math.ceil(-rect.x) + 4); x < Math.min(canvas.width, innerWidth - rect.x) - 4; x += 4) {
                const index = (y * canvas.width + x) * 4;
                const [r, g, b] = data.subarray(index, index + 3);
                const position = { x: Math.round(rect.x + x), y: Math.round(rect.y + y) };
                if (!points.black && Math.max(r, g, b) < 10)
                    points.black = position;
                if (!points.light && r * 0.2126 + g * 0.7152 + b * 0.0722 > 170)
                    points.light = position;
                if (points.black && points.light)
                    return points;
            }
        }
        return points;
    });
    assert.ok(points.black && points.light, 'the decoded frame contains black and light details');

    async function renderedColors() {
        const png = (await page.screenshot()).toString('base64');
        return page.evaluate(async ({ png, points }) => {
            const bytes = Uint8Array.from(atob(png), character => character.charCodeAt(0));
            const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
            const context = canvas.getContext('2d');
            context.drawImage(bitmap, 0, 0);
            bitmap.close();
            return Object.fromEntries(Object.entries(points).map(([name, { x, y }]) =>
                [name, Array.from(context.getImageData(x, y, 1, 1).data).slice(0, 3)]));
        }, { png, points });
    }

    for (const color of ['rgb(32, 55, 81)', 'rgb(110, 45, 20)']) {
        await page.evaluate(({ color, section }) => {
            document.body.style.background = color;
            document.querySelector('#' + section + '-background').style.visibility = 'hidden';
        }, { color, section });
        const baseline = await renderedColors();
        await page.locator('#' + section + '-background').evaluate(backdrop => backdrop.style.visibility = 'visible');
        const composite = await renderedColors();
        assert.ok(composite.black.every((channel, index) => Math.abs(channel - baseline.black[index]) <= 1),
            'black contributes no visible tint to the background');
        assert.ok(composite.light.every((channel, index) => channel > baseline.light[index] + 10),
            'light details remain visible above the page');
    }
});
}

test('vertical pointer movement scrubs slowly in both directions and leaving cancels it', async () => {
    await openMenu();
    const item = page.locator('#studio-item');
    await item.hover();
    await expectMidpoint();
    const box = await item.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const start = await page.locator('#studio-video').evaluate(video =>
        ({ time: video.currentTime, clock: performance.now() }));
    await page.mouse.move(x, y + 50);
    await page.waitForTimeout(300);
    const early = await page.locator('#studio-video').evaluate(video =>
        ({ time: video.currentTime, clock: performance.now(), paused: video.paused }));
    assert.equal(early.paused, true);
    assert.ok(early.time - start.time < (early.clock - start.clock) / 1000,
        'scrubbing stays slower than ordinary playback');
    await page.waitForFunction(time => {
        const video = document.querySelector('#studio-video');
        return !video.seeking && video.currentTime > time + 0.4;
    }, start.time);
    const forward = await page.locator('#studio-video').evaluate(video => video.currentTime);
    await page.mouse.move(x, y);
    await page.waitForFunction(time => {
        const video = document.querySelector('#studio-video');
        return !video.seeking && video.currentTime < time - 0.2;
    }, forward);
    await page.mouse.move(0, 0);
    await expectPaused();
    const stopped = await page.locator('#studio-video').evaluate(video => video.currentTime);
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#studio-video').evaluate(video => video.currentTime), stopped);
    await item.hover();
    await expectMidpoint();
});

test('OP Server scrub animation presents continuous decoded frames forward and backward', async () => {
    await openMenu();
    const item = page.locator('#server-item');
    await item.hover();
    await expectMidpoint('server');
    const box = await item.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    async function sampleMovement(nextY, direction) {
        const start = await page.locator('#server-video').evaluate(video => {
            window.scrubPresentationTimes = [];
            const record = (now, frame) => {
                window.scrubPresentationTimes.push(frame.mediaTime);
                window.scrubPresentationCallback = video.requestVideoFrameCallback(record);
            };
            window.scrubPresentationCallback = video.requestVideoFrameCallback(record);
            return video.currentTime;
        });
        await page.mouse.move(x, nextY);
        await page.waitForTimeout(1100);
        const frames = await page.locator('#server-video').evaluate(video => {
            video.cancelVideoFrameCallback(window.scrubPresentationCallback);
            return window.scrubPresentationTimes;
        });
        const movingFrames = new Set(frames.filter(time => (time - start) * direction > 0.02));
        assert.ok(movingFrames.size >= 22,
            `expected continuous ${direction > 0 ? 'forward' : 'reverse'} frames, got ${movingFrames.size}`);
        return movingFrames.size;
    }

    const forward = await sampleMovement(y + 80, 1);
    const reverse = await sampleMovement(y - 80, -1);
    console.log(`OP Server decoded frames over 1.1s: forward=${forward}, reverse=${reverse}`);
    await page.mouse.move(0, 0);
    await expectPaused('server');
});

test('opening Studio keeps playback active until Back', async () => {
    await openMenu();
    await page.locator('#studio-item').click();
    await page.mouse.move(0, 0);
    await expectPlaying();
    await page.getByText('8 BALL', { exact: true }).waitFor();
    await page.getByText('SNOOKER', { exact: true }).waitFor();
    await page.locator('#menu-back').click();
    await expectPaused();
    assert.equal(await page.locator('#studio-item').getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('#menu-items > op-com').count(), 6);
});

test('Studio randomly chooses either original recording and keeps the choice through playback', async () => {
    await page.addInitScript(() => { Math.random = () => 0.01; });
    await openMenu();
    assert.equal(mediaRequests.length, 0);
    for (const [random, name] of [[0.01, 'studio1.mp4'], [0.99, 'studio2.mp4']]) {
        await page.evaluate(value => { Math.random = () => value; }, random);
        await page.locator('#studio-item').hover();
        await expectMidpoint();
        assert.equal(await page.locator('#studio-video').getAttribute('src'), './files/' + name);
        // A changed random value must not replace a preview when it starts playing.
        await page.evaluate(value => { Math.random = () => value; }, 1 - random);
        await page.locator('#studio-item').click();
        await expectPlaying();
        assert.equal(await page.locator('#studio-video').getAttribute('src'), './files/' + name);
        assert.deepEqual(await page.locator('#studio-video').evaluate(video =>
            [video.videoWidth, video.videoHeight, video.muted]), [1280, 720, true]);
        await page.locator('#menu-back').click();
        await expectPaused();
    }
    assert.ok(mediaRequests.some(request => request.path.endsWith('/studio1.mp4')));
    assert.ok(mediaRequests.some(request => request.path.endsWith('/studio2.mp4')));
    assert.ok(mediaRequests.every(request => /\/studio[12]\.mp4$/.test(request.path)));
});

test('OP Server uses the previous Studio recording and hands previews between all sections', async () => {
    await openMenu();
    assert.equal(await page.locator('#server-video').getAttribute('src'), null);
    await page.locator('#server-item').hover();
    await expectMidpoint('server');
    assert.equal(await page.locator('#server-video').getAttribute('src'), './files/OSserver.mp4');
    await page.locator('#server-item').focus();
    await page.keyboard.press('Enter');
    await page.mouse.move(0, 0);
    await expectPlaying('server');
    assert.equal(await page.locator('#menu-title').textContent(), 'OP - SERVER');
    assert.equal(await page.locator('#menu-items > op-com').count(), 6);
    for (const section of ['studio', 'store']) {
        await page.locator('#' + section + '-item').hover();
        await expectMidpoint(section);
        await expectPaused('server');
        assert.equal(await page.locator('video').evaluateAll(videos => videos.filter(video => !video.paused).length), 0);
        await page.mouse.move(0, 0);
        await expectPlaying('server');
        await expectPaused(section);
    }
    await page.locator('#menu-back').click();
    await expectPaused('server');
    assert.equal(await page.locator('#server-item').getAttribute('aria-expanded'), 'false');
});

test('keyboard activation opens Studio and hidden-page state pauses and resumes playback', async () => {
    await openMenu();
    await page.locator('#studio-item').focus();
    await page.keyboard.press('Enter');
    await expectPlaying();
    // Simulate the visibility state because headless tabs remain visible.
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await expectPaused();
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await expectPlaying();
});

test('mobile tap opens Studio with an original recording', async () => {
    await context.close();
    context = await browser.newContext({ viewport: { width: 390, height: 844 },
        isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    page = await context.newPage();
    await page.addInitScript(() => { Math.random = () => 0.99; });
    await openMenu();
    assert.equal(mediaRequests.length, 0);
    await page.locator('#studio-item').tap();
    await expectPlaying();
    assert.equal(await page.locator('#studio-video').evaluate(video => video.videoWidth), 1280);
    assert.ok(mediaRequests.every(request => request.path.endsWith('/studio2.mp4')));
    await page.screenshot({ path: '/tmp/ophtml-studio-mobile.png' });
    await page.locator('#menu-back').tap();
    await expectPaused();
});

test('quick hover leave and reentry during loading recovers without uncaught errors', async () => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route('**/*.mp4', async route => { await gate; await route.continue(); });
    await openMenu();
    await page.locator('#studio-item').hover();
    await page.mouse.move(0, 0);
    await expectPaused();
    await page.locator('#studio-item').hover();
    release();
    await expectMidpoint();
    assert.deepEqual(errors, []);
});

test('OP Server fast-start files stream before full download on a throttled connection', async () => {
    for (const name of ['OSserver.mp4', 'OSserver-mobile.mp4']) {
        const bytes = await readFile(new URL('../deploy/files/' + name, import.meta.url));
        assert.ok(bytes.indexOf('moov') > 0 && bytes.indexOf('moov') < bytes.indexOf('mdat'));
    }
    await openMenu();
    const session = await context.newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.emulateNetworkConditions', { offline: false, latency: 100,
        downloadThroughput: 190000, uploadThroughput: 100000, connectionType: 'cellular3g' });
    await page.locator('#server-item').click();
    await expectPlaying('server');
    const buffer = await page.locator('#server-video').evaluate(video =>
        ({ end: video.buffered.end(0), duration: video.duration }));
    assert.ok(buffer.end < buffer.duration, 'playback starts before the whole file is buffered');
    assert.ok(mediaRequests.some(request => request.range?.startsWith('bytes=')));
});

test('Store lazily previews its midpoint at native size and scrubs in both directions', async () => {
    await openMenu();
    assert.equal(await page.locator('#store-video').getAttribute('src'), null);
    assert.equal(mediaRequests.length, 0);
    const item = page.locator('#store-item');
    await item.hover();
    await expectMidpoint('store');
    const preview = await page.locator('#store-video').evaluate(video => {
        const rect = video.getBoundingClientRect(), style = getComputedStyle(video);
        return { width: rect.width, height: rect.height, nativeWidth: video.videoWidth,
            nativeHeight: video.videoHeight, centered: rect.x + rect.width / 2 === innerWidth / 2 &&
                rect.y + rect.height / 2 === innerHeight / 2,
            opacity: style.opacity, filter: style.filter, time: video.currentTime,
            muted: video.muted, loop: video.loop, inline: video.playsInline };
    });
    assert.equal(preview.nativeWidth, 1280);
    assert.equal(preview.width, preview.nativeWidth);
    assert.equal(preview.height, preview.nativeHeight);
    assert.equal(preview.centered, true);
    assert.equal(preview.opacity, '0.15');
    assert.equal(preview.filter, 'grayscale(1) contrast(1.2)');
    assert.ok(preview.muted && preview.loop && preview.inline);
    assert.ok(mediaRequests.every(request => request.path.endsWith('/store.mp4')));
    assert.equal(await page.locator('#studio-video').getAttribute('src'), null);
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#store-video').evaluate(video => video.currentTime), preview.time);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#store-background')).opacity === '1');
    await page.screenshot({ path: '/tmp/ophtml-store-desktop.png' });
    const box = await item.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y + 50);
    await page.waitForFunction(time => {
        const video = document.querySelector('#store-video');
        return video.paused && !video.seeking && video.currentTime > time + 0.4;
    }, preview.time);
    const forward = await page.locator('#store-video').evaluate(video => video.currentTime);
    await page.mouse.move(x, y);
    await page.waitForFunction(time => {
        const video = document.querySelector('#store-video');
        return video.paused && !video.seeking && video.currentTime < time - 0.2;
    }, forward);
    await page.mouse.move(0, 0);
    await expectPaused('store');
    await item.hover();
    await expectMidpoint('store');
});

test('selecting Store plays its video and hands previews cleanly to Studio', async () => {
    await openMenu();
    await page.locator('#store-item').focus();
    await page.keyboard.press('Enter');
    await expectPlaying('store');
    assert.equal(await page.locator('#menu-title').textContent(), 'STORE');
    assert.equal(await page.locator('#menu-items > op-com').count(), 6);
    assert.equal(await page.locator('#store-item').getAttribute('aria-expanded'), 'true');
    await page.locator('#studio-item').hover();
    await expectMidpoint();
    await expectPaused('store');
    await page.mouse.move(0, 0);
    await expectPlaying('store');
    await expectPaused();
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await expectPaused('store');
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await expectPlaying('store');
    await page.locator('#studio-item').click();
    await expectPlaying();
    await expectPaused('store');
    await page.getByText('8 BALL', { exact: true }).waitFor();
    await page.locator('#menu-back').click();
    await expectPaused();
    await expectPaused('store');
    assert.equal(await page.locator('#menu-items > op-com').count(), 6);
    assert.equal(await page.locator('#store-item').getAttribute('aria-expanded'), 'false');
});

test('mobile Store uses its smaller stream and stops on Back', async () => {
    await context.close();
    context = await browser.newContext({ viewport: { width: 390, height: 844 },
        isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    page = await context.newPage();
    await openMenu();
    assert.equal(mediaRequests.length, 0);
    await page.locator('#store-item').tap();
    await expectPlaying('store');
    assert.equal(await page.locator('#store-video').evaluate(video => video.videoWidth), 768);
    assert.ok(mediaRequests.every(request => request.path.endsWith('store-mobile.mp4')));
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#store-background')).opacity === '1');
    await page.screenshot({ path: '/tmp/ophtml-store-mobile.png' });
    await page.locator('#menu-back').tap();
    await expectPaused('store');
});

test('switching away while Store loads cannot reveal a stale preview', async () => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route('**/store.mp4', async route => { await gate; await route.continue(); });
    await openMenu();
    try {
        const loading = page.waitForRequest(request => request.url().endsWith('/store.mp4'));
        await page.locator('#store-item').hover();
        await loading;
        await page.locator('#studio-item').hover();
        release();
        await expectMidpoint();
        await page.waitForFunction(() => document.querySelector('#store-video').readyState >= 1);
        await expectPaused('store');
        assert.deepEqual(errors, []);
    } finally { release(); }
});

test('Store fast-start streams play before full download on a throttled connection', async () => {
    for (const name of ['store.mp4', 'store-mobile.mp4']) {
        const bytes = await readFile(new URL('../deploy/files/' + name, import.meta.url));
        assert.ok(bytes.indexOf('moov') > 0 && bytes.indexOf('moov') < bytes.indexOf('mdat'));
    }
    await openMenu();
    const session = await context.newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.emulateNetworkConditions', { offline: false, latency: 100,
        downloadThroughput: 190000, uploadThroughput: 100000, connectionType: 'cellular3g' });
    await page.locator('#store-item').click();
    await expectPlaying('store');
    const buffer = await page.locator('#store-video').evaluate(video => ({ duration: video.duration,
        seconds: Array.from({ length: video.buffered.length }, (_, index) =>
            video.buffered.end(index) - video.buffered.start(index)).reduce((sum, value) => sum + value, 0) }));
    assert.ok(buffer.seconds < buffer.duration - 0.1, 'Store plays before the complete file is buffered');
    assert.ok(mediaRequests.some(request => request.path.endsWith('/store.mp4') && request.range?.startsWith('bytes=')));
});

for (const viewport of [
    { width: 320, height: 568 }, { width: 360, height: 640 },
    { width: 390, height: 844 }, { width: 430, height: 932 },
    { width: 844, height: 390 }, { width: 568, height: 320 },
]) {
    test(`mobile ${viewport.width}x${viewport.height} fits all video sections and prevents body scrolling`, async () => {
        await openMobile(viewport);
        await page.evaluate(() => {
            window.mobileInputTrace = [];
            for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'click', 'lostpointercapture']) {
                document.addEventListener(type, event => {
                    const item = event.target instanceof Element ? event.target.closest('op-com') : null;
                    window.mobileInputTrace.push({ type, x: event.clientX, y: event.clientY, target: event.target.id || event.target.localName,
                        menu: item?.dataset.menu, dragging: item?.classList.contains('is-dragging'), prevented: event.defaultPrevented });
                    if (window.mobileInputTrace.length > 18)
                        window.mobileInputTrace.shift();
                });
            }
        });
        const session = await context.newCDPSession(page);
        const heading = await page.locator('#app-heading').boundingBox();
        await session.send('Input.synthesizeScrollGesture', {
            x: viewport.width / 2, y: heading.y + 8, yDistance: 160, gestureSourceType: 'touch', preventFling: true,
        });
        await page.mouse.wheel(200, 400);
        await page.evaluate(() => scrollTo(100, 400));
        assert.deepEqual(await page.evaluate(() => [scrollX, scrollY]), [0, 0]);
        await expectCompactLayout();
        for (const section of ['store', 'server', 'studio']) {
            await page.locator('#' + section + '-item').tap();
            await expectPlaying(section);
            await expectCompactLayout();
            const back = await page.locator('#menu-back').boundingBox();
            assert.ok(back.width >= 44 && back.height >= 44);
            await page.locator('#menu-back').tap();
            await expectPaused(section);
            await expectCompactLayout();
        }
        assert.ok(mediaRequests.every(request => /(?:-mobile|studio[12])\.mp4$/.test(request.path)));
        await page.screenshot({ path: `/tmp/ophtml-responsive-${viewport.width}x${viewport.height}.png` });
    });
}

test('rotation and viewport changes reflow the menu while Store keeps playing', async () => {
    await openMobile({ width: 390, height: 844 });
    await page.locator('#store-item').tap();
    await expectPlaying('store');
    await expectCompactLayout();
    for (const viewport of [{ width: 844, height: 390 }, { width: 320, height: 568 }, { width: 430, height: 932 }]) {
        await page.setViewportSize(viewport);
        await expectCompactLayout();
        await expectPlaying('store');
        assert.deepEqual(await page.evaluate(() => [scrollX, scrollY]), [0, 0]);
    }
    await page.locator('#menu-back').tap();
    await expectPaused('store');
    await expectCompactLayout();
});

test('mobile layout reserves room for system insets', async () => {
    await openMobile({ width: 320, height: 568 });
    // Emulate the used safe-area padding without depending on host device hardware.
    await page.addStyleTag({ content: '#app-shell { padding-top:44px; padding-bottom:34px; } #brand-mark { top:44px; }' });
    await expectCompactLayout();
    await page.locator('#store-item').tap();
    await expectPlaying('store');
    await expectCompactLayout();
    const heading = await page.locator('#app-heading').boundingBox();
    const back = await page.locator('#menu-back').boundingBox();
    assert.ok(heading.y >= 44);
    assert.ok(back.y + back.height <= 568 - 34 + 1);
    await page.locator('#menu-back').tap();
    await expectCompactLayout();
});

test('touch dragging stays within the mobile arena without scrolling the page', async () => {
    await openMobile({ width: 320, height: 568 });
    const item = page.locator('#store-item');
    const box = await item.boundingBox();
    const session = await context.newCDPSession(page);
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...start, x: start.x - 70, y: start.y - 60 }] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(() => {
        const menu = document.querySelector('#menu-items').getBoundingClientRect();
        return [...document.querySelectorAll('#menu-items > op-com')].every(item => {
            const rect = item.getBoundingClientRect();
            return rect.left >= menu.left - 1 && rect.top >= menu.top - 1 &&
                rect.right <= menu.right + 1 && rect.bottom <= menu.bottom + 1;
        });
    });
    assert.deepEqual(await page.evaluate(() => [scrollX, scrollY]), [0, 0]);
    assert.equal(await page.locator('#menu-items > op-com').count(), 6);
    assert.equal(await page.locator('#menu-back').isHidden(), true);
});

test('a fresh tap after dragging opens the item without waiting for the drag click guard', async () => {
    await openMobile({ width: 320, height: 568 });
    const item = page.locator('#store-item'), box = await item.boundingBox();
    const arena = await page.locator('#menu-items').boundingBox();
    const session = await context.newCDPSession(page);
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, x: arena.x + 5, y: arena.y + 5 }] });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, x: arena.x + 3, y: arena.y + 3 }] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.equal(await page.locator('#menu-back').isHidden(), true);
    const target = await item.boundingBox();
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: target.x + target.width / 2, y: target.y + target.height / 2, id: 1 }] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expectPlaying('store');
    assert.equal(await page.locator('#menu-title').textContent(), 'STORE');
    assert.deepEqual(await page.evaluate(() => [scrollX, scrollY]), [0, 0]);
});
