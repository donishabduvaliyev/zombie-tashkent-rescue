import fs from 'node:fs';
import path from 'node:path';
import config from './config/tashkent.json' with { type: 'json' };
import {
  CHUNK_SIZE,
  CHUNK_VERSION,
  FacadeStyle,
  LanduseKind,
  ORIGIN_LAT,
  ORIGIN_LON,
  PropKind,
  RoadClass,
  RoofType,
  chunkKey,
  encodeChunk,
  ensureCCW,
  latLonToEnu,
  worldToChunk,
  type BuildingFootprint,
  type ChunkData,
  type CityChunkManifest,
  type ColliderBox,
  type HeroLandmarkConfig,
  type JunctionCap,
  type LandusePoly,
  type PoiConfig,
  type RoadSegment,
  type Vec2,
} from '../src/shared/chunkFormat';
import type { NavEdge, NavGraph, NavNode } from '../src/shared/navGraph';

interface OsmNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
  tags?: Record<string, string>;
}

interface OsmWay {
  type: 'way';
  id: number;
  nodes: number[];
  tags?: Record<string, string>;
}

interface OsmRelation {
  type: 'relation';
  id: number;
  members: Array<{ type: string; ref: number; role: string }>;
  tags?: Record<string, string>;
}

type OsmElement = OsmNode | OsmWay | OsmRelation;

interface WorldRoadEdge {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfW: number;
  width: number;
  roadClass: RoadClass;
}

