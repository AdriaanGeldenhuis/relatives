import { Capacitor } from '@capacitor/core';
import type { ActionResult } from '../core/types';

type AudioPreferences = { music: boolean; sound: boolean; haptics: boolean };
type Cue = 'tap' | 'invalid' | 'match' | 'special' | 'shift' | 'victory' | 'defeat' | 'reward';

const tones: Record<Cue, number[]> = {
  tap: [520], invalid: [225, 185], match: [440, 659], special: [330, 523, 784], shift: [330, 415, 554, 830],
  victory: [392, 494, 587, 784], defeat: [392, 330, 262], reward: [523, 659, 784, 1047],
};
const melody = [392, 0, 466.16, 523.25, 349.23, 0, 415.30, 466.16, 311.13, 392, 0, 466.16, 349.23, 0, 311.13, 0];

export class GameAudio {
  private context?: AudioContext;
  private musicTimer?: number;
  private step = 0;
  private preferences: AudioPreferences = { music: true, sound: true, haptics: true };

  configure(preferences: AudioPreferences): void {
    this.preferences = preferences;
    this.syncMusic();
  }

  unlock(): void {
    if (!window.AudioContext) return;
    this.context ??= new AudioContext();
    if (this.context.state !== 'running') void this.context.resume().then(() => this.syncMusic()).catch(() => {});
    this.syncMusic();
  }

  onVisibility(hidden: boolean): void {
    if (hidden) void this.context?.suspend().catch(() => {});
    else if (this.context) void this.context.resume().then(() => this.syncMusic()).catch(() => {});
    this.syncMusic();
  }

  play(cue: Cue, pitch = 1): void {
    if (!this.preferences.sound || this.context?.state !== 'running') return;
    tones[cue].forEach((frequency, index) => {
      this.note(frequency * pitch, index * 0.07, cue === 'tap' ? 0.09 : 0.26, 0.055, cue === 'special' ? 'triangle' : 'sine');
    });
  }

  playResolution(result: ActionResult): void {
    if (!result.accepted) {
      if (result.reason === 'no-match') this.play('invalid');
      return;
    }
    const shift = result.events.some((event) => event.type === 'shift');
    const effect = result.events.some((event) => event.type === 'effect');
    const clears = result.events.filter((event) => event.type === 'clear');
    if (shift || effect) {
      this.play(shift ? 'shift' : 'special');
      this.pulse(shift ? [16, 35, 22] : 18);
    }
    clears.slice(0, 6).forEach((event, index) => {
      window.setTimeout(() => this.play('match', 1 + Math.min(event.cascade, 5) * 0.07), (index + Number(shift || effect)) * 140);
    });
    if (clears.length && !shift && !effect) this.pulse(8);
  }

  private pulse(pattern: number | number[]): void {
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
    if (canPlay && this.musicTimer === undefined) {
      this.musicTimer = window.setInterval(() => {
        const index = this.step++ % melody.length;
        const frequency = melody[index];
        if (frequency) this.note(frequency, 0, 1.25, 0.021);
        if (index % 4 === 0 && frequency) this.note(frequency / 2, 0, 2.2, 0.018, 'triangle');
      }, 595);
    }
  }

  private note(frequency: number, delay: number, length: number, volume: number, type: OscillatorType = 'sine'): void {
    const context = this.context;
    if (!context) return;
    const at = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + length + 0.02);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  }
}
