export function setupMenuWaves(menu) {
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const states = new WeakMap();
    let hovered = null;
    let pending = null;
    let frame = 0;

    const random = (min, max) => min + Math.random() * (max - min);
    const radius = () => Array.from({ length: 4 }, () => random(40, 49).toFixed(1) + '%').join(' ');
    const findItem = target => {
        const item = target instanceof Element ? target.closest('op-com') : null;
        return item?.parentElement === menu ? item : null;
    };

    function reset() {
        cancelAnimationFrame(frame);
        if (hovered) {
            hovered.style.setProperty('--wave-x', '0px');
            hovered.style.setProperty('--wave-y', '0px');
        }
        hovered = pending = null;
        frame = 0;
    }

    function seed(item, event) {
        if (reducedMotion.matches || !item.querySelector('.menu-item-waves'))
            return null;
        const hasProfile = states.has(item);
        const state = { x: event?.clientX, y: event?.clientY, travel: 0,
            jitterX: random(-4, 4), jitterY: random(-4, 4) };
        states.set(item, state);
        // Keep the phase continuous on quick reentry while the old waves fade out.
        if (hasProfile)
            return state;
        for (const [name, value] of Object.entries({
            'duration-a': random(5, 8).toFixed(2) + 's',
            'duration-b': random(7, 11).toFixed(2) + 's',
            'fade-a': random(3, 5).toFixed(2) + 's',
            'fade-b': random(4, 6).toFixed(2) + 's',
            'delay-a': (-random(0, 8)).toFixed(2) + 's',
            'delay-b': (-random(0, 11)).toFixed(2) + 's',
            'radius-a': radius(),
            'radius-b': radius(),
        }))
            item.style.setProperty('--wave-' + name, value);
        return state;
    }

    function renderPointer() {
        frame = 0;
        const point = pending;
        pending = null;
        if (!point || !point.item.isConnected || reducedMotion.matches)
            return;
        const rect = point.item.getBoundingClientRect();
        const normalize = (position, start, size) => Math.max(-1, Math.min(1,
            (position - start) / Math.max(size, 1) * 2 - 1));
        const x = normalize(point.x, rect.left, rect.width) * 12 + point.jitterX;
        const y = normalize(point.y, rect.top, rect.height) * 10 + point.jitterY;
        point.item.style.setProperty('--wave-x', x.toFixed(2) + 'px');
        point.item.style.setProperty('--wave-y', y.toFixed(2) + 'px');
    }

    function move(event) {
        if (event.pointerType === 'touch' || reducedMotion.matches)
            return;
        const item = findItem(event.target);
        if (!item)
            return;
        if (hovered !== item) {
            reset();
            if (!seed(item, event))
                return;
            hovered = item;
        }
        const state = states.get(item);
        state.travel += Math.hypot(event.clientX - state.x, event.clientY - state.y);
        state.x = event.clientX;
        state.y = event.clientY;
        // Vary the drift with deliberate movement, rather than adding noise per event.
        if (state.travel >= 32) {
            state.jitterX = random(-6, 6);
            state.jitterY = random(-6, 6);
            state.travel = 0;
        }
        pending = { item, x: state.x, y: state.y, jitterX: state.jitterX, jitterY: state.jitterY };
        if (!frame)
            frame = requestAnimationFrame(renderPointer);
    }

    menu.addEventListener('pointerover', event => {
        if (findItem(event.target) !== findItem(event.relatedTarget))
            move(event);
    });
    menu.addEventListener('pointermove', move);
    menu.addEventListener('pointerout', event => {
        if (findItem(event.target) === hovered && findItem(event.relatedTarget) !== hovered)
            reset();
    });
    menu.addEventListener('pointercancel', reset);
    menu.addEventListener('focusin', event => {
        const item = findItem(event.target);
        if (item && item !== hovered && item.matches(':focus-visible'))
            seed(item);
    });
    reducedMotion.addEventListener('change', event => {
        if (event.matches)
            reset();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden)
            reset();
    });
    window.addEventListener('pagehide', reset);

    return { reset };
}
