import { Capacitor } from '@capacitor/core';
import { dropInTiming, FINALE, finaleLanding } from '../board/feel';
import { SWEEP } from '../board/sweep';
import type { BoardEvent, Combo, Special } from '../core/types';

type AudioPreferences = { music: boolean; sound: boolean; haptics: boolean; musicVolume?: number; soundVolume?: number };
type Cue = 'tap' | 'invalid' | 'match' | 'special' | 'shift' | 'victory' | 'defeat' | 'reward';
type Voice = 'glass' | 'pluck' | 'drone' | 'bell';
type Strength = 'light' | 'medium' | 'heavy';
/** A vibration: the web pattern (ms on, off, on …), and the native impacts (strength, ms from the start). */
type Haptic = { web: number | readonly number[]; native: readonly (readonly [Strength, number])[] };
type EffectEvent = Extract<BoardEvent, { type: 'effect' }>;

const cues: Record<Cue, { notes: number[]; spacing: number; duration: number; gain: number; voice: Voice }> = {
  tap: { notes: [81], spacing: 0, duration: .065, gain: .032, voice: 'pluck' },
  invalid: { notes: [51, 48], spacing: .052, duration: .1, gain: .06, voice: 'pluck' },
  match: { notes: [69, 76, 81], spacing: .018, duration: .19, gain: .065, voice: 'glass' },
  special: { notes: [57, 64, 72, 79], spacing: .034, duration: .3, gain: .079, voice: 'glass' },
  shift: { notes: [50, 57, 64, 69, 74], spacing: .041, duration: .34, gain: .093, voice: 'pluck' },
  victory: { notes: [62, 69, 74, 78, 81], spacing: .082, duration: .65, gain: .09, voice: 'glass' },
  defeat: { notes: [69, 65, 62, 50], spacing: .095, duration: .47, gain: .063, voice: 'pluck' },
  reward: { notes: [67, 74, 79, 83, 88], spacing: .087, duration: .6, gain: .075, voice: 'glass' },
};

/**
 * Vibration per moment. The web patterns run through navigator.vibrate; on the native app each
 * impact maps to a Capacitor ImpactStyle (Light, Medium, Heavy).
 */
const HAPTICS = {
  clear: { web: 8, native: [['light', 0]] },
  arrow: { web: [10, 42, 10], native: [['light', 0], ['light', 52]] },
  bomb: { web: 80, native: [['heavy', 0]] },
  butterfly: { web: 6, native: [['light', 0]] },
  rainbow: { web: [8, 26, 10, 26, 14, 26, 20], native: [['light', 0], ['light', 36], ['medium', 72], ['medium', 108]] },
  combo: { web: [26, 28, 64], native: [['medium', 0], ['heavy', 54]] },
  bigCombo: { web: [40, 26, 110], native: [['heavy', 0], ['heavy', 66], ['heavy', 140]] },
  finale: { web: [12, 48, 12, 48, 12, 48, 44], native: [['light', 0], ['light', 60], ['light', 120], ['heavy', 180]] },
  shift: { web: [14, 24, 18], native: [['medium', 0]] },
  deliver: { web: 18, native: [['medium', 0]] },
} as const satisfies Record<string, Haptic>;
type HapticName = keyof typeof HAPTICS;
const STRENGTH: Record<Strength, number> = { light: 1, medium: 2, heavy: 3 };

