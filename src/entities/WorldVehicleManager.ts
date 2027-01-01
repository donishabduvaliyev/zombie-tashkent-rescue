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
  burning: boolean;
  armedAlarm: boolean;
  alarmTimer: number;
  alarmCooldown: number;
  alarmPulseTimer: number;
  mesh: THREE.Group;
  collider: RAPIER.Collider;
}

export interface PileupAnchor {
  x: number;
  z: number;
  yaw: number;
}

interface FxEntry {
  baseX: number;
  baseZ: number;
  phase: number;
  carIndex: number;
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
  private readonly pileupAnchors: PileupAnchor[] = [];
  private readonly templateCache = new Map<string, THREE.Group>();
  private readonly weatheredTemplateCache = new Map<string, THREE.Group>();
  private readonly smokeEntries: FxEntry[] = [];
  private readonly fireEntries: FxEntry[] = [];
  private readonly hazardEntries: FxEntry[] = [];
  private smokeMesh: THREE.InstancedMesh | null = null;
  private fireMesh: THREE.InstancedMesh | null = null;
  private hazardMesh: THREE.InstancedMesh | null = null;
  private scorchMesh: THREE.InstancedMesh | null = null;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private nextSwapId = 1;
  private blinkTime = 0;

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

  /**
   * Returns a clone of a weathered abandoned-car template where the dusty
   * MeshStandardMaterials are created ONCE per GLB model and shared across all 140 wrecks.
   */
  private async getWeatheredTemplate(url: string, targetLength: number): Promise<THREE.Group | null> {
    const cached = this.weatheredTemplateCache.get(url);
    if (cached) return cached.clone(true);

    const base = await this.getTemplate(url, targetLength, false);
    if (!base) return null;

    base.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = false;
        obj.receiveShadow = false;
        const src = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        if (src instanceof THREE.MeshStandardMaterial) {
          const mat = src.clone();
          mat.color.multiplyScalar(0.72);
          mat.roughness = Math.max(mat.roughness, 0.76);
          mat.metalness = Math.min(mat.metalness, 0.42);
          obj.material = mat;
        }
      }
    });
    this.weatheredTemplateCache.set(url, base);
    return base.clone(true);
  }

  public getPileupAnchors(): PileupAnchor[] {
    return this.pileupAnchors;
  }

  private isClearOfSafeZones(x: number, z: number, minDist = 42): boolean {
    if (Math.hypot(x - this.manifest.safeGarage.x, z - this.manifest.safeGarage.z) < minDist) return false;
    if (Math.hypot(x - this.manifest.spawnPoint.x, z - this.manifest.spawnPoint.z) < minDist) return false;
    for (const lm of this.manifest.heroLandmarks) {
      if (Math.hypot(x - lm.x, z - lm.z) < 26) return false;
    }
    return true;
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

  public async spawnAbandonedCityCars(count = 140): Promise<void> {
    const rand = seededRand(20261231);
    const chosen: Array<{
      x: number;
      z: number;
      yaw: number;
      spec: AbandonedCarSpec;
      smoking: boolean;
      burning: boolean;
      armedAlarm: boolean;
      isPileup: boolean;
    }> = [];

    const candidates = this.navGraph.nodes.filter((n) => {
      const d = Math.hypot(n.x, n.z);
      return d > 44 && d < 690 && this.isClearOfSafeZones(n.x, n.z, 42);
    });

    const tooClose = (x: number, z: number, minDist: number): boolean => {
      const mSq = minDist * minDist;
      for (const d of this.drivables) {
        if ((d.pos.x - x) ** 2 + (d.pos.z - z) ** 2 < 12 * 12) return true;
      }
      for (const c of chosen) {
        if ((c.x - x) ** 2 + (c.z - z) ** 2 < mSq) return true;
      }
      return false;
    };

    const targetPileupCars = Math.round(count * 0.45);
    const maxClusters = 18;

    // 1. Multi-car intersection & avenue pileups (~45% of wrecks)
    // Stagger cars diagonally along one flank/wedge so a >= 4.8m slalom lane ALWAYS remains open!
    for (let attempt = 0; attempt < candidates.length * 2 && this.pileupAnchors.length < maxClusters && chosen.length < targetPileupCars; attempt++) {
      const node = candidates[Math.floor(rand() * candidates.length)];
      if (!node) continue;
      if (this.pileupAnchors.some((p) => Math.hypot(p.x - node.x, p.z - node.z) < 58)) continue;
      const edges = this.navGraph.adj[node.id] ?? [];
      if (edges.length === 0) continue;
      const nb = this.navGraph.nodes[edges[0].to];
      if (!nb) continue;

      const baseYaw = Math.atan2(nb.x - node.x, nb.z - node.z);
      const cosY = Math.cos(baseYaw);
      const sinY = Math.sin(baseYaw);
      const side = rand() > 0.5 ? 1 : -1;
      const clusterSize = 3 + (rand() < 0.45 ? 1 : 0);
      const offsets: Array<{ lat: number; lon: number; yawJit: number }> = [
        { lat: -3.2 * side, lon: -6.2, yawJit: (rand() - 0.5) * 0.65 + 0.25 * side },
        { lat: -1.1 * side, lon: 0.4, yawJit: (rand() - 0.5) * 0.75 - 0.35 * side },
        { lat: 3.9 * side, lon: 6.4, yawJit: (rand() - 0.5) * 0.7 + 0.45 * side },
        { lat: -3.4 * side, lon: 11.8, yawJit: (rand() - 0.5) * 0.55 - 0.2 * side },
      ];

      let placed = 0;
      for (let k = 0; k < clusterSize && chosen.length < targetPileupCars; k++) {
        const o = offsets[k];
        const px = node.x + cosY * o.lat + sinY * o.lon;
        const pz = node.z - sinY * o.lat + cosY * o.lon;
        if (!this.isClearOfSafeZones(px, pz, 42)) continue;
        if (tooClose(px, pz, 5.2)) continue;
        if (this.physics.castRay(px, 45, pz, 0, -1, 0, 44.5, GROUP_WORLD).hit) continue;

        const spec = ABANDONED_CAR_CATALOG[(chosen.length + k) % ABANDONED_CAR_CATALOG.length];
        const burning = k === 1 && rand() < 0.58;
        const smoking = burning || rand() < 0.35;
        const armedAlarm = !burning && rand() < 0.2;
        chosen.push({
          x: px,
          z: pz,
          yaw: baseYaw + o.yawJit,
          spec,
          smoking,
          burning,
          armedAlarm,
          isPileup: true,
        });
        placed++;
      }

      if (placed >= 2) {
        this.pileupAnchors.push({ x: node.x, z: node.z, yaw: baseYaw });
      }
    }

    // 2. Roadside & median abandoned wrecks (~55% of wrecks)
    for (let attempt = 0; attempt < candidates.length * 4 && chosen.length < count; attempt++) {
      const node = candidates[Math.floor(rand() * candidates.length)];
      if (!node) continue;
      const edges = this.navGraph.adj[node.id] ?? [];
      if (edges.length === 0) continue;
      const edge = edges[Math.floor(rand() * edges.length)];
      const nb = this.navGraph.nodes[edge.to];
      if (!nb) continue;

      const t = 0.15 + rand() * 0.7;
      const ax = node.x + (nb.x - node.x) * t;
      const az = node.z + (nb.z - node.z) * t;
      const baseYaw = Math.atan2(nb.x - node.x, nb.z - node.z);
      const side = rand() > 0.5 ? 1 : -1;
      const offset = 2.8 + rand() * 1.1;
      const px = ax + Math.cos(baseYaw) * offset * side;
      const pz = az - Math.sin(baseYaw) * offset * side;

      if (!this.isClearOfSafeZones(px, pz, 42)) continue;
      if (tooClose(px, pz, 11.5)) continue;
      if (this.physics.castRay(px, 45, pz, 0, -1, 0, 44.5, GROUP_WORLD).hit) continue;

      const spec = ABANDONED_CAR_CATALOG[chosen.length % ABANDONED_CAR_CATALOG.length];
      const burning = rand() < 0.06;
      const smoking = burning || rand() < 0.18;
      const armedAlarm = !burning && rand() < 0.18;
      chosen.push({
        x: px,
        z: pz,
        yaw: baseYaw + (rand() - 0.5) * 0.85,
        spec,
        smoking,
        burning,
        armedAlarm,
        isPileup: false,
      });
    }

    // Spawn cars using cached shared weathered templates (zero per-car material clone!)
    const scorchPositions: Array<{ x: number; z: number; scale: number }> = [];
    for (let i = 0; i < chosen.length; i++) {
      const item = chosen[i];
      const tpl = await this.getWeatheredTemplate(item.spec.modelUrl, item.spec.length);
      const mesh = tpl ?? this.createFallbackCarMesh('#555d66', item.spec.length);
      mesh.traverse((o) => {
        if (o instanceof THREE.Mesh) o.castShadow = false;
      });
      mesh.position.set(item.x, 0, item.z);
      mesh.rotation.y = item.yaw;
      this.root.add(mesh);

      const carIdx = this.abandoned.length;
      if (item.smoking) {
        this.smokeEntries.push({ baseX: item.x, baseZ: item.z, phase: rand() * 6, carIndex: carIdx });
      }
      if (item.burning) {
        this.fireEntries.push({ baseX: item.x, baseZ: item.z, phase: rand() * 10, carIndex: carIdx });
        scorchPositions.push({ x: item.x, z: item.z, scale: 1.25 });
      } else if (item.isPileup && rand() < 0.55) {
        scorchPositions.push({ x: item.x, z: item.z, scale: 0.9 });
      }
      if (item.armedAlarm) {
        this.hazardEntries.push({ baseX: item.x, baseZ: item.z, phase: rand() * Math.PI * 2, carIndex: carIdx });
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
        burning: item.burning,
        armedAlarm: item.armedAlarm,
        alarmTimer: 0,
        alarmCooldown: 0,
        alarmPulseTimer: 0,
        mesh,
        collider,
      });
    }

    // Build shared InstancedMeshes for smoke, fire, hazard beacons, and oil/scorch decals
    if (this.smokeEntries.length > 0) {
      const geo = new THREE.SphereGeometry(0.48, 7, 6);
      const mat = new THREE.MeshBasicMaterial({
        color: '#262930',
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      });
      this.smokeMesh = new THREE.InstancedMesh(geo, mat, this.smokeEntries.length);
      this.smokeMesh.frustumCulled = false;
      this.root.add(this.smokeMesh);
    }

    if (this.fireEntries.length > 0) {
      const geo = new THREE.ConeGeometry(0.55, 1.35, 7);
      const mat = new THREE.MeshBasicMaterial({
        color: '#ff6f1a',
        transparent: true,
        opacity: 0.86,
        depthWrite: false,
      });
      this.fireMesh = new THREE.InstancedMesh(geo, mat, this.fireEntries.length);
      this.fireMesh.frustumCulled = false;
      this.root.add(this.fireMesh);
    }

    if (this.hazardEntries.length > 0) {
      const geo = new THREE.SphereGeometry(0.18, 6, 5);
      const mat = new THREE.MeshBasicMaterial({ color: '#ffae1a' });
      this.hazardMesh = new THREE.InstancedMesh(geo, mat, this.hazardEntries.length);
      this.hazardMesh.frustumCulled = false;
      this.root.add(this.hazardMesh);
    }

    if (scorchPositions.length > 0) {
      const geo = new THREE.CircleGeometry(2.6, 12);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: '#141416',
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
      });
      this.scorchMesh = new THREE.InstancedMesh(geo, mat, scorchPositions.length);
      for (let i = 0; i < scorchPositions.length; i++) {
        const sp = scorchPositions[i];
        this.dummy.position.set(sp.x, 0.03, sp.z);
        this.dummy.rotation.set(0, rand() * Math.PI * 2, 0);
        this.dummy.scale.setScalar(sp.scale);
        this.dummy.updateMatrix();
        this.scorchMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.scorchMesh.instanceMatrix.needsUpdate = true;
      this.root.add(this.scorchMesh);
    }

    console.log(
      `[world-vehicles] spawned ${this.abandoned.length} apocalyptic wrecks (${this.pileupAnchors.length} pileups, ${this.fireEntries.length} burning, ${this.hazardEntries.length} armed alarms)`,
    );
  }

  public triggerAlarmNear(x: number, z: number, radius: number): { x: number; z: number } | null {
    const rSq = radius * radius;
    let best: AbandonedWorldCar | null = null;
    let bestSq = rSq;
    for (const car of this.abandoned) {
      if (!car.armedAlarm || car.alarmTimer > 0 || car.alarmCooldown > 0) continue;
      const dSq = (car.x - x) ** 2 + (car.z - z) ** 2;
      if (dSq < bestSq) {
        bestSq = dSq;
        best = car;
      }
    }
    if (!best) return null;
    best.alarmTimer = 14.0;
    best.alarmPulseTimer = 0.9;
    return { x: best.x, z: best.z };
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

  public update(
    dt: number,
    px: number,
    pz: number,
    carPos?: THREE.Vector3,
    carSpeedKmh = 0,
    onAlarmTriggered?: (x: number, z: number) => void,
    onAlarmPulse?: (x: number, z: number, dist: number) => void,
  ): void {
    this.blinkTime += dt;
    const cullSq = 165 * 165;
    for (const car of this.drivables) {
      const ds = (car.pos.x - px) ** 2 + (car.pos.z - pz) ** 2;
      car.mesh.visible = ds <= 185 * 185;
    }

    for (const car of this.abandoned) {
      const ds = (car.x - px) ** 2 + (car.z - pz) ** 2;
      car.mesh.visible = ds <= cullSq;

      if (car.alarmCooldown > 0) car.alarmCooldown = Math.max(0, car.alarmCooldown - dt);
      if (car.armedAlarm && car.alarmTimer <= 0 && car.alarmCooldown <= 0 && carPos && carSpeedKmh > 6) {
        if ((car.x - carPos.x) ** 2 + (car.z - carPos.z) ** 2 <= 3.35 * 3.35) {
          car.alarmTimer = 14.0;
          car.alarmPulseTimer = 1.1;
          onAlarmTriggered?.(car.x, car.z);
        }
      }

      if (car.alarmTimer > 0) {
        car.alarmTimer -= dt;
        car.alarmPulseTimer -= dt;
        if (car.alarmPulseTimer <= 0) {
          car.alarmPulseTimer = 2.0;
          onAlarmPulse?.(car.x, car.z, Math.sqrt(ds));
        }
        if (car.alarmTimer <= 0) {
          car.alarmTimer = 0;
          car.alarmCooldown = 28.0;
        }
      }
    }

    // Instanced rising smoke plumes (zero per-puff draw calls)
    if (this.smokeMesh) {
      const smokeCullSq = 145 * 145;
      for (let i = 0; i < this.smokeEntries.length; i++) {
        const sp = this.smokeEntries[i];
        const ds = (sp.baseX - px) ** 2 + (sp.baseZ - pz) ** 2;
        if (ds > smokeCullSq) {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.setScalar(0.001);
        } else {
          sp.phase += dt * 1.15;
          const t = sp.phase % 3.4;
          this.dummy.position.set(
            sp.baseX + Math.sin(sp.phase * 0.9) * 0.55,
            1.15 + t * 1.85,
            sp.baseZ + Math.cos(sp.phase * 0.7) * 0.42,
          );
          this.dummy.rotation.set(0, sp.phase * 0.4, 0);
          this.dummy.scale.setScalar(0.65 + t * 0.85);
        }
        this.dummy.updateMatrix();
        this.smokeMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.smokeMesh.instanceMatrix.needsUpdate = true;
    }

    // Instanced flickering fire cones on burning wrecks
    if (this.fireMesh) {
      const fireCullSq = 145 * 145;
      for (let i = 0; i < this.fireEntries.length; i++) {
        const fe = this.fireEntries[i];
        const ds = (fe.baseX - px) ** 2 + (fe.baseZ - pz) ** 2;
        if (ds > fireCullSq) {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.setScalar(0.001);
        } else {
          fe.phase += dt * 9.5;
          const flicker = 0.85 + Math.sin(fe.phase) * 0.25 + Math.cos(fe.phase * 1.7) * 0.14;
          this.dummy.position.set(fe.baseX, 1.05 + flicker * 0.18, fe.baseZ);
          this.dummy.rotation.set(0, fe.phase * 0.6, 0);
          this.dummy.scale.set(0.95 * flicker, 1.05 * flicker, 0.95 * flicker);
        }
        this.dummy.updateMatrix();
        this.fireMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.fireMesh.instanceMatrix.needsUpdate = true;
    }

    // Instanced blinking amber hazard indicators on armed/active alarm cars
    if (this.hazardMesh) {
      const hazCullSq = 155 * 155;
      for (let i = 0; i < this.hazardEntries.length; i++) {
        const he = this.hazardEntries[i];
        const car = this.abandoned[he.carIndex];
        const ds = (he.baseX - px) ** 2 + (he.baseZ - pz) ** 2;
        const activeAlarm = car && car.alarmTimer > 0;
        const on = activeAlarm
          ? Math.sin(this.blinkTime * 31.4 + he.phase) > 0
          : Math.sin(this.blinkTime * 5.2 + he.phase) > 0.35;

        if (!car || ds > hazCullSq || !on) {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.setScalar(0.001);
        } else {
          this.dummy.position.set(he.baseX, activeAlarm ? 1.78 : 1.52, he.baseZ);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.scale.setScalar(activeAlarm ? 1.65 : 0.85);
          this.tmpColor.setHex(activeAlarm ? 0xff3b1f : 0xffb71c);
          this.hazardMesh.setColorAt(i, this.tmpColor);
        }
        this.dummy.updateMatrix();
        this.hazardMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.hazardMesh.instanceMatrix.needsUpdate = true;
      if (this.hazardMesh.instanceColor) this.hazardMesh.instanceColor.needsUpdate = true;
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