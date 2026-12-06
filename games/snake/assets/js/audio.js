const SnakeAudio = (() => {
    const BASE_TEMPO = 112;
    // A minor loop: Am, F, C, G. Each chord lasts one bar of 16 steps.
    const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
    const ARPEGGIO = [0, 1, 2, 1, 0, 2, 1, 2];
    let context = null;
    let master = null;
    let effects = null;
    let music = null;
    let noiseBuffer = null;
    let soundOn = true;
    let musicOn = false;
    let musicPlaying = false;
    let scheduler = 0;
    let nextStep = 0;
    let step = 0;
    let tempo = 1;

    function midi(note) {
        return 440 * Math.pow(2, (note - 69) / 12);
    }

    function ensure() {
        if (context) return context;
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return null;
        try {
            context = new Audio();
            master = context.createGain();
            master.gain.value = .9;
            master.connect(context.destination);
            effects = context.createGain();
            effects.gain.value = .75;
            effects.connect(master);
            music = context.createGain();
            music.gain.value = .32;
            music.connect(master);
            noiseBuffer = context.createBuffer(1, context.sampleRate * .5, context.sampleRate);
            const data = noiseBuffer.getChannelData(0);
            for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        } catch {
            context = null;
        }
        return context;
    }

    // Call from a tap or key press: browsers only start audio after a gesture.
    function unlock() {
        if (!soundOn && !musicOn) return;
        const audio = ensure();
        if (audio?.state === 'suspended') audio.resume().catch(() => {});
    }

    function ready() {
        return context && context.state === 'running';
    }

    function tone(frequency, start, duration, options = {}) {
        const { type = 'triangle', volume = .07, slide = null, attack = .012, destination = effects, filter = null } = options;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = type;
        oscillator.frequency.setValueAtTime(frequency, start);
        if (slide) oscillator.frequency.exponentialRampToValueAtTime(slide, start + duration);
        gain.gain.setValueAtTime(.0001, start);
        gain.gain.exponentialRampToValueAtTime(volume, start + attack);
        gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
        let node = oscillator.connect(gain);
        if (filter) {
            const lowpass = context.createBiquadFilter();
            lowpass.type = 'lowpass';
            lowpass.frequency.value = filter;
            node = gain.connect(lowpass);
            node.connect(destination);
        } else {
            gain.connect(destination);
        }
        oscillator.start(start);
        oscillator.stop(start + duration + .02);
    }

    function noise(start, duration, options = {}) {
        const { volume = .08, frequency = 1200, type = 'lowpass', destination = effects } = options;
        const source = context.createBufferSource();
        const filter = context.createBiquadFilter();
        const gain = context.createGain();
        source.buffer = noiseBuffer;
        filter.type = type;
        filter.frequency.value = frequency;
        gain.gain.setValueAtTime(volume, start);
        gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
        source.connect(filter).connect(gain).connect(destination);
        source.start(start);
        source.stop(start + duration + .02);
    }

    const CUES = {
        count(now) {
            tone(660, now, .09, { type: 'square', volume: .035, filter: 2400 });
        },
        go(now) {
            tone(880, now, .08, { type: 'square', volume: .04, filter: 3000 });
            tone(1320, now + .07, .16, { type: 'square', volume: .04, filter: 3000 });
        },
        fruit(now, streak = 0) {
            const lift = Math.pow(2, Math.min(streak, 12) / 12);
            tone(620 * lift, now, .06, { volume: .07 });
            tone(930 * lift, now + .05, .1, { volume: .06 });
            noise(now, .04, { volume: .05, frequency: 3200, type: 'highpass' });
        },
        bonus(now) {
            [784, 988, 1175, 1568].forEach((frequency, index) => {
                tone(frequency, now + index * .055, .16, { type: 'sine', volume: .07 });
            });
            tone(2093, now + .22, .3, { type: 'sine', volume: .03 });
        },
        bonusSpawn(now) {
            tone(1319, now, .12, { type: 'sine', volume: .035 });
            tone(1760, now + .09, .2, { type: 'sine', volume: .03 });
        },
        bonusExpire(now) {
            tone(740, now, .18, { type: 'sine', volume: .035, slide: 370 });
        },
        crash(now) {
            noise(now, .32, { volume: .16, frequency: 900 });
            tone(190, now, .4, { type: 'sawtooth', volume: .06, slide: 55, filter: 900 });
            tone(95, now + .02, .45, { type: 'sine', volume: .1, slide: 40 });
        },
        win(now) {
            [523, 659, 784, 1047, 784, 1047].forEach((frequency, index) => {
                tone(frequency, now + index * .1, index === 5 ? .45 : .14, { type: 'square', volume: .035, filter: 2600 });
            });
        },
        stage(now) {
            [440, 554, 659, 880, 1109].forEach((frequency, index) => {
                tone(frequency, now + index * .07, .18, { type: 'triangle', volume: .06 });
            });
        },
        record(now) {
            [659, 784, 988, 1319].forEach((frequency, index) => {
                tone(frequency, now + index * .08, .2, { type: 'sine', volume: .055 });
            });
        },
        trophy(now) {
            tone(1047, now, .14, { type: 'sine', volume: .05 });
            tone(1568, now + .1, .32, { type: 'sine', volume: .045 });
        },
        pause(now) {
            tone(520, now, .07, { volume: .04 });
            tone(390, now + .06, .09, { volume: .035 });
        }
    };

    function play(cue, value) {
        if (!soundOn || !ready() || !CUES[cue]) return;
        try {
            CUES[cue](context.currentTime + .005, value);
        } catch {
            // Sound is optional on restricted WebViews.
        }
    }

    function scheduleMusic() {
        if (!ready()) return;
        const stepLength = 60 / (BASE_TEMPO * tempo) / 4;
        while (nextStep < context.currentTime + .14) {
            const chord = CHORDS[Math.floor(step / 16) % CHORDS.length];
            const inBar = step % 16;
            if (inBar % 8 === 0) tone(midi(chord[0] - 24), nextStep, stepLength * 6, { type: 'triangle', volume: .11, destination: music, attack: .01 });
            if (inBar % 4 === 2) tone(midi(chord[0] - 12), nextStep, stepLength * 1.5, { type: 'triangle', volume: .06, destination: music });
            if (inBar % 2 === 0) {
                const note = chord[ARPEGGIO[(inBar / 2) % ARPEGGIO.length]] + (inBar >= 8 ? 12 : 0);
                tone(midi(note), nextStep, stepLength * 1.6, { type: 'square', volume: .022, destination: music, filter: 1800 });
            }
            if (inBar % 4 === 2) noise(nextStep, .03, { volume: .03, frequency: 6000, type: 'highpass', destination: music });
            if (inBar % 8 === 4) noise(nextStep, .09, { volume: .05, frequency: 1600, destination: music });
            nextStep += stepLength;
            step++;
        }
    }

    function startMusic() {
        if (!musicOn || musicPlaying || !ensure()) return;
        musicPlaying = true;
        if (context.state === 'suspended') context.resume().catch(() => {});
        nextStep = context.currentTime + .08;
        music.gain.cancelScheduledValues(context.currentTime);
        music.gain.setValueAtTime(.32, context.currentTime);
        scheduler = setInterval(scheduleMusic, 40);
        scheduleMusic();
    }

    function stopMusic() {
        if (!musicPlaying) return;
        musicPlaying = false;
        clearInterval(scheduler);
        if (context) {
            music.gain.cancelScheduledValues(context.currentTime);
            music.gain.setValueAtTime(music.gain.value, context.currentTime);
            music.gain.linearRampToValueAtTime(.0001, context.currentTime + .12);
        }
    }

    function setTempo(value) {
        tempo = Math.max(.8, Math.min(1.7, value));
    }

    function setSound(on) {
        soundOn = on;
    }

    function setMusic(on) {
        musicOn = on;
        if (!on) stopMusic();
    }

    return {
        unlock, play, startMusic, stopMusic, setTempo, setSound, setMusic,
        get soundOn() { return soundOn; },
        get musicOn() { return musicOn; }
    };
})();
