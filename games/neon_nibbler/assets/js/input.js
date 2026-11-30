const NeonInput = (() => {
    const KEYS = {
        ArrowUp: 'up', ArrowLeft: 'left', ArrowDown: 'down', ArrowRight: 'right',
        w: 'up', a: 'left', s: 'down', d: 'right'
    };
    const POINTER_END = ['pointerup', 'pointercancel', 'lostpointercapture'];

    function init({ steer, boost, pause, start }) {
        const help = document.getElementById('help-dialog');
        document.addEventListener('keydown', event => {
            if (help.open || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
            const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
            const interactive = event.target.closest?.('button, a');
            let handled = false;
            if (KEYS[key]) handled = steer(KEYS[key]);
            else if (key === ' ' && !interactive) handled = boost();
            else if (!event.repeat && (key === 'Escape' || key === 'p')) handled = pause();
            else if (!event.repeat && key === 'Enter' && !interactive) handled = start();
            if (handled) event.preventDefault();
        });

        const layout = document.getElementById('play-layout');
        const rotated = () => getComputedStyle(layout).getPropertyValue('--rotate-controls').trim() === '1';
        bindJoystick(document.getElementById('joystick'), steer, rotated);
        bindSwipes(document.getElementById('game-canvas'), steer, rotated);
        bindPress(document.getElementById('btn-boost'), boost);
        bindPress(document.getElementById('btn-pause'), pause);
    }

    function bindPress(button, action) {
        // A second finger or a recent swipe can suppress the browser's click.
        button.addEventListener('pointerdown', event => {
            if (event.button === 0 && action()) event.preventDefault();
        });
        button.addEventListener('click', event => {
            if (event.detail === 0) action();
        });
    }

    function offset(event, gesture) {
        const dx = event.clientX - gesture.x;
        const dy = event.clientY - gesture.y;
        return gesture.rotated ? [dy, -dx] : [dx, dy];
    }

    function bearing(x, y) {
        if (Math.abs(x) > Math.abs(y)) return x > 0 ? 'right' : 'left';
        return y > 0 ? 'down' : 'up';
    }

    function bindJoystick(stick, steer, rotated) {
        let drag = null;

        function move(event) {
            if (event.pointerId !== drag?.id) return;
            const [x, y] = offset(event, drag);
            const distance = Math.hypot(x, y);
            const scale = distance > drag.limit ? drag.limit / distance : 1;
            stick.style.setProperty('--stick-x', `${x * scale}px`);
            stick.style.setProperty('--stick-y', `${y * scale}px`);
            const direction = distance > drag.deadZone ? bearing(x, y) : '';
            if (direction === stick.dataset.steering) return;
            stick.dataset.steering = direction;
            if (direction) steer(direction);
        }

        function release() {
            if (!drag) return;
            const id = drag.id;
            drag = null;
            if (stick.hasPointerCapture(id)) stick.releasePointerCapture(id);
            stick.classList.remove('is-held');
            delete stick.dataset.steering;
            stick.style.removeProperty('--stick-x');
            stick.style.removeProperty('--stick-y');
        }

        stick.addEventListener('pointerdown', event => {
            if (drag || event.button !== 0) return;
            const bounds = stick.getBoundingClientRect();
            drag = {
                id: event.pointerId,
                x: bounds.left + bounds.width / 2,
                y: bounds.top + bounds.height / 2,
                limit: bounds.width * .25,
                deadZone: Math.max(5, bounds.width * .085),
                rotated: rotated()
            };
            stick.setPointerCapture(event.pointerId);
            stick.classList.add('is-held');
            event.preventDefault();
            move(event);
        });
        stick.addEventListener('pointermove', move);
        for (const type of POINTER_END) stick.addEventListener(type, event => {
            if (event.pointerId === drag?.id) release();
        });
        window.addEventListener('resize', release);
    }

    function bindSwipes(canvas, steer, rotated) {
        let swipe = null;
        canvas.addEventListener('pointerdown', event => {
            if (swipe || event.pointerType === 'mouse') return;
            swipe = { id: event.pointerId, x: event.clientX, y: event.clientY, rotated: rotated() };
            canvas.setPointerCapture(event.pointerId);
        });
        canvas.addEventListener('pointermove', event => {
            if (event.pointerId !== swipe?.id) return;
            const [x, y] = offset(event, swipe);
            if (Math.max(Math.abs(x), Math.abs(y)) < 13) return;
            steer(bearing(x, y));
            swipe.x = event.clientX;
            swipe.y = event.clientY;
        });
        for (const type of POINTER_END) canvas.addEventListener(type, event => {
            if (event.pointerId === swipe?.id) swipe = null;
        });
        window.addEventListener('resize', () => { swipe = null; });
    }

    return { init };
})();
