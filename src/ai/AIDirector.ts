export type DirectorPhase = 'RELAX' | 'BUILD' | 'SUSTAIN' | 'PEAK';

export interface DirectorSnapshot {
  phase: DirectorPhase;
  intensity: number;
  targetPopRatio: number;
  dread: number;
  label: 'CALM' | 'HUNTED' | 'SWARM' | 'PANIC';
}

export interface DirectorUpdateInput {
  dt: number;
  nearbyZombies: number;
  latchedCount: number;
  playerHpPct: number;
  carHpPct: number;
  nightFactor: number;
  inSafeZone: boolean;
  speedKmh: number;
}

export interface DirectorUpdateResult {
  spawnPincerWave: boolean;
  waveCount: number;
  snapshot: DirectorSnapshot;
}

const PHASE_LABELS: Record<DirectorPhase, DirectorSnapshot['label']> = {
  RELAX: 'CALM',
  BUILD: 'HUNTED',
  SUSTAIN: 'SWARM',
  PEAK: 'PANIC',
};

const PHASE_POP_RATIOS: Record<DirectorPhase, number> = {
  RELAX: 0.42,
  BUILD: 0.62,
  SUSTAIN: 0.84,
  PEAK: 1.0,
};

/**
 * Left 4 Dead-inspired pacing director that cycles tension through
 * RELAX -> BUILD -> SUSTAIN -> PEAK and triggers coordinated pincer waves.
 */
export class AIDirector {
  private phase: DirectorPhase = 'BUILD';
  private phaseTimer = 16;
  private intensity = 0.25;
  private dread = 0;
  private highIntensityTimer = 0;
  private waveCooldown = 5;
  private pendingForcedWave = false;

  public getPhase(): DirectorPhase {
    return this.phase;
  }

  public getIntensity(): number {
    return this.intensity;
  }

  public notifyDamage(amount: number): void {
    this.intensity = Math.min(1, this.intensity + Math.max(0, amount) / 85);
  }

  public notifyKill(isSpecial: boolean): void {
    this.intensity = Math.min(1, this.intensity + (isSpecial ? 0.07 : 0.025));
  }

  public triggerAlarmPanic(_x: number, _z: number): void {
    this.phase = 'PEAK';
    this.phaseTimer = 18;
    this.highIntensityTimer = 0;
    this.intensity = Math.max(this.intensity, 0.85);
    this.waveCooldown = 0;
    this.pendingForcedWave = true;
  }

  public triggerScreamerRally(_x: number, _z: number): void {
    this.intensity = Math.min(1, this.intensity + 0.35);
    if (this.phase === 'BUILD' || this.phase === 'SUSTAIN') {
      this.phase = 'PEAK';
      this.phaseTimer = 15;
      this.highIntensityTimer = 0;
    } else if (this.phase === 'PEAK') {
      this.phaseTimer = Math.max(this.phaseTimer, 12);
    }
    this.waveCooldown = Math.min(this.waveCooldown, 1.0);
    this.pendingForcedWave = true;
  }

  public reset(): void {
    this.phase = 'BUILD';
    this.phaseTimer = 16;
    this.intensity = 0.25;
    this.dread = 0;
    this.highIntensityTimer = 0;
    this.waveCooldown = 5;
    this.pendingForcedWave = false;
  }

  public update(input: DirectorUpdateInput): DirectorUpdateResult {
    const dt = Math.max(0, Math.min(input.dt, 0.25));
    let spawnPincerWave = false;
    let waveCount = 0;

    if (input.inSafeZone) {
      this.intensity = Math.max(0, this.intensity - 0.25 * dt);
      this.dread = Math.max(0, this.dread - 1.6 * dt);
      this.highIntensityTimer = 0;
      this.pendingForcedWave = false;
      if (this.phase === 'PEAK' && this.intensity < 0.2) {
        this.phase = 'RELAX';
        this.phaseTimer = 12;
      }
      return {
        spawnPincerWave: false,
        waveCount: 0,
        snapshot: {
          phase: this.phase,
          intensity: this.intensity,
          targetPopRatio: PHASE_POP_RATIOS[this.phase],
          dread: 0,
          label: PHASE_LABELS[this.phase],
        },
      };
    }

    // Update intensity from live threat telemetry
    const decay = this.phase === 'RELAX' ? 0.06 : 0.025;
    const pressure =
      (input.nearbyZombies / 28) * 0.14 +
      input.latchedCount * 0.22 +
      Math.max(0, 1 - input.playerHpPct) * 0.08 +
      Math.max(0, 1 - input.carHpPct) * 0.05 +
      input.nightFactor * 0.04;
    const speedRelief = input.speedKmh > 65 ? 0.015 : 0;
    this.intensity = Math.max(0, Math.min(1, this.intensity + (pressure - decay - speedRelief) * dt));

    this.phaseTimer -= dt;
    this.waveCooldown = Math.max(0, this.waveCooldown - dt);

    if (this.intensity >= 0.96) {
      this.highIntensityTimer += dt;
    } else {
      this.highIntensityTimer = Math.max(0, this.highIntensityTimer - dt * 0.5);
    }

    // FSM transitions
    if (this.phase === 'RELAX') {
      if (this.phaseTimer <= 0) {
        this.phase = 'BUILD';
        this.phaseTimer = 18;
      }
    } else if (this.phase === 'BUILD') {
      if (this.intensity >= 0.48 || this.phaseTimer <= 0) {
        this.phase = 'SUSTAIN';
        this.phaseTimer = 14;
      }
    } else if (this.phase === 'SUSTAIN') {
      if (this.intensity >= 0.72 || this.phaseTimer <= 0) {
        this.enterPeak();
        spawnPincerWave = true;
      }
    } else if (this.phase === 'PEAK') {
      if (this.phaseTimer <= 0 || this.highIntensityTimer >= 6.0) {
        this.phase = 'RELAX';
        this.phaseTimer = 12;
        this.highIntensityTimer = 0;
        this.pendingForcedWave = false;
      } else if (this.pendingForcedWave || this.waveCooldown <= 0) {
        spawnPincerWave = true;
      }
    }

    if (this.pendingForcedWave && this.phase === 'PEAK') {
      spawnPincerWave = true;
    }

    if (spawnPincerWave) {
      this.pendingForcedWave = false;
      this.waveCooldown = 9.0;
      waveCount = Math.round(6 + Math.min(6, input.nightFactor * 4 + this.intensity * 3));
    }

    // Smooth dread level (0..1) drives heartbeat audio & tunnel-vision vignette
    const targetDread = Math.max(
      0,
      Math.min(
        1,
        Math.min(1, input.nearbyZombies / 18) * 0.48 +
          input.latchedCount * 0.35 +
          Math.max(0, 1 - input.playerHpPct) * 0.45 +
          (this.phase === 'PEAK' ? 0.22 : this.phase === 'SUSTAIN' ? 0.08 : 0),
      ),
    );
    const blend = targetDread > this.dread ? Math.min(1, dt * 3.2) : Math.min(1, dt * 1.1);
    this.dread += (targetDread - this.dread) * blend;

    return {
      spawnPincerWave,
      waveCount,
      snapshot: {
        phase: this.phase,
        intensity: this.intensity,
        targetPopRatio: Math.min(1, PHASE_POP_RATIOS[this.phase] + input.nightFactor * 0.12),
        dread: this.dread,
        label: PHASE_LABELS[this.phase],
      },
    };
  }

  private enterPeak(): void {
    this.phase = 'PEAK';
    this.phaseTimer = 16;
    this.highIntensityTimer = 0;
    this.waveCooldown = 9.0;
  }
}
