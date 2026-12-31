import type { VehicleModifiers } from '../game/UpgradeSystem';

export interface VehicleClassSpec {
  id: string;
  label: string;
  modelUrl: string;
  length: number;
  flipZ?: boolean;
  yOffset?: number;
  baseTopSpeedKmh: number;
  baseEngineForce: number;
  baseMaxHp: number;
  baseRamMult: number;
  baseFuelBurnMult: number;
  passengerCapacity: number;
  isFerrari?: boolean;
}

export interface AbandonedCarSpec {
  id: string;
  label: string;
  modelUrl: string;
  length: number;
}

export const VEHICLE_SPECS: Record<string, VehicleClassSpec> = {
  player_sedan: {
    id: 'player_sedan',
    label: 'GT Coupe',
    modelUrl: '/assets/models/player_car.glb',
    length: 4.48,
    flipZ: true,
    yOffset: -0.34,
    baseTopSpeedKmh: 165,
    baseEngineForce: 4900,
    baseMaxHp: 100,
    baseRamMult: 1.0,
    baseFuelBurnMult: 1.0,
    passengerCapacity: 3,
    isFerrari: true,
  },
  tahoe_police: {
    id: 'tahoe_police',
    label: 'Tahoe Police',
    modelUrl: '/assets/models/cars/tahoe_police.glb',
    length: 5.18,
    flipZ: true,
    yOffset: -0.34,
    baseTopSpeedKmh: 158,
    baseEngineForce: 5400,
    baseMaxHp: 180,
    baseRamMult: 1.55,
    baseFuelBurnMult: 1.25,
    passengerCapacity: 4,
  },
  camaro: {
    id: 'camaro',
    label: 'Chevrolet Camaro',
    modelUrl: '/assets/models/cars/camaro.glb',
    length: 4.78,
    flipZ: false,
    yOffset: -0.34,
    baseTopSpeedKmh: 225,
    baseEngineForce: 6400,
    baseMaxHp: 110,
    baseRamMult: 1.05,
    baseFuelBurnMult: 1.3,
    passengerCapacity: 2,
  },
  corvette_z06: {
    id: 'corvette_z06',
    label: 'Corvette Z06',
    modelUrl: '/assets/models/cars/corvette_z06.glb',
    length: 4.69,
    flipZ: false,
    yOffset: -0.34,
    baseTopSpeedKmh: 240,
    baseEngineForce: 6900,
    baseMaxHp: 95,
    baseRamMult: 0.95,
    baseFuelBurnMult: 1.35,
    passengerCapacity: 2,
  },
  malibu_2021: {
    id: 'malibu_2021',
    label: 'Chevrolet Malibu',
    modelUrl: '/assets/models/cars/malibu_2021.glb',
    length: 4.92,
    flipZ: false,
    yOffset: -0.34,
    baseTopSpeedKmh: 190,
    baseEngineForce: 5300,
    baseMaxHp: 115,
    baseRamMult: 1.05,
    baseFuelBurnMult: 0.85,
    passengerCapacity: 3,
  },
  cobalt_ltz: {
    id: 'cobalt_ltz',
    label: 'Chevrolet Cobalt',
    modelUrl: '/assets/models/cars/cobalt_ltz.glb',
    length: 4.48,
    flipZ: true,
    yOffset: -0.34,
    baseTopSpeedKmh: 172,
    baseEngineForce: 4950,
    baseMaxHp: 110,
    baseRamMult: 1.0,
    baseFuelBurnMult: 0.72,
    passengerCapacity: 3,
  },
  nexia_2: {
    id: 'nexia_2',
    label: 'Daewoo Nexia 2',
    modelUrl: '/assets/models/cars/nexia_2.glb',
    length: 4.48,
    flipZ: false,
    yOffset: -0.34,
    baseTopSpeedKmh: 166,
    baseEngineForce: 4750,
    baseMaxHp: 105,
    baseRamMult: 1.0,
    baseFuelBurnMult: 0.68,
    passengerCapacity: 3,
  },
};

