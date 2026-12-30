import * as THREE from 'three';
import {
  CHUNK_SIZE,
  chunkKey,
  decodeChunk,
  worldToChunk,
  type ChunkData,
  type CityChunkManifest,
  type RoadSegment,
} from '../shared/chunkFormat';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import {
  buildChunkBuildings,
  buildChunkProps,
  buildChunkSkyline,
  createSharedPropGeometries,
  type SharedPropGeometries,
  type WorldExcludeBox,
} from './BuildingBuilder';
import { buildChunkRoadsAndLanduse } from './RoadBuilder';
import type { MaterialLibrary } from './ProceduralTextures';

interface LoadedChunk {
  key: string;
  cx: number;
  cz: number;
  tier: 'detail' | 'skyline';
  data: ChunkData;
  group: THREE.Group;
}

export class ChunkStreamer {
  private readonly availableKeys = new Set<string>();
  private readonly loaded = new Map<string, LoadedChunk>();
  private readonly pending = new Set<string>();
  private readonly rawCache = new Map<string, ChunkData>();
  private readonly propGeoms: SharedPropGeometries;
  private readonly root = new THREE.Group();

  private lastCenterKey = '';
  private detailRadius = 1; // 3x3 ring (1.5x1.5 km full detail)
  private skylineRadius = 3; // 7x7 outer ring
  private excludeBox: WorldExcludeBox | null = null;

  constructor(
    private readonly manifest: CityChunkManifest,
    private readonly scene: THREE.Scene,
    private readonly mats: MaterialLibrary,
    private readonly physics: PhysicsWorld,
  ) {
    this.root.name = 'chunk_streamer';
    this.scene.add(this.root);
    this.propGeoms = createSharedPropGeometries();
    for (const c of manifest.chunks) {
      this.availableKeys.add(chunkKey(c.cx, c.cz));
    }
  }

  public setLODRadius(detailRadius: number, skylineRadius: number): void {
    this.detailRadius = detailRadius;
    this.skylineRadius = skylineRadius;
    this.lastCenterKey = '';
  }

  public setBuildingExcludeBox(box: WorldExcludeBox | null): void {
    this.excludeBox = box;
  }

  public getLoadedCount(): { detail: number; skyline: number } {
    let detail = 0;
    let skyline = 0;
    for (const c of this.loaded.values()) {
      if (c.tier === 'detail') detail++;
      else skyline++;
    }
    return { detail, skyline };
  }

  public getLoadedChunks(): IterableIterator<LoadedChunk> {
    return this.loaded.values();
  }

