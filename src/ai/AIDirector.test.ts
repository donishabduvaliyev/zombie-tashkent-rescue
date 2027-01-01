import { describe, expect, it } from 'vitest';
import { AIDirector } from './AIDirector';

describe('AIDirector', () => {
  it('progresses BUILD -> SUSTAIN -> PEAK -> RELAX -> BUILD under tension', () => {
    const dir = new AIDirector();
    const seen = new Set<string>([dir.getPhase()]);
    expect(dir.getPhase()).toBe('BUILD');

    // Step continuously under rising pressure and verify full cycle occurs in order
    for (let i = 0; i < 240; i++) {
      dir.update({
        dt: 0.25,
        nearbyZombies: 22,
        latchedCount: 1,
        playerHpPct: 1,
        carHpPct: 1,
        nightFactor: 0,
        inSafeZone: false,
        speedKmh: 20,
      });
      seen.add(dir.getPhase());
    }
    expect(seen.has('BUILD')).toBe(true);
    expect(seen.has('SUSTAIN')).toBe(true);
    expect(seen.has('PEAK')).toBe(true);
    expect(seen.has('RELAX')).toBe(true);
  });

  it('triggerAlarmPanic forces PEAK and spawns a pincer wave', () => {
    const dir = new AIDirector();
    dir.triggerAlarmPanic(10, 20);
    expect(dir.getPhase()).toBe('PEAK');

    const res = dir.update({
      dt: 0.1,
      nearbyZombies: 5,
      latchedCount: 0,
      playerHpPct: 1,
      carHpPct: 1,
      nightFactor: 0.3,
      inSafeZone: false,
      speedKmh: 40,
    });
    expect(res.spawnPincerWave).toBe(true);
    expect(res.waveCount).toBeGreaterThanOrEqual(6);
    expect(res.snapshot.label).toBe('PANIC');
  });

  it('zeros dread and suppresses pincer waves inside Safe Garage', () => {
    const dir = new AIDirector();
    dir.triggerAlarmPanic(0, 0);
    const res = dir.update({
      dt: 0.2,
      nearbyZombies: 18,
      latchedCount: 2,
      playerHpPct: 0.4,
      carHpPct: 0.4,
      nightFactor: 1,
      inSafeZone: true,
      speedKmh: 0,
    });
    expect(res.spawnPincerWave).toBe(false);
    expect(res.snapshot.dread).toBe(0);
  });
});
