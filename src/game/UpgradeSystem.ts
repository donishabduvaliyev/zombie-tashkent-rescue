export type UpgradeKey = 'bullbar' | 'armor' | 'engine' | 'fuelTank';
export type WeaponId = 'crowbar' | 'pistol' | 'shotgun' | 'rifle';
export type CraftId = 'ammo_pack' | 'medkit' | 'fuel_can';

export interface UpgradeLevels {
  bullbar: number;
  armor: number;
  engine: number;
  fuelTank: number;
}

export interface UpgradeDef {
  key: UpgradeKey;
  label: string;
  desc: string;
  maxLevel: number;
  costs: number[];
}

export const UPGRADE_DEFS: Record<UpgradeKey, UpgradeDef> = {
  bullbar: {
    key: 'bullbar',
    label: 'Steel Bullbar',
    desc: 'Multiplies ram damage & slashes front impact wear',
    maxLevel: 3,
    costs: [30, 60, 100],
  },
  armor: {
    key: 'armor',
    label: 'Chassis Armor',
    desc: 'Increases maximum vehicle structural HP',
    maxLevel: 3,
    costs: [35, 70, 110],
  },
  engine: {
    key: 'engine',
    label: 'Engine Turbo',
    desc: 'Boosts torque, top speed & nitro recharge rate',
    maxLevel: 3,
    costs: [40, 80, 120],
  },
  fuelTank: {
    key: 'fuelTank',
    label: 'Aux Fuel Tank',
    desc: 'Reduces petrol burn rate during long runs',
    maxLevel: 2,
    costs: [30, 65],
  },
};

export const WEAPON_UNLOCK_COSTS: Record<'shotgun' | 'rifle', { cost: number; label: string; desc: string }> = {
  shotgun: {
    cost: 40,
    label: 'Pump Shotgun (12g)',
    desc: '7-pellet close-range devastation & heavy knockback',
  },
  rifle: {
    cost: 75,
    label: 'AK-74 Rifle (5.45)',
    desc: 'High-DPS automatic rifle for night runner swarms',
  },
};

export const CRAFT_RECIPES: Record<CraftId, { cost: number; label: string; desc: string }> = {
  ammo_pack: {
    cost: 15,
    label: 'Ammo Crate',
    desc: '+24 9mm · +12 12g · +30 5.45 rounds',
  },
  medkit: {
    cost: 12,
    label: 'Medkit',
    desc: 'Restores +55 HP on foot ([Q])',
  },
  fuel_can: {
    cost: 10,
    label: 'Petrol Can',
    desc: 'Adds +45% vehicle fuel ([G])',
  },
};

export interface VehicleModifiers {
  bullbarLevel: number;
  ramDamageMult: number;
  impactDamageReduction: number; // 0..0.9
  maxHp: number;
  engineForceMult: number;
  maxSpeedBonusKmh: number;
  nitroRechargeMult: number;
  fuelBurnMult: number;
}

export function getUpgradeCost(key: UpgradeKey, currentLevel: number): number | null {
  const def = UPGRADE_DEFS[key];
  if (currentLevel >= def.maxLevel) return null;
  return def.costs[currentLevel] ?? null;
}

export function getVehicleModifiers(upgrades: UpgradeLevels): VehicleModifiers {
  const bb = Math.max(0, Math.min(3, upgrades.bullbar));
  const ar = Math.max(0, Math.min(3, upgrades.armor));
  const en = Math.max(0, Math.min(3, upgrades.engine));
  const ft = Math.max(0, Math.min(2, upgrades.fuelTank));

  return {
    bullbarLevel: bb,
    ramDamageMult: [1.0, 1.6, 2.3, 3.2][bb],
    impactDamageReduction: [0.0, 0.45, 0.75, 0.9][bb],
    maxHp: [100, 145, 190, 240][ar],
    engineForceMult: [1.0, 1.18, 1.35, 1.52][en],
    maxSpeedBonusKmh: [0, 18, 34, 50][en],
    nitroRechargeMult: [1.0, 1.25, 1.5, 1.8][en],
    fuelBurnMult: [1.0, 0.7, 0.45][ft],
  };
}
