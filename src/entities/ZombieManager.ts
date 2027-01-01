import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadGltf, type CharacterAssetConfig } from '../core/AssetLoader';
import type { PoiConfig, Vec2 } from '../shared/chunkFormat';
import { GROUP_WORLD, type PhysicsWorld } from '../physics/PhysicsWorld';
import { FlowField } from '../ai/FlowField';

export type ZombieKind = 'walker' | 'runner' | 'brute' | 'screamer';
type ZombieClip = 'idle' | 'walk' | 'run' | 'atk' | 'hit' | 'dead';

interface RiggedZombieSlot {
  kind: ZombieKind;
  baseScale: number;
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions: Partial<Record<ZombieClip, THREE.AnimationAction>>;
  currentClip: ZombieClip;
  assignedIndex: number;
  materials: THREE.MeshStandardMaterial[];
  baseColors: THREE.Color[];
  wasFlash: boolean;
}

interface ZombieEntity {
  active: boolean;
  ragdoll: boolean;
  kind: ZombieKind;
  role: 'frontal' | 'flanker';
  flankSide: -1 | 1;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  roll: number;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  scale: number;
  phase: number;
  alertTimer: number;
  alertX: number;
  alertZ: number;
  attackCooldown: number;
  attackAnimTimer: number;
  hitAnimTimer: number;
  ragdollTimer: number;
  flashTimer: number;
  wanderAngle: number;
  wanderTimer: number;
  avoidDir: number;
  avoidTimer: number;
  lastCheckX: number;
  lastCheckZ: number;
  stuckTimer: number;
  movedThisStep: boolean;
  riggedSlot: number;
  screamCooldown: number;
  screamAnimTimer: number;
  latched: boolean;
  latchSlot: number;
  latchTimer: number;
}

export interface ZombieRayHit {
  index: number;
  dist: number;
  hitPoint: THREE.Vector3;
  isHeadshot: boolean;
}

export interface RamEvent {
  killed: boolean;
  bruteHit: boolean;
  hoodDamage: number;
  hitPoint: THREE.Vector3;
  kind: ZombieKind;
}

export interface ZombieUpdateResult {
  nearbyCount: number;
  latchedCount: number;
  rammedCount: number;
}

const POOL_SIZE = 168;
const MAX_RIGGED_POOL = 24;
const RIGGED_RANGE = 78;
const SAFE_RADIUS = 25;
const MAX_LATCHED = 3;
const LATCH_OFFSETS: ReadonlyArray<[number, number, number, number]> = [
  [0, 0.72, 1.55, Math.PI],       // hood facing driver
  [-1.08, 0.56, 0.22, Math.PI * 0.5], // left door
  [1.08, 0.56, 0.22, -Math.PI * 0.5], // right door
];
const HASH_CELL = 3.0;

export class ZombieManager {
  private readonly pool: ZombieEntity[] = [];
  private maxActive = 145;
  private dynamicPopRatio = 0.72;
  private riggedBudget = 22;
  private spawnTimer = 0;
  private readonly riggedSlots: RiggedZombieSlot[] = [];
  private readonly riggedGroup = new THREE.Group();
  private riggedReady = false;

  private readonly flowField = new FlowField(41, 5);
  private readonly staticBlockCache = new Map<string, boolean>();
  private flowRebuildTimer = 0;
  private lastFlowX = 99999;
  private lastFlowZ = 99999;
  private readonly flowOut = { x: 0, z: 0 };
  private readonly spatialGrid = new Map<number, number[]>();

  // Screamer shockwave ring pool
  private readonly shockMesh: THREE.Mesh;
  private readonly shockMat: THREE.MeshBasicMaterial;
  private shockAge = 99;
  private readonly carQuatTmp = new THREE.Quaternion();
  private readonly latchLocalTmp = new THREE.Vector3();

  private readonly torsoMesh: THREE.InstancedMesh;
  private readonly headMesh: THREE.InstancedMesh;
  private readonly eyesMesh: THREE.InstancedMesh;
  private readonly leftArmMesh: THREE.InstancedMesh;
  private readonly rightArmMesh: THREE.InstancedMesh;
  private readonly legsMesh: THREE.InstancedMesh;
  private readonly root = new THREE.Group();

  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly safePos: Vec2;
  private readonly lootGuards: PoiConfig[];

