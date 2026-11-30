const NeonInput = (() => {
    const KEYS = {
        ArrowUp: 'up', ArrowLeft: 'left', ArrowDown: 'down', ArrowRight: 'right',
        w: 'up', a: 'left', s: 'down', d: 'right'
    };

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

        for (const button of document.querySelectorAll('[data-direction]')) {
            button.addEventListener('pointerdown', event => {
                if (event.button !== 0) return;
                if (steer(button.dataset.direction)) event.preventDefault();
            });
            button.addEventListener('click', event => {
                if (event.detail === 0) steer(button.dataset.direction);
            });
        }
        document.getElementById('btn-boost').addEventListener('click', boost);

        const canvas = document.getElementById('game-canvas');
        let swipe = null;
        canvas.addEventListener('pointerdown', event => {
            if (swipe || event.pointerType === 'mouse') return;
            swipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
            canvas.setPointerCapture(event.pointerId);
        });
        canvas.addEventListener('pointermove', event => {
            if (!swipe || event.pointerId !== swipe.id) return;
            const x = event.clientX - swipe.x;
            const y = event.clientY - swipe.y;
            if (Math.max(Math.abs(x), Math.abs(y)) < 15) return;
            const direction = Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up');
            steer(direction);
            swipe.x = event.clientX;
            swipe.y = event.clientY;
        });
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
            canvas.addEventListener(type, event => {
                if (swipe?.id === event.pointerId) swipe = null;
            });
        }
    }

    return { init };
})();
