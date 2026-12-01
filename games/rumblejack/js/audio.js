'use strict';

(() => {
    const tunes = [
        [72, 76, 79, 76, 74, 77, 81, 77, 76, 79, 84, 79, 74, 77, 79, 0],
        [69, 72, 76, 72, 67, 71, 74, 71, 65, 69, 72, 69, 67, 71, 76, 0],
        [72, 79, 84, 79, 74, 81, 86, 81, 76, 83, 88, 83, 79, 86, 84, 0],
    ];
    const effects = {
        jump: [440, 690, .12], whirl: [415, 155, .27], spring: [270, 810, .24], boost: [330, 690, .2],
        pop: [355, 750, .17], bump: [200, 116, .18], respawn: [313, 515, .19],
        seed: [850, 1275, .095], gem: [670, 1335, .3], checkpoint: [475, 950, .27], finish: [530, 1060, .5],
    };

    function createAudio(enabled) {
        let context;
        let master;
        let live = false;
        let beat = 0;
        let nextBeat = 0;
        let lastSeed = -1;

        function wake() {
            if (!enabled) return;
            try {
                const Audio = window.AudioContext || window.webkitAudioContext;
                if (!context && Audio) {
                    context = new Audio();
                    master = context.createGain();
                    master.gain.value = .36;
                    master.connect(context.destination);
                }
                if (context?.state === 'suspended') void context.resume().catch(() => {});
            } catch {
                // The game also runs on browsers with Web Audio disabled.
            }
        }

        function tone(from, to, duration, volume, when, shape = 'sine') {
            const oscillator = context.createOscillator();
            const envelope = context.createGain();
            oscillator.type = shape;
            oscillator.frequency.setValueAtTime(from, when);
            oscillator.frequency.exponentialRampToValueAtTime(to, when + duration);
            envelope.gain.setValueAtTime(.0001, when);
            envelope.gain.exponentialRampToValueAtTime(volume, when + .012);
            envelope.gain.exponentialRampToValueAtTime(.0001, when + duration);
            oscillator.connect(envelope);
            envelope.connect(master);
            oscillator.start(when);
            oscillator.stop(when + duration + .01);
        }

        function tick(courseIndex) {
            if (!live || !enabled || context?.state !== 'running' || !master) return;
            const now = context.currentTime;
            if (nextBeat < now) nextBeat = now + .02;
            if (nextBeat > now + .09) return;
            const note = tunes[courseIndex][beat % 16];
            if (note) {
                const frequency = 440 * 2 ** ((note - 69) / 12);
                tone(frequency, frequency, .20, .077, nextBeat, 'triangle');
                if (beat % 4 === 0) tone(frequency / 4, frequency / 4, .28, .12, nextBeat);
            }
            beat++;
            nextBeat += [.285, .325, .25][courseIndex];
        }

        return {
            wake,
            tick,
            sound(type) {
                if (!enabled || context?.state !== 'running' || !master || !effects[type]) return;
                const now = context.currentTime;
                if (type === 'seed') {
                    if (now - lastSeed < .07) return;
                    lastSeed = now;
                }
                const [from, to, duration] = effects[type];
                tone(from, to, duration, type === 'seed' ? .11 : .16, now, 'triangle');
            },
            play(active, reset = false) {
                live = active;
                if (reset) beat = 0;
                if (active) nextBeat = 0;
            },
            toggle(active) {
                enabled = active;
                wake();
                if (master) master.gain.setTargetAtTime(active ? .36 : 0, context.currentTime, .024);
            },
        };
    }

    Rumblejack.createAudio = createAudio;
})();