  public getNearestStreetName(x: number, z: number): string {
    const { cx, cz } = worldToChunk(x, z);
    const ch = this.loaded.get(chunkKey(cx, cz));
    if (!ch) return 'Central Tashkent';
    const lx = x - cx * CHUNK_SIZE;
    const lz = z - cz * CHUNK_SIZE;

    let bestName = '';
    let bestDistSq = 90 * 90;
    const roads: RoadSegment[] = ch.data.roads;
    for (let i = 0; i < roads.length; i++) {
      const r = roads[i];
      if (!r.name) continue;
      for (let p = 0; p < r.points.length; p++) {
        const pt = r.points[p];
        const dx = pt.x - lx;
        const dz = pt.z - lz;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestName = r.name;
        }
      }
    }
    return bestName || 'Central Tashkent';
  }

  public async preloadAround(x: number, z: number): Promise<void> {
    const { cx, cz } = worldToChunk(x, z);
    this.lastCenterKey = chunkKey(cx, cz);
    const tasks: Promise<void>[] = [];
    for (let dx = -this.detailRadius; dx <= this.detailRadius; dx++) {
      for (let dz = -this.detailRadius; dz <= this.detailRadius; dz++) {
        const key = chunkKey(cx + dx, cz + dz);
        if (this.availableKeys.has(key)) {
          tasks.push(this.loadOrUpgrade(cx + dx, cz + dz, 'detail'));
        }
      }
    }
    await Promise.all(tasks);
    this.updateAround(x, z);
  }

  public updateAround(x: number, z: number): void {
    const { cx, cz } = worldToChunk(x, z);
    const center = chunkKey(cx, cz);
    if (center === this.lastCenterKey) return;
    this.lastCenterKey = center;

    const desired = new Map<string, 'detail' | 'skyline'>();
    for (let dx = -this.skylineRadius; dx <= this.skylineRadius; dx++) {
      for (let dz = -this.skylineRadius; dz <= this.skylineRadius; dz++) {
        const key = chunkKey(cx + dx, cz + dz);
        if (!this.availableKeys.has(key)) continue;
        const cheb = Math.max(Math.abs(dx), Math.abs(dz));
        desired.set(key, cheb <= this.detailRadius ? 'detail' : 'skyline');
      }
    }

    // Unload chunks out of range
    for (const [key, ch] of this.loaded.entries()) {
      if (!desired.has(key)) {
        this.unloadChunk(ch);
        this.loaded.delete(key);
      }
    }

    // Load or switch tier for desired chunks
    for (const [key, tier] of desired.entries()) {
      const existing = this.loaded.get(key);
      if (existing && existing.tier === tier) continue;
      const [cxs, czs] = key.split('_');
      void this.loadOrUpgrade(Number(cxs), Number(czs), tier);
    }
  }

  private async fetchChunkData(cx: number, cz: number): Promise<ChunkData> {
    const key = chunkKey(cx, cz);
    const cached = this.rawCache.get(key);
    if (cached) return cached;

    const res = await fetch(`/assets/chunks/${key}.bin`);
    if (!res.ok) throw new Error(`Failed to fetch chunk ${key}: ${res.status}`);
    const buf = await res.arrayBuffer();
    const data = decodeChunk(buf);
    this.rawCache.set(key, data);
    return data;
  }

  private async loadOrUpgrade(cx: number, cz: number, tier: 'detail' | 'skyline'): Promise<void> {
    const key = chunkKey(cx, cz);
    if (this.pending.has(key)) return;
    this.pending.add(key);

    try {
      const data = await this.fetchChunkData(cx, cz);
      const prev = this.loaded.get(key);
      if (prev) {
        if (prev.tier === tier) return;
        this.unloadChunk(prev);
        this.loaded.delete(key);
      }

      const group = new THREE.Group();
      group.position.set(cx * this.manifest.chunkSize, 0, cz * this.manifest.chunkSize);
      group.name = `chunk_${key}_${tier}`;

      if (tier === 'detail') {
        group.add(buildChunkRoadsAndLanduse(data, this.mats));
        group.add(buildChunkBuildings(data, this.mats, this.excludeBox));
        group.add(buildChunkProps(data, this.mats, this.propGeoms));
        this.physics.registerChunkColliders(key, cx * CHUNK_SIZE, cz * CHUNK_SIZE, data.colliders);
      } else {
        group.add(buildChunkSkyline(data, this.mats, this.excludeBox));
      }

      this.root.add(group);
      this.loaded.set(key, { key, cx, cz, tier, data, group });
    } catch (err) {
      console.error(`Error loading chunk ${key}:`, err);
    } finally {
      this.pending.delete(key);
    }
  }

  private unloadChunk(ch: LoadedChunk): void {
    this.root.remove(ch.group);
    if (ch.tier === 'detail') {
      this.physics.removeChunkColliders(ch.key);
    }
    ch.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !(obj instanceof THREE.InstancedMesh)) {
        obj.geometry.dispose();
      }
    });
  }

  public dispose(): void {
    for (const ch of this.loaded.values()) {
      this.unloadChunk(ch);
    }
    this.loaded.clear();
    this.rawCache.clear();
    this.propGeoms.dispose();
    this.scene.remove(this.root);
  }
}
