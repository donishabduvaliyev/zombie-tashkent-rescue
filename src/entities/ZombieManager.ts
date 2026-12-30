import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadGltf, type CharacterAssetConfig } from '../core/AssetLoader';
import type { PoiConfig, Vec2 } from '../shared/chunkFormat';
import { GROUP_WORLD, type PhysicsWorld } from '../physics/PhysicsWorld';

export type ZombieKind = 'walker' | 'runner' | 'brute';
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
  riggedSlot: number;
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

const POOL_SIZE = 72;
const MAX_RIGGED_POOL = 24;
const RIGGED_RANGE = 48;
const SAFE_RADIUS = 25;

export class ZombieManager {
  private readonly pool: ZombieEntity[] = [];
  private maxActive = 64;
  private riggedBudget = 16;
  private spawnTimer = 0;
  private readonly riggedSlots: RiggedZombieSlot[] = [];
  private readonly riggedGroup = new THREE.Group();
  private riggedReady = false;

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

    this.torsoMesh.castShadow = true;
    this.headMesh.castShadow = true;
    this.legsMesh.castShadow = true;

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

    for (let i = 0; i < POOL_SIZE; i++) {
      this.pool.push({
        active: false,
        ragdoll: false,
        kind: 'walker',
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
        riggedSlot: -1,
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
          clone.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              obj.castShadow = true;
              obj.receiveShadow = false;
              obj.frustumCulled = false;
              const srcMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
              if (srcMat instanceof THREE.MeshStandardMaterial) {
                const mat = srcMat.clone();
                // Keep authentic Mixamo PBR textures bright & crisp (avoid overly plastic shine)
                if (mat.roughness < 0.45) mat.roughness = 0.65;
                if (mat.metalness > 0.35) mat.metalness = 0.15;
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
    this.maxActive = Math.max(8, Math.min(POOL_SIZE, n));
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
      z.riggedSlot = -1;
    }
    for (const s of this.riggedSlots) {
      s.assignedIndex = -1;
      s.root.visible = false;
    }
    this.spawnTimer = 0;
    this.syncInstances(0, 0, 0);
  }

  public seedAround(px: number, pz: number, nightFactor: number): void {
    for (let i = 0; i < Math.min(18, this.maxActive); i++) {
      const a = (i / 18) * Math.PI * 2 + Math.random() * 0.3;
      const dist = 36 + Math.random() * 58;
      this.trySpawnAt(px + Math.cos(a) * dist, pz + Math.sin(a) * dist, this.pickKind(nightFactor, false));
    }
    // Place brute guards near high-tier loot zones
    for (const lz of this.lootGuards) {
      if (Math.hypot(lz.x - px, lz.z - pz) < 220) {
        this.trySpawnAt(lz.x + (Math.random() - 0.5) * 14, lz.z + (Math.random() - 0.5) * 14, 'brute');
      }
    }
  }

  private pickKind(nightFactor: number, allowBrute = true): ZombieKind {
    const r = Math.random();
    if (allowBrute && r < 0.08 + nightFactor * 0.08) return 'brute';
    if (r < 0.22 + nightFactor * 0.48) return 'runner';
    return 'walker';
  }

  private trySpawnAt(x: number, z: number, kind: ZombieKind): boolean {
    if (Math.hypot(x - this.safePos.x, z - this.safePos.z) < SAFE_RADIUS + 8) return false;
    // Check point isn't inside a building collider via short vertical raycast
    const roofHit = this.physics.castRay(x, 45, z, 0, -1, 0, 44.5, GROUP_WORLD);
    if (roofHit.hit) return false;

    const slot = this.pool.find((e) => !e.active);
    if (!slot) return false;

    slot.active = true;
    slot.ragdoll = false;
    slot.kind = kind;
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
    slot.riggedSlot = -1;

    if (kind === 'walker') {
      slot.maxHp = 70;
      slot.speed = 2.6 + Math.random() * 0.6;
      slot.damage = 12;
      slot.scale = 0.96 + Math.random() * 0.1;
    } else if (kind === 'runner') {
      slot.maxHp = 55;
      slot.speed = 6.2 + Math.random() * 1.1;
      slot.damage = 16;
      slot.scale = 0.94 + Math.random() * 0.08;
    } else {
      slot.maxHp = 230;
      slot.speed = 3.3 + Math.random() * 0.5;
      slot.damage = 25;
      slot.scale = 1.38;
    }
    slot.hp = slot.maxHp;
    return true;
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
      if (this.trySpawnAt(sx, sz, kind)) {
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

      // Head sphere check (crisp headshot hitbox)
      const headCx = z.x;
      const headCy = 1.56 * s;
      const headCz = z.z;
      const headR = 0.28 * s;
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
      const bodyCy = 0.9 * s;
      const bodyCz = z.z;
      const bodyR = 0.44 * s;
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

  public update(params: {
    dt: number;
    playerPos: THREE.Vector3;
    carPos: THREE.Vector3;
    carVel: THREE.Vector3;
    inCar: boolean;
    nightFactor: number;
    ramDamageMult: number;
    impactDamageReduction: number;
    onPlayerAttack: (damage: number) => void;
    onRamEvent: (ev: RamEvent) => void;
  }): void {
    const {
      dt,
      playerPos,
      carPos,
      carVel,
      inCar,
      nightFactor,
      ramDamageMult,
      impactDamageReduction,
      onPlayerAttack,
      onRamEvent,
    } = params;

    // Periodic ring spawning around player
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = nightFactor > 0.45 ? 0.55 : 0.95;
      const alive = this.getActiveCount();
      const targetPop = Math.round(this.maxActive * (0.48 + nightFactor * 0.52));
      if (alive < targetPop) {
        const a = Math.random() * Math.PI * 2;
        const d = 38 + Math.random() * 78;
        this.trySpawnAt(playerPos.x + Math.cos(a) * d, playerPos.z + Math.sin(a) * d, this.pickKind(nightFactor));
      }
    }

    const carSpeed = Math.hypot(carVel.x, carVel.z);
    const carSpeedKmh = carSpeed * 3.6;

    for (let i = 0; i < this.pool.length; i++) {
      const z = this.pool[i];
      if (!z.active) continue;

      z.flashTimer = Math.max(0, z.flashTimer - dt);
      z.attackAnimTimer = Math.max(0, z.attackAnimTimer - dt);
      z.hitAnimTimer = Math.max(0, z.hitAnimTimer - dt);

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
        if (z.ragdollTimer <= 0) {
          z.active = false;
        }
        continue;
      }

      // Despawn far zombies
      const dToPlayer = Math.hypot(playerPos.x - z.x, playerPos.z - z.z);
      if (dToPlayer > 175) {
        z.active = false;
        continue;
      }

      // Vehicle ramming collision check
      const dToCar = Math.hypot(carPos.x - z.x, carPos.z - z.z);
      if (dToCar < 1.9 + z.scale * 0.45 && carSpeedKmh >= 10) {
        const knockDir = new THREE.Vector3(carVel.x, 0, carVel.z);
        if (knockDir.lengthSq() > 0.01) knockDir.normalize();
        const ramDmg = Math.max(25, (carSpeedKmh * 2.4 + 28) * ramDamageMult);
        const res = this.damageZombie(i, ramDmg, knockDir, Math.min(18, carSpeed * 1.15));
        const baseHoodDmg = z.kind === 'brute' ? 14 : 3.5;
        const hoodDamage = baseHoodDmg * (1 - impactDamageReduction);
        onRamEvent({
          killed: res.killed,
          bruteHit: z.kind === 'brute',
          hoodDamage,
          hitPoint: new THREE.Vector3(z.x, 1.0, z.z),
          kind: z.kind,
        });
        continue;
      }

      // Perception & Safe Garage repulsion
      const dToSafe = Math.hypot(z.x - this.safePos.x, z.z - this.safePos.z);
      z.alertTimer = Math.max(0, z.alertTimer - dt);
      z.attackCooldown = Math.max(0, z.attackCooldown - dt);

      let targetX = z.x;
      let targetZ = z.z;
      let moveSpeed = z.speed * 0.42;

      const sightRange = z.kind === 'runner' ? 38 : 26;
      const canSeePlayer =
        dToPlayer < sightRange && Math.hypot(playerPos.x - this.safePos.x, playerPos.z - this.safePos.z) > SAFE_RADIUS;

      if (dToSafe < SAFE_RADIUS) {
        // Push back away from Safe Garage beacon
        const outAngle = Math.atan2(z.x - this.safePos.x, z.z - this.safePos.z);
        targetX = z.x + Math.sin(outAngle) * 18;
        targetZ = z.z + Math.cos(outAngle) * 18;
        moveSpeed = z.speed;
      } else if (canSeePlayer) {
        targetX = playerPos.x;
        targetZ = playerPos.z;
        moveSpeed = z.speed;
      } else if (z.alertTimer > 0) {
        targetX = z.alertX;
        targetZ = z.alertZ;
        moveSpeed = z.speed * 0.92;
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

      // Occasional short forward obstacle-avoidance raycast
      if (z.avoidTimer > 0) {
        z.avoidTimer -= dt;
        const rot = z.avoidDir * 1.1;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        const rx = dirX * cos - dirZ * sin;
        const rz = dirX * sin + dirZ * cos;
        dirX = rx;
        dirZ = rz;
      } else if ((i + Math.floor(z.phase * 10)) % 8 === 0) {
        const hit = this.physics.castRay(z.x, 0.9, z.z, dirX, 0, dirZ, 2.2, GROUP_WORLD);
        if (hit.hit) {
          z.avoidTimer = 0.65;
          z.avoidDir = -z.avoidDir;
        }
      }

      const stopDist = inCar ? 2.4 : 1.55;
      if (dToPlayer > stopDist || !canSeePlayer) {
        z.x += dirX * moveSpeed * dt;
        z.z += dirZ * moveSpeed * dt;
        z.phase += dt * (moveSpeed * 2.1);
      }

      // Smooth yaw facing
      const desiredYaw = Math.atan2(dirX, dirZ);
      let diff = desiredYaw - z.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      z.yaw += diff * Math.min(dt * 8, 1);

      // Melee attack against on-foot player or light scrape on parked car
      if (!inCar && dToPlayer < 1.9 * z.scale && z.attackCooldown <= 0 && dToSafe > SAFE_RADIUS) {
        z.attackCooldown = 1.1;
        z.attackAnimTimer = 0.65;
        onPlayerAttack(z.damage);
      }
    }

    this.syncInstances(dt, playerPos.x, playerPos.z);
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
      let freeSlot = this.riggedSlots.findIndex((sl) => sl.assignedIndex === -1 && sl.kind === z.kind);
      if (freeSlot === -1) {
        freeSlot = this.riggedSlots.findIndex((sl) => sl.assignedIndex === -1);
      }
      if (freeSlot === -1) break;
      const slot = this.riggedSlots[freeSlot];
      slot.assignedIndex = idx;
      slot.wasFlash = false;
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
          if (slot.wasFlash !== isFlash) {
            slot.wasFlash = isFlash;
            for (let m = 0; m < slot.materials.length; m++) {
              const mat = slot.materials[m];
              if (isFlash) {
                mat.emissive.setHex(0xff3b30);
                mat.emissiveIntensity = 0.65;
              } else {
                mat.emissive.setHex(0x000000);
                mat.emissiveIntensity = 0;
                mat.color.copy(slot.baseColors[m]);
              }
            }
          }

          if (z.ragdoll) {
            this.playRiggedClip(slot, 'dead', 1.25);
          } else if (z.attackAnimTimer > 0) {
            this.playRiggedClip(slot, 'atk', 1.25);
          } else if (z.hitAnimTimer > 0) {
            this.playRiggedClip(slot, 'hit', 1.3);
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

      // Color coding per archetype + hit flash
      if (z.flashTimer > 0) {
        this.tmpColor.setHex(0xffffff);
      } else if (z.kind === 'runner') {
        this.tmpColor.setHex(0x6e3535);
      } else if (z.kind === 'brute') {
        this.tmpColor.setHex(0x3a4236);
      } else {
        this.tmpColor.setHex(0x4b5c49);
      }
      this.torsoMesh.setColorAt(i, this.tmpColor);
      this.legsMesh.setColorAt(i, this.tmpColor);
      this.leftArmMesh.setColorAt(i, this.tmpColor);
      this.rightArmMesh.setColorAt(i, this.tmpColor);
      this.headMesh.setColorAt(
        i,
        this.tmpColor.setHex(z.flashTimer > 0 ? 0xffffff : z.kind === 'runner' ? 0x9b7070 : 0x7a9470),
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
