import { describe, expect, it } from 'vitest';
import { getVehicleModifiers } from '../../game/UpgradeSystem';
import { VEHICLE_SPECS, combineVehicleStats } from '../VehicleSpecs';

describe('VehicleSpecs & class balancing', () => {
  it('gives distinct stats across hero vehicle classes', () => {
    expect(VEHICLE_SPECS.tahoe_police.passengerCapacity).toBe(4);
    expect(VEHICLE_SPECS.tahoe_police.baseRamMult).toBeGreaterThan(1.5);
    expect(VEHICLE_SPECS.camaro.passengerCapacity).toBe(2);
    expect(VEHICLE_SPECS.camaro.baseTopSpeedKmh).toBeGreaterThanOrEqual(220);
    expect(VEHICLE_SPECS.corvette_z06.baseTopSpeedKmh).toBeGreaterThan(VEHICLE_SPECS.camaro.baseTopSpeedKmh);
    expect(VEHICLE_SPECS.cobalt_ltz.baseFuelBurnMult).toBeLessThan(0.8);
    expect(VEHICLE_SPECS.nexia_2.baseFuelBurnMult).toBeLessThan(0.75);
  });

  it('stacks Safe Garage upgrades on top of vehicle class stats', () => {
    const mods = getVehicleModifiers({ bullbar: 2, armor: 1, engine: 1, fuelTank: 1 });
    const tahoe = combineVehicleStats(VEHICLE_SPECS.tahoe_police, mods);
    expect(tahoe.maxHp).toBe(225); // 180 base + 45 armor lvl 1
    expect(tahoe.ramDamageMult).toBeCloseTo(1.55 * 2.3, 2);
    expect(tahoe.fuelBurnMult).toBeCloseTo(1.25 * 0.7, 2);
    expect(tahoe.maxSpeedBonusKmh).toBe(11); // (158 - 165) + 18
  });
});