const music = [
  { chord: [50, 57, 65], tune: [74, null, 69, 72, null, 77] },
  { chord: [48, 55, 64], tune: [76, null, 72, 67, 69, null] },
  { chord: [46, 53, 62], tune: [74, null, 77, 81, null, 77] },
  { chord: [45, 52, 60], tune: [76, 72, null, 69, null, null] },
  { chord: [43, 50, 58], tune: [70, 74, 77, null, 82, 81] },
  { chord: [48, 55, 64], tune: [79, null, 76, 72, null, 74] },
  { chord: [45, 52, 61], tune: [76, 73, 69, null, 76, null] },
  { chord: [50, 57, 65], tune: [74, null, 77, 69, null, null] },
] as const;
const pulseLength = .246;
const pulsesPerBar = 6;
const pitch = (note: number) => 440 * 2 ** ((note - 69) / 12);
/** The finale's launches tick up this scale as they land; then the wave opens on this chord. */
const FINALE_TICKS = [67, 69, 72, 74, 76, 79, 81, 84, 86, 88, 91, 93];
const FINALE_CHORD = [48, 55, 60, 64, 67, 72, 76, 79];
/** Rainbow Orb arpeggio. */
const SHIMMER = [79, 83, 86, 91, 95, 98];
/** Effect events arriving within this many ms belong to one wave. */
const BATCH_MS = 12;
/** A wave of firings sounds its first few; the finale's Arrows each crackle. */
const BATCH_VOICES = 4;
/** Sound nodes playing at once beyond which extra layers are skipped, to keep the audio thread light. */
const MAX_VOICES = 90;

export class GameAudio {
  private context?: AudioContext;
  private musicBus?: GainNode;
  private effectsBus?: GainNode;
  /** Where the effects bus feeds in (the master gain before the compressor and limiter); hush() replaces the bus. */
  private effectsMaster?: GainNode;
  /** One second of white noise shared by every noisy sound (whooshes, cracks, hisses, booms). */
  private noiseBuffer?: AudioBuffer;
  private musicTimer?: number;
  private readonly lastCue: Partial<Record<Cue, number>> = {};
  private lastBoom = -Infinity;
  private step = 0;
  private nextPulse = 0;
  /** Sound nodes still playing (see MAX_VOICES). */
  private voices = 0;
  /** The wave of effect events being heard: when it started (performance.now() ms) and how many so far. */
  private batchAt = -Infinity;
  private batchIndex = 0;
  /** Launches of a finale whose wave has not fired yet. */
  private finaleShots = 0;
  /** The strongest vibration running and when it ends, so a weaker one does not cut it short. */
  private hapticRank = 0;
  private hapticUntil = 0;
  private haptics?: Promise<typeof import('@capacitor/haptics')>;
  private preferences: AudioPreferences = { music: true, sound: true, haptics: true };

  configure(preferences: AudioPreferences): void {
    this.preferences = preferences;
    const context = this.context;
    if (context && this.musicBus && this.effectsBus) {
      this.musicBus.gain.setTargetAtTime(preferences.music ? (preferences.musicVolume ?? 75) / 100 : 0, context.currentTime, .02);
      this.effectsBus.gain.setTargetAtTime(preferences.sound ? (preferences.soundVolume ?? 85) / 100 : 0, context.currentTime, .02);
    }
    this.syncMusic();
  }

  unlock(): void {
    if (!window.AudioContext) return;
    if (!this.context) this.openContext();
    const context = this.context;
    if (context?.state !== 'running' && !document.hidden) void context?.resume().then(() => this.syncMusic()).catch(() => {});
    this.syncMusic();
  }

  /**
   * A skipped playback (the finale's Skip): sounds already scheduled for it, such as the finale's ticks and chord,
   * fade out within about 60 ms. Later sounds play on a fresh effects bus at the same volume.
   */
  hush(): void {
    const context = this.context;
    const old = this.effectsBus;
    if (!context || !old) return;
    const bus = context.createGain();
    bus.gain.value = this.preferences.sound ? (this.preferences.soundVolume ?? 85) / 100 : 0;
    bus.connect(this.effectsMaster!);
    this.effectsBus = bus;
    old.gain.cancelScheduledValues(context.currentTime);
    old.gain.setTargetAtTime(0, context.currentTime, .015);
    window.setTimeout(() => old.disconnect(), 250);
    this.finaleShots = 0;
    this.batchAt = -Infinity;
    this.batchIndex = 0;
    for (const cue of Object.keys(this.lastCue) as Cue[]) delete this.lastCue[cue];
  }

