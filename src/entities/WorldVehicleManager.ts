import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { loadGltf } from '../core/AssetLoader';
import type { CityChunkManifest } from '../shared/chunkFormat';
import type { NavGraph } from '../shared/navGraph';
import { GROUP_WORLD, PhysicsWorld, makeGroups } from '../physics/PhysicsWorld';
import {
  ABANDONED_CAR_CATALOG,
  HERO_LANDMARK_CAR_IDS,
  VEHICLE_SPECS,
  type AbandonedCarSpec,
  type VehicleClassSpec,
} from './VehicleSpecs';

export interface DrivableWorldCar {
  id: string;
  spec: VehicleClassSpec;
  pos: THREE.Vector3;
  yaw: number;
  fuel: number;
  hp: number;
  mesh: THREE.Group;
  collider: RAPIER.Collider;
}

export interface AbandonedWorldCar {
  id: string;
  spec: AbandonedCarSpec;
  x: number;
  z: number;
  yaw: number;
  looted: boolean;
  smoking: boolean;
  mesh: THREE.Group;
  collider: RAPIER.Collider;
}

interface SmokePuff {
  mesh: THREE.Mesh;
  baseX: number;
  baseZ: number;
  phase: number;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class WorldVehicleManager {
  private readonly root = new THREE.Group();
  public readonly drivables: DrivableWorldCar[] = [];
  public readonly abandoned: AbandonedWorldCar[] = [];
  private readonly templateCache = new Map<string, THREE.Group>();
  private readonly smokePuffs: SmokePuff[] = [];
  private readonly smokeGeo = new THREE.SphereGeometry(0.42, 7, 6);
  private readonly smokeMat = new THREE.MeshBasicMaterial({
    color: '#2a2e36',
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });
  private nextSwapId = 1;

  constructor(
    scene: THREE.Scene,
    private readonly physics: PhysicsWorld,
    private readonly manifest: CityChunkManifest,
    private readonly navGraph: NavGraph,
  ) {
    this.root.name = 'world_vehicles';
    scene.add(this.root);
  }

  private async getTemplate(url: string, targetLength: number, flipZ = false): Promise<THREE.Group | null> {
    const key = `${url}|${flipZ ? 'f' : 'n'}`;
    if (this.templateCache.has(key)) {
      return this.templateCache.get(key)!.clone(true);
    }
    try {
      const gltf = await loadGltf(url);
      const wrap = new THREE.Group();
      const raw = gltf.scene;
      const box = new THREE.Box3().setFromObject(raw);
      const size = box.getSize(new THREE.Vector3());
      const rawLen = Math.max(size.x, size.z, 0.5);
      raw.scale.setScalar(targetLength / rawLen);
      if (flipZ) raw.rotation.y = Math.PI;
      raw.updateMatrixWorld(true);
      const aligned = new THREE.Box3().setFromObject(raw);
      const c = aligned.getCenter(new THREE.Vector3());
      raw.position.x -= c.x;
      raw.position.z -= c.z;
      raw.position.y -= aligned.min.y;
      raw.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
          if (obj.material instanceof THREE.MeshStandardMaterial) {
            obj.material = obj.material.clone();
            if (obj.material.metalness > 0.72) obj.material.metalness = 0.62;
            const lum = obj.material.color.r * 0.3 + obj.material.color.g * 0.59 + obj.material.color.b * 0.11;
            if (lum < 0.06 && obj.material.roughness > 0.15) {
              obj.material.color.offsetHSL(0, 0, 0.12);
            }
          }
        }
      });
      wrap.add(raw);
      this.templateCache.set(key, wrap);
      return wrap.clone(true);
    } catch (err) {
      console.warn(`[world-vehicles] failed to load ${url}`, err);
      return null;
    }
  }

  private makeBoxCollider(x: number, z: number, yaw: number, length: number): RAPIER.Collider {
    const half = yaw * 0.5;
    const desc = RAPIER.ColliderDesc.cuboid(0.95, 0.72, length * 0.48)
      .setTranslation(x, 0.72, z)
      .setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) })
      .setCollisionGroups(makeGroups(GROUP_WORLD, 0xffff));
    return this.physics.world.createCollider(desc);
  }

  private snapToRoadSpot(targetX: number, targetZ: number, minSafeDist = 30, curbOffset = 2.6): { x: number; z: number; yaw: number } | null {
    const nodes = this.navGraph.nodes;
    const adj = this.navGraph.adj;
    let bestIdx = -1;
    let bestDistSq = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const ds = (n.x - targetX) ** 2 + (n.z - targetZ) ** 2;
      if (ds < bestDistSq) {
        bestDistSq = ds;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) return null;
    const n = nodes[bestIdx];
    const edges = adj[bestIdx] ?? [];
    let yaw = 0;
    if (edges.length > 0) {
      const nb = nodes[edges[0].to];
      if (nb) yaw = Math.atan2(nb.x - n.x, nb.z - n.z);
    }
    const nx = Math.cos(yaw) * curbOffset;
    const nz = -Math.sin(yaw) * curbOffset;
    const px = n.x + nx;
    const pz = n.z + nz;
    if (Math.hypot(px - this.manifest.safeGarage.x, pz - this.manifest.safeGarage.z) < minSafeDist) {
      return { x: n.x, z: n.z, yaw };
    }
    const roof = this.physics.castRay(px, 45, pz, 0, -1, 0, 44.5, GROUP_WORLD);
    if (roof.hit) return { x: n.x, z: n.z, yaw };
    return { x: px, z: pz, yaw };
  }

  private createFallbackCarMesh(colorHex: string, length: number): THREE.Group {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.65, metalness: 0.35 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.72, length), mat);
    body.position.y = 0.52;
    body.castShadow = true;
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.56, length * 0.5), mat);
    cab.position.set(0, 1.05, -0.15);
    cab.castShadow = true;
    g.add(body, cab);
    return g;
  }

  public async spawnHeroLandmarkCars(): Promise<void> {
    const sp = this.manifest.spawnPoint;
    const landmarkById = new Map(this.manifest.heroLandmarks.map((l) => [l.id, l]));
    const placements: Array<{ id: string; x: number; z: number; fuel: number }> = [
      // Park Tahoe Police right along Amir Temur Avenue (~44m from spawn) for easy discovery & switching
      { id: 'tahoe_police', x: sp.x + 14, z: sp.z - 42, fuel: 84 },
      { id: 'cobalt_ltz', x: (landmarkById.get('tashkent_chimes')?.x ?? 12) + 18, z: (landmarkById.get('tashkent_chimes')?.z ?? 167) - 18, fuel: 72 },
      { id: 'camaro', x: (landmarkById.get('hotel_uzbekistan')?.x ?? 253) - 42, z: (landmarkById.get('hotel_uzbekistan')?.z ?? -29) + 10, fuel: 62 },
      { id: 'corvette_z06', x: (landmarkById.get('forum_palace')?.x ?? 240) - 58, z: (landmarkById.get('forum_palace')?.z ?? 173) - 40, fuel: 58 },
      { id: 'malibu_2021', x: (landmarkById.get('temurids_museum')?.x ?? -59) + 42, z: (landmarkById.get('temurids_museum')?.z ?? -287) + 46, fuel: 76 },
      { id: 'nexia_2', x: -320, z: -85, fuel: 68 },
    ];

    await Promise.all(
      placements.map(async (pl) => {
        const spec = VEHICLE_SPECS[pl.id];
        if (!spec || !HERO_LANDMARK_CAR_IDS.includes(pl.id as (typeof HERO_LANDMARK_CAR_IDS)[number])) return;
        const spot = this.snapToRoadSpot(pl.x, pl.z, 26, 2.8);
        if (!spot) return;

        const mesh = (await this.getTemplate(spec.modelUrl, spec.length, spec.flipZ ?? false)) ??
          this.createFallbackCarMesh('#d8dee6', spec.length);
        mesh.position.set(spot.x, 0, spot.z);
        mesh.rotation.y = spot.yaw;
        this.root.add(mesh);

        const collider = this.makeBoxCollider(spot.x, spot.z, spot.yaw, spec.length);
        this.drivables.push({
          id: `hero_${pl.id}`,
          spec,
          pos: new THREE.Vector3(spot.x, 0, spot.z),
          yaw: spot.yaw,
          fuel: pl.fuel,
          hp: spec.baseMaxHp,
          mesh,
          collider,
        });
      }),
    );
    console.log(`[world-vehicles] spawned ${this.drivables.length} drivable landmark hero cars`);
  }

  public async spawnAbandonedCityCars(count = 36): Promise<void> {
    const rand = seededRand(20261231);
    const chosen: Array<{ x: number; z: number; yaw: number; spec: AbandonedCarSpec; smoking: boolean }> = [];
    const candidates = this.navGraph.nodes.filter((n) => {
      const d = Math.hypot(n.x, n.z);
      return d > 42 && d < 490;
    });

    const minSpacing = 24;
    for (let attempt = 0; attempt < candidates.length * 2 && chosen.length < count; attempt++) {
      const node = candidates[Math.floor(rand() * candidates.length)];
      if (!node) continue;
      if (Math.hypot(node.x - this.manifest.safeGarage.x, node.z - this.manifest.safeGarage.z) < 34) continue;
      if (this.drivables.some((d) => Math.hypot(d.pos.x - node.x, d.pos.z - node.z) < 16)) continue;
      if (chosen.some((c) => Math.hypot(c.x - node.x, c.z - node.z) < minSpacing)) continue;

      const edges = this.navGraph.adj[node.id] ?? [];
      if (edges.length === 0) continue;
      const nb = this.navGraph.nodes[edges[0].to];
      if (!nb) continue;
      const baseYaw = Math.atan2(nb.x - node.x, nb.z - node.z);
      const side = rand() > 0.5 ? 1 : -1;
      const offset = 2.6 + rand() * 0.9;
      const px = node.x + Math.cos(baseYaw) * offset * side;
      const pz = node.z - Math.sin(baseYaw) * offset * side;
      const roof = this.physics.castRay(px, 45, pz, 0, -1, 0, 44.5, GROUP_WORLD);
      if (roof.hit) continue;

      const spec = ABANDONED_CAR_CATALOG[chosen.length % ABANDONED_CAR_CATALOG.length];
      chosen.push({
        x: px,
        z: pz,
        yaw: baseYaw + (rand() - 0.5) * 0.34,
        spec,
        smoking: rand() < 0.25,
      });
    }

    // Load templates sequentially in tiny batches to avoid stalling main thread
    for (let i = 0; i < chosen.length; i++) {
      const item = chosen[i];
      const tpl = await this.getTemplate(item.spec.modelUrl, item.spec.length, false);
      const mesh = tpl ?? this.createFallbackCarMesh('#555d66', item.spec.length);

      // Subtle weathered/dusty abandoned tint
      mesh.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const src = Array.isArray(obj.material) ? obj.material[0] : obj.material;
          if (src instanceof THREE.MeshStandardMaterial) {
            const mat = src.clone();
            mat.color.multiplyScalar(0.76);
            mat.roughness = Math.max(mat.roughness, 0.72);
            obj.material = mat;
          }
          obj.castShadow = false; // keep 60 FPS for 36 roadside props
        }
      });

      mesh.position.set(item.x, 0, item.z);
      mesh.rotation.y = item.yaw;
      this.root.add(mesh);

      if (item.smoking) {
        const puff = new THREE.Mesh(this.smokeGeo, this.smokeMat);
        puff.position.set(item.x, 1.4, item.z);
        this.root.add(puff);
        this.smokePuffs.push({ mesh: puff, baseX: item.x, baseZ: item.z, phase: rand() * 10 });
      }

      const collider = this.makeBoxCollider(item.x, item.z, item.yaw, item.spec.length);
      this.abandoned.push({
        id: `wreck_${i}`,
        spec: item.spec,
        x: item.x,
        z: item.z,
        yaw: item.yaw,
        looted: false,
        smoking: item.smoking,
        mesh,
        collider,
      });
    }
    console.log(`[world-vehicles] spawned ${this.abandoned.length} abandoned city cars`);
  }

  public getNearestDrivable(x: number, z: number, maxRange = 4.8): DrivableWorldCar | null {
    let best: DrivableWorldCar | null = null;
    let bestDist = maxRange;
    for (const car of this.drivables) {
      const d = Math.hypot(car.pos.x - x, car.pos.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = car;
      }
    }
    return best;
  }

  public async swapWithPlayerCar(
    targetId: string,
    prevSpec: VehicleClassSpec,
    prevPos: THREE.Vector3,
    prevYaw: number,
    prevFuel: number,
    prevHp: number,
  ): Promise<DrivableWorldCar | null> {
    const idx = this.drivables.findIndex((c) => c.id === targetId);
    if (idx === -1) return null;
    const [target] = this.drivables.splice(idx, 1);

    // Remove target parked visual & collider
    this.root.remove(target.mesh);
    this.physics.world.removeCollider(target.collider, false);

    // Park previous player car where it was left
    const mesh = (await this.getTemplate(prevSpec.modelUrl, prevSpec.length, prevSpec.flipZ ?? false)) ??
      this.createFallbackCarMesh('#d8dee6', prevSpec.length);
    mesh.position.set(prevPos.x, 0, prevPos.z);
    mesh.rotation.y = prevYaw;
    this.root.add(mesh);
    const collider = this.makeBoxCollider(prevPos.x, prevPos.z, prevYaw, prevSpec.length);
    this.drivables.push({
      id: `parked_${this.nextSwapId++}`,
      spec: prevSpec,
      pos: prevPos.clone(),
      yaw: prevYaw,
      fuel: prevFuel,
      hp: prevHp,
      mesh,
      collider,
    });

    return target;
  }

  public getNearestSalvageable(x: number, z: number, maxRange = 5.5): AbandonedWorldCar | null {
    let best: AbandonedWorldCar | null = null;
    let bestDist = maxRange;
    for (const car of this.abandoned) {
      if (car.looted) continue;
      const d = Math.hypot(car.x - x, car.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = car;
      }
    }
    return best;
  }

  public salvage(car: AbandonedWorldCar): { scrap: number; fuelCans: number } {
    car.looted = true;
    const scrap = 8 + Math.floor(Math.random() * 9);
    const fuelCans = Math.random() < 0.35 ? 1 : 0;
    return { scrap, fuelCans };
  }

  public update(dt: number, px: number, pz: number): void {
    const cullSq = 185 * 185;
    for (const car of this.drivables) {
      const ds = (car.pos.x - px) ** 2 + (car.pos.z - pz) ** 2;
      car.mesh.visible = ds <= cullSq;
    }
    for (const car of this.abandoned) {
      const ds = (car.x - px) ** 2 + (car.z - pz) ** 2;
      car.mesh.visible = ds <= cullSq;
    }
    for (const sp of this.smokePuffs) {
      const ds = (sp.baseX - px) ** 2 + (sp.baseZ - pz) ** 2;
      sp.mesh.visible = ds <= 130 * 130;
      if (!sp.mesh.visible) continue;
      sp.phase += dt * 1.1;
      const t = sp.phase % 3.2;
      sp.mesh.position.set(
        sp.baseX + Math.sin(sp.phase * 0.9) * 0.45,
        1.15 + t * 1.4,
        sp.baseZ + Math.cos(sp.phase * 0.7) * 0.35,
      );
      sp.mesh.scale.setScalar(0.6 + t * 0.65);
    }
  }

  public getRadarBlips(px: number, pz: number, maxRange: number): Array<{ x: number; z: number; drivable: boolean }> {
    const out: Array<{ x: number; z: number; drivable: boolean }> = [];
    const rSq = maxRange * maxRange;
    for (const car of this.drivables) {
      if ((car.pos.x - px) ** 2 + (car.pos.z - pz) ** 2 <= rSq) {
        out.push({ x: car.pos.x, z: car.pos.z, drivable: true });
      }
    }
    for (const car of this.abandoned) {
      if ((car.x - px) ** 2 + (car.z - pz) ** 2 <= rSq) {
        out.push({ x: car.x, z: car.z, drivable: false });
      }
    }
    return out;
  }
}