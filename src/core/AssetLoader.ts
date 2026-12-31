import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface VehicleAssetConfig {
  modelUrl: string | null;
  scale?: number;
  flipZ?: boolean;
  yOffset?: number;
  label?: string;
}

export interface CharacterAssetConfig {
  modelUrl: string | null;
  scale?: number;
  flipZ?: boolean;
  yOffset?: number;
  clipUrls?: Partial<Record<'idle' | 'walk' | 'run' | 'atk' | 'dead', string>>;
}

export interface WeaponAssetConfig {
  modelUrl: string | null;
  scale?: number;
  offset?: [number, number, number];
  rotation?: [number, number, number];
}

export interface AssetManifest {
  version: number;
  vehicles: Record<string, VehicleAssetConfig>;
  abandonedVehicles: Array<{ id: string; label: string; modelUrl: string; length: number }>;
  characters: Record<string, CharacterAssetConfig>;
  weapons: Record<string, WeaponAssetConfig>;
  landmarks: Record<string, string | null>;
}

const DEFAULT_MANIFEST: AssetManifest = {
  version: 4,
  vehicles: {},
  abandonedVehicles: [],
  characters: {},
  weapons: {},
  landmarks: {},
};

let sharedLoader: GLTFLoader | null = null;
let sharedDraco: DRACOLoader | null = null;

function getLoader(): GLTFLoader {
  if (!sharedLoader) {
    sharedLoader = new GLTFLoader();
    sharedDraco = new DRACOLoader();
    sharedDraco.setDecoderPath('/draco/');
    sharedDraco.preload();
    sharedLoader.setDRACOLoader(sharedDraco);
  }
  return sharedLoader;
}

export async function loadAssetManifest(): Promise<AssetManifest> {
  try {
    const res = await fetch('/assets/manifest.json');
    if (!res.ok) return DEFAULT_MANIFEST;
    const json = (await res.json()) as Partial<AssetManifest>;
    return {
      version: json.version ?? 4,
      vehicles: json.vehicles ?? {},
      abandonedVehicles: json.abandonedVehicles ?? [],
      characters: json.characters ?? {},
      weapons: json.weapons ?? {},
      landmarks: json.landmarks ?? {},
    };
  } catch (err) {
    console.warn('Could not load /assets/manifest.json, using defaults.', err);
    return DEFAULT_MANIFEST;
  }
}

export function loadGltf(url: string): Promise<GLTF> {
  return getLoader().loadAsync(url);
}
