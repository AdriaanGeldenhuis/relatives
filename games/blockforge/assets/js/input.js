const BlockInput = (() => {
    const keyActions = {
        ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
        ArrowDown: 'down', KeyS: 'down', ArrowUp: 'rotate', KeyW: 'rotate', KeyX: 'rotate', Space: 'drop'
    };
    const held = new Map();
    let swipe;

    function canRepeat(action) { return action === 'left' || action === 'right' || action === 'down'; }

    function stop(key) {
        const timers = held.get(key);
        if (!timers) return;
        clearTimeout(timers.delay);
        clearInterval(timers.interval);
        held.delete(key);
    }

    function repeat(key, action, perform) {
        const timers = {};
        held.set(key, timers);
        const interval = action === 'down' ? 45 : 54;
        timers.delay = setTimeout(() => {
            perform(action);
            timers.interval = setInterval(() => perform(action), interval);
        }, action === 'down' ? 95 : 145);
    }

    function release() {
        for (const key of held.keys()) stop(key);
        swipe = null;
    }

    function init({ perform, active, pause, start }) {
        document.addEventListener('keydown', event => {
            if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
            if (event.code === 'KeyP' || event.code === 'Escape') {
                if (!event.repeat && pause()) event.preventDefault();
                return;
            }
            if (event.target.closest?.('button, a, input, select')) return;
            if (event.code === 'Enter' && !event.repeat && start()) { event.preventDefault(); return; }
            const action = keyActions[event.code];
            if (!action || !active()) return;
            event.preventDefault();
            if (event.repeat) return;
            perform(action);
            if (canRepeat(action)) repeat(event.code, action, perform);
        });
        document.addEventListener('keyup', event => stop(event.code));
        window.addEventListener('blur', release);
        window.addEventListener('resize', release);

        for (const action of ['left', 'right', 'down', 'rotate', 'drop', 'pause']) {
            const button = document.getElementById('ctrl-' + action);
            const trigger = () => action === 'pause' ? pause() : perform(action);
            button.addEventListener('pointerdown', event => {
                if (event.button !== 0 || !active()) return;
                event.preventDefault();
                const key = 'pointer_' + event.pointerId;
                button.setPointerCapture(event.pointerId);
                trigger();
                if (canRepeat(action) && active()) repeat(key, action, perform);
            });
            for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
                button.addEventListener(type, event => stop('pointer_' + event.pointerId));
            }
            button.addEventListener('click', event => { if (event.detail === 0) trigger(); });
        }
        bindPlayfield(document.getElementById('game-canvas'), perform, active);
    }

    function bindPlayfield(canvas, perform, active) {
        canvas.addEventListener('pointerdown', event => {
            if (swipe || !active() || event.pointerType === 'mouse') return;
            swipe = { id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now(), axis: null, step: Math.max(13, canvas.clientWidth / 15) };
            canvas.setPointerCapture(event.pointerId);
        });
        canvas.addEventListener('pointermove', event => {
            if (swipe?.id !== event.pointerId || !active()) return;
            const dx = event.clientX - swipe.x;
            const dy = event.clientY - swipe.y;
            if (!swipe.axis) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) < swipe.step) return;
                swipe.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
                if (swipe.axis === 'y' && dy < 0) {
                    swipe.axis = 'dropped';
                    perform('drop');
                    return;
                }
            }
            if (swipe.axis === 'x' && Math.abs(dx) >= swipe.step) {
                const cells = Math.floor(Math.abs(dx) / swipe.step);
                swipe.x += Math.sign(dx) * cells * swipe.step;
                for (let i = 0; i < cells && active(); i++) perform(dx > 0 ? 'right' : 'left');
            } else if (swipe.axis === 'y' && dy >= swipe.step) {
                const cells = Math.floor(dy / swipe.step);
                swipe.y += cells * swipe.step;
                for (let i = 0; i < cells && active(); i++) perform('down');
            }
        });
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
            canvas.addEventListener(type, event => {
                if (swipe?.id !== event.pointerId) return;
                const tap = type === 'pointerup' && !swipe.axis && performance.now() - swipe.time < 325;
                swipe = null;
                if (tap && active()) perform('rotate');
            });
        }
    }

    return { init, release, vibrate: pattern => navigator.vibrate?.(pattern) };
})();
