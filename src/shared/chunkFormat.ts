export const ORIGIN_LAT = 41.3111;
export const ORIGIN_LON = 69.2797;
export const CHUNK_SIZE = 500;
export const CHUNK_MAGIC = 0x48434454; // 'TDCH' in little-endian
export const CHUNK_VERSION = 2;

const EARTH_RADIUS_M = 6378137;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const COS_ORIGIN_LAT = Math.cos(ORIGIN_LAT * DEG_TO_RAD);

/**
 * Projects WGS84 (lat, lon) into local right-handed meters (x = East, z = South, -z = North)
 * centered at Amir Temur Square, Tashkent.
 */
export function latLonToEnu(lat: number, lon: number): { x: number; z: number } {
  const x = (lon - ORIGIN_LON) * DEG_TO_RAD * EARTH_RADIUS_M * COS_ORIGIN_LAT;
  const z = -(lat - ORIGIN_LAT) * DEG_TO_RAD * EARTH_RADIUS_M;
  return { x, z };
}

/**
 * Inverse projection from local ENU meters back to WGS84 (lat, lon).
 */
export function enuToLatLon(x: number, z: number): { lat: number; lon: number } {
  const lat = ORIGIN_LAT - (z / EARTH_RADIUS_M) * RAD_TO_DEG;
  const lon = ORIGIN_LON + (x / (EARTH_RADIUS_M * COS_ORIGIN_LAT)) * RAD_TO_DEG;
  return { lat, lon };
}

export function worldToChunk(x: number, z: number): { cx: number; cz: number } {
  return {
    cx: Math.floor(x / CHUNK_SIZE),
    cz: Math.floor(z / CHUNK_SIZE),
  };
}

export function chunkKey(cx: number, cz: number): string {
  return `${cx}_${cz}`;
}

export const RoadClass = {
  Motorway: 0,
  Primary: 1,
  Secondary: 2,
  Tertiary: 3,
  Residential: 4,
  Service: 5,
  Footway: 6,
} as const;
export type RoadClass = (typeof RoadClass)[keyof typeof RoadClass];

export const FacadeStyle = {
  SovietPanel: 0,
  Brick: 1,
  ModernGlass: 2,
  Commercial: 3,
  Mahalla: 4,
  Monumental: 5,
} as const;
export type FacadeStyle = (typeof FacadeStyle)[keyof typeof FacadeStyle];

export const RoofType = {
  Flat: 0,
  Gable: 1,
  Dome: 2,
} as const;
export type RoofType = (typeof RoofType)[keyof typeof RoofType];

export const LanduseKind = {
  Park: 0,
  Plaza: 1,
  Water: 2,
} as const;
export type LanduseKind = (typeof LanduseKind)[keyof typeof LanduseKind];

export const PropKind = {
  Streetlight: 0,
  TreeBroadleaf: 1,
  TreeCypress: 2,
  TrafficLight: 3,
  Crosswalk: 4,
} as const;
export type PropKind = (typeof PropKind)[keyof typeof PropKind];

export interface Vec2 {
  x: number;
  z: number;
}

export interface RoadSegment {
  roadClass: RoadClass;
  lanes: number;
  width: number;
  speedLimit: number;
  flags: number; // bit 0: crosswalk at start, bit 1: oneway, bit 2: hasSidewalk
  name: string;
  points: Vec2[]; // chunk-local meters
}

export interface BuildingFootprint {
  osmId: number;
  baseY: number;
  height: number;
  roofType: RoofType;
  facadeStyle: FacadeStyle;
  flags: number; // bit 0: isHeroOverride
  colorTint: number; // 0xRRGGBB uint32
  points: Vec2[]; // CCW chunk-local meters
}

export interface LandusePoly {
  kind: LanduseKind;
  points: Vec2[]; // CCW chunk-local meters
}

export interface PropInstance {
  x: number; // chunk-local meters
  z: number;
  yaw: number;
  kind: PropKind;
  scale: number; // for Crosswalk: road width in meters
}