  onVisibility(hidden: boolean): void {
    if (hidden) void this.context?.suspend().catch(() => {});
    else if (this.context) void this.context.resume().then(() => this.syncMusic()).catch(() => {});
    this.syncMusic();
  }

  play(cue: Cue, semitones = 0): void {
    const context = this.context;
    const bus = this.effectsBus;
    if (!this.preferences.sound || context?.state !== 'running' || !bus) return;
    const at = context.currentTime;
    if (at - (this.lastCue[cue] ?? -Infinity) < .035) return;
    this.lastCue[cue] = at;
    const { notes, spacing, duration, gain, voice } = cues[cue];
    notes.forEach((note, index) => this.tone(bus, pitch(note + semitones), at + index * spacing, duration, gain, voice));
  }

  /**
   * A level starts: a soft drop as the gems land lane by lane (see the board's `dropIn`). Pass the
   * board's lanes and depth (columns and rows for downward gravity) to match its timing.
   */
  levelStart(lanes = 8, depth = 8): void {
    const at = this.ready();
    const bus = this.effectsBus;
    if (at === undefined || !bus) return;
    const timing = dropInTiming(lanes, depth);
    const ticks = Math.max(1, Math.min(6, lanes));
    for (let tick = 0; tick < ticks; tick++) {
      const lane = ticks > 1 ? Math.round(tick * (lanes - 1) / (ticks - 1)) : 0;
      const landed = at + (lane * timing.lane + timing.fall) / 1000;
      this.glide(landed, 'sine', 210 - tick * 9, 120, .08, .07, .003);
      this.noise(landed, .05, .035, 'lowpass', 900, 260, .7, .002);
    }
    const settled = at + timing.landed / 1000;
    [45, 52, 57].forEach((note, index) => this.tone(bus, pitch(note), settled + index * .02, .42, .035, 'pluck'));
  }

  playEvent(event: BoardEvent): void {
    switch (event.type) {
      case 'swap':
        this.play(event.valid ? 'tap' : 'invalid');
        break;
      case 'clear':
        // Each cascade of a move rings about two semitones higher; a new move starts again at cascade 1.
        if (event.tiles.length) this.play('match', Math.min(12, (event.cascade - 1) * 2));
        if (event.cascade === 1 && event.tiles.length && !this.finaleShots) this.haptic('clear');
        this.finaleShots = 0;
        break;
      case 'shift':
        this.play('shift');
        this.haptic('shift');
        break;
      case 'create':
        this.play('special', 4);
        break;
      case 'effect':
        this.effect(event);
        break;
      case 'finale':
        this.finale(event.launches.length);
        break;
      case 'deliver':
        this.play('reward');
        this.haptic('deliver');
        break;
    }
  }

  private openContext(): void {
    const context = new AudioContext();
    // Everything meets in a gentle glue compressor, then a fast limiter, so layered moments never clip.
    const master = context.createGain();
    master.gain.value = .9;
    const glue = context.createDynamicsCompressor();
    glue.threshold.value = -20;
    glue.knee.value = 10;
    glue.ratio.value = 3.5;
    glue.attack.value = .004;
    glue.release.value = .22;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -4;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = .001;
    limiter.release.value = .12;
    master.connect(glue).connect(limiter).connect(context.destination);
    this.context = context;
    this.musicBus = context.createGain();
    this.effectsBus = context.createGain();
    this.musicBus.connect(master);
    this.effectsBus.connect(master);
    this.effectsMaster = master;
    const noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
    const data = noise.getChannelData(0);
    for (let index = 0; index < data.length; index++) data[index] = Math.random() * 2 - 1;
    this.noiseBuffer = noise;
    this.configure(this.preferences);
  }

