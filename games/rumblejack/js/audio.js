'use strict';

// Rumblejack audio: a small WebAudio chiptune engine. Every note and sound
// effect is synthesised at run time, so the game needs no audio files and
// works fully offline.
//
//   createAudio(enabled) -> { wake(), sound(type, event?), tick(courseIndex),
//                             music(name, options?), play(on, restart), toggle(on) }
//
// Music is written below as compact note data and played by a look-ahead
// scheduler: a 25 ms timer queues notes ~0.12 s ahead on the AudioContext
// clock, so the beat stays tight even when animation frames stutter.
// Signal flow: voices -> music bus (ducked under big effects) / sfx bus
// -> master -> compressor -> soft ceiling -> mute gain -> speakers.
//
// Pitched effects (seed ladder, gem, checkpoint, boost, respawn, scatter,
// pop, finish) are key-locked: they read the chord the music is playing at
// that instant, so pickups always sound in tune with the level.
(() => {
    const R = globalThis.Rumblejack ?? (globalThis.Rumblejack = {});

    const LOOKAHEAD = 0.12;
    const INTERVAL = 25;
    const WORLD = ['fernfall', 'emberglass', 'cloudcap', 'kelp', 'storm'];
    const dict = (entries) => Object.assign(Object.create(null), entries);
    const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
    const mtof = (note) => 440 * 2 ** ((note - 69) / 12);
    const pc = (note) => ((note % 12) + 12) % 12;
    // A little random detune so repeated actions never sound identical.
    const vary = (value, amount = 0.04) => value * (1 + (Math.random() * 2 - 1) * amount);

    // Channel levels. Balanced so the tune (lead) sits on top of the kick,
    // the harmony and arps sit ~6 LU under it, and the mix keeps its shape
    // through a phone speaker (bass and kick carry harmonics above 300 Hz).
    const MIX = {
        music: 0.51, lead: 2, harm: 0.85, arp: 0.3, bell: 0.055,
        kick: 0.28, kickPunch: 0.32, kickTick: 0.55, bass: 0.72, buzz: 0.75, snare: 1, hat: 1,
    };

    // ---------------------------------------------------------------- patterns
    // One character per 16th note, 16 per bar.
    // Bass: R root (or slash bass), O root an octave up, F fifth, T third,
    //       S seventh, - hold the previous note, . rest.
    const BASS = dict({
        bounce: 'R.O.R.O.R.O.R.O.',
        pulse: 'R..R..R.R..R..O.',
        gallop: 'R.RRR.RRR.RRR.RR',
        run: 'R.R.O.R.R.R.O.F.',
        stomp: 'R.RR.RR.R.RR.ROF',
        float: 'R---..R-F---..O-',
        walk: 'R---F---O---F---',
        hits: 'R.....R.R.......',
        hold: 'R---------------',
        tada: 'R.....R---------',
    });
    // Arpeggio: a digit picks a chord tone counting up from the root (0 root,
    // 1 third, 2 fifth, then on into the next octave), c plays the whole chord.
    const ARP = dict({
        up16: '0123012301230123',
        updown: '0123432101234321',
        stab: '..c-..c-..c-..c-',
        chug: 'c.c.c.c.c.c.c.c.',
        crystal: '0245024502450245',
        wave: '0.1.2.3.2.1.0.1.',
        rolling: '0.1.2.1.0.1.2.1.',
        tense: '0.3.1.3.0.3.1.3.',
        hold: 'c---------------',
        tada: '......c---------',
    });
    // Drum lanes: k kick, s snare, h hat. x hit, X accent, g ghost (soft),
    // o open hat. A kit's fill replaces the last bar of each section.
    const KITS = dict({
        pop: {
            k: 'x.....x.x.......', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.',
            fill: { k: 'x.....x.x.x.x...', s: '....x...x.xgxxxX', h: 'x.x.x.x.........' },
        },
        intro: {
            k: 'x.......x.......', s: '', h: '..x...x...x...x.',
            fill: { s: '........x.x.xxxX', h: '..x...x.........' },
        },
        mystic: {
            k: 'x.....x...x.....', s: '....x.......x...', h: '..x.xgx...x.xgxo',
            fill: { k: 'x.....x...x.x...', s: '....x.......xxxX' },
        },
        sparse: { k: 'x...............', s: '', h: '..g...g...g...x.' },
        drive: {
            k: 'x...x...x...x...', s: '....x.......x...', h: '..o...o...o...o.',
            fill: { k: 'x...x...x.x.x.x.', s: '....x...xxxxxxxX', h: '..o...o.........' },
        },
        march: {
            k: 'x.......x.x.....', s: '....x..g....x.gx', h: 'x.x.x.x.x.x.x.x.',
            fill: { s: '....x..gx.xxxxxX' },
        },
        boss: {
            k: 'x..x..x.x..x..x.', s: '....x.......x...', h: 'xgxgxgxgxgxgxgxg',
            fill: { k: 'x..x..x.x.x.x.x.', s: '....x...xxxxxxxX' },
        },
        swing: {
            k: 'x.......x.......', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.',
            fill: { s: '....x.....x.x.xX' },
        },
        reef: {
            k: 'x.......x..x....', s: '....x.......x...', h: 'x.xgx.xgx.xgx.xg',
            fill: { s: '....x.......x.xX' },
        },
        jingle: {
            k: 'x.....x.x.......', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.',
            fill: { k: 'x.....x.x.x.x.x.', s: 'x..x..x.x.xxxxxX', h: '' },
        },
        tada: { k: 'x.....X.........', s: '......X.........', h: '' },
    });
    const HIT = dict({ x: 1, X: 1.3, g: 0.42, o: 1 });

    // ------------------------------------------------------------------ tunes
    // All melodies are original. Lead lines are written in 8th-note slots,
    // 8 per bar: a note (c5, f#4, bb5), '-' to hold, '.' to rest, or 'a:b'
    // for two 16th notes in one slot. 'key' transposes a tune; bass and arps
    // follow the chords (one per bar, or 'F,G' for two in a bar). 'home' is
    // the written tonic and mode the key-locked effects follow.
    // lead: [wave, volume, vibrato depth in cents]. loop: index in 'order'
    // to repeat from, or -1 for a jingle that ends. Long lead notes get a
    // second voice a 3rd or 6th below (chord tones only); harm: 0 turns it off.
    const TUNES = dict({
        // Heroic march. Motif: a long note, a step down and back, a leap up
        // a 3rd; it climbs by sequence (bars 5-7) to an appoggiatura cadence.
        title: {
            bpm: 132, key: -2, home: 'c major', loop: 0, order: 'A B',
            lead: ['pulse25', 0.115, 16], bass: 'gallop', bassVol: 0.85, arp: 'up16', drums: 'march', echo: 0.22,
            sections: {
                A: {
                    chords: 'C Bb F C Ab Bb C C', arp: 'chug', crash: true,
                    lead: `e5 - - d5 e5 - g5 - | f5 - - d5 c5 - d5 - | c5 - - bb4 a4 - c5 - | e5 - - - . e5 f5 g5
                           ab5 - - g5 ab5 - c6 - | bb5 - - a5 bb5 - d6 - | c6 - - b5 c6 - e6 - | d6 - - - c6 - - .`,
                },
                B: {
                    chords: 'Am F C G Am F Dm G', crash: true,
                    lead: `c6 - - - - b5 a5 - | a5 - - - - g5 f5 - | g5 - - - - f5 e5 - | d5 - - - . g4 a4 b4
                           c5 - - d5 e5 - a5 - | a5 - - g5 f5 - c6 - | d6 - - c6 a5 - f5 - | g5 - - - d5 - f5 -`,
                },
            },
        },
        fernfall: {
            bpm: 150, key: 2, home: 'c major', loop: 1, order: 'I A B A2',
            lead: ['pulse25', 0.11, 14], bass: 'bounce', arp: 'stab', drums: 'pop', echo: 0.16,
            sections: {
                I: { chords: 'C C', drums: 'intro', arp: 'up16', lead: '. . . . . . . . | . . . . g4 . a4 b4' },
                A: {
                    chords: 'C Em F G Am F D7 G', crash: true,
                    lead: `c5 . e5 g5 - e5 a5 g5 | - . e5 g5 b5 - a5 g5 | a5 . f5 a5 c6 - a5 f5 | g5 - - . d5 e5 f5 d5
                           a4 . c5 e5 - c5 d5 e5 | f5 . c5 f5 a5 - g5 f5 | f#5 . a5 f#5 d5 . c6 a5 | b5 - - - g5 . a5 b5`,
                },
                B: {
                    chords: 'F G Em Am Dm Em F G', arp: 'up16', crash: true,
                    lead: `c6 - - a5 - f5 a5 c6 | d6 - - b5 - g5 b5 d6 | e6 - - b5 - g5 e5 g5 | a5 - - - c6 - b5 a5
                           f5 - - a5 - d6 - c6 | b5 - - g5 - e5 - g5 | a5 . c6 a5 f5 . a5 c6 | d6 . b5 g5 d5 - - .`,
                },
                A2: {
                    chords: 'C Em F G Am F G7 C', crash: true,
                    lead: `c5 . e5 g5 - e5 a5 g5 | - . e5 g5 b5 - a5 g5 | a5 . f5 a5 c6 - a5 f5 | g5 - - . d5 e5 f5 d5
                           a4 . c5 e5 - c5 d5 e5 | f5 . c5 f5 a5 - g5 f5 | b5 . d6 b5 g5 . a5 b5 | c6 - - - g5 e5 d5 .`,
                },
            },
        },
        emberglass: {
            bpm: 138, key: 0, home: 'd dorian', loop: 1, order: 'I A B A2',
            lead: ['pulse25', 0.1, 20], bass: 'pulse', arp: 'crystal', arpWave: 'bell', arpLow: 62, drums: 'mystic', echo: 0.3,
            sections: {
                I: { chords: 'Dm Dm', drums: 'sparse', lead: '' },
                A: {
                    chords: 'Dm G Dm G F C Em A', crash: true,
                    lead: `a5 - - - d6 - c6 a5 | b5 - - - g5 - a5 b5 | c6 - a5 - f5 - e5 f5 | d5 - - - . g5 a5 b5
                           c6 - - a5 - f5 a5 c6 | e6 - - c6 - g5 - . | b5 . a5 g5 - e5 . g5 | a5 - - - c#6 - a5 g5`,
                },
                B: {
                    chords: 'Bb C Am Dm Bb C E A', crash: true,
                    lead: `f5 - bb5 - d6 - c6 bb5 | c6 - - - g5 - - . | e5 - a5 - c6 - b5 a5 | a5 - - - f5 - - .
                           f5 - bb5 - d6 - e6 d6 | c6 - - g5 - e5 g5 c6 | b5 - g#5 - e5 - g#5 b5 | c#6 - - - a5 . e5 .`,
                },
                // The A theme comes back with a new second half, so the loop
                // never plays the same eight bars twice in a row.
                A2: {
                    chords: 'Dm G Dm G F C Em A', crash: true,
                    lead: `a5 - - - d6 - c6 a5 | b5 - - - g5 - a5 b5 | c6 - a5 - f5 - e5 f5 | d5 - - - . g5 a5 b5
                           c6 - - a5 - f5 - e6 | d6 - - c6 - g5 - e5 | g5 - b5 - e6 - d6 b5 | c#6 - - - e6 - - .`,
                },
            },
        },
        // Soaring. Motif: two steps up then a leap (bar 1), answered by a
        // long note and a stepwise turn; the second half sequences it higher.
        cloudcap: {
            bpm: 172, key: 0, home: 'g major', loop: 1, order: 'I A B',
            lead: ['pulse25', 0.105, 14], bass: 'run', arp: 'updown', arpVol: 0.22, drums: 'drive', echo: 0.2,
            sections: {
                I: { chords: 'C D', drums: 'intro', lead: '. . . . . . . . | . . . . . . f#4:a4 b4:d5' },
                A: {
                    chords: 'Cmaj7 D Cmaj7 D Am Bm C D', crash: true,
                    lead: `e5 - f#5 g5 - - b5 - | a5 - - - f#5 - e5 f#5 | g5 - a5 b5 - - e6 - | d6 - - - c6 b5 a5 b5
                           c6 - - b5 a5 - e5 - | d6 - - e6 d6 - b5 - | c6 - - b5 c6 - e6 - | d6 - - - a5 - f#5 a5`,
                },
                B: {
                    chords: 'Em C G D Em C Am7 D', arp: 'up16', crash: true,
                    lead: `b5 - - - - - c6 d6 | e6 - - - d6 - c6 - | d6 - - - - - b5 g5 | a5 - - - f#5 - d5 -
                           b5 - - - - - c6 d6 | e6 - - - g6 - e6 - | c6 - - - b5 - a5 g5 | f#5 - - - a5 - d5 -`,
                },
            },
        },
        // Dreamy and swung: a falling three-note figure sequenced down with
        // the chords, then answered by the same figure rising.
        kelp: {
            bpm: 116, key: -3, home: 'c major', swing: 0.3, loop: 0, order: 'A B',
            lead: ['pulse25', 0.095, 22], bass: 'float', arp: 'wave', arpWave: 'bell', arpVol: 0.08, arpLow: 60, drums: 'reef', echo: 0.34,
            sections: {
                A: {
                    chords: 'Fmaj7 Am7/E Dm7 Cmaj7 Fmaj7 Am7/E Dm7 G', crash: true,
                    lead: `e6 - d6 c6 - - a5 - | d6 - c6 b5 - - g5 - | c6 - b5 a5 - - f5 - | b5 - a5 g5 - - e5 -
                           c5 - d5 e5 - - a5 - | b4 - c5 d5 - - g5 - | a4 - c5 d5 - - f5 - | g5 - - - a5 - b5 -`,
                },
                B: {
                    chords: 'Dm7 G Em7 Am Dm7 G Cmaj7 E7',
                    lead: `c6 - b5 c6 - - a5 - | b5 - a5 b5 - - g5 - | g5 - - a5 b5 - d6 - | c6 - - - b5 - a5 -
                           f5 - - e5 f5 - a5 - | g5 - - f5 g5 - b5 - | e6 - - d6 c6 - b5 - | g#5 - - - b5 - d6 -`,
                },
            },
        },
        // Driving minor riff: a repeated note with an upper neighbour,
        // sequenced up the chords; the B section opens out into long notes.
        storm: {
            bpm: 176, key: 0, home: 'c minor', loop: 0, order: 'A B',
            lead: ['square', 0.085, 12], harm: 1.4, bass: 'stomp', arp: 'updown', arpVol: 0.22, drums: 'drive', echo: 0.14,
            sections: {
                A: {
                    chords: 'Cm Ab Eb Bb Cm Ab Fm G', crash: true,
                    lead: `g5 . g5 ab5 g5 - eb5 - | ab5 . ab5 bb5 ab5 - eb5 - | bb5 . bb5 c6 bb5 - g5 - | d6 - - c6 bb5 - f5 -
                           g5 . g5 ab5 g5 - eb5 - | ab5 . ab5 bb5 c6 - eb6 - | c6 - - bb5 ab5 - f5 - | g5 - f5 - d5 - b4 -`,
                },
                B: {
                    chords: 'Ab Bb Eb Cm Ab Bb G G7', crash: true,
                    lead: `c6 - - - - - bb5 c6 | d6 - - - - - c6 d6 | eb6 - - - d6 - bb5 - | c6 - - - g5 - eb5 -
                           c6 - - - - - bb5 c6 | d6 - - - - - eb6 f6 | d6 - - - - c6 b5 - | g5 - - - f5 - d5 -`,
                },
            },
        },
        boss: {
            bpm: 168, key: 0, home: 'e minor', loop: 1, order: 'I A B',
            lead: ['square', 0.085, 10], harm: 1.2, bass: 'stomp', arp: 'tense', drums: 'boss', echo: 0.12,
            sections: {
                I: { chords: 'Em Em', lead: '. . . . . . . . | . . . . b4 c5 c#5 d#5' },
                A: {
                    chords: 'Em Em C B7 Em Em F B', crash: true,
                    lead: `e5 e5 . b4 e5 . g5 f#5 | e5 - - . b4 . d5 d#5 | e5 e5 . c5 e5 . g5 a5 | b5 - - a5 - g5 f#5 d#5
                           e5 e5 . b4 e5 . g5 a5 | b5 - - . a5 g5 f#5 g5 | a5 - - f5 - c5 - f5 | f#5 - - - d#5 - b4 -`,
                },
                B: {
                    chords: 'Am Em Am B C D B B', crash: true,
                    lead: `c6 - - - b5 - a5 - | g5 - - - e5 - b4 - | c6 - - - d6 - e6 - | d#6 - - - - - b5 -
                           e6 - - - c6 - g5 - | f#5 - - - a5 - d6 - | b5 . b5 . a5 . g5 . | f#5 . d#5 . f#5 . b5 .`,
                },
            },
        },
        map: {
            bpm: 112, key: -7, home: 'c major', swing: 0.28, loop: 0, order: 'A B',
            lead: ['square', 0.08, 14], harm: 1.3, bass: 'walk', arp: 'rolling', drums: 'swing', echo: 0.26,
            sections: {
                A: {
                    chords: 'C Am Dm G C Am F,G C',
                    lead: `c6 . g5 e5 - g5 - . | a5 . e5 c5 - e5 - . | f5 - a5 - d6 - c6 a5 | b5 - - - g5 - - .
                           c6 . g5 e5 - g5 - c6 | e6 - d6 c6 - a5 - . | c6 - a5 - b5 - d6 - | c6 - - - - - . .`,
                },
                B: {
                    chords: 'F C F C Dm Em F G',
                    lead: `a5 - c6 - a5 - f5 - | g5 - - - e5 - - . | a5 - c6 - f6 - e6 d6 | c6 - - - g5 - - .
                           f5 - a5 - d6 - - c6 | b5 - g5 - e5 - - g5 | a5 - c6 - f6 - e6 - | d6 - - - b5 - g5 -`,
                },
            },
        },
        // Course clear: the title motif over ii - V, a 4-3 suspension, then a
        // syncopated "ta-da" on the tonic.
        results: {
            bpm: 156, key: 2, home: 'c major', loop: -1, order: 'R E',
            lead: ['pulse25', 0.12, 16], bass: 'hits', arp: 'up16', drums: 'jingle', echo: 0.24,
            sections: {
                R: {
                    chords: 'Dm7 G Csus,C', crash: true,
                    lead: 'a4 - - g4 a4 - c5 - | b4 - - a4 b4 - d5 - | f5 - - - e5 - - -',
                },
                E: { chords: 'C', bass: 'tada', arp: 'tada', drums: 'tada', crash: 6, lead: '. e5:g5 - c6 - - - -' },
            },
        },
    });

    // --------------------------------------------------------------- compiler
    const LETTER = dict({ c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 });
    const QUALITY = dict({
        '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11],
        sus: [0, 5, 7], sus2: [0, 2, 7], dim: [0, 3, 6], aug: [0, 4, 8],
    });
    const MODES = dict({
        major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10],
        dorian: [0, 2, 3, 5, 7, 9, 10], lydian: [0, 2, 4, 6, 7, 9, 11],
    });
    const MINOR_MODES = new Set(['minor', 'dorian']);
    const accidental = (mark) => (mark === '#' ? 1 : mark === 'b' ? -1 : 0);
    const placed = (pitchClass, low) => low + (((pitchClass - low) % 12) + 12) % 12;

    function noteNumber(token) {
        const match = /^([a-g])([#b]?)(\d)$/.exec(token);
        return match ? 12 * (Number(match[3]) + 1) + LETTER[match[1]] + accidental(match[2]) : null;
    }

    function parseChord(symbol) {
        const match = /^([A-G])([#b]?)([a-z0-9]*)(?:\/([A-G])([#b]?))?$/.exec(symbol);
        if (!match || !QUALITY[match[3]]) throw new Error(`Unknown chord ${symbol}`);
        const pitchClass = (letter, mark) => (LETTER[letter.toLowerCase()] + accidental(mark) + 12) % 12;
        const root = pitchClass(match[1], match[2]);
        return { root, bass: match[4] ? pitchClass(match[4], match[5]) : root, tones: QUALITY[match[3]] };
    }

    // The chord tone a 3rd (or else a 6th, or a 4th) below a lead note, for
    // the harmony voice. Never a 5th (hollow) or a tritone.
    function harmonyBelow(note, pcs) {
        for (const gap of [3, 4, 8, 9, 5]) if (pcs.includes(pc(note - gap))) return note - gap;
        return null;
    }

    // Flattens a tune into one cell per 16th note saying what each channel plays.
    function compile(def) {
        const steps = [];
        const key = def.key || 0;
        const [tonicName, mode = 'major'] = (def.home || 'c major').split(' ');
        const home = { tonic: pc(LETTER[tonicName[0]] + accidental(tonicName[1] || '') + key), mode: MODES[mode] ? mode : 'major' };
        let loopStep = 0;
        def.order.split(' ').forEach((name, index) => {
            const section = def.sections[name];
            if (!section) throw new Error(`Missing section ${name}`);
            if (index === def.loop) loopStep = steps.length;
            const bars = section.chords.trim().split(/\s+/);
            const cells = [];
            for (const bar of bars) {
                const chords = bar.split(',').map(parseChord);
                for (let s = 0; s < 16; s++) {
                    const chord = chords[Math.floor(s * chords.length / 16)];
                    if (!chord.pcs) chord.pcs = chord.tones.map((tone) => pc(chord.root + key + tone));
                    cells.push({ chord, lead: null, harm: null, bass: null, arp: null, k: 0, s: 0, h: 0, crash: false });
                }
            }
            if (section.crash) cells[section.crash === true ? 0 : section.crash].crash = true;

            const tokens = (section.lead || '').split(/[\s|]+/).filter(Boolean);
            if (tokens.length && tokens.length !== bars.length * 8) {
                throw new Error(`${name}: lead has ${tokens.length} slots for ${bars.length} bars`);
            }
            let at = 0;
            let last = null;
            for (const token of tokens) {
                const parts = token.split(':');
                if (parts.length > 2) throw new Error(`${name}: bad slot ${token}`);
                const width = 3 - parts.length;
                for (const part of parts) {
                    if (part === '-') {
                        if (last) last.len += width;
                    } else if (part === '.') last = null;
                    else {
                        const note = noteNumber(part);
                        if (note === null) throw new Error(`${name}: bad note ${part}`);
                        last = { n: note + key, len: width };
                        cells[at].lead = last;
                    }
                    at += width;
                }
            }
            // Harmony voice: long lead notes (a quarter or more) get a chord
            // tone a 3rd or 6th below.
            if ((def.harm ?? 1) > 0) {
                cells.forEach((cell) => {
                    if (!cell.lead || cell.lead.len < 4) return;
                    const below = harmonyBelow(cell.lead.n, cell.chord.pcs);
                    if (below !== null) cell.harm = { n: below, len: cell.lead.len };
                });
            }

            const lines = [['bass', BASS[section.bass ?? def.bass]], ['arp', ARP[section.arp ?? def.arp]]];
            for (const [channel, pattern] of lines) {
                if (!pattern) continue;
                let held = null;
                cells.forEach((cell, i) => {
                    const mark = pattern[i % 16] || '.';
                    if (mark === '-') {
                        if (held) held.len++;
                        return;
                    }
                    held = null;
                    if (mark === '.') return;
                    const { root, bass, tones } = cell.chord;
                    let notes;
                    if (channel === 'bass') {
                        const offset = { R: 0, O: 12, F: 7, T: tones[1], S: tones[3] ?? 10 }[mark] ?? 0;
                        notes = [placed((mark === 'R' || mark === 'O' ? bass : root) + key, 40) + offset];
                    } else {
                        const low = placed(root + key, def.arpLow ?? 55);
                        const index = Number(mark);
                        notes = mark === 'c'
                            ? tones.map((tone) => low + tone)
                            : [low + tones[index % tones.length] + 12 * Math.floor(index / tones.length)];
                    }
                    held = { notes, len: 1 };
                    cell[channel] = held;
                });
            }

            const kit = KITS[section.drums ?? def.drums];
            if (kit) {
                cells.forEach((cell, i) => {
                    const fill = kit.fill && section.fill !== false && i >= cells.length - 16 ? kit.fill : null;
                    const lane = (id) => ((fill && fill[id] !== undefined ? fill[id] : kit[id]) || '')[i % 16];
                    cell.k = HIT[lane('k')] || 0;
                    cell.s = HIT[lane('s')] || 0;
                    const hat = lane('h');
                    cell.h = hat === 'o' ? -1 : HIT[hat] || 0;
                });
            }
            steps.push(...cells);
        });
        return { steps, loopStep, loop: def.loop >= 0, stepDur: 15 / def.bpm, swing: def.swing || 0, home, def };
    }

    const compiled = dict({});
    function tuneFor(name) {
        if (!name || !TUNES[name]) return null;
        if (!compiled[name]) compiled[name] = compile(TUNES[name]);
        return compiled[name];
    }

    // ---------------------------------------------------------------- harmony
    // What the music is doing at a moment: its tonic and mode and the pitch
    // classes of the chord sounding. Effects build their notes from this.
    const DEFAULT_HARMONY = Object.freeze({ tonic: 0, mode: 'major', chord: [0, 4, 7], root: 0 });

    function harmony(E, time) {
        return (E.harmonyAt && E.harmonyAt(time)) || DEFAULT_HARMONY;
    }

    // `count` chord tones in rising order, starting at or above `low`.
    function chordTones(h, low, count) {
        const out = [];
        for (let note = Math.round(low); out.length < count && note < low + 60; note++) {
            if (h.chord.includes(pc(note))) out.push(note);
        }
        return out;
    }

    // Moves a note that would rub a semitone above a chord tone (a minor 9th,
    // the harshest clash) down onto that chord tone.
    function fit(h, note) {
        return !h.chord.includes(pc(note)) && h.chord.includes(pc(note - 1)) ? note - 1 : note;
    }

    // The major key that sounds bright and "won" in this harmony: the tonic
    // for major modes, the relative major for minor ones.
    function brightTonic(h) {
        return MINOR_MODES.has(h.mode) ? pc(h.tonic + 3) : h.tonic;
    }

    // ------------------------------------------------------------------ graph
    function setParam(param, value) {
        if (param) param.value = value;
    }

    function pulseWave(ctx, duty) {
        if (!ctx.createPeriodicWave) return null;
        const real = new Float32Array(40);
        const imag = new Float32Array(40);
        for (let k = 1; k < 40; k++) real[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty);
        return ctx.createPeriodicWave(real, imag);
    }

    function panned(ctx, pan, destination) {
        if (!ctx.createStereoPanner) return destination;
        const panner = ctx.createStereoPanner();
        panner.pan.value = pan;
        panner.connect(destination);
        return panner;
    }

    function buildGraph(ctx) {
        const E = {
            ctx, pans: new Map(), sends: new Map(), harmonyAt: null,
            state: { last: dict({}), combo: 0, seedAt: -9, rev: null, finishAt: -9 },
        };
        E.out = ctx.createGain();
        E.out.connect(ctx.destination);
        const compressor = ctx.createDynamicsCompressor();
        setParam(compressor.threshold, -12);
        setParam(compressor.knee, 10);
        setParam(compressor.ratio, 4);
        setParam(compressor.attack, 0.003);
        setParam(compressor.release, 0.2);
        // Soft ceiling: linear up to 0.7, then a gentle tanh knee that never
        // passes ~0.92, so even a pile-up of effects cannot hard-clip.
        if (ctx.createWaveShaper) {
            const ceiling = ctx.createWaveShaper();
            const curve = new Float32Array(2049);
            for (let i = 0; i < curve.length; i++) {
                const x = (i / 1024) - 1;
                const size = Math.abs(x);
                curve[i] = size <= 0.7 ? x : Math.sign(x) * (0.7 + 0.27 * Math.tanh((size - 0.7) / 0.27));
            }
            ceiling.curve = curve;
            compressor.connect(ceiling);
            ceiling.connect(E.out);
        } else compressor.connect(E.out);
        E.master = ctx.createGain();
        E.master.gain.value = 0.62;
        E.master.connect(compressor);
        E.duck = ctx.createGain();
        E.duck.connect(E.master);
        E.music = ctx.createGain();
        E.music.gain.value = MIX.music;
        E.music.connect(E.duck);
        E.sfx = ctx.createGain();
        E.sfx.gain.value = 1.7;
        E.sfx.connect(E.master);

        // A soft tape-style echo shared by the lead, arps and sparkly effects.
        E.echoIn = ctx.createGain();
        E.delay = ctx.createDelay(1);
        E.delay.delayTime.value = 0.3;
        const tone = ctx.createBiquadFilter();
        tone.type = 'lowpass';
        tone.frequency.value = 2400;
        const feedback = ctx.createGain();
        feedback.gain.value = 0.32;
        const wet = ctx.createGain();
        wet.gain.value = 0.5;
        E.echoIn.connect(E.delay);
        E.delay.connect(tone);
        tone.connect(feedback);
        feedback.connect(E.delay);
        tone.connect(wet);
        wet.connect(E.duck);

        E.arpBus = panned(ctx, -0.22, E.music);
        E.harmBus = panned(ctx, 0.26, E.music);
        E.hatBus = panned(ctx, 0.2, E.music);
        const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const data = noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        E.noise = noise;
        E.waves = { pulse12: pulseWave(ctx, 0.125), pulse25: pulseWave(ctx, 0.25) };
        return E;
    }

    function oscillator(E, wave, frequency, time) {
        const node = E.ctx.createOscillator();
        const periodic = E.waves[wave];
        if (periodic) node.setPeriodicWave(periodic);
        else node.type = wave === 'sine' || wave === 'triangle' || wave === 'sawtooth' ? wave : 'square';
        node.frequency.setValueAtTime(frequency, time);
        return node;
    }

    function noiseSource(E) {
        const node = E.ctx.createBufferSource();
        node.buffer = E.noise;
        node.loop = true;
        return node;
    }

    // Gain that rises to peak, stays there for `level` seconds, then decays
    // exponentially (time constant tau) to silence.
    function envelope(E, time, peak, attack, tau, level = 0) {
        const node = E.ctx.createGain();
        node.gain.setValueAtTime(0, time);
        node.gain.linearRampToValueAtTime(peak, time + attack);
        node.gain.setTargetAtTime(0, time + attack + level, tau);
        return node;
    }

    function freeze(param, time) {
        if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(time);
        else param.cancelScheduledValues(time);
    }

    // ------------------------------------------------------------ instruments
    // A session groups one playthrough's voices so pausing or switching tunes
    // can silence everything already queued with a single fade.
    function openSession(E, tune) {
        const ctx = E.ctx;
        const gain = (destination, value = 1) => {
            const node = ctx.createGain();
            node.gain.value = value;
            node.connect(destination);
            return node;
        };
        const filter = (type, frequency, destination, q) => {
            const node = ctx.createBiquadFilter();
            node.type = type;
            node.frequency.value = frequency;
            if (q !== undefined) node.Q.value = q;
            node.connect(destination);
            return node;
        };
        const S = {
            out: gain(E.music), echo: gain(E.echoIn, tune.def.echo ?? 0.2),
            arp: gain(E.arpBus), harm: gain(E.harmBus), hat: gain(E.hatBus),
        };
        S.bass = filter('lowpass', 2400, S.out);
        S.snare = filter('highpass', 1000, S.out);
        S.tick = filter('bandpass', 3200, S.out, 0.9);
        S.hats = filter('highpass', 7000, S.hat);
        S.cymbal = filter('highpass', 3600, S.hat);
        E.delay.delayTime.setValueAtTime(Math.min(0.9, tune.stepDur * 3), ctx.currentTime);
        return S;
    }

    function closeSession(E, S, fade) {
        const now = E.ctx.currentTime;
        const nodes = [S.out, S.echo, S.arp, S.harm, S.hat];
        for (const node of nodes) {
            freeze(node.gain, now);
            node.gain.setTargetAtTime(0, now, fade);
        }
        if (typeof setTimeout === 'function') {
            setTimeout(() => nodes.forEach((node) => node.disconnect()), 400 + fade * 6000);
        }
    }

    function leadNote(E, S, note, time, duration, [wave, volume, vibrato], destination = S.out, echo = true) {
        const frequency = mtof(note);
        const end = time + Math.max(0.04, duration);
        const peak = volume * Math.min(1, (700 / frequency) ** 0.35);
        const voice = oscillator(E, wave, frequency, time);
        const amp = E.ctx.createGain();
        amp.gain.setValueAtTime(0, time);
        amp.gain.linearRampToValueAtTime(peak, time + 0.006);
        amp.gain.setTargetAtTime(peak * 0.66, time + 0.006, 0.1);
        amp.gain.setTargetAtTime(0, end, 0.03);
        voice.connect(amp);
        amp.connect(destination);
        if (echo) amp.connect(S.echo);
        if (vibrato && duration > 0.22) {
            const lfo = oscillator(E, 'sine', 5.6, time);
            const depth = E.ctx.createGain();
            depth.gain.setValueAtTime(0, time);
            depth.gain.linearRampToValueAtTime(0, time + 0.12);
            depth.gain.linearRampToValueAtTime(vibrato, time + 0.32);
            lfo.connect(depth);
            depth.connect(voice.detune);
            lfo.start(time);
            lfo.stop(end + 0.2);
        }
        voice.start(time);
        voice.stop(end + 0.2);
    }

    // Triangle body for weight plus a pulse layer whose harmonics carry the
    // bass line on small speakers that cannot play the fundamental.
    function bassNote(E, S, note, time, duration, volume) {
        const frequency = mtof(note);
        const end = time + Math.max(0.04, duration);
        const level = MIX.bass * volume;
        const amp = E.ctx.createGain();
        amp.gain.setValueAtTime(0, time);
        amp.gain.linearRampToValueAtTime(0.24 * level, time + 0.004);
        amp.gain.setTargetAtTime(0.17 * level, time + 0.004, 0.12);
        amp.gain.setTargetAtTime(0, end, 0.02);
        amp.connect(S.bass);
        const body = oscillator(E, 'triangle', frequency, time);
        body.connect(amp);
        const buzz = oscillator(E, 'pulse25', frequency, time);
        const blend = E.ctx.createGain();
        blend.gain.value = MIX.buzz;
        buzz.connect(blend);
        blend.connect(amp);
        for (const node of [body, buzz]) {
            node.start(time);
            node.stop(end + 0.15);
        }
    }

    function arpNote(E, S, note, time, duration, def, voices) {
        const frequency = mtof(note);
        if (def.arpWave === 'bell') {
            const volume = (def.arpVol ?? MIX.bell) / Math.sqrt(voices);
            const amp = envelope(E, time, volume * 1.5, 0.002, 0.16);
            const body = oscillator(E, 'sine', frequency, time);
            const glint = oscillator(E, 'sine', frequency * 4, time);
            const glintAmp = envelope(E, time, 0.18, 0.001, 0.04);
            body.connect(amp);
            glint.connect(glintAmp);
            glintAmp.connect(amp);
            amp.connect(S.arp);
            amp.connect(S.echo);
            for (const node of [body, glint]) {
                node.start(time);
                node.stop(time + 1);
            }
            return;
        }
        const volume = (def.arpVol ?? MIX.arp) / Math.sqrt(voices);
        const amp = envelope(E, time, volume, 0.003, Math.min(0.17, duration * 0.5 + 0.05));
        const voice = oscillator(E, 'pulse12', frequency, time);
        voice.connect(amp);
        amp.connect(S.arp);
        voice.start(time);
        voice.stop(time + duration + 0.6);
    }

    // Sub thump, a mid "punch" a phone speaker can play, and a short
    // band-passed noise tick so the beat survives without any bass.
    function kick(E, S, time, velocity) {
        const body = oscillator(E, 'sine', 190, time);
        body.frequency.exponentialRampToValueAtTime(48, time + 0.11);
        const amp = envelope(E, time, MIX.kick * velocity, 0.002, 0.07);
        body.connect(amp);
        amp.connect(S.out);
        body.start(time);
        body.stop(time + 0.45);
        const punch = oscillator(E, 'triangle', 330, time);
        punch.frequency.exponentialRampToValueAtTime(110, time + 0.05);
        const punchAmp = envelope(E, time, MIX.kickPunch * velocity, 0.001, 0.022);
        punch.connect(punchAmp);
        punchAmp.connect(S.out);
        punch.start(time);
        punch.stop(time + 0.18);
        const tick = noiseSource(E);
        const tickAmp = envelope(E, time, MIX.kickTick * velocity, 0.001, 0.006);
        tick.connect(tickAmp);
        tickAmp.connect(S.tick);
        tick.start(time, Math.random() * 0.5);
        tick.stop(time + 0.06);
    }

    function snare(E, S, time, velocity) {
        const level = MIX.snare * velocity;
        const hiss = noiseSource(E);
        const amp = envelope(E, time, 0.24 * level, 0.001, 0.05);
        hiss.connect(amp);
        amp.connect(S.snare);
        hiss.start(time, Math.random() * 0.5);
        hiss.stop(time + 0.4);
        const body = oscillator(E, 'triangle', 240, time);
        body.frequency.exponentialRampToValueAtTime(165, time + 0.05);
        const bodyAmp = envelope(E, time, 0.12 * level, 0.001, 0.03);
        body.connect(bodyAmp);
        bodyAmp.connect(S.out);
        body.start(time);
        body.stop(time + 0.25);
    }

    function hat(E, S, time, velocity, open) {
        const hiss = noiseSource(E);
        const amp = envelope(E, time, 0.075 * MIX.hat * velocity, 0.001, open ? 0.06 : 0.014);
        hiss.connect(amp);
        amp.connect(S.hats);
        hiss.start(time, Math.random() * 0.5);
        hiss.stop(time + (open ? 0.5 : 0.15));
    }

    function crash(E, S, time) {
        const hiss = noiseSource(E);
        const amp = envelope(E, time, 0.12, 0.002, 0.42);
        hiss.connect(amp);
        amp.connect(S.cymbal);
        hiss.start(time, Math.random() * 0.5);
        hiss.stop(time + 2.6);
    }

    function playStep(E, S, tune, index, start) {
        const cell = tune.steps[index];
        const step = tune.stepDur;
        const time = tune.swing && index % 4 === 2 ? start + tune.swing * step : start;
        const def = tune.def;
        if (cell.crash) crash(E, S, time);
        if (cell.k) kick(E, S, time, cell.k);
        if (cell.s) snare(E, S, time, cell.s);
        if (cell.h) hat(E, S, time, Math.abs(cell.h), cell.h < 0);
        if (cell.bass) bassNote(E, S, cell.bass.notes[0], time, cell.bass.len * step * 0.9, def.bassVol ?? 1);
        if (cell.arp) for (const note of cell.arp.notes) arpNote(E, S, note, time, cell.arp.len * step, def, cell.arp.notes.length);
        const [wave, volume, vibrato] = def.lead;
        if (cell.lead) leadNote(E, S, cell.lead.n, time, cell.lead.len * step * 0.94, [wave, volume * MIX.lead, vibrato]);
        if (cell.harm) {
            const level = volume * MIX.lead * MIX.harm * (def.harm ?? 1);
            leadNote(E, S, cell.harm.n, time, cell.harm.len * step * 0.9, ['pulse12', level, vibrato * 0.6], S.harm, false);
        }
    }

    // keep: how many queued steps to remember for harmony lookups (offline
    // renders queue a whole tune at once, so they keep everything).
    function createSequencer(E, keep = 24) {
        let name = null;
        let tune = null;
        let step = 0;
        let next = 0;
        let session = null;
        let done = true;
        // The last steps queued, so effects can ask which chord is sounding.
        const recent = [];

        function release(fade) {
            if (session) closeSession(E, session, fade);
            session = null;
        }

        E.harmonyAt = (time) => {
            if (!tune) return null;
            let found = recent[0];
            for (const entry of recent) {
                if (entry.time <= time + 0.02) found = entry;
                else break;
            }
            const chord = found ? found.cell.chord : tune.steps[0].chord;
            return { tonic: tune.home.tonic, mode: tune.home.mode, chord: chord.pcs, root: pc(chord.root + (tune.def.key || 0)) };
        };

        return {
            get name() { return name; },
            get done() { return done; },
            // `delay` holds the first note back (seconds), e.g. so the
            // results jingle follows the finish sting instead of covering it.
            load(tuneName, delay = 0) {
                release(0.05);
                name = tuneName;
                tune = tuneFor(tuneName);
                step = 0;
                next = delay > 0 ? E.ctx.currentTime + delay : 0;
                done = !tune;
                recent.length = 0;
            },
            // Silences queued notes and steps back so a resume replays them.
            pause() {
                if (!tune) return;
                release(0.012);
                const ahead = Math.max(0, Math.round((next - E.ctx.currentTime) / tune.stepDur));
                const crossesLoop = tune.loop && step >= tune.loopStep && step - ahead < tune.loopStep;
                if (step >= ahead && !crossesLoop) step -= ahead;
                next = 0;
            },
            schedule(until) {
                if (!tune || done) return;
                if (!session) session = openSession(E, tune);
                const now = E.ctx.currentTime;
                if (next < now) next = now + 0.03;
                while (next < until) {
                    playStep(E, session, tune, step, next);
                    recent.push({ time: next, cell: tune.steps[step] });
                    if (recent.length > keep) recent.shift();
                    next += tune.stepDur;
                    step++;
                    if (step >= tune.steps.length) {
                        if (!tune.loop) {
                            done = true;
                            break;
                        }
                        step = tune.loopStep;
                    }
                }
            },
        };
    }

    // ---------------------------------------------------------- sound effects
    // Shared, cached routing so effects do not build a panner or echo send
    // per voice: pans snap to fifths, echo sends to the amounts in use.
    function cachedBus(E, store, key, make) {
        let bus = E[store].get(key);
        if (!bus) {
            bus = make();
            E[store].set(key, bus);
        }
        return bus;
    }

    function voiceOut(E, amp, { echo = 0, pan = 0, panTo = null, time = 0, duration = 0, out = null }) {
        const ctx = E.ctx;
        const snapped = Math.round(pan * 5) / 5;
        let target = E.sfx;
        if (out) {
            // Routed into a caller's node (the rev whine's fade-out gain).
            target = out;
        } else if (panTo !== null && ctx.createStereoPanner) {
            target = ctx.createStereoPanner();
            target.pan.setValueAtTime(pan, time);
            target.pan.linearRampToValueAtTime(panTo, time + duration);
            target.connect(E.sfx);
        } else if (snapped && ctx.createStereoPanner) {
            target = cachedBus(E, 'pans', snapped, () => {
                const node = ctx.createStereoPanner();
                node.pan.value = snapped;
                node.connect(E.sfx);
                return node;
            });
        }
        amp.connect(target);
        if (echo) {
            amp.connect(cachedBus(E, 'sends', echo, () => {
                const node = ctx.createGain();
                node.gain.value = echo;
                node.connect(E.echoIn);
                return node;
            }));
        }
    }

    // A pitched blip that glides from f0 to f1.
    function blip(E, options) {
        const { wave, f0, f1 = f0, time, duration, volume, sustain = 0.3, attack = 0.004, glide = duration } = options;
        const voice = oscillator(E, wave, f0, time);
        if (f1 !== f0) voice.frequency.exponentialRampToValueAtTime(f1, time + glide);
        const amp = envelope(E, time, volume, attack, (duration * (1 - sustain)) / 3, duration * sustain);
        voice.connect(amp);
        voiceOut(E, amp, options);
        voice.start(time);
        voice.stop(time + attack + duration * 2 + 0.05);
        return voice;
    }

    // Filtered noise: whooshes, thuds and scrapes. fm makes the filter rise then fall.
    function whoosh(E, options) {
        const { time, duration, volume, type = 'bandpass', f0, f1 = f0, fm = 0, q = 1, sustain = 0.3, attack = 0.01, trem = 0 } = options;
        const ctx = E.ctx;
        const hiss = noiseSource(E);
        const filter = ctx.createBiquadFilter();
        filter.type = type;
        filter.Q.value = q;
        filter.frequency.setValueAtTime(f0, time);
        if (fm) {
            filter.frequency.exponentialRampToValueAtTime(fm, time + duration * 0.45);
            filter.frequency.exponentialRampToValueAtTime(f1, time + duration);
        } else if (f1 !== f0) filter.frequency.exponentialRampToValueAtTime(f1, time + duration);
        const amp = envelope(E, time, volume, attack, (duration * (1 - sustain)) / 3, duration * sustain);
        hiss.connect(filter);
        const stop = time + attack + duration * 2 + 0.05;
        if (trem) {
            const chop = ctx.createGain();
            chop.gain.value = 0.5;
            const lfo = oscillator(E, 'sine', trem, time);
            const depth = ctx.createGain();
            depth.gain.value = 0.5;
            lfo.connect(depth);
            depth.connect(chop.gain);
            filter.connect(chop);
            chop.connect(amp);
            lfo.start(time);
            lfo.stop(stop);
        } else filter.connect(amp);
        voiceOut(E, amp, options);
        hiss.start(time, Math.random() * 0.5);
        hiss.stop(stop);
    }

    // Pitch wobble (boing / wah) on a running oscillator.
    function wobble(E, voice, time, duration, rate, cents) {
        const lfo = oscillator(E, 'sine', rate, time);
        const depth = E.ctx.createGain();
        depth.gain.setValueAtTime(cents, time);
        depth.gain.linearRampToValueAtTime(cents * 0.15, time + duration);
        lfo.connect(depth);
        depth.connect(voice.detune);
        lfo.start(time);
        lfo.stop(time + duration * 2 + 0.05);
    }

    // A glassy two-layer ding.
    function chime(E, note, time, volume, duration = 0.25, echo = 0, pan = 0) {
        const frequency = mtof(note);
        blip(E, { wave: 'sine', f0: frequency, time, duration, volume, sustain: 0, attack: 0.002, echo, pan });
        blip(E, { wave: 'pulse12', f0: frequency * 2, time, duration: duration * 0.5, volume: volume * 0.22, sustain: 0, attack: 0.002, pan });
    }

    // A seed "bling": a sine body with a pulse edge, so a pickup cuts
    // through the lead without being loud.
    function bling(E, note, time, volume, duration, echo = 0) {
        const frequency = mtof(note);
        blip(E, { wave: 'sine', f0: frequency, time, duration, volume, sustain: 0, attack: 0.002, echo });
        blip(E, { wave: 'pulse25', f0: frequency, time, duration: duration * 0.6, volume: volume * 0.4, sustain: 0, attack: 0.002 });
    }

    // The mid-range layers that let an impact read on a phone speaker: a
    // short band-passed noise crunch and a pitched triangle knock.
    function crunch(E, time, frequency, duration, volume, pan = 0) {
        whoosh(E, { time, duration, volume, f0: frequency, f1: frequency * 0.55, q: 1.3, sustain: 0, attack: 0.001, pan });
    }

    function knock(E, time, f0, f1, duration, volume) {
        blip(E, { wave: 'triangle', f0, f1, time, duration, volume, sustain: 0.1, attack: 0.002, glide: duration * 0.8 });
    }

    function duck(E, time, depth, length) {
        const gain = E.duck.gain;
        freeze(gain, time);
        gain.setTargetAtTime(depth, time, 0.02);
        gain.setTargetAtTime(1, time + length, 0.22);
    }

    function stopRev(E, time) {
        const rev = E.state.rev;
        E.state.rev = null;
        if (!rev || rev.end <= time) return;
        freeze(rev.out.gain, time);
        rev.out.gain.setTargetAtTime(0, time, 0.025);
        for (const node of rev.nodes) {
            try {
                node.stop(time + 0.2);
            } catch {
                // Older engines refuse a second stop(); the fade above already silences it.
            }
        }
    }

    // Seed pickups climb an 8-rung pentatonic ladder in the music's key,
    // from the 5th up to the tonic two octaves above, then start over. A
    // pause longer than SEED_GAP (the end of a seed line) resets it.
    const SEED_GAP = 0.35;
    const SEED_SPACING = 0.055;
    const PENTA_MAJOR = [0, 2, 4, 7, 9];
    const PENTA_MINOR = [0, 3, 5, 7, 10];

    const SFX = dict({
        jump(E, time) {
            const f = vary(1);
            blip(E, { wave: 'pulse25', f0: 290 * f, f1: 760 * f, time, duration: 0.15, volume: 0.15, sustain: 0.25, glide: 0.11 });
            blip(E, { wave: 'triangle', f0: 145 * f, f1: 380 * f, time, duration: 0.15, volume: 0.19, sustain: 0.25, glide: 0.11 });
        },
        land(E, time, event) {
            const power = clamp(event.power ?? 0.5, 0.25, 1);
            const f = vary(1);
            blip(E, { wave: 'sine', f0: 150 * f, f1: 52, time, duration: 0.1, volume: 0.26 * power, sustain: 0.1 });
            knock(E, time, 420 * f, 150 * f, 0.07, 0.36 * (0.5 + power * 0.5));
            crunch(E, time, 2000 * f, 0.06, 1.3 * (0.4 + power * 0.6));
        },
        whirl(E, time) {
            whoosh(E, { time, duration: 0.34, volume: 0.8, f0: 500, fm: 3200, f1: 900, q: 2.2, sustain: 0.35, attack: 0.03, trem: 26 });
            blip(E, { wave: 'pulse12', f0: 260, f1: 640, time, duration: 0.3, volume: 0.09, sustain: 0.3 });
        },
        spring(E, time) {
            const voice = blip(E, { wave: 'triangle', f0: 190, f1: 880, time, duration: 0.42, volume: 0.22, sustain: 0.35, glide: 0.13 });
            wobble(E, voice, time + 0.1, 0.35, 19, 70);
            blip(E, { wave: 'pulse25', f0: 380, f1: 1760, time, duration: 0.2, volume: 0.04, sustain: 0.2, glide: 0.13 });
        },
        // Little Devil's safety net over a pit: a soft rope thump as it sags,
        // then a rubbery boing up and a friendly ding in key at the top.
        net(E, time) {
            blip(E, { wave: 'sine', f0: 170, f1: 70, time, duration: 0.1, volume: 0.24, sustain: 0.1 });
            whoosh(E, { time, duration: 0.09, volume: 0.35, type: 'lowpass', f0: 700, f1: 250, q: 0.8, sustain: 0.1, attack: 0.003 });
            const voice = blip(E, { wave: 'triangle', f0: 150, f1: 640, time: time + 0.06, duration: 0.38, volume: 0.2, sustain: 0.3, glide: 0.2 });
            wobble(E, voice, time + 0.12, 0.32, 13, 60);
            const [top] = chordTones(harmony(E, time + 0.24), 79, 1);
            chime(E, top, time + 0.24, 0.07, 0.25, 0.2);
        },
        boost(E, time) {
            blip(E, { wave: 'pulse25', f0: 240, f1: 960, time, duration: 0.24, volume: 0.13, sustain: 0.3, glide: 0.2 });
            whoosh(E, { time, duration: 0.3, volume: 0.45, f0: 600, f1: 3500, q: 0.9, sustain: 0.2, attack: 0.02 });
            const h = harmony(E, time);
            chordTones(h, 79, 4).forEach((note, i) => chime(E, note, time + 0.05 + i * 0.035, 0.05, 0.18));
        },
        // Enemy defeated: a crunchy burst, a bright pitched pop and a ding,
        // between a jump and a spring in loudness.
        pop(E, time) {
            const f = vary(1, 0.05);
            crunch(E, time, 2100 * f, 0.07, 1.05);
            whoosh(E, { time, duration: 0.06, volume: 0.4, type: 'lowpass', f0: 900, sustain: 0, attack: 0.001 });
            blip(E, { wave: 'pulse25', f0: 520 * f, f1: 1500 * f, time, duration: 0.09, volume: 0.22, sustain: 0.15, glide: 0.05 });
            blip(E, { wave: 'sine', f0: 260 * f, f1: 90, time, duration: 0.08, volume: 0.22, sustain: 0.1 });
            const [note] = chordTones(harmony(E, time + 0.05), 86, 1);
            chime(E, note, time + 0.05, 0.09, 0.22, 0.15);
        },
        bump(E, time) {
            const f = vary(1);
            blip(E, { wave: 'pulse25', f0: 210 * f, f1: 95, time, duration: 0.13, volume: 0.09, sustain: 0.2 });
            blip(E, { wave: 'triangle', f0: 130 * f, f1: 60, time, duration: 0.14, volume: 0.2, sustain: 0.2 });
            knock(E, time, 360 * f, 140, 0.08, 0.3);
            crunch(E, time, 1200 * f, 0.06, 1.15);
        },
        respawn(E, time) {
            const h = harmony(E, time);
            chordTones(h, 72, 5).forEach((note, i) => {
                chime(E, note, time + i * 0.055, 0.09, 0.3, 0.25);
                blip(E, { wave: 'pulse12', f0: mtof(note), time: time + i * 0.055, duration: 0.08, volume: 0.035, sustain: 0.4 });
            });
            whoosh(E, { time, duration: 0.4, volume: 0.06, f0: 2000, f1: 5000, q: 0.7, sustain: 0.3, attack: 0.1 });
        },
        seed(E, wanted) {
            const state = E.state;
            if (wanted - state.seedAt > SEED_GAP) state.combo = 0;
            const time = Math.max(wanted, state.seedAt + SEED_SPACING);
            // A burst of pickups in one instant plays as a quick run of up to
            // three notes; the rest merge into it.
            if (time - wanted > 0.12) return;
            const h = harmony(E, time);
            const penta = MINOR_MODES.has(h.mode) ? PENTA_MINOR : PENTA_MAJOR;
            const rung = state.combo % 8;
            const index = 3 + rung;
            const note = fit(h, placed(h.tonic, 67) + penta[index % 5] + 12 * Math.floor(index / 5));
            // The first seed of a line rings out; the run after it stays soft
            // so a long line never drowns the music.
            const first = state.combo === 0;
            state.combo++;
            state.seedAt = time;
            if (rung === 7) {
                // Top of the ladder: a brighter ding with a little echo.
                bling(E, note, time, 0.068, 0.28, 0.2);
                chime(E, note + 12, time + 0.03, 0.02, 0.18);
            } else bling(E, note, time, first ? 0.085 : 0.056, first ? 0.16 : 0.12);
        },
        gem(E, time) {
            duck(E, time, 0.35, 0.7);
            const h = harmony(E, time);
            chordTones(h, 81, 4).forEach((note, i) => chime(E, note, time + i * 0.06, 0.09, 0.5, 0.3));
            for (const note of chordTones(h, 69, 3)) {
                const voice = blip(E, { wave: 'pulse25', f0: mtof(note), time: time + 0.24, duration: 0.55, volume: 0.04, sustain: 0.4, echo: 0.3 });
                wobble(E, voice, time + 0.3, 0.5, 6, 14);
            }
            whoosh(E, { time, duration: 0.6, volume: 0.03, type: 'highpass', f0: 5000, f1: 9000, sustain: 0.3, attack: 0.05 });
        },
        // "Ding-DING": the 5th of the chord sounding, then its root.
        checkpoint(E, time) {
            const h = harmony(E, time);
            const top = placed(h.root, 79);
            const [low] = chordTones(h, top - 7, 1);
            duck(E, time, 0.6, 0.45);
            blip(E, { wave: 'pulse25', f0: mtof(low), time, duration: 0.1, volume: 0.13, sustain: 0.6 });
            const voice = blip(E, { wave: 'pulse25', f0: mtof(top), time: time + 0.1, duration: 0.45, volume: 0.13, sustain: 0.45, echo: 0.3 });
            wobble(E, voice, time + 0.2, 0.4, 6, 15);
            const [sparkle] = chordTones(h, top + 5, 1);
            chime(E, sparkle, time + 0.1, 0.08, 0.5, 0.3);
        },
        // The goal sting: a rising arpeggio and a held chord in the level's
        // bright key, over a boom and a cymbal.
        finish(E, time) {
            E.state.finishAt = time;
            duck(E, time, 0.15, 1.4);
            const tonic = brightTonic(harmony(E, time));
            const root = placed(tonic, 67);
            [0, 4, 7, 12].forEach((step, i) => blip(E, { wave: 'pulse25', f0: mtof(root + step), time: time + i * 0.07, duration: 0.08, volume: 0.1, sustain: 0.7 }));
            for (const step of [12, 16, 19]) {
                const voice = blip(E, { wave: 'pulse25', f0: mtof(root + step), time: time + 0.28, duration: 1, volume: 0.055, sustain: 0.5, echo: 0.25 });
                wobble(E, voice, time + 0.45, 0.8, 5.5, 16);
            }
            blip(E, { wave: 'triangle', f0: mtof(placed(tonic, 43)), time: time + 0.28, duration: 0.9, volume: 0.22, sustain: 0.5 });
            blip(E, { wave: 'sine', f0: 160, f1: 45, time: time + 0.28, duration: 0.18, volume: 0.3, sustain: 0.1 });
            knock(E, time + 0.28, 380, 130, 0.09, 0.16);
            whoosh(E, { time: time + 0.28, duration: 1.2, volume: 0.12, type: 'highpass', f0: 3600, sustain: 0, attack: 0.002 });
        },
        skid(E, time) {
            whoosh(E, { time, duration: 0.2, volume: 0.7, f0: vary(2400), f1: 1500, q: 3, sustain: 0.5, trem: 34 });
            whoosh(E, { time, duration: 0.16, volume: 0.18, f0: 900, f1: 600, q: 1.5, sustain: 0.3 });
        },
        // Curling into a ball: a rising spin whoosh with a quick chirp.
        ball(E, time) {
            const f = vary(1);
            blip(E, { wave: 'pulse12', f0: 200 * f, f1: 720 * f, time, duration: 0.12, volume: 0.25, sustain: 0.2, glide: 0.09 });
            whoosh(E, { time, duration: 0.24, volume: 0.75, f0: 700, f1: 2600, q: 2, sustain: 0.25, attack: 0.012, trem: 30 });
        },
        // Rising whine while the Rev-Whirl charges. At full charge it pings and
        // settles into a quieter throbbing idle that holds until release (or a
        // jump, hit, spring, respawn...) cuts it; 10 s is only a safety stop.
        rev(E, time) {
            stopRev(E, time);
            const ctx = E.ctx;
            const charged = time + 0.8;
            const end = time + 10;
            const voice = oscillator(E, 'pulse25', 150, time);
            voice.frequency.exponentialRampToValueAtTime(560, charged);
            const tone = ctx.createBiquadFilter();
            tone.type = 'lowpass';
            tone.frequency.setValueAtTime(500, time);
            tone.frequency.exponentialRampToValueAtTime(3200, charged);
            tone.frequency.setTargetAtTime(1800, charged, 0.2);
            const body = ctx.createGain();
            body.gain.setValueAtTime(0, time);
            body.gain.linearRampToValueAtTime(0.1, time + 0.05);
            body.gain.setValueAtTime(0.1, charged);
            body.gain.setTargetAtTime(0.055, charged, 0.15);
            body.gain.setTargetAtTime(0, end - 0.5, 0.12);
            const throb = ctx.createGain();
            throb.gain.value = 1;
            const lfo = oscillator(E, 'sine', 9, time);
            const depth = ctx.createGain();
            depth.gain.value = 25;
            lfo.connect(depth);
            depth.connect(voice.detune);
            const pulse = oscillator(E, 'sine', 7, time);
            const pulseDepth = ctx.createGain();
            pulseDepth.gain.setValueAtTime(0, time);
            pulseDepth.gain.setValueAtTime(0, charged);
            pulseDepth.gain.linearRampToValueAtTime(0.35, charged + 0.25);
            pulse.connect(pulseDepth);
            pulseDepth.connect(throb.gain);
            const out = ctx.createGain();
            voice.connect(tone);
            tone.connect(body);
            body.connect(throb);
            throb.connect(out);
            out.connect(E.sfx);
            for (const node of [voice, lfo, pulse]) {
                node.start(time);
                node.stop(end);
            }
            E.state.rev = { out, nodes: [voice, lfo, pulse], end };
            blip(E, { wave: 'triangle', f0: 320, f1: 640, time, duration: 0.06, volume: 0.12, sustain: 0.2 });
            // Fully charged: a ping in key, routed through the whine's fade so
            // an early release silences it.
            const [ping] = chordTones(harmony(E, charged), 84, 1);
            blip(E, { wave: 'sine', f0: mtof(ping), time: charged, duration: 0.2, volume: 0.13, sustain: 0, attack: 0.002, out });
            blip(E, { wave: 'pulse12', f0: mtof(ping + 12), time: charged, duration: 0.08, volume: 0.03, sustain: 0, attack: 0.002, out });
        },
        release(E, time, event) {
            const power = clamp(event.power ?? 0.7, 0.3, 1);
            blip(E, { wave: 'pulse25', f0: 190, f1: 1300 + 500 * power, time, duration: 0.24, volume: 0.1, sustain: 0.3, glide: 0.18 });
            whoosh(E, { time, duration: 0.32, volume: 0.42 * power, f0: 500, f1: 5000, q: 1.2, sustain: 0.25 });
            blip(E, { wave: 'sine', f0: 140, f1: 45, time, duration: 0.2, volume: 0.26, sustain: 0.1 });
            knock(E, time, 400, 120, 0.08, 0.16);
            crunch(E, time, 1500, 0.05, 0.45 * power);
        },
        loop(E, time) {
            whoosh(E, { time, duration: 0.8, volume: 0.5, f0: 350, fm: 2600, f1: 500, q: 1.6, sustain: 0.2, attack: 0.3, pan: -0.7, panTo: 0.7 });
            blip(E, { wave: 'triangle', f0: 260, f1: 620, time, duration: 0.7, volume: 0.05, sustain: 0.4, glide: 0.35, attack: 0.2 });
        },
        ramp(E, time) {
            blip(E, { wave: 'triangle', f0: 300, f1: 1150, time, duration: 0.3, volume: 0.18, sustain: 0.3, glide: 0.22 });
            blip(E, { wave: 'pulse12', f0: 600, f1: 2300, time, duration: 0.22, volume: 0.04, sustain: 0.3, glide: 0.18 });
            whoosh(E, { time, duration: 0.3, volume: 0.2, f0: 700, f1: 3000, q: 0.8, sustain: 0.2, attack: 0.03 });
        },
        hurt(E, time) {
            duck(E, time, 0.4, 0.55);
            const voice = blip(E, { wave: 'pulse25', f0: 620, f1: 150, time, duration: 0.45, volume: 0.11, sustain: 0.4 });
            wobble(E, voice, time, 0.45, 14, 90);
            blip(E, { wave: 'sine', f0: 120, f1: 48, time, duration: 0.16, volume: 0.28, sustain: 0.1 });
            knock(E, time, 340, 110, 0.1, 0.2);
            crunch(E, time, 1300, 0.07, 0.6);
        },
        // Seeds flying loose: a falling cascade of chord tones, scattered
        // across the stereo field.
        scatter(E, time, event) {
            const count = clamp(Math.round(event.count ?? 8), 3, 8);
            const notes = chordTones(harmony(E, time), 74, count).reverse();
            // One oscillator per note keeps a hit (hurt + scatter + shake in a
            // single frame) cheap on phones.
            notes.forEach((note, i) => {
                const at = time + 0.05 + i * 0.038;
                blip(E, { wave: 'triangle', f0: mtof(note), time: at, duration: 0.16, volume: 0.12, sustain: 0, attack: 0.002, pan: (Math.random() * 2 - 1) * 0.8 });
            });
        },
        // Screen shake: a low rumble. It nearly always lands with a release,
        // hit or hard landing, so it stays a supporting layer.
        shake(E, time, event) {
            const power = clamp(event.power ?? 0.5, 0, 1);
            if (power < 0.15) return;
            blip(E, { wave: 'sine', f0: 85, f1: 36, time, duration: 0.25, volume: 0.2 * power, sustain: 0.1 });
            knock(E, time, 300, 90, 0.12, 0.45 * power);
            whoosh(E, { time, duration: 0.16, volume: 1.4 * power, type: 'lowpass', f0: 900, f1: 300, q: 0.8, sustain: 0.1, attack: 0.003 });
        },
        // Menu sounds for the title screen and maps.
        select(E, time) {
            const [note] = chordTones(harmony(E, time), 83, 1);
            blip(E, { wave: 'pulse12', f0: mtof(note), time, duration: 0.05, volume: 0.13, sustain: 0.4 });
            blip(E, { wave: 'triangle', f0: mtof(note), time, duration: 0.05, volume: 0.15, sustain: 0.4 });
        },
        start(E, time) {
            const h = harmony(E, time);
            const top = placed(h.root, 79);
            const [low] = chordTones(h, top - 7, 1);
            blip(E, { wave: 'pulse25', f0: mtof(low), time, duration: 0.07, volume: 0.11, sustain: 0.5 });
            blip(E, { wave: 'pulse25', f0: mtof(top), time: time + 0.07, duration: 0.2, volume: 0.11, sustain: 0.4, echo: 0.25 });
            whoosh(E, { time, duration: 0.25, volume: 0.18, f0: 800, f1: 3000, q: 0.9, sustain: 0.2, attack: 0.02 });
        },
        back(E, time) {
            blip(E, { wave: 'pulse12', f0: 660, f1: 440, time, duration: 0.08, volume: 0.12, sustain: 0.3 });
            blip(E, { wave: 'triangle', f0: 660, f1: 440, time, duration: 0.08, volume: 0.13, sustain: 0.3 });
        },
    });
    // Shortest gap between repeats of one effect, so bursts never pile up.
    const COOLDOWN = dict({
        jump: 0.05, land: 0.07, whirl: 0.08, spring: 0.08, boost: 0.1, pop: 0.03, bump: 0.1, respawn: 0.3,
        gem: 0.04, checkpoint: 0.2, finish: 0.5, skid: 0.16, ball: 0.1, rev: 0.05, release: 0.1, loop: 0.3,
        ramp: 0.15, hurt: 0.2, scatter: 0.2, shake: 0.12, select: 0.03, start: 0.2, back: 0.05, net: 0.25,
    });
    // Anything that ends a Rev-Whirl charge cuts the whine.
    const ENDS_REV = new Set(['jump', 'release', 'hurt', 'respawn', 'spring', 'whirl', 'boost', 'ball', 'loop', 'ramp', 'finish']);
    // Seconds after the finish sting before the results jingle comes in.
    const AFTER_FINISH = 0.95;

    // ------------------------------------------------------------- public API
    function createAudio(enabled) {
        let E = null;
        let sequencer = null;
        let current = null; // the tune that should be playing
        let live = false; // whether music should play at all
        let restart = false; // reload `current` from the top on the next sync
        let hold = 0; // a play(true, true) waiting for tick()/music() to name the tune
        let delay = 0; // hold the next tune's first note back (results after the finish sting)
        let timer = 0;
        let muteTimer = 0;

        function stopTimer() {
            if (timer) clearInterval(timer);
            timer = 0;
        }

        function clearHold() {
            if (hold) clearTimeout(hold);
            hold = 0;
        }

        function justFinished() {
            return !!E && E.ctx.currentTime - E.state.finishAt < 0.4;
        }

        function pump() {
            if (!E || !enabled || !live) {
                stopTimer();
                return;
            }
            if (E.ctx.state !== 'running' || (typeof document !== 'undefined' && document.hidden)) return;
            try {
                sequencer.schedule(E.ctx.currentTime + LOOKAHEAD);
            } catch {
                sequencer.load(null);
            }
            if (sequencer.done) stopTimer();
        }

        function sync() {
            if (!E || !enabled || !live || hold) return;
            if (restart || sequencer.name !== current) {
                restart = false;
                const wait = delay;
                delay = 0;
                try {
                    sequencer.load(current, wait);
                    if (wait > 0) {
                        // The finish sting ducked the music; bring it back for
                        // the jingle that follows it.
                        const now = E.ctx.currentTime;
                        freeze(E.duck.gain, now);
                        E.duck.gain.setTargetAtTime(0.2, now, 0.03);
                        E.duck.gain.setTargetAtTime(1, now + wait - 0.1, 0.03);
                    }
                } catch {
                    return;
                }
            }
            if (!timer && !sequencer.done) timer = setInterval(pump, INTERVAL);
        }

        function halt() {
            stopTimer();
            if (!E) return;
            try {
                sequencer.pause();
                stopRev(E, E.ctx.currentTime);
            } catch {
                // Never let audio cleanup break the game.
            }
        }

        function choose(name, again) {
            if (name !== current || again) {
                current = name;
                restart = true;
                if (justFinished()) delay = AFTER_FINISH;
            }
        }

        function wake() {
            if (!enabled) return;
            try {
                if (!E) {
                    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
                    if (!Context) return;
                    let ctx;
                    try {
                        ctx = new Context({ latencyHint: 'interactive' });
                    } catch {
                        ctx = new Context();
                    }
                    E = buildGraph(ctx);
                    sequencer = createSequencer(E);
                }
                const ctx = E.ctx;
                if (ctx.state !== 'running') {
                    // A silent one-sample buffer unlocks audio on older iOS.
                    const unlock = ctx.createBufferSource();
                    unlock.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
                    unlock.connect(ctx.destination);
                    unlock.start(0);
                    const resumed = ctx.resume?.();
                    if (resumed?.catch) resumed.catch(() => {});
                }
                sync();
            } catch {
                // The game also runs where Web Audio is missing or blocked.
            }
        }

        if (typeof document !== 'undefined' && document.addEventListener) {
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) halt();
                else sync();
            });
        }

        return {
            wake,
            // Keeps the world tune for this course playing while the run is live.
            tick(courseIndex) {
                const index = Number.isInteger(courseIndex) && courseIndex >= 0 ? courseIndex : 0;
                const name = TUNES[WORLD[index]] ? WORLD[index] : WORLD[index % 3];
                clearHold();
                choose(name, false);
                if (live && (restart || !timer)) sync();
            },
            // Plays a named tune: 'title', 'map', 'fernfall', 'emberglass',
            // 'cloudcap', 'kelp', 'storm', 'boss' or 'results' (a jingle that
            // plays once and stops). Calling it again with the same name never
            // restarts it, so it is safe every frame; pass { restart: true }
            // (or true) to start over. Anything else stops the music. Right
            // after the finish sting, the new tune waits for the sting to end.
            music(name, options) {
                clearHold();
                if (typeof name !== 'string' || !TUNES[name]) {
                    current = null;
                    live = false;
                    halt();
                    return;
                }
                choose(name, options === true || options?.restart === true);
                live = true;
                sync();
            },
            // event (optional) is the engine event, for its power/count.
            // Event types with no sound (or none yet) are ignored.
            sound(type, event) {
                if (!enabled || !E || E.ctx.state !== 'running') return;
                const effect = SFX[type];
                if (typeof effect !== 'function') return;
                const now = E.ctx.currentTime;
                if (ENDS_REV.has(type)) stopRev(E, now);
                const last = E.state.last[type];
                if (last !== undefined && now - last < (COOLDOWN[type] ?? 0)) return;
                E.state.last[type] = now;
                try {
                    effect(E, now + 0.005, event && typeof event === 'object' ? event : {});
                } catch {
                    // A missing node type on an old browser only costs that one sound.
                }
            },
            // play(false) pauses; play(true) resumes. play(true, true) restarts
            // from the top: the game names the course tune with tick() on its
            // next frame, so the restart waits briefly for that rather than
            // replaying the previous course's tune for a frame. play(false)
            // straight after the finish sting plays the results jingle.
            play(active, reset = false) {
                clearHold();
                live = !!active;
                if (!live) {
                    if (justFinished()) {
                        live = true;
                        choose('results', true);
                        sync();
                        return;
                    }
                    halt();
                    return;
                }
                if (reset) {
                    restart = true;
                    if (typeof setTimeout === 'function') {
                        hold = setTimeout(() => {
                            hold = 0;
                            // No tick came: restart the tune we have, unless it
                            // is a jingle that already had its moment.
                            if (TUNES[current]?.loop >= 0) sync();
                        }, 300);
                        return;
                    }
                }
                sync();
            },
            toggle(active) {
                enabled = !!active;
                clearTimeout(muteTimer);
                try {
                    if (enabled) {
                        wake();
                        if (E) {
                            freeze(E.out.gain, E.ctx.currentTime);
                            E.out.gain.setTargetAtTime(1, E.ctx.currentTime, 0.03);
                        }
                        sync();
                        return;
                    }
                    halt();
                    if (!E) return;
                    freeze(E.out.gain, E.ctx.currentTime);
                    E.out.gain.setTargetAtTime(0, E.ctx.currentTime, 0.02);
                    // Muted for a moment: park the audio thread entirely.
                    muteTimer = setTimeout(() => {
                        if (enabled || E.ctx.state !== 'running' || !E.ctx.suspend) return;
                        E.ctx.suspend().catch(() => {});
                    }, 200);
                } catch {
                    // Muting must never throw.
                }
            },
        };
    }

    // Private test hook: renders a tune and/or effects offline so tests can
    // measure levels without speakers. Resolves to { sampleRate, channels }.
    // Effects follow the live rules (cooldowns, rev cut-offs) and hear the
    // tune's chords, since offline the whole tune is queued up front.
    async function renderForTest({ tune = null, sfx = [], seconds = 8, sampleRate = 44100 } = {}) {
        const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
        const ctx = new Offline(2, Math.ceil(seconds * sampleRate), sampleRate);
        const E = buildGraph(ctx);
        if (tune) {
            const sequencer = createSequencer(E, Infinity);
            sequencer.load(tune);
            sequencer.schedule(seconds);
        }
        const events = sfx.map((event) => ({ ...event, at: event.at ?? 0.05 })).sort((a, b) => a.at - b.at);
        for (const event of events) {
            const effect = SFX[event.type];
            if (typeof effect !== 'function') continue;
            if (ENDS_REV.has(event.type)) stopRev(E, event.at);
            const last = E.state.last[event.type];
            if (last !== undefined && event.at - last < (COOLDOWN[event.type] ?? 0)) continue;
            E.state.last[event.type] = event.at;
            effect(E, event.at, event);
        }
        const buffer = await ctx.startRendering();
        const channels = [];
        for (let i = 0; i < buffer.numberOfChannels; i++) channels.push(buffer.getChannelData(i));
        return { sampleRate, channels };
    }
    renderForTest.compile = tuneFor;
    renderForTest.tunes = Object.keys(TUNES);
    renderForTest.effects = Object.keys(SFX);
    renderForTest.mix = MIX;

    R.createAudio = createAudio;
    Object.defineProperty(R, '__renderAudioForTest', { value: renderForTest, configurable: true });
    if (typeof module !== 'undefined' && module.exports) module.exports = R;
})();