export const HERO_LANDMARK_CAR_IDS = [
  'tahoe_police',
  'cobalt_ltz',
  'camaro',
  'corvette_z06',
  'malibu_2021',
  'nexia_2',
] as const;

export const ABANDONED_CAR_CATALOG: AbandonedCarSpec[] = [
  { id: 'cobalt_ltz', label: 'Chevrolet Cobalt', modelUrl: '/assets/models/cars/cobalt_ltz.glb', length: 4.48 },
  { id: 'nexia_2', label: 'Daewoo Nexia 2', modelUrl: '/assets/models/cars/nexia_2.glb', length: 4.48 },
  { id: 'matiz', label: 'Daewoo Matiz', modelUrl: '/assets/models/cars/matiz.glb', length: 3.5 },
  { id: 'spark', label: 'Chevrolet Spark', modelUrl: '/assets/models/cars/spark.glb', length: 3.64 },
  { id: 'onix', label: 'Chevrolet Onix', modelUrl: '/assets/models/cars/onix.glb', length: 4.47 },
  { id: 'malibu_2013', label: 'Chevrolet Malibu 2013', modelUrl: '/assets/models/cars/malibu_2013.glb', length: 4.86 },
  { id: 'malibu_2021', label: 'Chevrolet Malibu 2021', modelUrl: '/assets/models/cars/malibu_2021.glb', length: 4.92 },
  { id: 'tracker_2022', label: 'Chevrolet Tracker RS', modelUrl: '/assets/models/cars/tracker_2022.glb', length: 4.27 },
  { id: 'tracker_2026', label: 'Chevrolet Tracker 2026', modelUrl: '/assets/models/cars/tracker_2026.glb', length: 4.3 },
  { id: 'trax_2021', label: 'Chevrolet Trax', modelUrl: '/assets/models/cars/trax_2021.glb', length: 4.28 },
  { id: 'equinox', label: 'Chevrolet Equinox', modelUrl: '/assets/models/cars/equinox.glb', length: 4.65 },
  { id: 'traverse', label: 'Chevrolet Traverse', modelUrl: '/assets/models/cars/traverse.glb', length: 5.19 },
  { id: 'blazer', label: 'Chevrolet Blazer', modelUrl: '/assets/models/cars/blazer.glb', length: 4.86 },
  { id: 'tahoe_police', label: 'Tahoe Police', modelUrl: '/assets/models/cars/tahoe_police.glb', length: 5.18 },
  { id: 'camaro', label: 'Chevrolet Camaro', modelUrl: '/assets/models/cars/camaro.glb', length: 4.78 },
  { id: 'corvette_z06', label: 'Corvette Z06', modelUrl: '/assets/models/cars/corvette_z06.glb', length: 4.69 },
];

export interface CombinedVehicleStats {
  maxHp: number;
  engineForceMult: number;
  maxSpeedBonusKmh: number;
  nitroRechargeMult: number;
  fuelBurnMult: number;
  ramDamageMult: number;
  impactDamageReduction: number;
}

export function combineVehicleStats(spec: VehicleClassSpec, mods: VehicleModifiers): CombinedVehicleStats {
  return {
    maxHp: Math.max(50, Math.round(spec.baseMaxHp + (mods.maxHp - 100))),
    engineForceMult: (spec.baseEngineForce / 4900) * mods.engineForceMult,
    maxSpeedBonusKmh: spec.baseTopSpeedKmh - 165 + mods.maxSpeedBonusKmh,
    nitroRechargeMult: mods.nitroRechargeMult,
    fuelBurnMult: spec.baseFuelBurnMult * mods.fuelBurnMult,
    ramDamageMult: spec.baseRamMult * mods.ramDamageMult,
    impactDamageReduction: mods.impactDamageReduction,
  };
}