  /** The audio clock's now when sounds may play, otherwise undefined. */
  private ready(): number | undefined {
    const context = this.context;
    if (!this.preferences.sound || context?.state !== 'running' || !this.effectsBus || !this.noiseBuffer) return undefined;
    return context.currentTime;
  }

  /** A special fires, or a combo: each has its own layered sound and vibration. */
  private effect(event: EffectEvent): void {
    const now = performance.now();
    if (now - this.batchAt > BATCH_MS) {
      this.batchAt = now;
      this.batchIndex = 0;
    } else {
      this.batchIndex++;
    }
    const index = this.batchIndex;
    const finale = this.finaleShots > 0;
    if (finale) {
      // The finale wave: a big chord as it opens, then a crackle for each Arrow of the rush.
      if (index === 0) this.haptic('bigCombo');
      const at = this.ready();
      if (at === undefined) return;
      if (index === 0) this.finaleChord(at);
      const fire = at + index * FINALE.fire / 1000;
      if (event.special === 'lightning-row' || event.special === 'lightning-column') this.crack(fire + SWEEP.arrowCharge / 1000, .55, 1 + (index % 5) * .06);
      else if (index < BATCH_VOICES) this.special(event.special, fire);
      return;
    }
    if (index === 0) this.feel(event);
    if (index >= BATCH_VOICES) return;
    const at = this.ready();
    if (at === undefined) return;
    // Specials set off in one wave sound one after another, not all on one beat.
    const start = at + index * .05;
    if (event.combo) this.combo(event.combo, start);
    else this.special(event.special, start);
  }

  private feel(event: EffectEvent): void {
    const combo = event.combo;
    if (combo === 'bomb-bomb' || combo === 'rainbow-rainbow') this.haptic('bigCombo');
    else if (combo === 'rainbow-color') this.haptic('rainbow');
    else if (combo) this.haptic('combo');
    else if (event.special === 'bomb') this.haptic('bomb', SWEEP.bombFuse);
    else if (event.special === 'butterfly') this.haptic('butterfly');
    else if (event.special === 'rainbow') this.haptic('rainbow');
    else if (event.special) this.haptic('arrow', SWEEP.arrowCharge);
  }

  private special(special: Special | undefined, at: number): void {
    switch (special) {
      case 'lightning-row':
      case 'lightning-column':
        this.arrow(at);
        break;
      case 'bomb':
        this.bomb(at, false);
        break;
      case 'butterfly':
        this.flutter(at);
        break;
      case 'rainbow':
        this.shimmer(at);
        break;
      default:
        // The Hammer and the Cross booster.
        this.crack(at + .06, .6, .8);
    }
  }

  /** Combos layer their specials' sounds, bigger, over a low stinger. */
  private combo(combo: Combo, at: number): void {
    const bus = this.effectsBus!;
    const cross = SWEEP.crossCharge / 1000;
    const landing = .34;
    switch (combo) {
      case 'lightning-lightning':
        this.arrow(at, 1.1, 1, SWEEP.crossCharge);
        this.arrow(at + .012, .9, 1.26, SWEEP.crossCharge);
        this.thump(at + cross, .5);
        break;
      case 'lightning-bomb':
        this.arrow(at, 1.1, .9, SWEEP.crossCharge);
        this.boom(at + cross, false);
        break;
      case 'bomb-bomb':
        this.bomb(at, true);
        break;
      case 'butterfly-lightning':
        this.flutter(at);
        this.crack(at + landing, 1, 1);
        break;
      case 'butterfly-bomb':
        this.flutter(at);
        this.boom(at + landing + .06, false);
        break;
      case 'butterfly-butterfly':
        this.flutter(at);
        this.flutter(at + .07, 1.2);
        this.flutter(at + .14, 1.4);
        break;
      case 'rainbow-color':
        this.shimmer(at, 1.15);
        break;
      case 'rainbow-lightning':
      case 'rainbow-bomb':
      case 'rainbow-butterfly':
        this.shimmer(at, 1.1);
        for (let shot = 0; shot < 4; shot++) {
          const when = at + .3 + shot * .12;
          if (combo === 'rainbow-bomb') this.boom(when, false, .55);
          else if (combo === 'rainbow-butterfly') this.flutter(when, 1 + shot * .1);
          else this.crack(when, .7, 1 + shot * .08);
        }
        break;
      case 'rainbow-rainbow':
        this.shimmer(at, 1.2);
        this.shimmer(at + .25, .9, 12);
        this.noise(at, 1.1, .12, 'bandpass', 300, 5000, .9, .7);
        this.boom(at + 1, true);
        break;
    }
    // A low chord under every combo makes it land bigger than either special alone.
    const stinger = at + (combo.startsWith('rainbow') ? .18 : cross);
    [38, 45, 50].forEach((note, index) => this.tone(bus, pitch(note), stinger + index * .012, .7, .05, 'pluck'));
  }

