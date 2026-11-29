export function setupStudioVideo(video, trigger, backdrop) {
    let hovered = false;
    let active = false;
    let pendingPlay = null;
    let needsMidpoint = true;
    let pointerY = null;
    let targetTime = 0;
    let scrubTime = 0;
    let scrubFrame = 0;
    let previousScrubTime = 0;

    const secondsPerPixel = 0.012;
    const scrubSpeed = 0.6;
    const frameDuration = 1 / 24;

    video.muted = true;
    video.defaultMuted = true;

    const shouldShow = () => !document.hidden && (hovered || active);
    const shouldPlay = () => !document.hidden && active;
    const hide = () => backdrop.classList.remove('is-visible');

    function stopScrubbing() {
        cancelAnimationFrame(scrubFrame);
        scrubFrame = 0;
        previousScrubTime = 0;
    }

    function showFrame() {
        if (shouldShow() && !needsMidpoint && !video.seeking && video.readyState >= 2)
            backdrop.classList.add('is-visible');
    }

    function scheduleScrub() {
        if (!scrubFrame && hovered && !active && !document.hidden && !video.seeking &&
            !needsMidpoint && Math.abs(targetTime - video.currentTime) > 0.001)
            scrubFrame = requestAnimationFrame(scrub);
    }

    function scrub(time) {
        scrubFrame = 0;
        if (!hovered || active || document.hidden || video.seeking) {
            previousScrubTime = 0;
            return;
        }

        // Decode at most one seek at a time, capped to the source's frame rate.
        const elapsed = previousScrubTime ? Math.min((time - previousScrubTime) / 1000, 0.05) : 1 / 60;
        previousScrubTime = time;
        const difference = targetTime - scrubTime;
        const step = Math.min(Math.abs(difference), elapsed * scrubSpeed);
        scrubTime += Math.sign(difference) * step;
        if (Math.abs(scrubTime - video.currentTime) >= frameDuration ||
            Math.abs(targetTime - scrubTime) < 0.001) {
            video.currentTime = scrubTime;
            previousScrubTime = 0;
        }
        scheduleScrub();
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
            stopScrubbing();
            hide();
            video.pause();
            return;
        }

        // Keep both files off the network until Studio is first used.
        if (!video.hasAttribute('src')) {
            const connection = navigator.connection;
            const useSmallVideo = matchMedia('(max-width: 700px)').matches ||
                connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType);
            video.preload = 'metadata';
            video.src = useSmallVideo ? video.dataset.mobileSrc : video.dataset.src;
            video.load();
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
        syncPlayback();
    });
    trigger.addEventListener('pointermove', event => {
        if (!hovered || active || event.pointerType === 'touch')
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
        syncPlayback();
    });
    video.addEventListener('loadedmetadata', () => {
        seekMidpoint();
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
        if (document.hidden)
            hovered = false;
        syncPlayback();
    });
    window.addEventListener('pagehide', () => {
        hovered = false;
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
            syncPlayback();
        },
    };
}
