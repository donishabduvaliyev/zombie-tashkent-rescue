/**
 * Zero-dependency procedural Web Audio synthesizer for engine RPM, tire skid,
 * horn, and door latch sounds. Lazy-unlocked on first user gesture.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private skidGain: GainNode | null = null;
  private hornOsc: OscillatorNode | null = null;
  private hornGain: GainNode | null = null;

  public muted = false;
  public volume = 0.5;
  private heartbeatTimer = 0;

  public unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.volume;
    this.masterGain.connect(this.ctx.destination);

    // Engine oscillator + lowpass filter
    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 52;

    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 210;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.0;

    this.engineOsc.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.masterGain);
    this.engineOsc.start();

    // Tire skid filtered white noise
    const bufferSize = this.ctx.sampleRate * 1.5;
    const noiseBuf = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;

    const skidSrc = this.ctx.createBufferSource();
    skidSrc.buffer = noiseBuf;
    skidSrc.loop = true;

    const skidFilter = this.ctx.createBiquadFilter();
    skidFilter.type = 'bandpass';
    skidFilter.frequency.value = 1150;
    skidFilter.Q.value = 3.0;

    this.skidGain = this.ctx.createGain();
    this.skidGain.gain.value = 0.0;

    skidSrc.connect(skidFilter);
    skidFilter.connect(this.skidGain);
    this.skidGain.connect(this.masterGain);
    skidSrc.start();

    // Car horn
    this.hornOsc = this.ctx.createOscillator();
    this.hornOsc.type = 'triangle';
    this.hornOsc.frequency.value = 340;
    this.hornGain = this.ctx.createGain();
    this.hornGain.gain.value = 0;
    this.hornOsc.connect(this.hornGain);
    this.hornGain.connect(this.masterGain);
    this.hornOsc.start();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public updateVehicle(inCar: boolean, rpm: number, lateralSlip: number, hornActive: boolean): void {
    if (!this.ctx || !this.engineOsc || !this.engineFilter || !this.engineGain || !this.skidGain || !this.hornGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const freq = 42 + (rpm / 6000) * 145;
    this.engineOsc.frequency.setTargetAtTime(freq, now, 0.06);
    this.engineFilter.frequency.setTargetAtTime(160 + (rpm / 6000) * 620, now, 0.06);
    this.engineGain.gain.setTargetAtTime(inCar ? 0.08 + (rpm / 6000) * 0.06 : 0.0, now, 0.08);
    this.skidGain.gain.setTargetAtTime(inCar ? lateralSlip * 0.075 : 0.0, now, 0.04);
    this.hornGain.gain.setTargetAtTime(inCar && hornActive ? 0.12 : 0.0, now, 0.02);
  }

  public playDoorSound(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.09);
    g.gain.setValueAtTime(0.25, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  private playNoiseBurst(duration: number, filterFreq: number, q: number, peak: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * duration));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(filterFreq, now);
    filt.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(peak, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    src.start(now);
  }

  private playTone(freqStart: number, freqEnd: number, duration: number, type: OscillatorType, peak: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    g.gain.setValueAtTime(peak, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playGunshot(kind: 'crowbar' | 'pistol' | 'shotgun' | 'rifle'): void {
    if (kind === 'crowbar') {
      this.playNoiseBurst(0.08, 600, 1.5, 0.22);
      this.playTone(220, 90, 0.09, 'triangle', 0.16);
    } else if (kind === 'pistol') {
      this.playNoiseBurst(0.11, 1400, 0.9, 0.35);
      this.playTone(280, 60, 0.09, 'sawtooth', 0.22);
    } else if (kind === 'shotgun') {
      this.playNoiseBurst(0.24, 720, 0.65, 0.5);
      this.playTone(170, 38, 0.18, 'sawtooth', 0.32);
    } else {
      this.playNoiseBurst(0.09, 1750, 0.85, 0.36);
      this.playTone(320, 72, 0.08, 'square', 0.18);
    }
  }

  public playReload(): void {
    this.playTone(520, 780, 0.07, 'square', 0.08);
    setTimeout(() => this.playTone(440, 290, 0.08, 'square', 0.08), 110);
  }

  public playZombieHit(headshot: boolean): void {
    if (headshot) {
      this.playTone(980, 1420, 0.08, 'triangle', 0.18);
    } else {
      this.playTone(240, 130, 0.06, 'sine', 0.14);
    }
  }

  public playCarRam(heavy: boolean): void {
    this.playNoiseBurst(heavy ? 0.22 : 0.14, 340, 0.8, heavy ? 0.42 : 0.28);
    this.playTone(heavy ? 120 : 160, 36, heavy ? 0.2 : 0.12, 'sawtooth', heavy ? 0.28 : 0.2);
  }

  public playPlayerHurt(): void {
    this.playTone(180, 70, 0.16, 'sawtooth', 0.22);
  }

  public playLootChime(): void {
    this.playTone(587, 880, 0.11, 'triangle', 0.14);
    setTimeout(() => this.playTone(880, 1174, 0.14, 'triangle', 0.12), 80);
  }

  public playBankChime(): void {
    this.playTone(523, 659, 0.12, 'sine', 0.14);
    setTimeout(() => this.playTone(659, 1046, 0.2, 'sine', 0.14), 95);
  }

  public playRescueChime(): void {
    this.playTone(523, 523, 0.1, 'triangle', 0.15);
    setTimeout(() => this.playTone(659, 659, 0.12, 'triangle', 0.15), 90);
    setTimeout(() => this.playTone(784, 1046, 0.22, 'triangle', 0.16), 190);
  }

  public playCivilianPenalty(): void {
    this.playTone(420, 140, 0.24, 'sawtooth', 0.24);
    setTimeout(() => this.playTone(280, 90, 0.3, 'sawtooth', 0.24), 160);
  }

  public playRadioBeep(): void {
    this.playTone(1320, 1320, 0.045, 'square', 0.06);
    setTimeout(() => this.playTone(1640, 1640, 0.055, 'square', 0.06), 60);
  }

  public playFlarePop(): void {
    this.playNoiseBurst(0.28, 1200, 0.8, 0.22);
    this.playTone(420, 980, 0.22, 'sine', 0.14);
  }

  public playLockdownSiren(): void {
    this.playTone(760, 420, 0.28, 'sawtooth', 0.22);
    setTimeout(() => this.playTone(760, 420, 0.28, 'sawtooth', 0.22), 320);
  }

  public playCarAlarmPulse(gainScale = 1): void {
    const g = Math.max(0.05, Math.min(1, gainScale));
    this.playTone(840, 640, 0.19, 'square', 0.13 * g);
    setTimeout(() => this.playTone(840, 640, 0.19, 'square', 0.13 * g), 220);
  }

  public playScreamerShriek(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1450, now);
    osc.frequency.exponentialRampToValueAtTime(2150, now + 0.18);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.65);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.68);
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(1600, now);
    filt.Q.value = 2.0;
    osc.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.7);
    this.playNoiseBurst(0.55, 2200, 1.4, 0.12);
  }

  public playExplosion(): void {
    this.playTone(115, 24, 0.58, 'sine', 0.55);
    this.playNoiseBurst(0.68, 420, 0.55, 0.55);
    setTimeout(() => this.playNoiseBurst(0.45, 260, 0.7, 0.3), 120);
  }

  public playLatchThud(): void {
    this.playTone(165, 52, 0.14, 'triangle', 0.3);
    this.playNoiseBurst(0.11, 520, 1.2, 0.24);
  }

  public updateHeartbeat(dt: number, dread: number): void {
    if (dread <= 0.28 || !this.ctx || !this.masterGain || this.muted) {
      this.heartbeatTimer = 0.2;
      return;
    }
    this.heartbeatTimer -= dt;
    if (this.heartbeatTimer <= 0) {
      const t = Math.max(0, Math.min(1, (dread - 0.28) / 0.72));
      const bpm = 68 + t * 77; // 68 -> 145 BPM
      const gain = 0.06 + t * 0.18;
      this.playTone(58, 36, 0.11, 'sine', gain);
      setTimeout(() => this.playTone(46, 30, 0.13, 'sine', gain * 0.78), 150);
      this.heartbeatTimer = 60 / bpm;
    }
  }

  public dispose(): void {
    void this.ctx?.close();
    this.ctx = null;
  }
}