  /** An Arrow: a band-passed whoosh rising into the launch, a crack as it fires, and a tail as it flies. */
  private arrow(at: number, level = 1, tune = 1, charge: number = SWEEP.arrowCharge): void {
    const fire = at + charge / 1000;
    this.noise(at, charge / 1000 + .05, .2 * level, 'bandpass', 520 * tune, 3800 * tune, 1.3, charge / 1000);
    this.crack(fire, level, tune);
    this.noise(fire + .01, .26, .07 * level, 'bandpass', 3300 * tune, 900 * tune, 2, .02);
  }

  /** A crack: a short high-passed noise burst with a click on top. */
  private crack(at: number, level = 1, tune = 1): void {
    this.noise(at, .055, .3 * level, 'highpass', 2600 * tune, 1700 * tune, .7, .001);
    this.glide(at, 'triangle', 2400 * tune, 700 * tune, .028, .14 * level, .001);
  }

  /** A Bomb: the fuse hisses, then the boom. */
  private bomb(at: number, big: boolean): void {
    const fuse = (big ? SWEEP.bigFuse : SWEEP.bombFuse) / 1000;
    this.noise(at, fuse + .02, .05, 'highpass', 4200, 6400, .7, .012);
    this.boom(at + fuse, big);
  }

  /** A boom: a sine dropping from about 60 to 35 Hz, a low-passed noise burst and a sub-bass thump. */
  private boom(at: number, big: boolean, level = 1): void {
    if (at - this.lastBoom < .05) return;
    this.lastBoom = at;
    this.glide(at, 'sine', big ? 58 : 64, big ? 28 : 35, big ? .85 : .55, (big ? .62 : .5) * level, .004);
    this.noise(at, big ? .6 : .4, (big ? .52 : .4) * level, 'lowpass', big ? 1700 : 1300, 110, .7, .002);
    this.thump(at, (big ? .55 : .45) * level);
    if (big) this.glide(at + .05, 'sine', 44, 26, .7, .4 * level, .01);
  }

  private thump(at: number, level: number): void {
    this.glide(at, 'sine', 52, 41, .16, level, .002);
  }

  /** A Butterfly: quick soft wing beats over a rising glide. */
  private flutter(at: number, tune = 1): void {
    const context = this.context!;
    const bus = this.effectsBus!;
    if (this.voices > MAX_VOICES) return;
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer!;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.6;
    filter.frequency.setValueAtTime(1900 * tune, at);
    filter.frequency.linearRampToValueAtTime(3200 * tune, at + .26);
    const gate = context.createGain();
    gate.gain.setValueAtTime(.0001, at);
    for (let beat = 0; beat < 8; beat++) {
      const start = at + beat * .032;
      gate.gain.setValueAtTime(.0001, start);
      gate.gain.linearRampToValueAtTime(.18 * (1 - beat * .08), start + .006);
      gate.gain.exponentialRampToValueAtTime(.0001, start + .024);
    }
    source.connect(filter).connect(gate).connect(bus);
    this.track(source, [filter, gate]);
    source.start(at, Math.random() * .5, .3);
    this.glide(at, 'sine', 780 * tune, 1450 * tune, .26, .05, .02);
  }

