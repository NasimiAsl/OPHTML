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
const mediaRequests = [];
let server, browser, context, page, origin;

before(async () => {
    server = createServer(async (req, res) => {
        const path = new URL(req.url, 'http://localhost').pathname;
        const file = resolve(root, '.' + decodeURIComponent(path));
        if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) {
            res.writeHead(403).end();
            return;
        }
        try {
            const { size } = await stat(file);
            const type = { '.html': 'text/html', '.htm': 'text/html', '.js': 'text/javascript',
                '.mp4': 'video/mp4', '.woff2': 'font/woff2' }[extname(file)];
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
    await page.goto(origin + '/deploy/Index.html');
    await page.waitForFunction(() => document.querySelector('#studio-item')?.style.transform);
}

async function expectPlaying() {
    await page.waitForFunction(() => {
        const video = document.querySelector('#studio-video');
        return !video.paused && video.currentTime > 0 &&
            document.querySelector('#studio-background').classList.contains('is-visible');
    });
}

async function expectPaused() {
    await page.waitForFunction(() => document.querySelector('#studio-video').paused &&
        !document.querySelector('#studio-background').classList.contains('is-visible'));
}

async function expectMidpoint() {
    await page.waitForFunction(() => {
        const video = document.querySelector('#studio-video');
        return video.paused && !video.seeking && video.readyState >= 2 &&
            Math.abs(video.currentTime - video.duration / 2) < 0.05 &&
            document.querySelector('#studio-background').classList.contains('is-visible');
    });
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

test('black video pixels leave the page unchanged while light details remain visible', async () => {
    await openMenu();
    await page.locator('#studio-item').click();
    await expectPlaying();
    await page.locator('#studio-video').evaluate(video => video.pause());
    await page.waitForFunction(() => !document.querySelector('#studio-video').seeking);
    await page.addStyleTag({ content: '#app-shell, body > .fixed { visibility: hidden; }' +
        '#studio-background { transition: none !important; }' });

    const points = await page.locator('#studio-video').evaluate(video => {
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
            const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob());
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
        await page.evaluate(color => {
            document.body.style.background = color;
            document.querySelector('#studio-background').style.visibility = 'hidden';
        }, color);
        const baseline = await renderedColors();
        await page.locator('#studio-background').evaluate(backdrop => backdrop.style.visibility = 'visible');
        const composite = await renderedColors();
        assert.ok(composite.black.every((channel, index) => Math.abs(channel - baseline.black[index]) <= 1),
            'black contributes no visible tint to the background');
        assert.ok(composite.light.every((channel, index) => channel > baseline.light[index] + 10),
            'light details remain visible above the page');
    }
});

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

test('scrub animation presents continuous decoded frames forward and backward', async () => {
    await openMenu();
    const item = page.locator('#studio-item');
    await item.hover();
    await expectMidpoint();
    const box = await item.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    async function sampleMovement(nextY, direction) {
        const start = await page.locator('#studio-video').evaluate(video => {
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
        const frames = await page.locator('#studio-video').evaluate(video => {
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
    console.log(`Studio decoded frames over 1.1s: forward=${forward}, reverse=${reverse}`);
    await page.mouse.move(0, 0);
    await expectPaused();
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

test('mobile tap opens Studio with the smaller video', async () => {
    await context.close();
    context = await browser.newContext({ viewport: { width: 390, height: 844 },
        isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    page = await context.newPage();
    await openMenu();
    assert.equal(mediaRequests.length, 0);
    await page.locator('#studio-item').tap();
    await expectPlaying();
    assert.equal(await page.locator('#studio-video').evaluate(video => video.videoWidth), 768);
    assert.ok(mediaRequests.every(request => request.path.endsWith('studio-mobile.mp4')));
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

test('fast-start files stream before full download on a throttled connection', async () => {
    for (const name of ['studio.mp4', 'studio-mobile.mp4']) {
        const bytes = await readFile(new URL('../deploy/files/' + name, import.meta.url));
        assert.ok(bytes.indexOf('moov') > 0 && bytes.indexOf('moov') < bytes.indexOf('mdat'));
    }
    await openMenu();
    const session = await context.newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.emulateNetworkConditions', { offline: false, latency: 100,
        downloadThroughput: 190000, uploadThroughput: 100000, connectionType: 'cellular3g' });
    await page.locator('#studio-item').click();
    await expectPlaying();
    const buffer = await page.locator('#studio-video').evaluate(video =>
        ({ end: video.buffered.end(0), duration: video.duration }));
    assert.ok(buffer.end < buffer.duration, 'playback starts before the whole file is buffered');
    assert.ok(mediaRequests.some(request => request.range?.startsWith('bytes=')));
});
