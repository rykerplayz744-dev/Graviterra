import { AnyTileCode } from '../types/game';

class SoundSynth {
  private ctx: AudioContext | null = null;
  private muted = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(val: boolean) {
    this.muted = val;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  private getContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private tone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = 'triangle',
    gainPeak = 0.12,
    delay = 0
  ) {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playJump() {
    this.tone(240, 560, 0.13, 'triangle', 0.13);
    this.tone(480, 740, 0.09, 'sine', 0.06, 0.02);
  }

  public playDoubleJump() {
    this.tone(360, 780, 0.12, 'triangle', 0.12);
    this.tone(640, 1080, 0.11, 'sine', 0.08, 0.025);
  }

  public playLand(intensity = 1) {
    const vol = Math.min(0.14, 0.05 + intensity * 0.05);
    this.tone(135, 62, 0.075, 'sine', vol);
  }

  public playGravityShift(gx: number, gy: number) {
    if (gy === -1) {
      // Upward ethereal shimmer
      this.tone(330, 880, 0.24, 'sine', 0.11);
      this.tone(495, 1320, 0.22, 'triangle', 0.06, 0.03);
    } else if (gy === 1) {
      // Warm downward anchor
      this.tone(660, 260, 0.22, 'sine', 0.11);
      this.tone(440, 196, 0.2, 'triangle', 0.06, 0.02);
    } else {
      // Sideways magnetic sweep
      const base = gx < 0 ? 392 : 440;
      this.tone(base, base * 1.5, 0.2, 'sine', 0.1);
      this.tone(base * 1.25, base * 0.85, 0.18, 'triangle', 0.06, 0.03);
    }
  }

  public playSpring() {
    this.tone(200, 720, 0.18, 'sine', 0.14);
    this.tone(320, 960, 0.16, 'triangle', 0.08, 0.04);
  }

  public playCoin() {
    this.tone(987.77, 987.77, 0.08, 'sine', 0.11, 0);
    this.tone(1318.51, 1318.51, 0.18, 'sine', 0.12, 0.065);
  }

  public playCheckpoint() {
    this.tone(523.25, 523.25, 0.1, 'triangle', 0.11, 0);
    this.tone(659.25, 659.25, 0.1, 'triangle', 0.11, 0.07);
    this.tone(783.99, 1046.5, 0.22, 'sine', 0.12, 0.14);
  }

  public playHurt() {
    this.tone(210, 72, 0.2, 'sawtooth', 0.1);
    this.tone(140, 55, 0.22, 'square', 0.06, 0.03);
  }

  public playGoal() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.tone(n, n * 1.01, 0.28, 'triangle', 0.11, idx * 0.075);
    });
  }

  public playPlaceTile(code: AnyTileCode) {
    const pitchMap: Record<AnyTileCode, number> = {
      g: 392,
      s: 311,
      p: 440,
      i: 587,
      sp: 523,
      k: 262,
      gu: 659,
      gd: 494,
      gl: 554,
      gr: 622,
      c: 784,
      ch: 698,
      st: 466,
      go: 880,
      ld: 740,
      bg_s: 220,
      bg_w: 247,
      bg_b: 208,
      bg_d: 196,
      bg_i: 294,
      bg_l: 277,
      fg_g: 415,
      fg_s: 330,
      fg_i: 622,
    };
    const f = pitchMap[code] || 440;
    this.tone(f * 0.9, f * 1.08, 0.065, 'triangle', 0.08);
  }

  public playEraseTile() {
    this.tone(320, 170, 0.06, 'sine', 0.07);
  }

  public playSquirt() {
    this.tone(420, 920, 0.075, 'sine', 0.09);
    this.tone(760, 340, 0.06, 'triangle', 0.055, 0.025);
  }

  public playWaterHit() {
    this.tone(420, 190, 0.085, 'sine', 0.1, 0);
    this.tone(760, 1080, 0.055, 'triangle', 0.06, 0.02);
  }

  public playWaterBeam() {
    this.tone(240, 1180, 0.14, 'sawtooth', 0.095, 0);
    this.tone(620, 1480, 0.16, 'triangle', 0.08, 0.015);
    this.tone(180, 95, 0.18, 'sine', 0.11, 0.03);
  }

  public playWaterBeamHit() {
    this.tone(190, 68, 0.22, 'sawtooth', 0.12, 0);
    this.tone(520, 1260, 0.12, 'triangle', 0.09, 0.01);
    this.tone(980, 320, 0.15, 'sine', 0.085, 0.04);
  }

  public playGrappleFire() {
    this.tone(340, 860, 0.09, 'sawtooth', 0.075, 0);
    this.tone(980, 420, 0.07, 'triangle', 0.06, 0.02);
  }

  public playGrappleLatch() {
    this.tone(720, 1320, 0.055, 'square', 0.075, 0);
    this.tone(1140, 880, 0.08, 'triangle', 0.08, 0.025);
  }

  public playGrappleDetach() {
    this.tone(520, 260, 0.07, 'sine', 0.07, 0);
  }

  public playDoorWarp() {
    this.tone(392, 587.33, 0.14, 'sine', 0.11, 0);
    this.tone(587.33, 880, 0.18, 'triangle', 0.1, 0.06);
  }
}

export const soundFX = new SoundSynth();