  /** The Rainbow Orb: a shimmering arpeggio of bells. */
  private shimmer(at: number, level = 1, transpose = 0): void {
    const bus = this.effectsBus!;
    SHIMMER.forEach((note, index) => this.tone(bus, pitch(note + transpose) * (index % 2 ? 1.003 : .997), at + index * .045, .5, .042 * level, 'bell'));
  }

  /** The finale's wave opens on a big chord over a deep swell. */
  private finaleChord(at: number): void {
    const bus = this.effectsBus!;
    FINALE_CHORD.forEach((note, index) => this.tone(bus, pitch(note), at + index * .014, 1.5, .045, index < 3 ? 'pluck' : 'glass'));
    this.glide(at, 'sine', 62, 38, .7, .45, .006);
    this.noise(at, .6, .1, 'bandpass', 800, 5200, .8, .05);
  }

  /** "FINALE!": a rising sweep, then a tick climbing the scale as each launch lands. */
  private finale(launches: number): void {
    this.finaleShots = launches;
    this.haptic('finale');
    const at = this.ready();
    const bus = this.effectsBus;
    if (at === undefined || !bus) return;
    this.noise(at, .42, .07, 'bandpass', 380, 2600, 1.4, .3);
    for (let index = 0; index < launches; index++) {
      const landed = at + finaleLanding(index) / 1000;
      this.tone(bus, pitch(FINALE_TICKS[Math.min(index, FINALE_TICKS.length - 1)]!), landed, .18, .05, 'pluck');
      this.noise(landed, .03, .07, 'highpass', 5200, 3000, .7, .001);
    }
  }

