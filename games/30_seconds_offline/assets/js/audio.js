const PartyAudio = (() => {
    let context, volume;
    let enabled = true;
    const sounds = {
        start: [[370, 0, .08], [554, .08, .1], [740, .17, .17]],
        correct: [[494, 0, .07], [740, .065, .13]],
        pass: [[275, 0, .07, 'triangle', 210]],
        undo: [[392, 0, .09], [294, .07, .11]],
        tick: [[660, 0, .062, 'triangle']],
        buzzer: [[280, 0, .32, 'triangle', 122], [135, .03, .29, 'sawtooth', 86]],
        win: [[392, 0, .17], [523, .1, .17], [659, .2, .17], [784, .3, .35], [1047, .44, .32]]
    };

    function wake() {
        if (!enabled) return;
        try {
            const Audio = window.AudioContext || window.webkitAudioContext;
            if (!Audio) return;
            if (!context) {
                context = new Audio();
                volume = context.createGain();
                volume.gain.value = .28;
                volume.connect(context.destination);
            }
            if (context.state === 'suspended') context.resume().catch(() => {});
        } catch {
            // Sound is optional.
        }
    }

    function play(name) {
        if (!context || !volume || !enabled) return;
        const now = context.currentTime;
        for (const [pitch, delay, duration, type = 'sine', endPitch] of sounds[name]) {
            const start = now + delay;
            const oscillator = context.createOscillator();
            const envelope = context.createGain();
            oscillator.type = type;
            oscillator.frequency.setValueAtTime(pitch, start);
            if (endPitch) oscillator.frequency.exponentialRampToValueAtTime(endPitch, start + duration);
            envelope.gain.setValueAtTime(.001, start);
            envelope.gain.exponentialRampToValueAtTime(.28, start + .014);
            envelope.gain.exponentialRampToValueAtTime(.001, start + duration);
            oscillator.connect(envelope).connect(volume);
            oscillator.start(start);
            oscillator.stop(start + duration);
            oscillator.onended = () => {
                oscillator.disconnect();
                envelope.disconnect();
            };
        }
    }

    return { wake, play, setEnabled(value) { enabled = value; } };
})();
