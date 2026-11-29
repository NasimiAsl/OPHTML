export function setupMenuVideo(video, trigger, backdrop, { onPreviewChange = () => {} } = {}) {
    let hovered = false;
    let active = false;
    let suspended = false;
    let pendingPlay = null;
    let needsMidpoint = true;
    let pointerY = null;
    let targetTime = 0;
    let scrubTime = 0;
    let scrubVelocity = 0;
    let scrubFrame = 0;
    let previousScrubTime = 0;
    let lastSeekTime = 0;
    let needsSource = true;
    const sources = video.dataset.sources?.trim().split(/\s+/).filter(Boolean) || [];

    const secondsPerPixel = 0.012;
    const scrubSpeed = 0.6;
    const frameDuration = 1 / 60;
    const settleThreshold = frameDuration / 3;

    video.muted = true;
    video.defaultMuted = true;

    const shouldShow = () => !document.hidden && !suspended && (hovered || active);
    const shouldPlay = () => !document.hidden && !suspended && active;
    const hide = () => backdrop.classList.remove('is-visible');

    function stopScrubbing() {
        cancelAnimationFrame(scrubFrame);
        scrubFrame = 0;
        previousScrubTime = 0;
        scrubVelocity = 0;
    }

    function showFrame() {
        if (shouldShow() && !needsMidpoint && !video.seeking && video.readyState >= 2)
            backdrop.classList.add('is-visible');
    }

    function scheduleScrub() {
        const moving = Math.abs(targetTime - scrubTime) > 0.001 || Math.abs(scrubVelocity) > 0.001;
        const framePending = !video.seeking && Math.abs(scrubTime - video.currentTime) > 0.001;
        if (!scrubFrame && hovered && !active && shouldShow() &&
            !needsMidpoint && (moving || framePending))
            scrubFrame = requestAnimationFrame(scrub);
    }

    function scrub(time) {
        scrubFrame = 0;
        if (!hovered || active || !shouldShow()) {
            previousScrubTime = 0;
            return;
        }

        // Advance the animation clock even while a prior frame is decoding.
        const elapsed = previousScrubTime ? Math.min((time - previousScrubTime) / 1000, 0.05) : 1 / 60;
        previousScrubTime = time;
        const difference = targetTime - scrubTime;
        const desiredVelocity = Math.max(-scrubSpeed, Math.min(scrubSpeed, difference * 8));
        scrubVelocity += (desiredVelocity - scrubVelocity) * (1 - Math.exp(-elapsed * 18));
        const step = scrubVelocity * elapsed;
        if (Math.abs(difference) < settleThreshold ||
            (Math.sign(step) === Math.sign(difference) && Math.abs(step) >= Math.abs(difference))) {
            scrubTime = targetTime;
            scrubVelocity = 0;
        } else {
            scrubTime = Math.max(0, Math.min(video.duration - frameDuration, scrubTime + step));
        }

        // Keep only the latest requested frame, with at most one decode in flight.
        const settled = scrubTime === targetTime;
        if (!video.seeking && time - lastSeekTime >= frameDuration * 1000 - 1 &&
            (Math.abs(scrubTime - video.currentTime) >= frameDuration / 2 ||
            (settled && Math.abs(scrubTime - video.currentTime) > 0.001))) {
            video.currentTime = scrubTime;
            lastSeekTime = time;
        }
        scheduleScrub();
        if (!scrubFrame)
            previousScrubTime = 0;
    }

    function seekMidpoint() {
        if (!needsMidpoint || !Number.isFinite(video.duration) || video.duration <= 0)
            return;
        targetTime = scrubTime = video.duration / 2;
        needsMidpoint = false;
        video.currentTime = scrubTime;
    }

    function syncPlayback() {
        if (!shouldShow()) {
            if (!hovered && !active)
                needsSource = true;
            stopScrubbing();
            hide();
            video.pause();
            return;
        }

        // Load only the chosen recording when the item is first shown.
        if (!video.hasAttribute('src') || (sources.length && needsSource)) {
            const connection = navigator.connection;
            const useSmallVideo = matchMedia('(max-width: 700px)').matches ||
                matchMedia('(pointer: coarse)').matches ||
                connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType);
            const source = sources.length ? sources[Math.floor(Math.random() * sources.length)]
                : (useSmallVideo ? video.dataset.mobileSrc : null) || video.dataset.src;
            needsSource = false;
            needsMidpoint = true;
            if (video.getAttribute('src') !== source) {
                video.preload = 'metadata';
                video.src = source;
                video.load();
            }
        }

        seekMidpoint();
        if (!shouldPlay()) {
            video.pause();
            showFrame();
            return;
        }

        stopScrubbing();
        if (pendingPlay || !video.paused)
            return;

        let interrupted = false;
        pendingPlay = video.play();
        pendingPlay.catch(error => {
            // Leaving during startup aborts play(). A later entry can retry it.
            interrupted = error.name === 'AbortError';
            if (shouldPlay() || !shouldShow())
                hide();
            else
                showFrame();
        }).finally(() => {
            pendingPlay = null;
            if (interrupted && shouldPlay())
                syncPlayback();
        });
    }

    trigger.addEventListener('pointerenter', event => {
        if (event.pointerType === 'touch')
            return;
        hovered = true;
        pointerY = event.clientY;
        needsMidpoint = true;
        stopScrubbing();
        hide();
        onPreviewChange(true);
        syncPlayback();
    });
    trigger.addEventListener('pointermove', event => {
        if (!hovered || active || suspended || event.pointerType === 'touch')
            return;
        const delta = pointerY === null ? 0 : event.clientY - pointerY;
        pointerY = event.clientY;
        if (needsMidpoint)
            return;
        targetTime = Math.max(0, Math.min(video.duration - frameDuration,
            targetTime + delta * secondsPerPixel));
        scheduleScrub();
    });
    trigger.addEventListener('pointerleave', () => {
        hovered = false;
        pointerY = null;
        onPreviewChange(false);
        syncPlayback();
    });
    video.addEventListener('loadedmetadata', () => {
        if (shouldShow())
            syncPlayback();
    });
    video.addEventListener('loadeddata', showFrame);
    video.addEventListener('seeked', () => {
        showFrame();
        scheduleScrub();
    });
    video.addEventListener('playing', () => {
        if (shouldPlay())
            showFrame();
        else
            video.pause();
    });
    video.addEventListener('pause', () => {
        if (shouldShow())
            showFrame();
        else
            hide();
    });
    video.addEventListener('error', hide);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            hovered = false;
            onPreviewChange(false);
        }
        syncPlayback();
    });
    window.addEventListener('pagehide', () => {
        hovered = false;
        onPreviewChange(false);
        stopScrubbing();
        hide();
        video.pause();
    });
    window.addEventListener('pageshow', syncPlayback);

    return {
        setActive(value) {
            active = value;
            hovered = false;
            pointerY = null;
            trigger.setAttribute('aria-expanded', String(active));
            onPreviewChange(false);
            syncPlayback();
        },
        setSuspended(value) {
            if (suspended === value)
                return;
            suspended = value;
            syncPlayback();
        },
    };
}

// Preserve the original helper name for existing app imports.
export { setupMenuVideo as setupStudioVideo };