interface WorldBuildingPoly {
  points: Vec2[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const CACHE_FILE = path.resolve(process.cwd(), 'pipeline/cache/tashkent-central.osm.json');
const OUT_CHUNKS = path.resolve(process.cwd(), 'public/assets/chunks');
const OUT_CITY = path.resolve(process.cwd(), 'public/assets/city');
const GRID_CELL = 50;

function seededRand(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function cellKey(gx: number, gz: number): string {
  return `${gx}_${gz}`;
}

function pointToSegDistSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number): {
  distSq: number;
  cx: number;
  cz: number;
  dx: number;
  dz: number;
} {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  let t = 0;
  if (lenSq > 1e-6) {
    t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  }
  const cx = ax + t * dx;
  const cz = az + t * dz;
  const ex = px - cx;
  const ez = pz - cz;
  return { distSq: ex * ex + ez * ez, cx, cz, dx, dz };
}

function pointInPolygon(x: number, z: number, pts: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const zi = pts[i].z;
    const xj = pts[j].x;
    const zj = pts[j].z;
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function normalizeStreetName(raw: string): string {
  const s = raw.trim();
  const lower = s.toLowerCase();
  if (lower === 'srkver' || lower === 'skver' || lower === 'square' || lower.includes('amir timur xiyoboni')) {
    return 'Amir Temur Square';
  }
  return s;
}

const COLOR_MAP: Record<string, number> = {
  white: 0xf0ece3,
  beige: 0xe3d6c0,
  cream: 0xebe3d1,
  ivory: 0xf2ece0,
  sand: 0xdcc7a4,
  yellow: 0xe8d59b,
  brown: 0xa68970,
  grey: 0xb8bcc2,
  gray: 0xb8bcc2,
  silver: 0xcfd5dc,
  blue: 0xaec3d6,
  red: 0xbf8c7c,
  terracotta: 0xc4947a,
  pink: 0xd8bcb8,
  green: 0xafc2b2,
};

function parseBuildingTint(tags: Record<string, string>, style: FacadeStyle, osmId: number): number {
  const raw = (tags['building:colour'] || '').toLowerCase().trim();
  if (raw.startsWith('#') && raw.length === 7) {
    const v = parseInt(raw.slice(1), 16);
    if (Number.isFinite(v)) return v;
  }
  if (raw && COLOR_MAP[raw]) return COLOR_MAP[raw];

  const r = seededRand(osmId * 0.37 + 13.7);
  if (style === FacadeStyle.Monumental) {
    return r > 0.5 ? 0xf5f0e6 : r > 0.2 ? 0xebe3d4 : 0xe3dbc9;
  }
  if (style === FacadeStyle.SovietPanel) {
    return r > 0.66 ? 0xe8e0d2 : r > 0.33 ? 0xd9d4ca : 0xdfd3c0;
  }
  if (style === FacadeStyle.Brick) {
    return r > 0.5 ? 0xebd6c3 : 0xdec4ae;
  }
  if (style === FacadeStyle.ModernGlass) {
    return r > 0.5 ? 0xd9e8f5 : 0xc8d9e8;
  }
  if (style === FacadeStyle.Commercial) {
    return r > 0.5 ? 0xefe9de : 0xe2dbd0;
  }
  return r > 0.5 ? 0xe8d9bf : 0xdccaa8;
}

function classifyRoad(tags: Record<string, string>): {
  roadClass: RoadClass;
  width: number;
  lanes: number;
  speedLimit: number;
  drivable: boolean;
  oneway: boolean;
  hasSidewalk: boolean;
} | null {
  const hw = tags.highway;
  if (!hw) return null;

  const parsedLanes = tags.lanes ? parseInt(tags.lanes, 10) : NaN;
  const parsedWidth = tags.width ? parseFloat(tags.width) : NaN;
  const parsedSpeed = tags.maxspeed ? parseInt(tags.maxspeed, 10) : NaN;
  const oneway =
    tags.oneway === 'yes' ||
    tags.oneway === '1' ||
    tags.oneway === '-1' ||
    tags.junction === 'roundabout';

  switch (hw) {
    case 'motorway':
    case 'trunk': {
      const lanes = Number.isFinite(parsedLanes) ? Math.max(2, parsedLanes) : oneway ? 3 : 4;
      return {
        roadClass: RoadClass.Motorway,
        lanes,
        width: Number.isFinite(parsedWidth) ? Math.min(22, Math.max(6, parsedWidth)) : oneway ? Math.max(9.0, lanes * 3.3) : Math.max(13.5, lanes * 3.4),
        speedLimit: Number.isFinite(parsedSpeed) ? parsedSpeed : 70,
        drivable: true,
        oneway,
        hasSidewalk: true,
      };
    }
    case 'motorway_link':
    case 'trunk_link':
    case 'primary_link':
    case 'secondary_link':
    case 'tertiary_link': {
      const lanes = Number.isFinite(parsedLanes) ? Math.max(1, parsedLanes) : 2;
      return {
        roadClass: RoadClass.Secondary,
        lanes,
        width: Number.isFinite(parsedWidth) ? Math.min(12, Math.max(5.5, parsedWidth)) : 6.8,
        speedLimit: Number.isFinite(parsedSpeed) ? parsedSpeed : 40,
        drivable: true,
        oneway: true,
        hasSidewalk: false,
      };
    }
    case 'primary': {
      const lanes = Number.isFinite(parsedLanes) ? Math.max(2, parsedLanes) : oneway ? 3 : 4;
      return {
        roadClass: RoadClass.Primary,
        lanes,
        width: Number.isFinite(parsedWidth) ? Math.min(20, Math.max(6, parsedWidth)) : oneway ? Math.max(9.5, lanes * 3.25) : Math.max(13.0, lanes * 3.3),
        speedLimit: Number.isFinite(parsedSpeed) ? parsedSpeed : 60,
        drivable: true,
        oneway,
        hasSidewalk: true,
      };
    }
    case 'secondary': {
      const lanes = Number.isFinite(parsedLanes) ? Math.max(2, parsedLanes) : oneway ? 2 : 3;
      return {
        roadClass: RoadClass.Secondary,
        lanes,
        width: Number.isFinite(parsedWidth) ? Math.min(16, Math.max(5.5, parsedWidth)) : oneway ? Math.max(7.6, lanes * 3.2) : Math.max(10.6, lanes * 3.2),
        speedLimit: Number.isFinite(parsedSpeed) ? parsedSpeed : 60,
        drivable: true,
        oneway,
        hasSidewalk: true,
      };
    }
    case 'tertiary':
    case 'unclassified':
    case 'busway': {
      const lanes = Number.isFinite(parsedLanes) ? Math.max(1, parsedLanes) : 2;
      return {
        roadClass: RoadClass.Tertiary,
        lanes,
        width: Number.isFinite(parsedWidth) ? Math.min(14, Math.max(5.0, parsedWidth)) : oneway ? 6.5 : 8.5,
        speedLimit: Number.isFinite(parsedSpeed) ? parsedSpeed : 50,
        drivable: true,
        oneway,
        hasSidewalk: true,
      };
    }
    case 'residential':
    case 'living_street': {
      const lanes = Number.isFinite(parsedLanes) ? parsedLanes : 2;
      return {
        roadClass: RoadClass.Residential,
        lanes,
        width: Number.isFinite(parsedWidth) ? Math.min(10, Math.max(4.8, parsedWidth)) : 6.2,
        speedLimit: Number.isFinite(parsedSpeed) ? parsedSpeed : 40,
        drivable: true,
        oneway,
        hasSidewalk: true,
      };
    }
    case 'service': {
      return {
        roadClass: RoadClass.Service,
        lanes: 1,
        width: Number.isFinite(parsedWidth) ? Math.min(7, Math.max(3.6, parsedWidth)) : 4.4,
        speedLimit: 30,
        drivable: true,
        oneway,
        hasSidewalk: false,
      };
    }
    case 'pedestrian':
    case 'footway':
    case 'path':
    case 'cycleway': {
      return {
        roadClass: RoadClass.Footway,
        lanes: 1,
        width: hw === 'pedestrian' ? 6.0 : 2.6,
        speedLimit: 0,
        drivable: false,
        oneway: false,
        hasSidewalk: false,
      };
    }
    default:
      return null;
  }
}

function classifyBuilding(tags: Record<string, string>, osmId: number): {
  baseY: number;
  height: number;
  facadeStyle: FacadeStyle;
  roofType: RoofType;
  colorTint: number;
} {
  const b = (tags.building || tags['building:part'] || '').toLowerCase();
  const hTag = tags.height ? parseFloat(tags.height) : NaN;
  const minHTag = tags.min_height ? parseFloat(tags.min_height) : NaN;
  const lvlTag = tags['building:levels'] ? parseFloat(tags['building:levels']) : NaN;
  const minLvlTag = tags['building:min_level'] ? parseFloat(tags['building:min_level']) : NaN;

  let baseY = 0;
  if (Number.isFinite(minHTag) && minHTag > 0 && minHTag < 200) {
    baseY = minHTag;
  } else if (Number.isFinite(minLvlTag) && minLvlTag > 0 && minLvlTag < 60) {
    baseY = minLvlTag * 3.3;
  }

  let topH = 12;
  if (Number.isFinite(hTag) && hTag > 2 && hTag < 320) {
    topH = hTag;
  } else if (Number.isFinite(lvlTag) && lvlTag > 0 && lvlTag < 90) {
    topH = lvlTag * 3.35 + 1.4;
  } else {
    const r = seededRand(osmId);
    if (b === 'apartments' || b === 'dormitory') topH = 15 + r * 14;
    else if (b === 'office' || b === 'commercial' || b === 'hotel') topH = 18 + r * 24;
    else if (b === 'house' || b === 'detached' || b === 'terrace') topH = 5.5 + r * 3.5;
    else if (b === 'retail' || b === 'kiosk' || b === 'garage' || b === 'garages' || b === 'carport' || b === 'roof') topH = 4.2 + r * 2.8;
    else if (b === 'public' || b === 'civic' || b === 'museum' || b === 'theatre' || b === 'university' || b === 'government') topH = 13 + r * 11;
    else topH = 10 + r * 10;
  }

  const height = Math.max(3.0, topH - baseY);
  const nameLower = (tags.name || tags['name:en'] || '').toLowerCase();
  const isMonumental =
    b === 'public' ||
    b === 'civic' ||
    b === 'museum' ||
    b === 'theatre' ||
    b === 'university' ||
    b === 'government' ||
    nameLower.includes('ministry') ||
    nameLower.includes('parliament') ||
    nameLower.includes('cabinet') ||
    nameLower.includes('bank') ||
    nameLower.includes('palace') ||
    nameLower.includes('museum') ||
    nameLower.includes('theatre') ||
    nameLower.includes('academy') ||
    nameLower.includes('conservatory') ||
    nameLower.includes('chamber of commerce') ||
    nameLower.includes('senate');

  let facadeStyle: FacadeStyle = FacadeStyle.SovietPanel;
  if (isMonumental && topH >= 8) {
    facadeStyle = FacadeStyle.Monumental;
  } else if (b === 'office' || b === 'hotel' || topH >= 32) {
    facadeStyle = FacadeStyle.ModernGlass;
  } else if (b === 'commercial' || b === 'retail' || b === 'mall' || b === 'supermarket' || b === 'store') {
    facadeStyle = FacadeStyle.Commercial;
  } else if (b === 'house' || b === 'detached' || b === 'terrace' || b === 'garage' || b === 'garages' || b === 'carport' || topH < 7.2) {
    facadeStyle = FacadeStyle.Mahalla;
  } else if (tags['building:material'] === 'brick' || b === 'school' || b === 'kindergarten' || seededRand(osmId + 7) > 0.62) {
    facadeStyle = FacadeStyle.Brick;
  }

  let roofType: RoofType = RoofType.Flat;
  const rs = (tags['roof:shape'] || '').toLowerCase();
  if (rs === 'dome' || rs === 'onion') roofType = RoofType.Dome;
  else if (rs === 'gabled' || rs === 'hipped' || rs === 'pitched') roofType = RoofType.Gable;

  const colorTint = parseBuildingTint(tags, facadeStyle, osmId);
  return { baseY, height, facadeStyle, roofType, colorTint };
}

function classifyLanduse(tags: Record<string, string>): LanduseKind | null {
  if (tags.natural === 'water' || tags.amenity === 'fountain') {
    return LanduseKind.Water;
  }
  if (tags.place === 'square' || tags.leisure === 'square') {
    return LanduseKind.Plaza;
  }
  if (
    tags.leisure === 'park' ||
    tags.leisure === 'garden' ||
    tags.landuse === 'grass' ||
    tags.landuse === 'recreation_ground' ||
    tags.landuse === 'forest' ||
    tags.landuse === 'meadow' ||
    tags.natural === 'wood'
  ) {
    return LanduseKind.Park;
  }
  return null;
}

function computeCentroid(pts: Vec2[]): Vec2 {
  let sx = 0;
  let sz = 0;
  for (const p of pts) {
    sx += p.x;
    sz += p.z;
  }
  return { x: sx / pts.length, z: sz / pts.length };
}

function simplifyRing(pts: Vec2[], maxPoints = 48): Vec2[] {
  let res = pts;
  if (res.length > 2) {
    const first = res[0];
    const last = res[res.length - 1];
    if (Math.hypot(first.x - last.x, first.z - last.z) < 0.05) {
      res = res.slice(0, -1);
    }
  }
  const filtered: Vec2[] = [];
  for (const p of res) {
    const prev = filtered[filtered.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.z - prev.z) > 0.35) {
      filtered.push(p);
    }
  }
  if (filtered.length <= maxPoints) return filtered;
  const step = filtered.length / maxPoints;
  const down: Vec2[] = [];
  for (let i = 0; i < maxPoints; i++) {
    down.push(filtered[Math.floor(i * step)]);
  }
  return down;
}

function polylineToRibbonPolygon(pts: Vec2[], width: number): Vec2[] {
  const half = width * 0.5;
  const left: Vec2[] = [];
  const right: Vec2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    left.push({ x: pts[i].x + nx * half, z: pts[i].z + nz * half });
    right.push({ x: pts[i].x - nx * half, z: pts[i].z - nz * half });
  }
  return [...left, ...right.reverse()];
}

function computeObbCollider(pts: Vec2[], baseY: number, height: number): ColliderBox | null {
  if (pts.length < 3 || baseY > 2.5) return null;
  let bestAngle = 0;
  let bestLenSq = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    if (lenSq > bestLenSq) {
      bestLenSq = lenSq;
      bestAngle = Math.atan2(dz, dx);
    }
  }
  const cos = Math.cos(-bestAngle);
  const sin = Math.sin(-bestAngle);
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const p of pts) {
    const u = p.x * cos - p.z * sin;
    const v = p.x * sin + p.z * cos;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const hx = (maxU - minU) * 0.5;
  const hz = (maxV - minV) * 0.5;
  if (hx < 1.0 || hz < 1.0) return null;
  const cu = (minU + maxU) * 0.5;
  const cv = (minV + maxV) * 0.5;
  const invCos = Math.cos(bestAngle);
  const invSin = Math.sin(bestAngle);
  return {
    x: cu * invCos - cv * invSin,
    z: cu * invSin + cv * invCos,
    hx,
    hz,
    height,
    yaw: -bestAngle,
  };
}