  /** Filtered noise from the shared buffer: a whoosh, a crack, a hiss or a burst. */
  private noise(at: number, length: number, volume: number, type: BiquadFilterType, from: number, to: number, q: number, attack: number): void {
    const context = this.context;
    const bus = this.effectsBus;
    const buffer = this.noiseBuffer;
    if (!context || !bus || !buffer || this.voices > MAX_VOICES) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, at);
    if (to !== from) filter.frequency.exponentialRampToValueAtTime(to, at + length);
    const envelope = context.createGain();
    const peak = at + Math.min(attack, length * .9);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, peak);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    source.connect(filter).connect(envelope).connect(bus);
    this.track(source, [filter, envelope]);
    source.start(at, Math.random() * Math.max(0, buffer.duration - length - .05), length + .02);
  }

  /** A single oscillator sliding from one pitch to another under a quick envelope. */
  private glide(at: number, type: OscillatorType, from: number, to: number, length: number, volume: number, attack: number): void {
    const context = this.context;
    const bus = this.effectsBus;
    if (!context || !bus || this.voices > MAX_VOICES) return;
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + length * .9);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + attack);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    oscillator.connect(envelope).connect(bus);
    this.track(oscillator, [envelope]);
    oscillator.start(at);
    oscillator.stop(at + length + .01);
  }

  /** Counts a playing source and frees its nodes when it ends. */
  private track(source: AudioScheduledSourceNode, nodes: AudioNode[]): void {
    this.voices++;
    source.onended = () => {
      this.voices--;
      source.disconnect();
      for (const node of nodes) node.disconnect();
    };
  }

  private haptic(name: HapticName, delay = 0): void {
    if (!this.preferences.haptics) return;
    const spec: Haptic = HAPTICS[name];
    let rank = 0;
    for (const [strength] of spec.native) rank = Math.max(rank, STRENGTH[strength]);
    const start = performance.now() + delay;
    // A new vibration replaces the running one, so a weaker one waits its turn.
    if (start < this.hapticUntil && rank < this.hapticRank) return;
    const pattern = typeof spec.web === 'number' ? [spec.web] : [...spec.web];
    this.hapticRank = rank;
    this.hapticUntil = start + pattern.reduce((sum, part) => sum + part, 0);
    const run = (): void => {
      if (!this.preferences.haptics) return;
      if (!Capacitor.isNativePlatform()) {
        navigator.vibrate?.(pattern);
        return;
      }
      this.haptics ??= import('@capacitor/haptics');
      void this.haptics.then(({ Haptics, ImpactStyle }) => {
        const styles = { light: ImpactStyle.Light, medium: ImpactStyle.Medium, heavy: ImpactStyle.Heavy };
        for (const [strength, offset] of spec.native) {
          const impact = () => { void Haptics.impact({ style: styles[strength] }).catch(error => console.warn('MIRTHMORA device haptics', error)); };
          if (offset > 0) setTimeout(impact, offset);
          else impact();
        }
      }).catch(error => console.warn('MIRTHMORA device haptics', error));
    };
    if (delay > 0) setTimeout(run, delay);
    else run();
  }

  private syncMusic(): void {
    const canPlay = this.preferences.music && !document.hidden && this.context?.state === 'running';
    if (!canPlay && this.musicTimer !== undefined) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = undefined;
    }
    if (canPlay && this.musicTimer === undefined && this.context) {
      this.nextPulse = this.context.currentTime + .04;
      this.scheduleMusic();
      this.musicTimer = window.setInterval(() => this.scheduleMusic(), 72);
    }
  }

  private scheduleMusic(): void {
    const context = this.context;
    const bus = this.musicBus;
    if (!context || !bus || context.state !== 'running' || document.hidden) return;
    if (this.nextPulse < context.currentTime) this.nextPulse = context.currentTime + .02;
    while (this.nextPulse < context.currentTime + .13) {
      const beat = this.step % pulsesPerBar;
      const bar = music[Math.floor(this.step / pulsesPerBar) % music.length];
      const melody = bar.tune[beat];
      const start = this.nextPulse;
      if (beat === 0) bar.chord.forEach((note, index) => this.tone(bus, pitch(note), start + index * .017, 1.37, .039, 'drone'));
      if (beat % 2 === 0) this.tone(bus, pitch(bar.chord[beat / 2] + 12), start, .63, .05, 'pluck');
      if (melody !== null) this.tone(bus, pitch(melody), start + .016, .66, .061, 'glass');
      this.nextPulse += pulseLength;
      this.step++;
    }
  }

  private tone(bus: GainNode, frequency: number, at: number, length: number, volume: number, voice: Voice): void {
    const context = this.context;
    if (!context || this.voices > MAX_VOICES) return;
    const partials = voice === 'glass' ? [[1, .63], [2.01, .18], [3.98, .09]]
      : voice === 'pluck' ? [[1, .85], [2, .15]]
      : voice === 'bell' ? [[1, .75], [2.76, .2]]
      : [[1, .8], [2, .2]];
    partials.forEach(([multiple, amount], index) => {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = voice === 'pluck' && index === 0 ? 'triangle' : 'sine';
      oscillator.frequency.value = frequency * multiple;
      const attack = voice === 'drone' ? .21 : voice === 'pluck' ? .008 : voice === 'bell' ? .004 : .013;
      const decay = index && voice !== 'drone' ? length * .6 : length;
      envelope.gain.setValueAtTime(.0001, at);
      envelope.gain.exponentialRampToValueAtTime(volume * amount, at + attack);
      envelope.gain.exponentialRampToValueAtTime(.0001, at + decay);
      oscillator.connect(envelope).connect(bus);
      this.track(oscillator, [envelope]);
      oscillator.start(at);
      oscillator.stop(at + decay + .005);
    });
  }
}
