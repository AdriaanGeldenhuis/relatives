const FlashVoice = (() => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    let listening;

    function stop() {
        const current = listening;
        listening = null;
        if (!current) return;
        current.onstart = current.onresult = current.onerror = current.onend = null;
        try { current.abort(); } catch { /* Already stopped. */ }
    }

    function start(onAnswer, onStatus) {
        if (!Recognition) return;
        try {
            const speech = listening = new Recognition();
            speech.lang = 'en-ZA';
            speech.continuous = false;
            speech.interimResults = false;
            speech.onstart = () => onStatus('Listening…');
            speech.onresult = event => {
                if (speech !== listening) return;
                const result = event.results[event.resultIndex];
                if (result?.isFinal) onAnswer(result[0].transcript);
            };
            speech.onerror = () => {
                if (speech !== listening) return;
                stop();
                onStatus('Mic unavailable. You can type your answer.');
            };
            speech.onend = () => {
                if (speech !== listening) return;
                listening = null;
                onStatus('');
            };
            onStatus('Starting mic…');
            speech.start();
        } catch {
            stop();
            onStatus('Mic unavailable. You can type your answer.');
        }
    }

    return { available: Boolean(Recognition), active: () => Boolean(listening), start, stop };
})();

const FlashSound = (() => {
    let context;
    const tones = { start: [420, 630], tick: [700], correct: [495, 660, 880], close: [440, 525], end: [290, 175] };

    function wake() {
        try {
            const Audio = window.AudioContext || window.webkitAudioContext;
            if (!Audio) return;
            context ??= new Audio();
            if (context.state === 'suspended') context.resume().catch(() => {});
        } catch { /* The game also works without audio. */ }
    }

    function play(name) {
        if (!context || context.state !== 'running') return;
        tones[name].forEach((pitch, index) => {
            const at = context.currentTime + index * .09;
            const osc = context.createOscillator();
            const gain = context.createGain();
            osc.type = 'triangle';
            osc.frequency.value = pitch;
            gain.gain.setValueAtTime(.001, at);
            gain.gain.exponentialRampToValueAtTime(.11, at + .015);
            gain.gain.exponentialRampToValueAtTime(.001, at + .13);
            osc.connect(gain).connect(context.destination);
            osc.start(at);
            osc.stop(at + .13);
            osc.onended = () => { osc.disconnect(); gain.disconnect(); };
        });
    }

    return { wake, play };
})();