function pointInsideBox(x: number, z: number, c: ColliderBox, pad = 1.5): boolean {
  const dx = x - c.x;
  const dz = z - c.z;
  const cos = Math.cos(c.yaw);
  const sin = Math.sin(c.yaw);
  const u = dx * cos - dz * sin;
  const v = dx * sin + dz * cos;
  return Math.abs(u) <= c.hx + pad && Math.abs(v) <= c.hz + pad;
}

function insertPolyIntoOverlappingChunks(
  worldPts: Vec2[],
  kind: LanduseKind,
  getChunk: (cx: number, cz: number) => ChunkData,
): void {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of worldPts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const minCx = Math.floor(minX / CHUNK_SIZE);
  const maxCx = Math.floor(maxX / CHUNK_SIZE);
  const minCz = Math.floor(minZ / CHUNK_SIZE);
  const maxCz = Math.floor(maxZ / CHUNK_SIZE);

  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      const ox = cx * CHUNK_SIZE;
      const oz = cz * CHUNK_SIZE;
      const poly: LandusePoly = {
        kind,
        points: worldPts.map((p) => ({ x: p.x - ox, z: p.z - oz })),
      };
      getChunk(cx, cz).landuse.push(poly);
    }
  }
}

function main() {
  if (!fs.existsSync(CACHE_FILE)) {
    throw new Error(`Missing cached OSM file: ${CACHE_FILE}. Run "npm run map:fetch" first.`);
  }

  console.log(`Reading ${CACHE_FILE}...`);
  const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) as { elements: OsmElement[] };
  const nodeMap = new Map<number, Vec2>();
  const osmNodes: OsmNode[] = [];
  const wayMap = new Map<number, OsmWay>();
  const relations: OsmRelation[] = [];

  for (const el of raw.elements) {
    if (el.type === 'node') {
      nodeMap.set(el.id, latLonToEnu(el.lat, el.lon));
      if (el.tags) osmNodes.push(el);
    } else if (el.type === 'way') {
      wayMap.set(el.id, el);
    } else if (el.type === 'relation') {
      relations.push(el);
    }
  }

  // Exact hero landmark OSM ID suppression set (preserves all neighboring real buildings)
  const suppressedOsmIds = new Set<number>();
  const heroLandmarks: HeroLandmarkConfig[] = config.heroLandmarks.map((lm) => {
    const pos = latLonToEnu(lm.lat, lm.lon);
    if (Array.isArray(lm.osmIds)) {
      for (const id of lm.osmIds) suppressedOsmIds.add(id);
    }
    return {
      id: lm.id,
      name: lm.name,
      x: pos.x,
      z: pos.z,
      radius: lm.radius,
      yaw: lm.yaw,
      modelUrl: lm.modelUrl,
    };
  });

  const safePos = latLonToEnu(config.safeGarage.lat, config.safeGarage.lon);
  const safeGarage: PoiConfig = {
    id: config.safeGarage.id,
    name: config.safeGarage.name,
    category: 'safe_garage',
    x: safePos.x,
    z: safePos.z,
    lat: config.safeGarage.lat,
    lon: config.safeGarage.lon,
    description: config.safeGarage.description,
  };

  const lootZones: PoiConfig[] = config.lootZones.map((lz) => {
    const pos = latLonToEnu(lz.lat, lz.lon);
    return {
      id: lz.id,
      name: lz.name,
      category: 'loot',
      x: pos.x,
      z: pos.z,
      lat: lz.lat,
      lon: lz.lon,
      description: lz.description,
    };
  });

  const chunks = new Map<string, ChunkData>();
  const getChunk = (cx: number, cz: number): ChunkData => {
    const key = chunkKey(cx, cz);
    let ch = chunks.get(key);
    if (!ch) {
      ch = { cx, cz, roads: [], buildings: [], landuse: [], props: [], colliders: [], junctions: [] };
      chunks.set(key, ch);
    }
    return ch;
  };

  // Spatial grids for global road/intersection/building clearance validation
  const roadGrid = new Map<string, WorldRoadEdge[]>();
  const bldgGrid = new Map<string, WorldBuildingPoly[]>();
  const allRoadEdges: WorldRoadEdge[] = [];
  const allCollidersWorld: ColliderBox[] = [];
  const namedStreets = new Map<string, { name: string; x: number; z: number }>();
  const parkPolysWorld: Vec2[][] = [];

  const indexRoadEdge = (edge: WorldRoadEdge) => {
    allRoadEdges.push(edge);
    const pad = edge.halfW + 6;
    const minGx = Math.floor((Math.min(edge.ax, edge.bx) - pad) / GRID_CELL);
    const maxGx = Math.floor((Math.max(edge.ax, edge.bx) + pad) / GRID_CELL);
    const minGz = Math.floor((Math.min(edge.az, edge.bz) - pad) / GRID_CELL);
    const maxGz = Math.floor((Math.max(edge.az, edge.bz) + pad) / GRID_CELL);
    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        const k = cellKey(gx, gz);
        let arr = roadGrid.get(k);
        if (!arr) {
          arr = [];
          roadGrid.set(k, arr);
        }
        arr.push(edge);
      }
    }
  };

  const indexBuildingPoly = (pts: Vec2[]) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const poly: WorldBuildingPoly = { points: pts, minX, maxX, minZ, maxZ };
    const pad = 4;
    const minGx = Math.floor((minX - pad) / GRID_CELL);
    const maxGx = Math.floor((maxX + pad) / GRID_CELL);
    const minGz = Math.floor((minZ - pad) / GRID_CELL);
    const maxGz = Math.floor((maxZ + pad) / GRID_CELL);
    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        const k = cellKey(gx, gz);
        let arr = bldgGrid.get(k);
        if (!arr) {
          arr = [];
          bldgGrid.set(k, arr);
        }
        arr.push(poly);
      }
    }
  };

  const isClearOfRoads = (x: number, z: number, extraMargin: number): boolean => {
    const gx = Math.floor(x / GRID_CELL);
    const gz = Math.floor(z / GRID_CELL);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = roadGrid.get(cellKey(gx + ox, gz + oz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const e = list[i];
          const minDist = e.halfW + extraMargin;
          if (pointToSegDistSq(x, z, e.ax, e.az, e.bx, e.bz).distSq < minDist * minDist) {
            return false;
          }
        }
      }
    }
    return true;
  };

  const isInsideAnyBuilding = (x: number, z: number, pad: number): boolean => {
    // Check hero landmarks first
    for (const lm of heroLandmarks) {
      if (lm.id === 'amir_temur_monument') {
        if (Math.hypot(x - lm.x, z - lm.z) < 26 + pad) return true;
        continue;
      }
      if (Math.hypot(x - lm.x, z - lm.z) < lm.radius * 0.72 + pad) return true;
    }
    const gx = Math.floor(x / GRID_CELL);
    const gz = Math.floor(z / GRID_CELL);
    const list = bldgGrid.get(cellKey(gx, gz));
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      const bp = list[i];
      if (x < bp.minX - pad || x > bp.maxX + pad || z < bp.minZ - pad || z > bp.maxZ + pad) continue;
      if (pointInPolygon(x, z, bp.points)) return true;
      // Near edge margin
      if (pad > 0.1) {
        const pts = bp.points;
        for (let k = 0; k < pts.length; k++) {
          const a = pts[k];
          const b = pts[(k + 1) % pts.length];
          if (pointToSegDistSq(x, z, a.x, a.z, b.x, b.z).distSq < pad * pad) return true;
        }
      }
    }
    return false;
  };

  const findNearestRoadEdge = (
    x: number,
    z: number,
    maxDist: number,
  ): { edge: WorldRoadEdge; cx: number; cz: number; dist: number } | null => {
    const gx = Math.floor(x / GRID_CELL);
    const gz = Math.floor(z / GRID_CELL);
    let best: { edge: WorldRoadEdge; cx: number; cz: number; dist: number } | null = null;
    let bestSq = maxDist * maxDist;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = roadGrid.get(cellKey(gx + ox, gz + oz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const e = list[i];
          const res = pointToSegDistSq(x, z, e.ax, e.az, e.bx, e.bz);
          if (res.distSq < bestSq) {
            bestSq = res.distSq;
            best = { edge: e, cx: res.cx, cz: res.cz, dist: Math.sqrt(res.distSq) };
          }
        }
      }
    }
    return best;
  };

  // Optional Overture Maps 2026-12-16 fusion index (heights + missing buildings)
  interface OvertureRec { cx: number; cz: number; h: number | null; lv: number | null; pts: [number, number][] }
  const overturePath = path.resolve(process.cwd(), 'pipeline/cache/overture-buildings.json');
  const overtureList: OvertureRec[] = fs.existsSync(overturePath)
    ? (JSON.parse(fs.readFileSync(overturePath, 'utf8')) as OvertureRec[])
    : [];
  const overtureByCell = new Map<string, OvertureRec[]>();
  for (const ov of overtureList) {
    const k = cellKey(Math.floor(ov.cx / 25), Math.floor(ov.cz / 25));
    let arr = overtureByCell.get(k);
    if (!arr) { arr = []; overtureByCell.set(k, arr); }
    arr.push(ov);
  }
  const findOvertureHeight = (x: number, z: number): number | null => {
    const gx = Math.floor(x / 25);
    const gz = Math.floor(z / 25);
    let bestH: number | null = null;
    let bestDSq = 16 * 16;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const arr = overtureByCell.get(cellKey(gx + ox, gz + oz));
        if (!arr) continue;
        for (const ov of arr) {
          if (ov.h === null) continue;
          const ds = (ov.cx - x) ** 2 + (ov.cz - z) ** 2;
          if (ds < bestDSq) { bestDSq = ds; bestH = ov.h; }
        }
      }
    }
    return bestH;
  };
  const osmBuildingCentroidGrid = new Map<string, Vec2[]>();
  let overtureEnrichedCount = 0;
  let overtureAddedCount = 0;

  // NavGraph builder structures
  const navNodeIndex = new Map<number, number>();
  const navNodes: NavNode[] = [];
  const navAdj: NavEdge[][] = [];
  const getNavNode = (osmNodeId: number, pt: Vec2): number => {
    let idx = navNodeIndex.get(osmNodeId);
    if (idx === undefined) {
      idx = navNodes.length;
      navNodeIndex.set(osmNodeId, idx);
      navNodes.push({ id: idx, x: Number(pt.x.toFixed(1)), z: Number(pt.z.toFixed(1)) });
      navAdj.push([]);
    }
    return idx;
  };

  const pendingBuildingColliders: Array<{
    cx: number;
    cz: number;
    ox: number;
    oz: number;
    baseY: number;
    height: number;
    localPts: Vec2[];
    worldPts: Vec2[];
  }> = [];

  const isColliderClearOfRoads = (cx: number, cz: number, hx: number, hz: number, yaw: number, margin = 1.4): boolean => {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const stepsU = Math.max(2, Math.ceil((hx * 2) / 8));
    const stepsV = Math.max(2, Math.ceil((hz * 2) / 8));
    for (let iu = 0; iu <= stepsU; iu++) {
      const lu = -hx + (hx * 2 * iu) / stepsU;
      for (let iv = 0; iv <= stepsV; iv++) {
        const lv = -hz + (hz * 2 * iv) / stepsV;
        const wx = cx + lu * cos + lv * sin;
        const wz = cz - lu * sin + lv * cos;
        if (!isClearOfRoads(wx, wz, margin)) return false;
      }
    }
    return true;
  };

  const addBuilding = (osmId: number, worldPts: Vec2[], tags: Record<string, string>) => {
    const clean = ensureCCW(simplifyRing(worldPts, 48));
    if (clean.length < 3) return;
    const centroid = computeCentroid(clean);
    const { cx, cz } = worldToChunk(centroid.x, centroid.z);
    const ox = cx * CHUNK_SIZE;
    const oz = cz * CHUNK_SIZE;

    const ck = cellKey(Math.floor(centroid.x / 25), Math.floor(centroid.z / 25));
    let cList = osmBuildingCentroidGrid.get(ck);
    if (!cList) {
      cList = [];
      osmBuildingCentroidGrid.set(ck, cList);
    }
    cList.push(centroid);

    let enrichedTags = tags;
    if (!tags.height && !tags['building:levels'] && overtureByCell.size > 0) {
      const oh = findOvertureHeight(centroid.x, centroid.z);
      if (oh !== null) {
        enrichedTags = { ...tags, height: String(oh) };
        overtureEnrichedCount++;
      }
    }

    const { baseY, height, facadeStyle, roofType, colorTint } = classifyBuilding(enrichedTags, osmId);
    const isPart = Boolean(tags['building:part']);
    const isHero =
      suppressedOsmIds.has(osmId) ||
      heroLandmarks.some((lm) => {
        if (lm.id === 'amir_temur_monument') return false;
        const d = Math.hypot(centroid.x - lm.x, centroid.z - lm.z);
        if (isPart && d < lm.radius) return true;
        if (
          (lm.id === 'tashkent_chimes' ||
            lm.id === 'forum_palace' ||
            lm.id === 'hotel_uzbekistan' ||
            lm.id === 'temurids_museum') &&
          d < lm.radius * 0.78
        ) {
          return true;
        }
        return false;
      });

    if (!isHero) {
      indexBuildingPoly(clean);
    }

    const localPts = clean.map((p) => ({ x: p.x - ox, z: p.z - oz }));
    const ch = getChunk(cx, cz);
    const b: BuildingFootprint = {
      osmId,
      baseY,
      height,
      roofType,
      facadeStyle,
      flags: isHero ? 1 : 0,
      colorTint,
      points: localPts,
    };
    ch.buildings.push(b);

    if (!isHero) {
      pendingBuildingColliders.push({ cx, cz, ox, oz, baseY, height, localPts, worldPts: clean });
    }
  };

  // Track node degrees across drivable ways to emit smooth intersection caps
  const nodeDegree = new Map<number, { count: number; maxHalfW: number; isPrimary: boolean; pt: Vec2 }>();

  let roadCount = 0;
  let buildingCount = 0;
  let junctionCount = 0;
  const drivableSamples: Array<{ x: number; z: number; yaw: number; roadClass: RoadClass }> = [];
  const avenueEdgesForProps: WorldRoadEdge[] = [];

  // Pass 1: Buildings, Roads, Landuse, Waterways
  for (const way of wayMap.values()) {
    const tags = way.tags;
    if (!tags) continue;

    // 1. Buildings & multi-part buildings
    if (tags.building || tags['building:part']) {
      // Skip outer building footprint only when replaced by exact hero landmark
      const pts: Vec2[] = [];
      for (const nid of way.nodes) {
        const pt = nodeMap.get(nid);
        if (pt) pts.push(pt);
      }
      if (pts.length >= 4) {
        addBuilding(way.id, pts, tags);
        buildingCount++;
      }
      continue;
    }

    // 2. Open waterways (Anhor Canal!) -> convert polyline to closed water ribbon polygon
    if ((tags.waterway === 'canal' || tags.waterway === 'river') && way.nodes.length >= 2) {
      const pts: Vec2[] = [];
      for (const nid of way.nodes) {
        const pt = nodeMap.get(nid);
        if (pt) pts.push(pt);
      }
      const isClosed = way.nodes[0] === way.nodes[way.nodes.length - 1] && pts.length >= 4;
      const poly = isClosed
        ? ensureCCW(simplifyRing(pts, 48))
        : ensureCCW(polylineToRibbonPolygon(pts, tags.waterway === 'river' ? 18 : 14));
      if (poly.length >= 3) {
        insertPolyIntoOverlappingChunks(poly, LanduseKind.Water, getChunk);
      }
      continue;
    }

    // 3. Roads
    if (tags.highway) {
      const cls = classifyRoad(tags);
      if (!cls) continue;

      const rawName = tags.name || tags['name:en'] || tags['name:uz'] || tags['name:ru'] || '';
      const name = rawName ? normalizeStreetName(rawName) : '';
      const roadFlags = (cls.oneway ? 2 : 0) | (cls.hasSidewalk ? 4 : 0);

      const worldPts: Vec2[] = [];
      const validIds: number[] = [];
      for (const nid of way.nodes) {
        const pt = nodeMap.get(nid);
        if (pt) {
          worldPts.push(pt);
          validIds.push(nid);
        }
      }
      if (worldPts.length < 2) continue;

      if (name && cls.drivable && !namedStreets.has(name)) {
        const mid = worldPts[Math.floor(worldPts.length / 2)];
        namedStreets.set(name, { name, x: mid.x, z: mid.z });
      }

      if (cls.drivable) {
        for (let i = 0; i < validIds.length; i++) {
          const nid = validIds[i];
          const isEndpoint = i === 0 || i === validIds.length - 1;
          const inc = isEndpoint ? 1 : 2;
          let rec = nodeDegree.get(nid);
          if (!rec) {
            rec = { count: 0, maxHalfW: 0, isPrimary: false, pt: worldPts[i] };
            nodeDegree.set(nid, rec);
          }
          rec.count += inc;
          rec.maxHalfW = Math.max(rec.maxHalfW, cls.width * 0.5);
          if (cls.roadClass <= RoadClass.Primary) rec.isPrimary = true;
        }

        for (let i = 0; i < validIds.length - 1; i++) {
          const p0 = worldPts[i];
          const p1 = worldPts[i + 1];
          const dist = Math.hypot(p1.x - p0.x, p1.z - p0.z);
          if (dist < 0.2) continue;

          const edge: WorldRoadEdge = {
            ax: p0.x,
            az: p0.z,
            bx: p1.x,
            bz: p1.z,
            halfW: cls.width * 0.5,
            width: cls.width,
            roadClass: cls.roadClass,
          };
          indexRoadEdge(edge);
          if (cls.roadClass <= RoadClass.Secondary) {
            avenueEdgesForProps.push(edge);
          }

          const u = getNavNode(validIds[i], p0);
          const v = getNavNode(validIds[i + 1], p1);
          navAdj[u].push({ to: v, dist: Number(dist.toFixed(1)), roadClass: cls.roadClass });
          if (!cls.oneway) {
            navAdj[v].push({ to: u, dist: Number(dist.toFixed(1)), roadClass: cls.roadClass });
          }
          if (cls.roadClass <= RoadClass.Secondary && dist > 6) {
            drivableSamples.push({
              x: (p0.x + p1.x) * 0.5,
              z: (p0.z + p1.z) * 0.5,
              yaw: Math.atan2(p1.x - p0.x, p1.z - p0.z),
              roadClass: cls.roadClass,
            });
          }
        }
      }

      // Split road into per-chunk segments
      const bucketed = new Map<string, Vec2[]>();
      for (let i = 0; i < worldPts.length - 1; i++) {
        const a = worldPts[i];
        const b = worldPts[i + 1];
        const minCx = Math.floor(Math.min(a.x, b.x) / CHUNK_SIZE);
        const maxCx = Math.floor(Math.max(a.x, b.x) / CHUNK_SIZE);
        const minCz = Math.floor(Math.min(a.z, b.z) / CHUNK_SIZE);
        const maxCz = Math.floor(Math.max(a.z, b.z) / CHUNK_SIZE);

        for (let cx = minCx; cx <= maxCx; cx++) {
          for (let cz = minCz; cz <= maxCz; cz++) {
            const ox = cx * CHUNK_SIZE;
            const oz = cz * CHUNK_SIZE;
            const key = chunkKey(cx, cz);
            let arr = bucketed.get(key);
            if (!arr) {
              arr = [];
              bucketed.set(key, arr);
            }
            const la = { x: a.x - ox, z: a.z - oz };
            const lb = { x: b.x - ox, z: b.z - oz };
            if (arr.length === 0) {
              arr.push(la, lb);
            } else {
              const prev = arr[arr.length - 1];
              if (Math.hypot(prev.x - la.x, prev.z - la.z) < 0.1) {
                arr.push(lb);
              } else {
                const seg: RoadSegment = {
                  roadClass: cls.roadClass,
                  lanes: cls.lanes,
                  width: cls.width,
                  speedLimit: cls.speedLimit,
                  flags: roadFlags,
                  name,
                  points: arr,
                };
                getChunk(cx, cz).roads.push(seg);
                roadCount++;
                bucketed.set(key, [la, lb]);
              }
            }
          }
        }
      }

      for (const [key, pts] of bucketed.entries()) {
        if (pts.length < 2) continue;
        const [cxStr, czStr] = key.split('_');
        const seg: RoadSegment = {
          roadClass: cls.roadClass,
          lanes: cls.lanes,
          width: cls.width,
          speedLimit: cls.speedLimit,
          flags: roadFlags,
          name,
          points: pts,
        };
        getChunk(Number(cxStr), Number(czStr)).roads.push(seg);
        roadCount++;
      }
      continue;
    }

    // 4. Landuse / Parks / Plazas / Fountains (inserted into ALL overlapping chunks!)
    const lk = classifyLanduse(tags);
    if (lk !== null) {
      const pts: Vec2[] = [];
      for (const nid of way.nodes) {
        const pt = nodeMap.get(nid);
        if (pt) pts.push(pt);
      }
      if (pts.length >= 4) {
        const clean = ensureCCW(simplifyRing(pts, 64));
        if (clean.length >= 3) {
          insertPolyIntoOverlappingChunks(clean, lk, getChunk);
          if (lk === LanduseKind.Park) parkPolysWorld.push(clean);
        }
      }
    }
  }

  // Process building multipolygon relations (outer rings)
  for (const rel of relations) {
    if (!rel.tags?.building) continue;
    if (suppressedOsmIds.has(rel.id)) continue;
    for (const mem of rel.members) {
      if (mem.type !== 'way' || mem.role !== 'outer') continue;
      const way = wayMap.get(mem.ref);
      if (!way) continue;
      const pts: Vec2[] = [];
      for (const nid of way.nodes) {
        const pt = nodeMap.get(nid);
        if (pt) pts.push(pt);
      }
      if (pts.length >= 4) {
        addBuilding(rel.id, pts, rel.tags);
        buildingCount++;
      }
    }
  }

  // Pass 1b: Add deduplicated missing real buildings from Overture Maps 2026-12-16
  if (overtureList.length > 0) {
    let ovFakeId = 900000000;
    for (const ov of overtureList) {
      if (ov.pts.length < 3) continue;
      // Skip if near any existing OSM building centroid (< 13m)
      const gx = Math.floor(ov.cx / 25);
      const gz = Math.floor(ov.cz / 25);
      let dup = false;
      for (let ox = -1; ox <= 1 && !dup; ox++) {
        for (let oz = -1; oz <= 1 && !dup; oz++) {
          const arr = osmBuildingCentroidGrid.get(cellKey(gx + ox, gz + oz));
          if (!arr) continue;
          for (const c of arr) {
            if ((c.x - ov.cx) ** 2 + (c.z - ov.cz) ** 2 < 13 * 13) { dup = true; break; }
          }
        }
      }
      if (dup) continue;
      // Skip if inside any hero landmark footprint
      if (heroLandmarks.some((lm) => Math.hypot(ov.cx - lm.x, ov.cz - lm.z) < lm.radius + 10)) continue;
      // Skip if overlapping drivable road centerline
      if (!isClearOfRoads(ov.cx, ov.cz, 2.0)) continue;

      const tags: Record<string, string> = { building: 'yes' };
      if (ov.h !== null) tags.height = String(ov.h);
      if (ov.lv !== null) tags['building:levels'] = String(ov.lv);
      addBuilding(
        ovFakeId++,
        ov.pts.map(([x, z]) => ({ x, z })),
        tags,
      );
      buildingCount++;
      overtureAddedCount++;
    }
    console.log(`[overture] enriched ${overtureEnrichedCount} OSM building heights, added ${overtureAddedCount} missing real buildings`);
  }

  // Pass 1c: Emit road-safe building colliders AFTER all roads are indexed.
  // If a building's OBB overlaps a drivable road (L-/U-shaped or diagonal block), emit thin
  // road-clear perimeter wall segments instead so NO road is ever blocked by an invisible box!
  let edgeWallFallbackCount = 0;
  for (const pb of pendingBuildingColliders) {
    const ch = getChunk(pb.cx, pb.cz);
    const col = computeObbCollider(pb.localPts, pb.baseY, pb.height);
    if (col && isColliderClearOfRoads(col.x + pb.ox, col.z + pb.oz, col.hx, col.hz, col.yaw, 1.4)) {
      ch.colliders.push(col);
      allCollidersWorld.push({ ...col, x: col.x + pb.ox, z: col.z + pb.oz });
      continue;
    }
    // Fallback: road-clear perimeter wall segments along building edges
    edgeWallFallbackCount++;
    const n = pb.worldPts.length;
    for (let i = 0; i < n; i++) {
      const a = pb.worldPts[i];
      const b = pb.worldPts[(i + 1) % n];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const edgeLen = Math.hypot(dx, dz);
      if (edgeLen < 2.5) continue;
      const mx = (a.x + b.x) * 0.5;
      const mz = (a.z + b.z) * 0.5;
      const angle = Math.atan2(dz, dx);
      if (!isClearOfRoads(mx, mz, 1.35)) continue;
      const wallCol: ColliderBox = {
        x: mx - pb.ox,
        z: mz - pb.oz,
        hx: edgeLen * 0.5,
        hz: 0.55,
        height: pb.height,
        yaw: -angle,
      };
      if (!isColliderClearOfRoads(mx, mz, wallCol.hx, wallCol.hz, wallCol.yaw, 1.15)) {
        // Subdivide edge slightly or skip middle road-crossing slice
        const segs = Math.max(2, Math.ceil(edgeLen / 10));
        for (let s = 0; s < segs; s++) {
          const t0 = s / segs;
          const t1 = (s + 1) / segs;
          const smx = a.x + dx * ((t0 + t1) * 0.5);
          const smz = a.z + dz * ((t0 + t1) * 0.5);
          const shx = (edgeLen / segs) * 0.5;
          if (!isClearOfRoads(smx, smz, 1.35)) continue;
          const sc: ColliderBox = {
            x: smx - pb.ox,
            z: smz - pb.oz,
            hx: shx,
            hz: 0.55,
            height: pb.height,
            yaw: -angle,
          };
          if (isColliderClearOfRoads(smx, smz, sc.hx, sc.hz, sc.yaw, 1.0)) {
            ch.colliders.push(sc);
            allCollidersWorld.push({ ...sc, x: smx, z: smz });
          }
        }
        continue;
      }
      ch.colliders.push(wallCol);
      allCollidersWorld.push({ ...wallCol, x: mx, z: mz });
    }
  }
  console.log(`[colliders] OBB road-overlap fallback edge walls used on ${edgeWallFallbackCount} buildings`);

  // Emit smooth junction caps at degree >= 3 road intersections
  const intersectionsWorld: Vec2[] = [];
  for (const rec of nodeDegree.values()) {
    if (rec.count < 3 || rec.maxHalfW < 2.8) continue;
    intersectionsWorld.push(rec.pt);
    const { cx, cz } = worldToChunk(rec.pt.x, rec.pt.z);
    const cap: JunctionCap = {
      x: rec.pt.x - cx * CHUNK_SIZE,
      z: rec.pt.z - cz * CHUNK_SIZE,
      radius: rec.maxHalfW * 1.08,
      isPrimary: rec.isPrimary,
    };
    getChunk(cx, cz).junctions.push(cap);
    junctionCount++;
  }

  const intersectionGrid = new Map<string, Vec2[]>();
  for (const pt of intersectionsWorld) {
    const k = cellKey(Math.floor(pt.x / GRID_CELL), Math.floor(pt.z / GRID_CELL));
    let arr = intersectionGrid.get(k);
    if (!arr) {
      arr = [];
      intersectionGrid.set(k, arr);
    }
    arr.push(pt);
  }
  const isNearIntersection = (x: number, z: number, radius: number): boolean => {
    const rSq = radius * radius;
    const gx = Math.floor(x / GRID_CELL);
    const gz = Math.floor(z / GRID_CELL);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const arr = intersectionGrid.get(cellKey(gx + ox, gz + oz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const dx = arr[i].x - x;
          const dz = arr[i].z - z;
          if (dx * dx + dz * dz < rSq) return true;
        }
      }
    }
    return false;
  };

  // Spatial dedupe helper for props
  const makeDedupe = () => {
    const g = new Map<string, Vec2[]>();
    return {
      isFarFromAll: (x: number, z: number, minDist: number): boolean => {
        const mSq = minDist * minDist;
        const gx = Math.floor(x / 30);
        const gz = Math.floor(z / 30);
        for (let ox = -1; ox <= 1; ox++) {
          for (let oz = -1; oz <= 1; oz++) {
            const arr = g.get(cellKey(gx + ox, gz + oz));
            if (!arr) continue;
            for (const p of arr) {
              if ((p.x - x) ** 2 + (p.z - z) ** 2 < mSq) return false;
            }
          }
        }
        return true;
      },
      add: (x: number, z: number) => {
        const k = cellKey(Math.floor(x / 30), Math.floor(z / 30));
        let arr = g.get(k);
        if (!arr) {
          arr = [];
          g.set(k, arr);
        }
        arr.push({ x, z });
      },
    };
  };

  const lampDedupe = makeDedupe();
  const treeDedupe = makeDedupe();
  const signalDedupe = makeDedupe();
  const crossingDedupe = makeDedupe();

  let propCount = 0;
  let propsOnRoad = 0;

  const pushProp = (x: number, z: number, yaw: number, kind: PropKind, scale: number) => {
    if (kind !== PropKind.Crosswalk && !isClearOfRoads(x, z, 0.5)) {
      propsOnRoad++;
      return;
    }
    const { cx, cz } = worldToChunk(x, z);
    getChunk(cx, cz).props.push({
      x: x - cx * CHUNK_SIZE,
      z: z - cz * CHUNK_SIZE,
      yaw,
      kind,
      scale,
    });
    propCount++;
  };

  // Pass 2: Real OSM crossings, traffic signals, street lamps, trees
  for (const node of osmNodes) {
    const t = node.tags!;
    const p = nodeMap.get(node.id);
    if (!p) continue;

    if (t.highway === 'crossing') {
      const nearest = findNearestRoadEdge(p.x, p.z, 6.5);
      if (nearest && nearest.edge.roadClass <= RoadClass.Residential && crossingDedupe.isFarFromAll(nearest.cx, nearest.cz, 11)) {
        const e = nearest.edge;
        const yaw = Math.atan2(e.bx - e.ax, e.bz - e.az);
        crossingDedupe.add(nearest.cx, nearest.cz);
        pushProp(nearest.cx, nearest.cz, yaw, PropKind.Crosswalk, e.width);
      }
    } else if (t.highway === 'traffic_signals') {
      const nearest = findNearestRoadEdge(p.x, p.z, 12);
      if (!nearest) continue;
      const e = nearest.edge;
      const dx = e.bx - e.ax;
      const dz = e.bz - e.az;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      // Offset cleanly onto curb outside road asphalt
      const side = (p.x - nearest.cx) * nx + (p.z - nearest.cz) * nz >= 0 ? 1 : -1;
      const px = nearest.cx + nx * (e.halfW + 1.45) * side;
      const pz = nearest.cz + nz * (e.halfW + 1.45) * side;
      if (
        signalDedupe.isFarFromAll(px, pz, 12) &&
        isClearOfRoads(px, pz, 1.05) &&
        !isInsideAnyBuilding(px, pz, 0.8)
      ) {
        const yaw = Math.atan2(-nx * side, -nz * side);
        signalDedupe.add(px, pz);
        pushProp(px, pz, yaw, PropKind.TrafficLight, 1.0);
      }
    } else if (t.highway === 'street_lamp') {
      if (lampDedupe.isFarFromAll(p.x, p.z, 16) && isClearOfRoads(p.x, p.z, 1.0) && !isInsideAnyBuilding(p.x, p.z, 0.8)) {
        lampDedupe.add(p.x, p.z);
        pushProp(p.x, p.z, 0, PropKind.Streetlight, 1.0);
      }
    } else if (t.natural === 'tree') {
      if (treeDedupe.isFarFromAll(p.x, p.z, 6) && isClearOfRoads(p.x, p.z, 2.2) && !isInsideAnyBuilding(p.x, p.z, 1.2)) {
        treeDedupe.add(p.x, p.z);
        const r = seededRand(node.id);
        const kind = r > 0.72 ? PropKind.TreeCypress : PropKind.TreeBroadleaf;
        pushProp(p.x, p.z, r * Math.PI * 2, kind, 0.82 + r * 0.48);
      }
    }
  }

  // Pass 3: Strictly road-clear boulevard streetlights & avenue trees
  for (let i = 0; i < avenueEdgesForProps.length; i++) {
    const e = avenueEdgesForProps[i];
    const dx = e.bx - e.ax;
    const dz = e.bz - e.az;
    const len = Math.hypot(dx, dz);
    if (len < 16) continue;
    const nx = -dz / len;
    const nz = dx / len;
    const roadYaw = Math.atan2(dx, dz);

    let d = 14;
    let idx = 0;
    while (d < len - 10) {
      const t = d / len;
      const bx = e.ax + dx * t;
      const bz = e.az + dz * t;
      const side = idx % 2 === 0 ? 1 : -1;
      const seed = i * 31.7 + d * 0.9;
      const r = seededRand(seed);

      // Streetlight strictly on sidewalk curb, never near intersections or on another road
      const lx = bx + nx * (e.halfW + 1.35) * side;
      const lz = bz + nz * (e.halfW + 1.35) * side;
      if (
        lampDedupe.isFarFromAll(lx, lz, 24) &&
        !isNearIntersection(lx, lz, 11.5) &&
        isClearOfRoads(lx, lz, 1.05) &&
        !isInsideAnyBuilding(lx, lz, 0.9)
      ) {
        lampDedupe.add(lx, lz);
        pushProp(lx, lz, side > 0 ? roadYaw - Math.PI * 0.5 : roadYaw + Math.PI * 0.5, PropKind.Streetlight, 1.0);
      }

      // Lush Tashkent Chinar avenue trees on BOTH sides of wide avenues, strictly road-clear
      if (r > 0.12) {
        const sides = e.roadClass <= RoadClass.Primary ? [1, -1] : [side];
        for (const tSide of sides) {
          const tx = bx - nx * (e.halfW + 3.2) * tSide;
          const tz = bz - nz * (e.halfW + 3.2) * tSide;
          if (
            treeDedupe.isFarFromAll(tx, tz, 9.5) &&
            !isNearIntersection(tx, tz, 14) &&
            isClearOfRoads(tx, tz, 2.2) &&
            !isInsideAnyBuilding(tx, tz, 1.8)
          ) {
            treeDedupe.add(tx, tz);
            const tr = seededRand(seed + tSide * 7.3);
            const kind = tr > 0.78 ? PropKind.TreeCypress : PropKind.TreeBroadleaf;
            pushProp(tx, tz, tr * Math.PI * 2, kind, 0.88 + seededRand(seed + 5.1 + tSide) * 0.52);
          }
        }
      }
      d += 22;
      idx++;
    }
  }

  // Pass 4: Realistic Tashkent Chinar & Cypress trees inside real OSM parks (Amir Temur Square, Mustaqillik, Tashkent City!)
  const amirMon = heroLandmarks.find((l) => l.id === 'amir_temur_monument');
  for (let pi = 0; pi < parkPolysWorld.length; pi++) {
    const poly = parkPolysWorld[pi];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of poly) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const step = 13;
    for (let gx = minX + 6; gx < maxX - 6; gx += step) {
      for (let gz = minZ + 6; gz < maxZ - 6; gz += step) {
        const seed = gx * 0.17 + gz * 0.29 + pi;
        const rx = gx + (seededRand(seed) - 0.5) * 7;
        const rz = gz + (seededRand(seed + 4.3) - 0.5) * 7;
        if (!pointInPolygon(rx, rz, poly)) continue;
        if (amirMon && Math.hypot(rx - amirMon.x, rz - amirMon.z) < 28) continue;
        if (
          treeDedupe.isFarFromAll(rx, rz, 9.5) &&
          isClearOfRoads(rx, rz, 2.6) &&
          !isInsideAnyBuilding(rx, rz, 2.0)
        ) {
          treeDedupe.add(rx, rz);
          const r = seededRand(seed + 11.1);
          const kind = r > 0.72 ? PropKind.TreeCypress : PropKind.TreeBroadleaf;
          pushProp(rx, rz, r * Math.PI * 2, kind, 0.9 + r * 0.55);
        }
      }
    }
  }

  // Verify ZERO non-crosswalk props exist inside road bounds
  let auditViolations = 0;
  for (const ch of chunks.values()) {
    const ox = ch.cx * CHUNK_SIZE;
    const oz = ch.cz * CHUNK_SIZE;
    for (const pr of ch.props) {
      if (pr.kind === PropKind.Crosswalk) continue;
      if (!isClearOfRoads(ox + pr.x, oz + pr.z, 0.45)) auditViolations++;
    }
  }

  // Pick safe drivable spawn point facing north-northeast toward Amir Temur Square, Hotel Uzbekistan & Forum Palace
  let spawnPoint = { x: safeGarage.x, z: safeGarage.z, yaw: 0 };
  let bestScore = Infinity;
  for (const s of drivableSamples) {
    const dist = Math.hypot(s.x - safeGarage.x, s.z - safeGarage.z);
    if (dist > 280) continue;
    const blocked = allCollidersWorld.some((c) => pointInsideBox(s.x, s.z, c, 3.0));
    if (blocked) continue;
    if (dist < bestScore) {
      bestScore = dist;
      spawnPoint = { x: s.x, z: s.z, yaw: s.yaw };
    }
  }
  // Ensure initial car heading faces generally toward Amir Temur Square center (0, 0)
  const toSqX = 0 - spawnPoint.x;
  const toSqZ = 0 - spawnPoint.z;
  const fwdX = Math.sin(spawnPoint.yaw);
  const fwdZ = Math.cos(spawnPoint.yaw);
  if (toSqX * fwdX + toSqZ * fwdZ < 0) {
    spawnPoint.yaw += Math.PI;
  }

  // Write chunks
  fs.rmSync(OUT_CHUNKS, { recursive: true, force: true });
  fs.mkdirSync(OUT_CHUNKS, { recursive: true });
  fs.mkdirSync(OUT_CITY, { recursive: true });

  let minCx = Infinity;
  let maxCx = -Infinity;
  let minCz = Infinity;
  let maxCz = -Infinity;
  let totalColliders = 0;
  const manifestChunks: CityChunkManifest['chunks'] = [];

  for (const ch of chunks.values()) {
    if (ch.roads.length === 0 && ch.buildings.length === 0 && ch.landuse.length === 0) continue;
    const encoded = encodeChunk(ch);
    const filename = `${ch.cx}_${ch.cz}.bin`;
    fs.writeFileSync(path.join(OUT_CHUNKS, filename), encoded);
    manifestChunks.push({
      cx: ch.cx,
      cz: ch.cz,
      bytes: encoded.byteLength,
      buildings: ch.buildings.length,
      roads: ch.roads.length,
    });
    if (ch.cx < minCx) minCx = ch.cx;
    if (ch.cx > maxCx) maxCx = ch.cx;
    if (ch.cz < minCz) minCz = ch.cz;
    if (ch.cz > maxCz) maxCz = ch.cz;
    totalColliders += ch.colliders.length;
  }

  const manifest: CityChunkManifest = {
    version: CHUNK_VERSION,
    chunkSize: CHUNK_SIZE,
    origin: { lat: ORIGIN_LAT, lon: ORIGIN_LON },
    bounds: { minCx, maxCx, minCz, maxCz },
    chunks: manifestChunks.sort((a, b) => a.cx - b.cx || a.cz - b.cz),
    spawnPoint,
    safeGarage,
    heroLandmarks,
    lootZones,
    stats: {
      totalChunks: manifestChunks.length,
      totalBuildings: buildingCount,
      totalRoads: roadCount,
      totalProps: propCount,
      totalColliders,
      totalJunctions: junctionCount,
      propsOnRoad: auditViolations + propsOnRoad,
    },
  };

  fs.writeFileSync(path.join(OUT_CHUNKS, 'manifest.json'), JSON.stringify(manifest, null, 2));

  const navGraph: NavGraph = { nodes: navNodes, adj: navAdj };
  fs.writeFileSync(path.join(OUT_CITY, 'navgraph.json'), JSON.stringify(navGraph));

  const pois = {
    safeGarage,
    heroLandmarks,
    lootZones,
    streets: Array.from(namedStreets.values()).slice(0, 200),
  };
  fs.writeFileSync(path.join(OUT_CITY, 'pois.json'), JSON.stringify(pois, null, 2));

  console.log('=== Tashkent Map Build v2 Complete ===');
  console.log(`Chunks:          ${manifest.stats.totalChunks} (${minCx}..${maxCx}, ${minCz}..${maxCz})`);
  console.log(`Buildings:       ${manifest.stats.totalBuildings} (hero-exact suppressed: ${suppressedOsmIds.size})`);
  console.log(`Roads:           ${manifest.stats.totalRoads} (${allRoadEdges.length} drivable edges)`);
  console.log(`Junction caps:   ${manifest.stats.totalJunctions}`);
  console.log(`Props:           ${manifest.stats.totalProps}`);
  console.log(`Props on road:   ${auditViolations} (rejected during placement: ${propsOnRoad})`);
  console.log(`Colliders:       ${manifest.stats.totalColliders}`);
  console.log(`NavGraph:        ${navNodes.length} nodes`);
  console.log(`Spawn:           (${spawnPoint.x.toFixed(1)}, ${spawnPoint.z.toFixed(1)}) yaw=${spawnPoint.yaw.toFixed(2)}`);
}

main();