  constructor(
    scene: THREE.Scene,
    private readonly physics: PhysicsWorld,
    safeGarage: PoiConfig,
    lootZones: PoiConfig[],
  ) {
    this.root.name = 'zombie_horde';
    this.safePos = { x: safeGarage.x, z: safeGarage.z };
    this.lootGuards = lootZones;

    const torsoGeo = new THREE.BoxGeometry(0.52, 0.72, 0.3);
    const headGeo = new THREE.SphereGeometry(0.19, 8, 7);
    const eyesGeo = new THREE.BoxGeometry(0.24, 0.06, 0.06);
    const armGeo = new THREE.BoxGeometry(0.14, 0.62, 0.14);
    armGeo.translate(0, -0.26, 0.24);
    const legGeo = new THREE.BoxGeometry(0.36, 0.72, 0.22);

    const bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0.05 });
    const headMat = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0.05 });
    const eyesMat = new THREE.MeshBasicMaterial({ color: '#ff3030' });

    this.torsoMesh = new THREE.InstancedMesh(torsoGeo, bodyMat, POOL_SIZE);
    this.headMesh = new THREE.InstancedMesh(headGeo, headMat, POOL_SIZE);
    this.eyesMesh = new THREE.InstancedMesh(eyesGeo, eyesMat, POOL_SIZE);
    this.leftArmMesh = new THREE.InstancedMesh(armGeo, bodyMat, POOL_SIZE);
    this.rightArmMesh = new THREE.InstancedMesh(armGeo, bodyMat, POOL_SIZE);
    this.legsMesh = new THREE.InstancedMesh(legGeo, bodyMat, POOL_SIZE);

    this.torsoMesh.castShadow = false;
    this.headMesh.castShadow = false;
    this.legsMesh.castShadow = false;

    for (const m of [
      this.torsoMesh,
      this.headMesh,
      this.eyesMesh,
      this.leftArmMesh,
      this.rightArmMesh,
      this.legsMesh,
    ]) {
      m.frustumCulled = false;
      this.root.add(m);
    }

    this.shockMat = new THREE.MeshBasicMaterial({
      color: '#ff3b5c',
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.shockMesh = new THREE.Mesh(new THREE.RingGeometry(0.75, 1.0, 32), this.shockMat);
    this.shockMesh.rotation.x = -Math.PI / 2;
    this.shockMesh.position.y = 0.25;
    this.shockMesh.visible = false;
    this.root.add(this.shockMesh);

    for (let i = 0; i < POOL_SIZE; i++) {
      this.pool.push({
        active: false,
        ragdoll: false,
        kind: 'walker',
        role: i % 3 === 0 ? 'flanker' : 'frontal',
        flankSide: i % 2 === 0 ? 1 : -1,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: 0,
        pitch: 0,
        roll: 0,
        hp: 0,
        maxHp: 70,
        speed: 2.7,
        damage: 12,
        scale: 1,
        phase: Math.random() * Math.PI * 2,
        alertTimer: 0,
        alertX: 0,
        alertZ: 0,
        attackCooldown: 0,
        attackAnimTimer: 0,
        hitAnimTimer: 0,
        ragdollTimer: 0,
        flashTimer: 0,
        wanderAngle: Math.random() * Math.PI * 2,
        wanderTimer: 2 + Math.random() * 4,
        avoidDir: Math.random() > 0.5 ? 1 : -1,
        avoidTimer: 0,
        lastCheckX: 0,
        lastCheckZ: 0,
        stuckTimer: 0,
        movedThisStep: false,
        riggedSlot: -1,
        screamCooldown: 0,
        screamAnimTimer: 0,
        latched: false,
        latchSlot: -1,
        latchTimer: 0,
      });
    }

    this.riggedGroup.name = 'zombie_rigged_lod';
    this.root.add(this.riggedGroup);

    scene.add(this.root);
    this.syncInstances(0, 0, 0);
  }

  private stripRootMotionXZ(clip: THREE.AnimationClip, rename: string): THREE.AnimationClip {
    const cloned = clip.clone();
    cloned.name = rename;
    for (const track of cloned.tracks) {
      if (track.name.endsWith('.position') && /(^|[./:])Hips\.position$/i.test(track.name)) {
        const vals = track.values;
        if (vals.length >= 3) {
          const baseX = vals[0];
          const baseZ = vals[2];
          for (let i = 0; i < vals.length; i += 3) {
            vals[i] = baseX;
            vals[i + 2] = baseZ;
          }
        }
      }
    }
    return cloned;
  }

  public async loadModels(
    walkerCfg?: CharacterAssetConfig,
    runnerCfg?: CharacterAssetConfig,
    bruteCfg?: CharacterAssetConfig,
  ): Promise<void> {
    if (!walkerCfg?.modelUrl) return;
    try {
      // Load shared Mixamo animation clips if configured
      const clipMap: Partial<Record<ZombieClip, THREE.AnimationClip>> = {};
      if (walkerCfg.clipUrls) {
        const entries = Object.entries(walkerCfg.clipUrls) as Array<[ZombieClip, string | undefined]>;
        await Promise.all(
          entries.map(async ([k, url]) => {
            if (!url) return;
            try {
              const cg = await loadGltf(url);
              if (cg.animations[0]) {
                clipMap[k] = this.stripRootMotionXZ(cg.animations[0], k);
              }
            } catch (err) {
              console.warn(`[zombies] failed to load clip ${k} from ${url}`, err);
            }
          }),
        );
      }

      const loadArchetype = async (kind: ZombieKind, cfg: CharacterAssetConfig, slotCount: number) => {
        if (!cfg.modelUrl) return;
        const gltf = await loadGltf(cfg.modelUrl);
        const template = gltf.scene;
        const baseScale = cfg.scale ?? 1.0;
        const flipZ = cfg.flipZ ?? false;
        const yOff = cfg.yOffset ?? 0.0;

        // Fallback to embedded animations if no shared clips loaded
        const archClips: Partial<Record<ZombieClip, THREE.AnimationClip>> = { ...clipMap };
        if (Object.keys(archClips).length === 0) {
          for (const clip of gltf.animations) {
            const up = clip.name.toUpperCase();
            if (up === 'IDLE' || (!archClips.idle && up.includes('IDLE'))) archClips.idle = clip;
            else if (up === 'WALK' || (!archClips.walk && up.includes('WALK'))) archClips.walk = clip;
            else if (up === 'RUN' || (!archClips.run && up.includes('RUN'))) archClips.run = clip;
            else if (up === 'ATK' || (!archClips.atk && up.includes('ATK') && !up.includes('HEAD'))) archClips.atk = clip;
            else if (up === 'HIT' || (!archClips.hit && up.includes('HIT'))) archClips.hit = clip;
            else if (up === 'DEAD' || (!archClips.dead && (up.includes('DEAD') || up.includes('DEATH')))) archClips.dead = clip;
          }
        }

        for (let i = 0; i < slotCount; i++) {
          const clone = SkeletonUtils.clone(template) as THREE.Group;
          if (flipZ) clone.rotation.y = Math.PI;
          clone.position.y = yOff;

          const materials: THREE.MeshStandardMaterial[] = [];
          const baseColors: THREE.Color[] = [];
          const tintPalette = [
            new THREE.Color(1.0, 1.0, 1.0),
            new THREE.Color(0.92, 0.96, 0.90),
            new THREE.Color(0.96, 0.90, 0.88),
            new THREE.Color(0.86, 0.90, 0.96),
            new THREE.Color(1.04, 0.96, 0.88),
            new THREE.Color(0.84, 0.86, 0.82),
          ];
          const slotTint = tintPalette[(i + (kind === 'runner' ? 2 : kind === 'brute' ? 4 : 0)) % tintPalette.length];
          clone.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              // Keep shadow pass fast at 145-168 horde scale (buildings/trees/car still cast full shadows)
              obj.castShadow = false;
              obj.receiveShadow = false;
              obj.frustumCulled = false;
              const srcMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
              if (srcMat instanceof THREE.MeshStandardMaterial) {
                const mat = srcMat.clone();
                if (mat.roughness < 0.45) mat.roughness = 0.65;
                if (mat.metalness > 0.35) mat.metalness = 0.15;
                mat.color.multiply(slotTint);
                materials.push(mat);
                baseColors.push(mat.color.clone());
                obj.material = mat;
              }
            }
          });

          const root = new THREE.Group();
          root.add(clone);
          root.visible = false;
          this.riggedGroup.add(root);

          const mixer = new THREE.AnimationMixer(clone);
          const actions: Partial<Record<ZombieClip, THREE.AnimationAction>> = {};
          (Object.keys(archClips) as ZombieClip[]).forEach((k) => {
            const c = archClips[k];
            if (!c) return;
            const act = mixer.clipAction(c);
            if (k === 'dead') {
              act.setLoop(THREE.LoopOnce, 1);
              act.clampWhenFinished = true;
            } else if (k === 'atk' || k === 'hit') {
              act.setLoop(THREE.LoopOnce, 1);
            }
            actions[k] = act;
          });

          const initial = actions.walk ?? actions.idle;
          initial?.play();
          // Stagger initial animation phase so nearby zombies don't march in robotic lockstep
          mixer.update(i * 0.37 + (kind === 'runner' ? 0.21 : kind === 'brute' ? 0.53 : 0));

          this.riggedSlots.push({
            kind,
            baseScale,
            root,
            mixer,
            actions,
            currentClip: actions.walk ? 'walk' : 'idle',
            assignedIndex: -1,
            materials,
            baseColors,
            wasFlash: false,
          });
        }
      };

      const tasks: Promise<void>[] = [loadArchetype('walker', walkerCfg, 12)];
      if (runnerCfg?.modelUrl) tasks.push(loadArchetype('runner', runnerCfg, 8));
      if (bruteCfg?.modelUrl) tasks.push(loadArchetype('brute', bruteCfg, 4));
      await Promise.all(tasks);

      this.riggedReady = this.riggedSlots.length > 0;
      console.log(
        `[zombies] loaded realistic Mixamo pool (${this.riggedSlots.length} slots, clips: ${Object.keys(clipMap).join(', ')})`,
      );
    } catch (err) {
      console.warn('Failed to load realistic zombie GLBs, keeping instanced fallback.', err);
    }
  }

  public setRiggedBudget(n: number): void {
    this.riggedBudget = Math.max(0, Math.min(MAX_RIGGED_POOL, n));
  }

  public getNearestZombie(x: number, z: number, maxRange: number): { x: number; z: number; dist: number; index: number } | null {
    let bestIdx = -1;
    let bestDistSq = maxRange * maxRange;
    for (let i = 0; i < this.pool.length; i++) {
      const zm = this.pool[i];
      if (!zm.active || zm.ragdoll) continue;
      const dx = zm.x - x;
      const dz = zm.z - z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) return null;
    const zm = this.pool[bestIdx];
    return { x: zm.x, z: zm.z, dist: Math.sqrt(bestDistSq), index: bestIdx };
  }

  public setMaxZombies(n: number): void {
    this.maxActive = Math.max(16, Math.min(POOL_SIZE, n));
  }

  public setDynamicPopRatio(ratio: number): void {
    this.dynamicPopRatio = Math.max(0.35, Math.min(1.0, ratio));
  }

  public getLatchedCount(): number {
    let c = 0;
    for (const z of this.pool) if (z.active && !z.ragdoll && z.latched) c++;
    return c;
  }

  public clearLatched(pushOutsideSafe = false): void {
    for (const z of this.pool) {
      if (!z.latched) continue;
      z.latched = false;
      z.latchSlot = -1;
      z.y = 0;
      z.attackCooldown = 2.0;
      if (pushOutsideSafe) {
        const sx = z.x - this.safePos.x;
        const sz = z.z - this.safePos.z;
        const d = Math.hypot(sx, sz);
        if (d < SAFE_RADIUS + 2) {
          const inv = d > 0.001 ? 1 / d : 1;
          z.x = this.safePos.x + (d > 0.001 ? sx * inv : 1) * (SAFE_RADIUS + 2.5);
          z.z = this.safePos.z + (d > 0.001 ? sz * inv : 0) * (SAFE_RADIUS + 2.5);
        }
      }
    }
  }

  public shakeOffLatched(carPos: THREE.Vector3, carVel: THREE.Vector3): number {
    let shaken = 0;
    for (const z of this.pool) {
      if (!z.active || !z.latched) continue;
      z.latched = false;
      z.latchSlot = -1;
      z.attackCooldown = 2.4;
      const ox = z.x - carPos.x;
      const oz = z.z - carPos.z;
      const inv = 1 / (Math.hypot(ox, oz) || 1);
      z.ragdoll = true;
      z.ragdollTimer = 2.0;
      z.vx = ox * inv * 9.5 + carVel.x * 0.35;
      z.vz = oz * inv * 9.5 + carVel.z * 0.35;
      z.vy = 2.6;
      shaken++;
    }
    return shaken;
  }

  public applyExplosion(x: number, z: number, radius: number): { killed: number; brutes: number; screamers: number } {
    let killed = 0;
    let brutes = 0;
    let screamers = 0;
    const rSq = radius * radius;
    for (const zm of this.pool) {
      if (!zm.active || zm.ragdoll) continue;
      const dx = zm.x - x;
      const dz = zm.z - z;
      const dSq = dx * dx + dz * dz;
      if (dSq > rSq) continue;
      const d = Math.sqrt(dSq) || 0.5;
      const falloff = 1 - d / radius;
      const dmg = 160 + falloff * 180;
      zm.latched = false;
      zm.latchSlot = -1;
      zm.hp -= dmg;
      zm.flashTimer = 0.2;
      if (zm.hp <= 0) {
        zm.ragdoll = true;
        zm.ragdollTimer = 3.2;
        zm.vx = (dx / d) * (10 + falloff * 12);
        zm.vz = (dz / d) * (10 + falloff * 12);
        zm.vy = 4.2 + falloff * 4.5;
        killed++;
        if (zm.kind === 'brute') brutes++;
        if (zm.kind === 'screamer') screamers++;
      } else {
        zm.x += (dx / d) * 2.2;
        zm.z += (dz / d) * 2.2;
        zm.alertX = x;
        zm.alertZ = z;
        zm.alertTimer = 14;
      }
    }
    return { killed, brutes, screamers };
  }

  public getActiveCount(): number {
    let c = 0;
    for (const z of this.pool) if (z.active && !z.ragdoll) c++;
    return c;
  }

  public resetAll(): void {
    for (const z of this.pool) {
      z.active = false;
      z.ragdoll = false;
      z.latched = false;
      z.latchSlot = -1;
      z.riggedSlot = -1;
    }
    for (const s of this.riggedSlots) {
      s.assignedIndex = -1;
      s.root.visible = false;
    }
    this.spawnTimer = 0;
    this.shockMesh.visible = false;
    this.syncInstances(0, 0, 0);
  }

  public seedAround(px: number, pz: number, nightFactor: number): void {
    const initial = Math.min(48, this.maxActive);
    for (let i = 0; i < initial; i++) {
      const a = (i / initial) * Math.PI * 2 + Math.random() * 0.3;
      const dist = 36 + Math.random() * 78;
      this.trySpawnAt(px + Math.cos(a) * dist, pz + Math.sin(a) * dist, this.pickKind(nightFactor, true));
    }
    // Place brute guards near high-tier loot zones
    for (const lz of this.lootGuards) {
      if (Math.hypot(lz.x - px, lz.z - pz) < 260) {
        this.trySpawnAt(lz.x + (Math.random() - 0.5) * 14, lz.z + (Math.random() - 0.5) * 14, 'brute');
      }
    }
  }

  private pickKind(nightFactor: number, allowBrute = true): ZombieKind {
    const r = Math.random();
    if (allowBrute && r < 0.06 + nightFactor * 0.06) return 'brute';
    if (allowBrute && r < 0.12 + nightFactor * 0.08) return 'screamer';
    if (r < 0.28 + nightFactor * 0.42) return 'runner';
    return 'walker';
  }

  private trySpawnAt(x: number, z: number, kind: ZombieKind, playerPos?: { x: number; z: number }, minPlayerDist = 32): boolean {
    if (Math.hypot(x - this.safePos.x, z - this.safePos.z) < SAFE_RADIUS + 8) return false;
    if (playerPos && Math.hypot(x - playerPos.x, z - playerPos.z) < minPlayerDist) return false;
    // Check point isn't inside a building roof or wedged tightly against walls
    const roofHit = this.physics.castRay(x, 45, z, 0, -1, 0, 44.5, GROUP_WORLD);
    if (roofHit.hit) return false;
    for (const [rx, rz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as Array<[number, number]>) {
      if (this.physics.castRay(x, 0.9, z, rx, 0, rz, 1.25, GROUP_WORLD).hit) return false;
    }

    const slot = this.pool.find((e) => !e.active);
    if (!slot) return false;

    slot.active = true;
    slot.ragdoll = false;
    slot.kind = kind;
    slot.role = Math.random() < 0.35 ? 'flanker' : 'frontal';
    slot.flankSide = Math.random() < 0.5 ? -1 : 1;
    slot.x = x;
    slot.y = 0;
    slot.z = z;
    slot.vx = 0;
    slot.vy = 0;
    slot.vz = 0;
    slot.yaw = Math.random() * Math.PI * 2;
    slot.pitch = 0;
    slot.roll = 0;
    slot.alertTimer = 0;
    slot.attackCooldown = 0.6;
    slot.attackAnimTimer = 0;
    slot.hitAnimTimer = 0;
    slot.ragdollTimer = 0;
    slot.flashTimer = 0;
    slot.lastCheckX = x;
    slot.lastCheckZ = z;
    slot.stuckTimer = 0;
    slot.movedThisStep = false;
    slot.riggedSlot = -1;
    slot.screamCooldown = 1.5;
    slot.screamAnimTimer = 0;
    slot.latched = false;
    slot.latchSlot = -1;
    slot.latchTimer = 0;

    if (kind === 'walker') {
      slot.maxHp = 70;
      slot.speed = 2.8 + Math.random() * 0.7;
      slot.damage = 12;
      slot.scale = 0.96 + Math.random() * 0.1;
    } else if (kind === 'runner') {
      slot.maxHp = 55;
      slot.speed = 6.4 + Math.random() * 1.1;
      slot.damage = 16;
      slot.scale = 0.94 + Math.random() * 0.08;
    } else if (kind === 'screamer') {
      slot.maxHp = 85;
      slot.speed = 4.6 + Math.random() * 0.6;
      slot.damage = 10;
      slot.scale = 1.05;
    } else {
      slot.maxHp = 230;
      slot.speed = 3.4 + Math.random() * 0.5;
      slot.damage = 25;
      slot.scale = 1.38;
    }
    slot.hp = slot.maxHp;
    return true;
  }

  public spawnPincerWave(
    px: number,
    pz: number,
    velX: number,
    velZ: number,
    count: number,
    nightFactor: number,
  ): number {
    const speed = Math.hypot(velX, velZ);
    const baseAngle = speed > 2 ? Math.atan2(velX, velZ) : Math.random() * Math.PI * 2;
    let spawned = 0;
    let screamerSpawned = false;

    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const angle = baseAngle + side * (0.65 + Math.random() * 0.55);
      const dist = 34 + Math.random() * 24;
      const sx = px + Math.sin(angle) * dist;
      const sz = pz + Math.cos(angle) * dist;
      const wantScreamer = !screamerSpawned && count >= 7 && i === count - 1;
      const kind: ZombieKind = wantScreamer ? 'screamer' : Math.random() < 0.55 + nightFactor * 0.25 ? 'runner' : 'walker';
      if (this.trySpawnAt(sx, sz, kind, { x: px, z: pz }, 28)) {
        if (wantScreamer) screamerSpawned = true;
        for (const zmb of this.pool) {
          if (zmb.active && !zmb.ragdoll && zmb.x === sx && zmb.z === sz) {
            zmb.alertX = px;
            zmb.alertZ = pz;
            zmb.alertTimer = 18.0;
            zmb.role = i % 2 === 0 ? 'flanker' : 'frontal';
            zmb.flankSide = side as -1 | 1;
            break;
          }
        }
        spawned++;
      }
    }
    return spawned;
  }

  public emitNoise(x: number, z: number, radius: number): void {
    const rSq = radius * radius;
    for (const zmb of this.pool) {
      if (!zmb.active || zmb.ragdoll) continue;
      const dx = zmb.x - x;
      const dz = zmb.z - z;
      if (dx * dx + dz * dz <= rSq) {
        zmb.alertX = x;
        zmb.alertZ = z;
        zmb.alertTimer = 9.0;
      }
    }
  }

  public spawnSurge(px: number, pz: number, count: number, kind: ZombieKind = 'runner'): number {
    this.emitNoise(px, pz, 65);
    let spawned = 0;
    for (let attempt = 0; attempt < count * 4 && spawned < count; attempt++) {
      const a = Math.random() * Math.PI * 2;
      const d = 28 + Math.random() * 18;
      const sx = px + Math.cos(a) * d;
      const sz = pz + Math.sin(a) * d;
      if (this.trySpawnAt(sx, sz, kind, { x: px, z: pz }, 26)) {
        // Alert the freshly spawned surge zombie immediately
        for (const zmb of this.pool) {
          if (zmb.active && !zmb.ragdoll && zmb.x === sx && zmb.z === sz) {
            zmb.alertX = px;
            zmb.alertZ = pz;
            zmb.alertTimer = 15.0;
            break;
          }
        }
        spawned++;
      }
    }
    return spawned;
  }

  public raycastZombie(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): ZombieRayHit | null {
    let best: ZombieRayHit | null = null;
    let bestDist = maxDist;

    for (let i = 0; i < this.pool.length; i++) {
      const z = this.pool[i];
      if (!z.active || z.ragdoll) continue;
      const s = z.scale;

      // Head sphere check (crisp headshot hitbox, accounts for z.y for hood-latched zombies!)
      const headCx = z.x;
      const headCy = z.y + 1.56 * s;
      const headCz = z.z;
      const headR = 0.29 * s;
      const ocx = origin.x - headCx;
      const ocy = origin.y - headCy;
      const ocz = origin.z - headCz;
      const hb = ocx * dir.x + ocy * dir.y + ocz * dir.z;
      const hc = ocx * ocx + ocy * ocy + ocz * ocz - headR * headR;
      const hDisc = hb * hb - hc;
      if (hDisc >= 0) {
        const t = -hb - Math.sqrt(hDisc);
        if (t > 0.2 && t < bestDist) {
          bestDist = t;
          best = {
            index: i,
            dist: t,
            hitPoint: origin.clone().addScaledVector(dir, t),
            isHeadshot: true,
          };
          continue;
        }
      }

      // Torso/body cylinder-sphere proxy
      const bodyCx = z.x;
      const bodyCy = z.y + 0.9 * s;
      const bodyCz = z.z;
      const bodyR = 0.45 * s;
      const bcx = origin.x - bodyCx;
      const bcy = origin.y - bodyCy;
      const bcz = origin.z - bodyCz;
      const bb = bcx * dir.x + bcy * dir.y + bcz * dir.z;
      const bc = bcx * bcx + bcy * bcy + bcz * bcz - bodyR * bodyR;
      const bDisc = bb * bb - bc;
      if (bDisc >= 0) {
        const t = -bb - Math.sqrt(bDisc);
        if (t > 0.2 && t < bestDist) {
          bestDist = t;
          best = {
            index: i,
            dist: t,
            hitPoint: origin.clone().addScaledVector(dir, t),
            isHeadshot: false,
          };
        }
      }
    }
    return best;
  }

  public damageZombie(
    index: number,
    amount: number,
    knockDir: THREE.Vector3,
    knockSpeed = 3.2,
  ): { killed: boolean; kind: ZombieKind } {
    const z = this.pool[index];
    if (!z || !z.active || z.ragdoll) return { killed: false, kind: 'walker' };

    z.hp -= amount;
    z.flashTimer = 0.14;
    z.hitAnimTimer = 0.28;
    z.alertX = z.x - knockDir.x * 8;
    z.alertZ = z.z - knockDir.z * 8;
    z.alertTimer = 10.0;

    if (z.latched) {
      z.latched = false;
      z.latchSlot = -1;
      z.attackCooldown = 2.0;
    }

    if (z.hp <= 0) {
      z.ragdoll = true;
      z.ragdollTimer = 3.2;
      z.vx = knockDir.x * (knockSpeed * 1.15);
      z.vz = knockDir.z * (knockSpeed * 1.15);
      z.vy = Math.min(6.0, 1.4 + knockSpeed * 0.28);
      return { killed: true, kind: z.kind };
    }

    z.x += knockDir.x * 0.22;
    z.z += knockDir.z * 0.22;
    return { killed: false, kind: z.kind };
  }

  private readonly staticSampler = {
    isBlocked: (wx: number, wz: number): boolean => {
      const key = `${Math.round(wx / 5)}_${Math.round(wz / 5)}`;
      const cached = this.staticBlockCache.get(key);
      if (cached !== undefined) return cached;
      // Overhead roof probe catches buildings cleanly; keep cache bounded
      const blocked = this.physics.castRay(wx, 45, wz, 0, -1, 0, 44.2, GROUP_WORLD).hit;
      if (this.staticBlockCache.size > 6000) this.staticBlockCache.clear();
      this.staticBlockCache.set(key, blocked);
      return blocked;
    },
  };

  public update(params: {
    dt: number;
    playerPos: THREE.Vector3;
    carPos: THREE.Vector3;
    carVel: THREE.Vector3;
    carQuat?: THREE.Quaternion;
    lateralSlip?: number;
    inCar: boolean;
    nightFactor: number;
    ramDamageMult: number;
    impactDamageReduction: number;
    onPlayerAttack: (damage: number) => void;
    onRamEvent: (ev: RamEvent) => void;
    onScreamerShriek?: (x: number, z: number) => void;
    onZombieLatched?: (count: number) => void;
    onLatchShakeOff?: (count: number) => void;
    onLatchedDamage?: (dmg: number) => void;
  }): ZombieUpdateResult {
    const {
      dt,
      playerPos,
      carPos,
      carVel,
      carQuat,
      lateralSlip = 0,
      inCar,
      nightFactor,
      ramDamageMult,
      impactDamageReduction,
      onPlayerAttack,
      onRamEvent,
      onScreamerShriek,
      onZombieLatched,
      onLatchShakeOff,
      onLatchedDamage,
    } = params;

    if (carQuat) this.carQuatTmp.copy(carQuat);
    const dPlayerSafe = Math.hypot(playerPos.x - this.safePos.x, playerPos.z - this.safePos.z);

    // Update FlowField every 0.5s or when player moves > 7.5m (skip when safe inside garage)
    this.flowRebuildTimer -= dt;
    if (
      dPlayerSafe > SAFE_RADIUS &&
      (this.flowRebuildTimer <= 0 || Math.hypot(playerPos.x - this.lastFlowX, playerPos.z - this.lastFlowZ) > 7.5)
    ) {
      this.flowRebuildTimer = 0.5;
      this.lastFlowX = playerPos.x;
      this.lastFlowZ = playerPos.z;
      this.flowField.rebuild(playerPos.x, playerPos.z, this.staticSampler);
    }

    // Animate Screamer shock-ring
    if (this.shockAge < 0.85) {
      this.shockAge += dt;
      const t = Math.min(1, this.shockAge / 0.85);
      this.shockMesh.scale.setScalar(0.8 + t * 18);
      this.shockMat.opacity = (1 - t) * 0.65;
      if (t >= 1) this.shockMesh.visible = false;
    }

    // Periodic ring spawning around player (scales smoothly with AIDirector dynamicPopRatio)
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = nightFactor > 0.45 ? 0.24 : 0.34;
      const alive = this.getActiveCount();
      const targetPop = Math.round(this.maxActive * this.dynamicPopRatio);
      const batch = Math.min(3, targetPop - alive);
      for (let b = 0; b < batch; b++) {
        const a = Math.random() * Math.PI * 2;
        const d = 38 + Math.random() * 88;
        this.trySpawnAt(playerPos.x + Math.cos(a) * d, playerPos.z + Math.sin(a) * d, this.pickKind(nightFactor), playerPos, 32);
      }
    }

    const carSpeed = Math.hypot(carVel.x, carVel.z);
    const carSpeedKmh = carSpeed * 3.6;

    // Count occupied latch slots & handle shake-off / Safe Garage detachment
    const slotTaken = [false, false, false];
    let latchedCount = 0;
    if (dPlayerSafe < SAFE_RADIUS) {
      this.clearLatched(true);
    } else {
      for (const z of this.pool) {
        if (z.active && !z.ragdoll && z.latched) {
          if (!inCar || z.latchSlot < 0 || z.latchSlot >= MAX_LATCHED) {
            z.latched = false;
            z.latchSlot = -1;
            z.y = 0;
          } else {
            slotTaken[z.latchSlot] = true;
            latchedCount++;
          }
        }
      }
    }
    if (latchedCount > 0 && inCar && (lateralSlip > 0.48 || carSpeedKmh > 52)) {
      const shaken = this.shakeOffLatched(carPos, carVel);
      if (shaken > 0) {
        latchedCount = 0;
        onLatchShakeOff?.(shaken);
      }
    }

    // Rebuild lightweight spatial hash grid (cellSize = 3.0m) for O(N) Boids flocking
    this.spatialGrid.clear();
    for (let i = 0; i < this.pool.length; i++) {
      const z = this.pool[i];
      if (!z.active || z.ragdoll || z.latched) continue;
      const gx = Math.floor(z.x / HASH_CELL);
      const gz = Math.floor(z.z / HASH_CELL);
      const key = ((gx + 2048) << 12) | ((gz + 2048) & 0xfff);
      let bucket = this.spatialGrid.get(key);
      if (!bucket) {
        bucket = [];
        this.spatialGrid.set(key, bucket);
      }
      bucket.push(i);
    }

    let nearbyCount = 0;
    let rammedCount = 0;
    const pVelLen = carSpeed;
    const fwdVelX = pVelLen > 1.5 ? carVel.x / pVelLen : 0;
    const fwdVelZ = pVelLen > 1.5 ? carVel.z / pVelLen : 1;

    for (let i = 0; i < this.pool.length; i++) {
      const z = this.pool[i];
      if (!z.active) continue;

      z.flashTimer = Math.max(0, z.flashTimer - dt);
      z.attackAnimTimer = Math.max(0, z.attackAnimTimer - dt);
      z.hitAnimTimer = Math.max(0, z.hitAnimTimer - dt);
      z.screamCooldown = Math.max(0, z.screamCooldown - dt);
      z.screamAnimTimer = Math.max(0, z.screamAnimTimer - dt);

      if (z.ragdoll) {
        z.ragdollTimer -= dt;
        const usingRig = this.riggedReady && z.riggedSlot >= 0;
        if (usingRig) {
          z.x += z.vx * dt;
          z.z += z.vz * dt;
          z.vx *= Math.pow(0.08, dt);
          z.vz *= Math.pow(0.08, dt);
          z.y = 0;
          z.pitch = 0;
          z.roll = 0;
        } else {
          z.vy -= 19.6 * dt;
          z.x += z.vx * dt;
          z.y += z.vy * dt;
          z.z += z.vz * dt;
          if (z.y <= 0.16) {
            z.y = 0.16;
            z.vy *= -0.25;
            z.vx *= 0.72;
            z.vz *= 0.72;
          }
          z.pitch = THREE.MathUtils.lerp(z.pitch, Math.PI * 0.48, dt * 6);
          z.roll += (z.vx + z.vz) * dt * 0.25;
        }
        if (z.ragdollTimer <= 0) z.active = false;
        continue;
      }

      // Update hood-latched zombie directly on car transform
      if (z.latched && inCar) {
        const off = LATCH_OFFSETS[z.latchSlot] ?? LATCH_OFFSETS[0];
        this.latchLocalTmp.set(off[0], off[1], off[2]).applyQuaternion(this.carQuatTmp);
        z.x = carPos.x + this.latchLocalTmp.x;
        z.y = Math.max(0.15, carPos.y + this.latchLocalTmp.y - 0.55);
        z.z = carPos.z + this.latchLocalTmp.z;
        const carYaw = Math.atan2(
          2 * (this.carQuatTmp.w * this.carQuatTmp.y + this.carQuatTmp.x * this.carQuatTmp.z),
          1 - 2 * (this.carQuatTmp.y * this.carQuatTmp.y + this.carQuatTmp.x * this.carQuatTmp.x),
        );
        z.yaw = carYaw + off[3];
        z.attackAnimTimer = 0.4;
        z.movedThisStep = false;
        nearbyCount++;
        onLatchedDamage?.(3.5 * dt * (1 - impactDamageReduction * 0.5));
        continue;
      }

      // Despawn far zombies
      const dToPlayer = Math.hypot(playerPos.x - z.x, playerPos.z - z.z);
      if (dToPlayer > 175) {
        z.active = false;
        continue;
      }
      if (dToPlayer < 26) nearbyCount++;

      // Vehicle ramming collision OR hood-latch OR push-out from parked/slow car
      const dToCar = Math.hypot(carPos.x - z.x, carPos.z - z.z);
      const dToSafe = Math.hypot(z.x - this.safePos.x, z.z - this.safePos.z);
      if (dToCar < 1.9 + z.scale * 0.45 && carSpeedKmh >= 10) {
        const knockDir = new THREE.Vector3(carVel.x, 0, carVel.z);
        if (knockDir.lengthSq() > 0.01) knockDir.normalize();
        const ramDmg = Math.max(25, (carSpeedKmh * 2.4 + 28) * ramDamageMult);
        const res = this.damageZombie(i, ramDmg, knockDir, Math.min(18, carSpeed * 1.15));
        const baseHoodDmg = z.kind === 'brute' ? 14 : 3.5;
        const hoodDamage = baseHoodDmg * (1 - impactDamageReduction);
        rammedCount++;
        onRamEvent({
          killed: res.killed,
          bruteHit: z.kind === 'brute',
          hoodDamage,
          hitPoint: new THREE.Vector3(z.x, 1.0, z.z),
          kind: z.kind,
        });
        continue;
      } else if (
        inCar &&
        carSpeedKmh < 24 &&
        dToCar < 2.5 &&
        dToSafe > SAFE_RADIUS + 4 &&
        latchedCount < MAX_LATCHED &&
        z.attackCooldown <= 0 &&
        z.kind !== 'brute' &&
        z.kind !== 'screamer'
      ) {
        const freeSlot = slotTaken.findIndex((t) => !t);
        if (freeSlot !== -1) {
          slotTaken[freeSlot] = true;
          z.latched = true;
          z.latchSlot = freeSlot;
          z.latchTimer = 0;
          latchedCount++;
          onZombieLatched?.(latchedCount);
          continue;
        }
      } else if (dToCar < 2.35 && dToCar > 0.001) {
        const pushX = (z.x - carPos.x) / dToCar;
        const pushZ = (z.z - carPos.z) / dToCar;
        z.x = carPos.x + pushX * 2.35;
        z.z = carPos.z + pushZ * 2.35;
        if (inCar && z.attackCooldown <= 0 && dToSafe > SAFE_RADIUS) {
          z.attackCooldown = 1.6;
          z.attackAnimTimer = 0.65;
        }
      }

      // Perception & Safe Garage repulsion
      z.alertTimer = Math.max(0, z.alertTimer - dt);
      z.attackCooldown = Math.max(0, z.attackCooldown - dt);

      let targetX = z.x;
      let targetZ = z.z;
      let moveSpeed = z.speed * 0.44;
      let useFlow = false;

      const sightRange = z.kind === 'runner' || z.kind === 'screamer' ? 42 : 28;
      const canSeePlayer = dToPlayer < sightRange && dPlayerSafe > SAFE_RADIUS;

      // Screamer shriek rallies every zombie within 95m
      if (z.kind === 'screamer' && canSeePlayer && z.screamCooldown <= 0 && dToSafe > SAFE_RADIUS + 2) {
        z.screamCooldown = 14.0;
        z.screamAnimTimer = 1.2;
        this.emitNoise(z.x, z.z, 95);
        this.shockMesh.position.set(z.x, 0.28, z.z);
        this.shockMesh.scale.setScalar(0.8);
        this.shockMesh.visible = true;
        this.shockAge = 0;
        onScreamerShriek?.(z.x, z.z);
      }

      if (z.screamAnimTimer > 0) {
        z.movedThisStep = false;
        z.yaw = Math.atan2(playerPos.x - z.x, playerPos.z - z.z);
        continue;
      }

      if (dToSafe < SAFE_RADIUS) {
        const outAngle = Math.atan2(z.x - this.safePos.x, z.z - this.safePos.z);
        targetX = z.x + Math.sin(outAngle) * 18;
        targetZ = z.z + Math.cos(outAngle) * 18;
        moveSpeed = z.speed;
      } else if (canSeePlayer) {
        useFlow = dToPlayer > 7;
        // Tactical Flankers loop wide perpendicular + ahead of player before collapsing inward
        if (z.role === 'flanker' && dToPlayer > 11 && dToPlayer < 48) {
          const perpX = -fwdVelZ * z.flankSide;
          const perpZ = fwdVelX * z.flankSide;
          targetX = playerPos.x + perpX * 16 + fwdVelX * 8;
          targetZ = playerPos.z + perpZ * 16 + fwdVelZ * 8;
        } else {
          targetX = playerPos.x;
          targetZ = playerPos.z;
        }
        moveSpeed = z.speed;
      } else if (z.alertTimer > 0) {
        useFlow = dToPlayer > 8;
        targetX = z.alertX;
        targetZ = z.alertZ;
        moveSpeed = z.speed * 0.94;
      } else {
        z.wanderTimer -= dt;
        if (z.wanderTimer <= 0) {
          z.wanderTimer = 2.5 + Math.random() * 4.5;
          z.wanderAngle += (Math.random() - 0.5) * 2.2;
        }
        targetX = z.x + Math.sin(z.wanderAngle) * 12;
        targetZ = z.z + Math.cos(z.wanderAngle) * 12;
      }

      let dirX = targetX - z.x;
      let dirZ = targetZ - z.z;
      const dirLen = Math.hypot(dirX, dirZ) || 1;
      dirX /= dirLen;
      dirZ /= dirLen;

      // Blend local FlowField vector around city blocks & pileups (75% flow, 25% tactical target)
      if (useFlow && this.flowField.sample(z.x, z.z, this.flowOut)) {
        const bx = this.flowOut.x * 0.75 + dirX * 0.25;
        const bz = this.flowOut.z * 0.75 + dirZ * 0.25;
        const bLen = Math.hypot(bx, bz) || 1;
        dirX = bx / bLen;
        dirZ = bz / bLen;
      }

      // O(1) spatial-hash Boids flocking (Separation + Alignment + Cohesion)
      const cgx = Math.floor(z.x / HASH_CELL);
      const cgz = Math.floor(z.z / HASH_CELL);
      let sepX = 0;
      let sepZ = 0;
      let aliX = 0;
      let aliZ = 0;
      let cohX = 0;
      let cohZ = 0;
      let nCount = 0;
      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          const key = ((cgx + ox + 2048) << 12) | ((cgz + oz + 2048) & 0xfff);
          const bucket = this.spatialGrid.get(key);
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const j = bucket[b];
            if (j === i) continue;
            const nb = this.pool[j];
            const dx = z.x - nb.x;
            const dz = z.z - nb.z;
            const dSq = dx * dx + dz * dz;
            if (dSq > 9.0 || dSq < 0.0001) continue;
            const d = Math.sqrt(dSq);
            if (d < 1.05) {
              const push = (1.05 - d) * 1.4;
              sepX += (dx / d) * push;
              sepZ += (dz / d) * push;
            }
            aliX += Math.sin(nb.yaw);
            aliZ += Math.cos(nb.yaw);
            cohX += nb.x;
            cohZ += nb.z;
            nCount++;
          }
        }
      }
      if (nCount > 0) {
        const invN = 1 / nCount;
        const fx = dirX + sepX * 0.85 + aliX * invN * 0.22 + (cohX * invN - z.x) * 0.08;
        const fz = dirZ + sepZ * 0.85 + aliZ * invN * 0.22 + (cohZ * invN - z.z) * 0.08;
        const fLen = Math.hypot(fx, fz) || 1;
        dirX = fx / fLen;
        dirZ = fz / fLen;
      }

      // Reliable forward wall-collision check + perpendicular slide steering
      const stopDist = inCar ? 2.4 : 1.55;
      z.movedThisStep = false;
      if (dToPlayer > stopDist || !canSeePlayer) {
        let moveX = dirX;
        let moveZ = dirZ;
        if (z.avoidTimer > 0) z.avoidTimer -= dt;
        const fwdHit = this.physics.castRay(z.x, 0.9, z.z, moveX, 0, moveZ, 1.05, GROUP_WORLD);
        if (fwdHit.hit) {
          const sx1 = -moveZ * z.avoidDir;
          const sz1 = moveX * z.avoidDir;
          const sx2 = -sx1;
          const sz2 = -sz1;
          if (!this.physics.castRay(z.x, 0.9, z.z, sx1, 0, sz1, 1.1, GROUP_WORLD).hit) {
            moveX = sx1;
            moveZ = sz1;
          } else if (!this.physics.castRay(z.x, 0.9, z.z, sx2, 0, sz2, 1.1, GROUP_WORLD).hit) {
            z.avoidDir = -z.avoidDir;
            moveX = sx2;
            moveZ = sz2;
          } else {
            moveX = 0;
            moveZ = 0;
          }
          z.avoidTimer = 0.55;
        }

        if (moveX !== 0 || moveZ !== 0) {
          z.x += moveX * moveSpeed * dt;
          z.z += moveZ * moveSpeed * dt;
          z.phase += dt * (moveSpeed * 2.1);
          z.movedThisStep = true;
          dirX = moveX;
          dirZ = moveZ;
        }

        z.stuckTimer += dt;
        if (z.stuckTimer >= 2.5) {
          const movedNet = Math.hypot(z.x - z.lastCheckX, z.z - z.lastCheckZ);
          z.lastCheckX = z.x;
          z.lastCheckZ = z.z;
          z.stuckTimer = 0;
          if (movedNet < 0.35) {
            z.avoidDir = -z.avoidDir;
            z.wanderAngle += Math.PI * 0.75;
            if (dToPlayer > 48) z.active = false;
          }
        }
      }

      // Smooth yaw facing
      const desiredYaw = Math.atan2(dirX, dirZ);
      let diff = desiredYaw - z.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      z.yaw += diff * Math.min(dt * 8, 1);

      // Melee attack against on-foot player
      if (!inCar && dToPlayer < 1.9 * z.scale && z.attackCooldown <= 0 && dToSafe > SAFE_RADIUS) {
        z.attackCooldown = 1.1;
        z.attackAnimTimer = 0.65;
        onPlayerAttack(z.damage);
      }
    }

    // Hard Safe Garage perimeter enforcement so NO zombie can ever enter the green zombie-free ring
    for (let i = 0; i < this.pool.length; i++) {
      const z = this.pool[i];
      if (!z.active || z.ragdoll || z.latched) continue;
      const sx = z.x - this.safePos.x;
      const sz = z.z - this.safePos.z;
      const dSafe = Math.hypot(sx, sz);
      if (dSafe < SAFE_RADIUS + 0.5) {
        const inv = dSafe > 0.001 ? 1 / dSafe : 1;
        z.x = this.safePos.x + (dSafe > 0.001 ? sx * inv : 1) * (SAFE_RADIUS + 0.8);
        z.z = this.safePos.z + (dSafe > 0.001 ? sz * inv : 0) * (SAFE_RADIUS + 0.8);
      }
    }

    this.syncInstances(dt, playerPos.x, playerPos.z);
    return { nearbyCount, latchedCount, rammedCount };
  }

  public getRadarBlips(px: number, pz: number, maxRange: number): Array<{ x: number; z: number; kind: ZombieKind }> {
    const out: Array<{ x: number; z: number; kind: ZombieKind }> = [];
    const rSq = maxRange * maxRange;
    for (const z of this.pool) {
      if (!z.active || z.ragdoll) continue;
      if ((z.x - px) ** 2 + (z.z - pz) ** 2 <= rSq) {
        out.push({ x: z.x, z: z.z, kind: z.kind });
      }
    }
    return out;
  }

  private assignRiggedSlots(px: number, pz: number): void {
    if (!this.riggedReady) return;

    // Collect active zombies within RIGGED_RANGE sorted by distance
    const candidates: Array<{ idx: number; dSq: number }> = [];
    const maxDSq = RIGGED_RANGE * RIGGED_RANGE;
    for (let i = 0; i < this.pool.length; i++) {
      const z = this.pool[i];
      if (!z.active) {
        z.riggedSlot = -1;
        continue;
      }
      const dSq = (z.x - px) ** 2 + (z.z - pz) ** 2;
      if (dSq <= maxDSq) {
        candidates.push({ idx: i, dSq });
      } else {
        z.riggedSlot = -1;
      }
    }
    candidates.sort((a, b) => a.dSq - b.dSq);
    const chosen = new Set(candidates.slice(0, this.riggedBudget).map((c) => c.idx));

    // Release slots whose zombie is no longer chosen
    let activeAssigned = 0;
    for (let s = 0; s < this.riggedSlots.length; s++) {
      const slot = this.riggedSlots[s];
      if (slot.assignedIndex >= 0 && !chosen.has(slot.assignedIndex)) {
        const old = this.pool[slot.assignedIndex];
        if (old && old.riggedSlot === s) old.riggedSlot = -1;
        slot.assignedIndex = -1;
        slot.root.visible = false;
      } else if (slot.assignedIndex >= 0) {
        activeAssigned++;
      }
    }

    // Keep sticky assignments; assign remaining chosen zombies to matching archetype slot (or any free slot)
    for (const idx of chosen) {
      const z = this.pool[idx];
      if (z.riggedSlot >= 0 && this.riggedSlots[z.riggedSlot]?.assignedIndex === idx) {
        continue;
      }
      if (activeAssigned >= this.riggedBudget) break;
      // Match rigged slot assignment for screamer too (prefers runner slot)
      const isScreamFlash = z.screamAnimTimer > 0;
      let freeSlot = this.riggedSlots.findIndex(
        (sl) => sl.assignedIndex === -1 && (sl.kind === z.kind || (z.kind === 'screamer' && sl.kind === 'runner')),
      );
      if (freeSlot === -1) {
        freeSlot = this.riggedSlots.findIndex((sl) => sl.assignedIndex === -1);
      }
      void isScreamFlash;
      if (freeSlot === -1) break;
      const slot = this.riggedSlots[freeSlot];
      slot.assignedIndex = idx;
      slot.wasFlash = false;
      for (let m = 0; m < slot.materials.length; m++) {
        slot.materials[m].emissive.setHex(0x000000);
        slot.materials[m].emissiveIntensity = 0;
        slot.materials[m].color.copy(slot.baseColors[m]);
      }
      z.riggedSlot = freeSlot;
      slot.root.visible = true;
      activeAssigned++;
    }
  }

  private playRiggedClip(slot: RiggedZombieSlot, next: ZombieClip, timeScale = 1.0): void {
    const targetAct = slot.actions[next] ?? slot.actions.walk ?? slot.actions.idle;
    if (!targetAct) return;
    targetAct.timeScale = timeScale;
    if (next !== slot.currentClip) {
      const prevAct = slot.actions[slot.currentClip];
      targetAct.reset().fadeIn(next === 'dead' || next === 'hit' ? 0.08 : 0.16).play();
      prevAct?.fadeOut(next === 'dead' ? 0.08 : 0.16);
      slot.currentClip = next;
    }
  }

  private syncInstances(dt: number, px: number, pz: number): void {
    this.assignRiggedSlots(px, pz);

    const d = this.dummy;
    for (let i = 0; i < this.pool.length; i++) {
      const z = this.pool[i];
      const useRigged = this.riggedReady && z.active && z.riggedSlot >= 0;

      if (!z.active || useRigged) {
        d.position.set(0, -100, 0);
        d.scale.setScalar(0.001);
        d.updateMatrix();
        this.torsoMesh.setMatrixAt(i, d.matrix);
        this.headMesh.setMatrixAt(i, d.matrix);
        this.eyesMesh.setMatrixAt(i, d.matrix);
        this.leftArmMesh.setMatrixAt(i, d.matrix);
        this.rightArmMesh.setMatrixAt(i, d.matrix);
        this.legsMesh.setMatrixAt(i, d.matrix);

        if (useRigged) {
          const slot = this.riggedSlots[z.riggedSlot];
          slot.root.position.set(z.x, z.y, z.z);
          slot.root.rotation.set(0, z.yaw, 0);
          slot.root.scale.setScalar(z.scale * slot.baseScale);

          const isFlash = z.flashTimer > 0;
          const isScreamGlow = z.kind === 'screamer';
          if (slot.wasFlash !== isFlash || isScreamGlow) {
            slot.wasFlash = isFlash;
            for (let m = 0; m < slot.materials.length; m++) {
              const mat = slot.materials[m];
              if (isFlash) {
                mat.emissive.setHex(0xff3b30);
                mat.emissiveIntensity = 0.65;
              } else if (isScreamGlow) {
                mat.emissive.setHex(0xc0265d);
                mat.emissiveIntensity = z.screamAnimTimer > 0 ? 0.95 : 0.34;
              } else {
                mat.emissive.setHex(0x000000);
                mat.emissiveIntensity = 0;
                mat.color.copy(slot.baseColors[m]);
              }
            }
          }

          if (z.ragdoll) {
            this.playRiggedClip(slot, 'dead', 1.25);
          } else if (z.latched) {
            this.playRiggedClip(slot, 'atk', 1.35);
            const atkAct = slot.actions.atk;
            if (atkAct && (!atkAct.isRunning() || atkAct.time >= atkAct.getClip().duration - 0.06)) {
              atkAct.reset().play();
            }
          } else if (z.attackAnimTimer > 0) {
            this.playRiggedClip(slot, 'atk', 1.25);
          } else if (z.hitAnimTimer > 0) {
            this.playRiggedClip(slot, 'hit', 1.3);
          } else if (!z.movedThisStep) {
            this.playRiggedClip(slot, 'idle', 1.0);
          } else if (z.kind === 'runner' || z.alertTimer > 0) {
            this.playRiggedClip(slot, 'run', z.kind === 'runner' ? 1.2 : 0.95);
          } else {
            this.playRiggedClip(slot, 'walk', z.kind === 'brute' ? 0.85 : 1.0);
          }
          if (dt > 0) slot.mixer.update(dt);
        }
        continue;
      }

      const s = z.scale;
      const bob = z.ragdoll ? 0 : Math.abs(Math.sin(z.phase)) * 0.06 * s;

      // Muted urban color coding per archetype + hit flash for distant fallback boxes
      if (z.flashTimer > 0) {
        this.tmpColor.setHex(0xffffff);
      } else if (z.kind === 'screamer') {
        this.tmpColor.setHex(0x8e2444);
      } else if (z.kind === 'runner') {
        this.tmpColor.setHex(0x5b423f);
      } else if (z.kind === 'brute') {
        this.tmpColor.setHex(0x3f433d);
      } else {
        this.tmpColor.setHex(0x4c524a);
      }
      this.torsoMesh.setColorAt(i, this.tmpColor);
      this.legsMesh.setColorAt(i, this.tmpColor);
      this.leftArmMesh.setColorAt(i, this.tmpColor);
      this.rightArmMesh.setColorAt(i, this.tmpColor);
      this.headMesh.setColorAt(
        i,
        this.tmpColor.setHex(
          z.flashTimer > 0 ? 0xffffff : z.kind === 'screamer' ? 0xe4b5c2 : z.kind === 'runner' ? 0x9b7070 : 0x7a9470,
        ),
      );

      // Torso
      d.position.set(z.x, z.y + 1.06 * s + bob, z.z);
      d.rotation.set(z.pitch, z.yaw, z.roll);
      d.scale.setScalar(s);
      d.updateMatrix();
      this.torsoMesh.setMatrixAt(i, d.matrix);

      // Head
      const headOffset = new THREE.Vector3(0, 0.52 * s, 0).applyEuler(d.rotation);
      d.position.set(z.x + headOffset.x, z.y + 1.06 * s + bob + headOffset.y, z.z + headOffset.z);
      d.updateMatrix();
      this.headMesh.setMatrixAt(i, d.matrix);

      // Eyes (visible forward on head)
      const eyeOffset = new THREE.Vector3(0, 0.54 * s, 0.17 * s).applyEuler(d.rotation);
      d.position.set(z.x + eyeOffset.x, z.y + 1.06 * s + bob + eyeOffset.y, z.z + eyeOffset.z);
      d.scale.setScalar(z.kind === 'runner' || z.kind === 'brute' ? s * 1.15 : s * 0.7);
      d.updateMatrix();
      this.eyesMesh.setMatrixAt(i, d.matrix);

      // Arms outstretched forward (classic zombie shamble)
      const armSwing = z.ragdoll ? 0 : Math.sin(z.phase) * 0.18;
      const laOff = new THREE.Vector3(-0.32 * s, 0.28 * s, 0.08 * s).applyEuler(d.rotation);
      d.position.set(z.x + laOff.x, z.y + 1.06 * s + bob + laOff.y, z.z + laOff.z);
      d.rotation.set(z.pitch - 0.12 + armSwing, z.yaw, z.roll);
      d.scale.setScalar(s);
      d.updateMatrix();
      this.leftArmMesh.setMatrixAt(i, d.matrix);

      const raOff = new THREE.Vector3(0.32 * s, 0.28 * s, 0.08 * s).applyEuler(d.rotation);
      d.position.set(z.x + raOff.x, z.y + 1.06 * s + bob + raOff.y, z.z + raOff.z);
      d.rotation.set(z.pitch - 0.12 - armSwing, z.yaw, z.roll);
      d.scale.setScalar(s);
      d.updateMatrix();
      this.rightArmMesh.setMatrixAt(i, d.matrix);

      // Legs
      d.position.set(z.x, z.y + 0.36 * s, z.z);
      d.rotation.set(z.pitch, z.yaw, z.roll);
      d.scale.setScalar(s);
      d.updateMatrix();
      this.legsMesh.setMatrixAt(i, d.matrix);
    }

    for (const m of [
      this.torsoMesh,
      this.headMesh,
      this.eyesMesh,
      this.leftArmMesh,
      this.rightArmMesh,
      this.legsMesh,
    ]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }
}
