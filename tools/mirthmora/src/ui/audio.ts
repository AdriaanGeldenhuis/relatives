import { Capacitor } from '@capacitor/core';
import type { BoardEvent } from '../core/types';

type AudioPreferences = { music: boolean; sound: boolean; haptics: boolean; musicVolume?: number; soundVolume?: number };
type Cue = 'tap' | 'invalid' | 'match' | 'special' | 'shift' | 'victory' | 'defeat' | 'reward';
type Voice = 'glass' | 'pluck' | 'drone';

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

export class GameAudio {
  private context?: AudioContext;
  private musicBus?: GainNode;
  private effectsBus?: GainNode;
  private noise?: AudioBuffer;
  private musicTimer?: number;
  private readonly lastCue: Partial<Record<Cue, number>> = {};
  private lastImpact = -Infinity;
  private step = 0;
  private nextPulse = 0;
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

  playEvent(event: BoardEvent): void {
    switch (event.type) {
      case 'swap':
        this.play(event.valid ? 'tap' : 'invalid');
        break;
      case 'clear':
        if (event.tiles.length) this.play('match', Math.min(10, (event.cascade - 1) * 2));
        if (event.cascade === 1 && event.tiles.length) this.haptic(8);
        break;
      case 'shift':
        this.play('shift');
        this.haptic([14, 24, 18]);
        break;
      case 'create':
        this.play('special', 4);
        break;
      case 'effect':
        if (event.combo || event.special === 'bomb') this.thud();
        this.play('special', event.special === 'butterfly' ? 7 : event.special === 'lightning-column' || event.special === 'lightning-row' ? 3 : 0);
        this.haptic(event.combo ? [16, 20, 16] : 16);
        break;
      case 'deliver':
        this.play('reward');
        this.haptic(18);
        break;
    }
  }

  private openContext(): void {
    const context = new AudioContext();
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -16;
    limiter.ratio.value = 5;
    limiter.connect(context.destination);
    this.context = context;
    this.musicBus = context.createGain();
    this.effectsBus = context.createGain();
    this.musicBus.connect(limiter);
    this.effectsBus.connect(limiter);
    this.configure(this.preferences);
  }

  private haptic(pattern: number | number[]): void {
    if (!this.preferences.haptics) return;
    if (!Capacitor.isNativePlatform()) {
      navigator.vibrate?.(pattern);
      return;
    }
    void import('@capacitor/haptics').then(({ Haptics, ImpactStyle }) => Haptics.impact({
      style: Array.isArray(pattern) || pattern > 12 ? ImpactStyle.Medium : ImpactStyle.Light,
    })).catch(error => console.warn('MIRTHMORA device haptics', error));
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
    if (!context) return;
    const partials = voice === 'glass' ? [[1, .63], [2.01, .18], [3.98, .09]] : voice === 'pluck' ? [[1, .85], [2, .15]] : [[1, .8], [2, .2]];
    partials.forEach(([multiple, amount], index) => {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = voice === 'pluck' && index === 0 ? 'triangle' : 'sine';
      oscillator.frequency.value = frequency * multiple;
      const attack = voice === 'drone' ? .21 : voice === 'pluck' ? .008 : .013;
      const decay = index && voice !== 'drone' ? length * .6 : length;
      envelope.gain.setValueAtTime(.0001, at);
      envelope.gain.exponentialRampToValueAtTime(volume * amount, at + attack);
      envelope.gain.exponentialRampToValueAtTime(.0001, at + decay);
      oscillator.connect(envelope).connect(bus);
      oscillator.start(at);
      oscillator.stop(at + decay + .005);
      oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
    });
  }

  private thud(): void {
    const context = this.context;
    const bus = this.effectsBus;
    if (!context || !bus || !this.preferences.sound || context.state !== 'running') return;
    const at = context.currentTime;
    if (at - this.lastImpact < .055) return;
    this.lastImpact = at;
    if (!this.noise) {
      this.noise = context.createBuffer(1, Math.round(context.sampleRate * .16), context.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let index = 0; index < data.length; index++) data[index] = (Math.random() * 2 - 1) * (1 - index / data.length);
    }
    const splash = context.createBufferSource();
    const filter = context.createBiquadFilter();
    splash.buffer = this.noise;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1850, at);
    filter.frequency.exponentialRampToValueAtTime(130, at + .13);
    const gain = context.createGain();
    gain.gain.value = .22;
    splash.connect(filter).connect(gain).connect(bus);
    splash.start(at);
    splash.onended = () => { splash.disconnect(); filter.disconnect(); gain.disconnect(); };
    this.tone(bus, 72, at, .23, .16, 'pluck');
  }
}