export interface JunctionCap {
  x: number; // chunk-local meters
  z: number;
  radius: number;
  isPrimary: boolean;
}

export interface ColliderBox {
  x: number; // chunk-local center
  z: number;
  hx: number; // half-extents
  hz: number;
  height: number;
  yaw: number;
}

export interface ChunkData {
  cx: number;
  cz: number;
  roads: RoadSegment[];
  buildings: BuildingFootprint[];
  landuse: LandusePoly[];
  props: PropInstance[];
  colliders: ColliderBox[];
  junctions: JunctionCap[];
}

export interface HeroLandmarkConfig {
  id: string;
  name: string;
  x: number;
  z: number;
  radius: number;
  yaw: number;
  modelUrl: string | null;
}

export interface PoiConfig {
  id: string;
  name: string;
  category: 'safe_garage' | 'loot' | 'landmark';
  x: number;
  z: number;
  lat: number;
  lon: number;
  description?: string;
}

export interface CityChunkManifest {
  version: number;
  chunkSize: number;
  origin: { lat: number; lon: number };
  bounds: { minCx: number; maxCx: number; minCz: number; maxCz: number };
  chunks: Array<{ cx: number; cz: number; bytes: number; buildings: number; roads: number }>;
  spawnPoint: { x: number; z: number; yaw: number };
  safeGarage: PoiConfig;
  heroLandmarks: HeroLandmarkConfig[];
  lootZones: PoiConfig[];
  stats: {
    totalChunks: number;
    totalBuildings: number;
    totalRoads: number;
    totalProps: number;
    totalColliders: number;
    totalJunctions: number;
    propsOnRoad: number;
  };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Encodes a ChunkData structure into a compact little-endian TDCH v2 binary buffer.
 */
export function encodeChunk(data: ChunkData): Uint8Array {
  const nameBytes = data.roads.map((r) => encoder.encode(r.name.slice(0, 63)));

  let size = 32; // Header
  for (let i = 0; i < data.roads.length; i++) {
    const r = data.roads[i];
    size += 8 + 1 + nameBytes[i].length + 2 + r.points.length * 8;
  }
  for (const b of data.buildings) {
    size += 4 + 4 + 4 + 4 + 4 + 2 + b.points.length * 8;
  }
  for (const l of data.landuse) {
    size += 2 + 2 + l.points.length * 8;
  }
  size += data.props.length * 20;
  size += data.colliders.length * 24;
  size += data.junctions.length * 16;

  const buffer = new ArrayBuffer(size);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let off = 0;

  // Header (32 bytes)
  view.setUint32(off, CHUNK_MAGIC, true); off += 4;
  view.setUint16(off, CHUNK_VERSION, true); off += 2;
  view.setInt16(off, data.cx, true); off += 2;
  view.setInt16(off, data.cz, true); off += 2;
  view.setUint16(off, data.roads.length, true); off += 2;
  view.setUint32(off, data.buildings.length, true); off += 4;
  view.setUint32(off, data.landuse.length, true); off += 4;
  view.setUint32(off, data.props.length, true); off += 4;
  view.setUint32(off, data.colliders.length, true); off += 4;
  view.setUint32(off, data.junctions.length, true); off += 4;

  // Roads
  for (let i = 0; i < data.roads.length; i++) {
    const r = data.roads[i];
    const nb = nameBytes[i];
    view.setUint8(off++, r.roadClass);
    view.setUint8(off++, r.lanes);
    view.setUint8(off++, r.flags);
    view.setUint8(off++, r.speedLimit);
    view.setFloat32(off, r.width, true); off += 4;
    view.setUint8(off++, nb.length);
    bytes.set(nb, off); off += nb.length;
    view.setUint16(off, r.points.length, true); off += 2;
    for (const p of r.points) {
      view.setFloat32(off, p.x, true); off += 4;
      view.setFloat32(off, p.z, true); off += 4;
    }
  }

  // Buildings (v2 includes uint32 colorTint)
  for (const b of data.buildings) {
    view.setUint32(off, b.osmId >>> 0, true); off += 4;
    view.setFloat32(off, b.baseY, true); off += 4;
    view.setFloat32(off, b.height, true); off += 4;
    view.setUint32(off, b.colorTint >>> 0, true); off += 4;
    view.setUint8(off++, b.roofType);
    view.setUint8(off++, b.facadeStyle);
    view.setUint8(off++, b.flags);
    view.setUint8(off++, 0); // padding
    view.setUint16(off, b.points.length, true); off += 2;
    for (const p of b.points) {
      view.setFloat32(off, p.x, true); off += 4;
      view.setFloat32(off, p.z, true); off += 4;
    }
  }

  // Landuse
  for (const l of data.landuse) {
    view.setUint8(off++, l.kind);
    view.setUint8(off++, 0); // padding
    view.setUint16(off, l.points.length, true); off += 2;
    for (const p of l.points) {
      view.setFloat32(off, p.x, true); off += 4;
      view.setFloat32(off, p.z, true); off += 4;
    }
  }

  // Props (20 bytes each)
  for (const pr of data.props) {
    view.setFloat32(off, pr.x, true); off += 4;
    view.setFloat32(off, pr.z, true); off += 4;
    view.setFloat32(off, pr.yaw, true); off += 4;
    view.setFloat32(off, pr.scale, true); off += 4;
    view.setUint8(off++, pr.kind);
    off += 3; // padding
  }

  // Colliders (24 bytes each)
  for (const c of data.colliders) {
    view.setFloat32(off, c.x, true); off += 4;
    view.setFloat32(off, c.z, true); off += 4;
    view.setFloat32(off, c.hx, true); off += 4;
    view.setFloat32(off, c.hz, true); off += 4;
    view.setFloat32(off, c.height, true); off += 4;
    view.setFloat32(off, c.yaw, true); off += 4;
  }

  // JunctionCaps (16 bytes each)
  for (const j of data.junctions) {
    view.setFloat32(off, j.x, true); off += 4;
    view.setFloat32(off, j.z, true); off += 4;
    view.setFloat32(off, j.radius, true); off += 4;
    view.setUint8(off++, j.isPrimary ? 1 : 0);
    off += 3; // padding
  }

  return bytes;
}

/**
 * Decodes a TDCH v2 binary buffer back into a ChunkData structure.
 */
export function decodeChunk(input: ArrayBuffer | Uint8Array): ChunkData {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 0;

  const magic = view.getUint32(off, true); off += 4;
  if (magic !== CHUNK_MAGIC) {
    throw new Error(`Invalid chunk magic: 0x${magic.toString(16)}`);
  }
  const version = view.getUint16(off, true); off += 2;
  if (version !== CHUNK_VERSION) {
    throw new Error(`Unsupported chunk version: ${version}`);
  }
  const cx = view.getInt16(off, true); off += 2;
  const cz = view.getInt16(off, true); off += 2;
  const roadCount = view.getUint16(off, true); off += 2;
  const buildingCount = view.getUint32(off, true); off += 4;
  const landuseCount = view.getUint32(off, true); off += 4;
  const propCount = view.getUint32(off, true); off += 4;
  const colliderCount = view.getUint32(off, true); off += 4;
  const junctionCount = view.getUint32(off, true); off += 4;

  const roads: RoadSegment[] = new Array(roadCount);
  for (let i = 0; i < roadCount; i++) {
    const roadClass = view.getUint8(off++) as RoadClass;
    const lanes = view.getUint8(off++);
    const flags = view.getUint8(off++);
    const speedLimit = view.getUint8(off++);
    const width = view.getFloat32(off, true); off += 4;
    const nameLen = view.getUint8(off++);
    const name = decoder.decode(bytes.subarray(off, off + nameLen));
    off += nameLen;
    const ptCount = view.getUint16(off, true); off += 2;
    const points: Vec2[] = new Array(ptCount);
    for (let p = 0; p < ptCount; p++) {
      const x = view.getFloat32(off, true); off += 4;
      const z = view.getFloat32(off, true); off += 4;
      points[p] = { x, z };
    }
    roads[i] = { roadClass, lanes, width, speedLimit, flags, name, points };
  }

  const buildings: BuildingFootprint[] = new Array(buildingCount);
  for (let i = 0; i < buildingCount; i++) {
    const osmId = view.getUint32(off, true); off += 4;
    const baseY = view.getFloat32(off, true); off += 4;
    const height = view.getFloat32(off, true); off += 4;
    const colorTint = view.getUint32(off, true); off += 4;
    const roofType = view.getUint8(off++) as RoofType;
    const facadeStyle = view.getUint8(off++) as FacadeStyle;
    const flags = view.getUint8(off++);
    off++; // padding
    const ptCount = view.getUint16(off, true); off += 2;
    const points: Vec2[] = new Array(ptCount);
    for (let p = 0; p < ptCount; p++) {
      const x = view.getFloat32(off, true); off += 4;
      const z = view.getFloat32(off, true); off += 4;
      points[p] = { x, z };
    }
    buildings[i] = { osmId, baseY, height, roofType, facadeStyle, flags, colorTint, points };
  }

  const landuse: LandusePoly[] = new Array(landuseCount);
  for (let i = 0; i < landuseCount; i++) {
    const kind = view.getUint8(off++) as LanduseKind;
    off++; // padding
    const ptCount = view.getUint16(off, true); off += 2;
    const points: Vec2[] = new Array(ptCount);
    for (let p = 0; p < ptCount; p++) {
      const x = view.getFloat32(off, true); off += 4;
      const z = view.getFloat32(off, true); off += 4;
      points[p] = { x, z };
    }
    landuse[i] = { kind, points };
  }

  const props: PropInstance[] = new Array(propCount);
  for (let i = 0; i < propCount; i++) {
    const x = view.getFloat32(off, true); off += 4;
    const z = view.getFloat32(off, true); off += 4;
    const yaw = view.getFloat32(off, true); off += 4;
    const scale = view.getFloat32(off, true); off += 4;
    const kind = view.getUint8(off++) as PropKind;
    off += 3; // padding
    props[i] = { x, z, yaw, kind, scale };
  }

  const colliders: ColliderBox[] = new Array(colliderCount);
  for (let i = 0; i < colliderCount; i++) {
    const x = view.getFloat32(off, true); off += 4;
    const z = view.getFloat32(off, true); off += 4;
    const hx = view.getFloat32(off, true); off += 4;
    const hz = view.getFloat32(off, true); off += 4;
    const height = view.getFloat32(off, true); off += 4;
    const yaw = view.getFloat32(off, true); off += 4;
    colliders[i] = { x, z, hx, hz, height, yaw };
  }

  const junctions: JunctionCap[] = new Array(junctionCount);
  for (let i = 0; i < junctionCount; i++) {
    const x = view.getFloat32(off, true); off += 4;
    const z = view.getFloat32(off, true); off += 4;
    const radius = view.getFloat32(off, true); off += 4;
    const isPrimary = view.getUint8(off++) === 1;
    off += 3; // padding
    junctions[i] = { x, z, radius, isPrimary };
  }

  return { cx, cz, roads, buildings, landuse, props, colliders, junctions };
}

/**
 * Signed 2D area in (x, z). Positive = CCW in XZ viewed from +Y above (using z-down flip).
 */
export function polygonSignedArea(points: Vec2[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a.x * b.z - b.x * a.z;
  }
  return area * 0.5;
}

/**
 * Ensures polygon vertices follow a consistent winding order for outward-facing wall normals.
 */
export function ensureCCW(points: Vec2[]): Vec2[] {
  if (points.length < 3) return points;
  return polygonSignedArea(points) > 0 ? [...points].reverse() : points;
}
