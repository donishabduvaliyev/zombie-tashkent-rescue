import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadGltf, type CharacterAssetConfig } from '../core/AssetLoader';
import type { PoiConfig, Vec2 } from '../shared/chunkFormat';
import { GROUP_WORLD, type PhysicsWorld } from '../physics/PhysicsWorld';
import type { ZombieManager } from './ZombieManager';

export type CivilianState = 'roam' | 'flee' | 'calling' | 'following' | 'in_car' | 'dead';
type CivilianClip = 'idle' | 'walk' | 'run' | 'wave' | 'death';

interface CivilianEntity {
  active: boolean;
  state: CivilianState;
  gender: 'male' | 'female';
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  hp: number;
  speed: number;
  wanderAngle: number;
  wanderTimer: number;
  avoidDir: number;
  avoidTimer: number;
  deathTimer: number;
  attackCooldown: number;
  underAttackToastCooldown: number;
  flashTimer: number;
  wavePhase: number;
  flareTimer: number;
  flareCooldown: number;
  flareGroup: THREE.Group;
  flareBeamMat: THREE.MeshBasicMaterial;
  flareOrb: THREE.Mesh;
  flareSmokeA: THREE.Mesh;
  flareSmokeB: THREE.Mesh;
  root: THREE.Group;
  modelRoot: THREE.Group;
  fallbackGroup: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  actions: Partial<Record<CivilianClip, THREE.AnimationAction>>;
  currentClip: CivilianClip;
  helpSprite: THREE.Sprite;
  materials: THREE.MeshStandardMaterial[];
  baseColors: THREE.Color[];
}

export interface CivilianRayHit {
  index: number;
  dist: number;
  hitPoint: THREE.Vector3;
  isHeadshot: boolean;
}

const POOL_SIZE = 10;
const SAFE_RADIUS = 28;

const SHIRT_TINTS = [0x3b82f6, 0x0ea5e9, 0x10b981, 0xeab308, 0xf97316, 0xec4899, 0x8b5cf6, 0xf1f5f9];

function createHelpSprite(): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 72;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);

  // Dark rounded pill badge with cyan border
  ctx.fillStyle = 'rgba(10, 18, 30, 0.88)';
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(12, 10, 232, 52, 24);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#e0f2fe';
  ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('HELP! [E]', 128, 37);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.75, 0.49, 1);
  sprite.position.set(0, 2.28, 0);
  sprite.visible = false;
  sprite.renderOrder = 20;
  return sprite;
}

function buildFallbackMesh(gender: 'male' | 'female', tintHex: number): THREE.Group {
  const g = new THREE.Group();
  const shirt = new THREE.MeshStandardMaterial({ color: tintHex, roughness: 0.78 });
  const pants = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.86 });
  const skin = new THREE.MeshStandardMaterial({ color: '#e0b896', roughness: 0.72 });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.58, 0.24), shirt);
  torso.position.y = 1.04;
  torso.castShadow = true;
  g.add(torso);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), skin);
  head.position.y = gender === 'male' ? 1.54 : 1.48;
  head.castShadow = true;
  g.add(head);

  const legs = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.72, 0.2), pants);
  legs.position.y = 0.36;
  legs.castShadow = true;
  g.add(legs);
  return g;
}

function createFlareRig(): {
  group: THREE.Group;
  beamMat: THREE.MeshBasicMaterial;
  orb: THREE.Mesh;
  smokeA: THREE.Mesh;
  smokeB: THREE.Mesh;
} {
  const group = new THREE.Group();
  const beamMat = new THREE.MeshBasicMaterial({
    color: '#ff2b2b',
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.16, 26, 8, 1, true), beamMat);
  beam.position.y = 13.5;
  group.add(beam);

  const orb = new THREE.Mesh(
    new THREE.SphereGeometry(0.38, 10, 8),
    new THREE.MeshBasicMaterial({ color: '#ff6b4a', transparent: true, opacity: 0.95, depthWrite: false }),
  );
  orb.position.y = 8;
  group.add(orb);

  const smokeMat = new THREE.MeshBasicMaterial({
    color: '#d93838',
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const smokeA = new THREE.Mesh(new THREE.SphereGeometry(0.85, 8, 6), smokeMat);
  const smokeB = new THREE.Mesh(new THREE.SphereGeometry(1.15, 8, 6), smokeMat);
  smokeA.position.y = 16;
  smokeB.position.y = 22;
  group.add(smokeA, smokeB);

  group.visible = false;
  return { group, beamMat, orb, smokeA, smokeB };
}

function compassBearing(dx: number, dz: number): string {
  // ENU convention: +X = East, -Z = North
  const angle = Math.atan2(dx, -dz); // 0 = North, +PI/2 = East
  const deg = ((angle * 180) / Math.PI + 360) % 360;
  const dirs = ['North', 'North-East', 'East', 'South-East', 'South', 'South-West', 'West', 'North-West'];
  return dirs[Math.round(deg / 45) % 8];
}

export class CivilianManager {
  private readonly root = new THREE.Group();
  private readonly pool: CivilianEntity[] = [];
  private readonly safePos: Vec2;
  private landmarks: Vec2[] = [];
  private spawnTimer = 0;
  private maxPassengers = 3;

  public setMaxPassengers(n: number): void {
    this.maxPassengers = Math.max(1, Math.min(6, n));
  }

  public getMaxPassengers(): number {
    return this.maxPassengers;
  }

  constructor(
    scene: THREE.Scene,
    private readonly physics: PhysicsWorld,
    safeGarage: PoiConfig,
  ) {
    this.root.name = 'civilian_npcs';
    this.safePos = { x: safeGarage.x, z: safeGarage.z };

    for (let i = 0; i < POOL_SIZE; i++) {
      const gender: 'male' | 'female' = i % 2 === 0 ? 'male' : 'female';
      const entRoot = new THREE.Group();
      entRoot.visible = false;

      const modelRoot = new THREE.Group();
      entRoot.add(modelRoot);

      const tint = SHIRT_TINTS[i % SHIRT_TINTS.length];
      const fallbackGroup = buildFallbackMesh(gender, tint);
      entRoot.add(fallbackGroup);

      const helpSprite = createHelpSprite();
      entRoot.add(helpSprite);

      const flare = createFlareRig();
      entRoot.add(flare.group);
      this.root.add(entRoot);

      this.pool.push({
        active: false,
        state: 'roam',
        gender,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vz: 0,
        yaw: 0,
        hp: 45,
        speed: 4.5 + Math.random() * 1.1,
        wanderAngle: Math.random() * Math.PI * 2,
        wanderTimer: 2 + Math.random() * 4,
        avoidDir: Math.random() > 0.5 ? 1 : -1,
        avoidTimer: 0,
        deathTimer: 0,
        attackCooldown: 0,
        underAttackToastCooldown: 0,
        flashTimer: 0,
        wavePhase: Math.random() * Math.PI * 2,
        flareTimer: 0,
        flareCooldown: 8 + Math.random() * 14,
        flareGroup: flare.group,
        flareBeamMat: flare.beamMat,
        flareOrb: flare.orb,
        flareSmokeA: flare.smokeA,
        flareSmokeB: flare.smokeB,
        root: entRoot,
        modelRoot,
        fallbackGroup,
        mixer: null,
        actions: {},
        currentClip: 'idle',
        helpSprite,
        materials: [],
        baseColors: [],
      });
    }

    scene.add(this.root);
  }

  public setLandmarks(pois: Array<{ x: number; z: number }>): void {
    this.landmarks = pois.map((p) => ({ x: p.x, z: p.z }));
  }

  public async loadModels(maleCfg?: CharacterAssetConfig, femaleCfg?: CharacterAssetConfig): Promise<void> {
    const loadOne = async (gender: 'male' | 'female', cfg?: CharacterAssetConfig) => {
      if (!cfg?.modelUrl) return;
      try {
        const gltf = await loadGltf(cfg.modelUrl);
        const template = gltf.scene;
        const scale = cfg.scale ?? 1.0;
        const flipZ = cfg.flipZ ?? false;
        const yOff = cfg.yOffset ?? 0;

        const clipMap: Partial<Record<CivilianClip, THREE.AnimationClip>> = {};
        for (const clip of gltf.animations) {
          const low = clip.name.toLowerCase();
          if (low.includes('idle')) clipMap.idle = clip;
          else if (low.includes('walk')) clipMap.walk = clip;
          else if (low.includes('run')) clipMap.run = clip;
          else if (low.includes('wave')) clipMap.wave = clip;
          else if (low.includes('death') || low.includes('dead')) clipMap.death = clip;
        }

        for (let i = 0; i < this.pool.length; i++) {
          const c = this.pool[i];
          if (c.gender !== gender) continue;

          const clone = SkeletonUtils.clone(template) as THREE.Group;
          clone.scale.setScalar(scale);
          if (flipZ) clone.rotation.y = Math.PI;
          clone.position.y = yOff;

          const materials: THREE.MeshStandardMaterial[] = [];
          const baseColors: THREE.Color[] = [];
          const tintColor = new THREE.Color(SHIRT_TINTS[i % SHIRT_TINTS.length]);

          clone.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              obj.castShadow = true;
              obj.receiveShadow = false;
              obj.frustumCulled = false;
              const srcMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
              if (srcMat instanceof THREE.MeshStandardMaterial) {
                const mat = srcMat.clone();
                // Slightly tint torso/clothing materials for visual diversity
                if (/shirt|top|body|cloth|jacket/i.test(mat.name)) {
                  mat.color.lerp(tintColor, 0.45);
                }
                materials.push(mat);
                baseColors.push(mat.color.clone());
                obj.material = mat;
              }
            }
          });

          const mixer = new THREE.AnimationMixer(clone);
          const actions: Partial<Record<CivilianClip, THREE.AnimationAction>> = {};
          (Object.keys(clipMap) as CivilianClip[]).forEach((k) => {
            const clip = clipMap[k];
            if (!clip) return;
            const act = mixer.clipAction(clip);
            if (k === 'death') {
              act.setLoop(THREE.LoopOnce, 1);
              act.clampWhenFinished = true;
            }
            actions[k] = act;
          });
          (actions.idle ?? actions.walk)?.play();

          c.modelRoot.clear();
          c.modelRoot.add(clone);
          c.fallbackGroup.visible = false;
          c.mixer = mixer;
          c.actions = actions;
          c.currentClip = actions.idle ? 'idle' : 'walk';
          c.materials = materials;
          c.baseColors = baseColors;
        }
        console.log(`[civilians] loaded ${gender}.glb (clips: ${Object.keys(clipMap).join(', ')})`);
      } catch (err) {
        console.warn(`Failed to load civilian_${gender}.glb, keeping fallback.`, err);
      }
    };

    await Promise.all([loadOne('male', maleCfg), loadOne('female', femaleCfg)]);
  }

  public seedAround(px: number, pz: number): void {
    let spawned = 0;
    // Prefer seeding near real Tashkent landmarks so radio callouts are exciting & readable
    const shuffled = [...this.landmarks].sort(() => Math.random() - 0.5);
    for (const lm of shuffled) {
      if (spawned >= 4) break;
      const d = Math.hypot(lm.x - this.safePos.x, lm.z - this.safePos.z);
      if (d < 45 || d > 360) continue;
      for (let t = 0; t < 4; t++) {
        const a = Math.random() * Math.PI * 2;
        const r = 12 + Math.random() * 28;
        if (this.trySpawnAt(lm.x + Math.cos(a) * r, lm.z + Math.sin(a) * r)) {
          spawned++;
          break;
        }
      }
    }
    for (let attempt = 0; attempt < 40 && spawned < 6; attempt++) {
      const a = (spawned / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.6;
      const dist = 48 + Math.random() * 88;
      if (this.trySpawnAt(px + Math.cos(a) * dist, pz + Math.sin(a) * dist)) spawned++;
    }
  }

  private trySpawnAt(x: number, z: number): boolean {
    if (Math.hypot(x - this.safePos.x, z - this.safePos.z) < SAFE_RADIUS) return false;
    const roofHit = this.physics.castRay(x, 45, z, 0, -1, 0, 44.5, GROUP_WORLD);
    if (roofHit.hit) return false;

    const slot = this.pool.find((c) => !c.active);
    if (!slot) return false;

    slot.active = true;
    slot.state = 'roam';
    slot.x = x;
    slot.y = 0;
    slot.z = z;
    slot.vx = 0;
    slot.vz = 0;
    slot.yaw = Math.random() * Math.PI * 2;
    slot.hp = 45;
    slot.wanderAngle = Math.random() * Math.PI * 2;
    slot.wanderTimer = 2 + Math.random() * 3.5;
    slot.avoidTimer = 0;
    slot.deathTimer = 0;
    slot.attackCooldown = 0.8;
    slot.underAttackToastCooldown = 0;
    slot.flashTimer = 0;
    slot.flareTimer = 0;
    slot.flareCooldown = 6 + Math.random() * 14;
    slot.flareGroup.visible = false;
    slot.root.visible = true;
    slot.helpSprite.visible = false;
    this.playClip(slot, 'walk', 1.0);
    return true;
  }

  public triggerFlare(index: number, duration = 11): void {
    const c = this.pool[index];
    if (!c || !c.active || c.state === 'dead' || c.state === 'in_car' || c.state === 'following') return;
    c.flareTimer = Math.max(c.flareTimer, duration);
    c.flareCooldown = 20 + Math.random() * 10;
    c.flareGroup.visible = true;
  }

  public getActiveDistressTarget(px: number, pz: number): { index: number; x: number; z: number; dist: number; bearing: string } | null {
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < this.pool.length; i++) {
      const c = this.pool[i];
      if (!c.active || c.state === 'dead' || c.state === 'in_car' || c.state === 'following') continue;
      const d = Math.hypot(c.x - px, c.z - pz);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) return null;
    const c = this.pool[bestIdx];
    return { index: bestIdx, x: c.x, z: c.z, dist: bestDist, bearing: compassBearing(c.x - px, c.z - pz) };
  }

  public triggerHornSonar(px: number, pz: number, radius = 115): Array<{ x: number; z: number; dist: number; bearing: string }> {
    const replies: Array<{ x: number; z: number; dist: number; bearing: string }> = [];
    for (let i = 0; i < this.pool.length; i++) {
      const c = this.pool[i];
      if (!c.active || c.state === 'dead' || c.state === 'in_car' || c.state === 'following') continue;
      const dx = c.x - px;
      const dz = c.z - pz;
      const dist = Math.hypot(dx, dz);
      if (dist <= radius) {
        this.triggerFlare(i, 12);
        c.state = 'calling';
        c.helpSprite.visible = true;
        replies.push({ x: c.x, z: c.z, dist, bearing: compassBearing(dx, dz) });
      }
    }
    replies.sort((a, b) => a.dist - b.dist);
    return replies;
  }

  public clearRescuedOnWreck(): number {
    let lost = 0;
    for (const c of this.pool) {
      if (!c.active || (c.state !== 'following' && c.state !== 'in_car')) continue;
      c.active = false;
      c.root.visible = false;
      c.helpSprite.visible = false;
      c.flareGroup.visible = false;
      lost++;
    }
    return lost;
  }

  private playClip(c: CivilianEntity, next: CivilianClip, timeScale = 1.0): void {
    const act = c.actions[next] ?? c.actions.idle ?? c.actions.walk;
    if (!act) return;
    act.timeScale = timeScale;
    if (next !== c.currentClip) {
      const prev = c.actions[c.currentClip];
      act.reset().fadeIn(next === 'death' ? 0.08 : 0.18).play();
      prev?.fadeOut(next === 'death' ? 0.08 : 0.18);
      c.currentClip = next;
    }
  }

  public getRescueCount(): number {
    let n = 0;
    for (const c of this.pool) {
      if (c.active && (c.state === 'following' || c.state === 'in_car')) n++;
    }
    return n;
  }

  public getNearestRescuable(x: number, z: number, maxRange: number): number | null {
    if (this.getRescueCount() >= this.maxPassengers) return null;
    let bestIdx: number | null = null;
    let bestDist = maxRange;
    for (let i = 0; i < this.pool.length; i++) {
      const c = this.pool[i];
      if (!c.active || (c.state !== 'calling' && c.state !== 'flee' && c.state !== 'roam')) continue;
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  public tryRescue(x: number, z: number, inCar: boolean): boolean {
    const maxRange = inCar ? 9.5 : 6.5;
    const idx = this.getNearestRescuable(x, z, maxRange);
    if (idx === null) return false;
    const c = this.pool[idx];
    if (inCar) {
      c.state = 'in_car';
      c.root.visible = false;
      c.helpSprite.visible = false;
    } else {
      c.state = 'following';
      c.helpSprite.visible = false;
    }
    return true;
  }

  public boardFollowersIntoCar(): number {
    let boarded = 0;
    let totalInCar = this.pool.filter((c) => c.active && c.state === 'in_car').length;
    for (const c of this.pool) {
      if (!c.active || c.state !== 'following') continue;
      if (totalInCar >= this.maxPassengers) break;
      c.state = 'in_car';
      c.root.visible = false;
      c.helpSprite.visible = false;
      totalInCar++;
      boarded++;
    }
    return boarded;
  }

  public deliverRescued(): number {
    let delivered = 0;
    for (const c of this.pool) {
      if (!c.active || (c.state !== 'following' && c.state !== 'in_car')) continue;
      c.active = false;
      c.root.visible = false;
      c.helpSprite.visible = false;
      delivered++;
    }
    return delivered;
  }

  public raycastCivilian(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): CivilianRayHit | null {
    let best: CivilianRayHit | null = null;
    let bestDist = maxDist;

    for (let i = 0; i < this.pool.length; i++) {
      const c = this.pool[i];
      if (!c.active || c.state === 'dead' || c.state === 'in_car') continue;

      // Head sphere
      const hCy = c.gender === 'male' ? 1.54 : 1.46;
      const ocx = origin.x - c.x;
      const ocy = origin.y - hCy;
      const ocz = origin.z - c.z;
      const hb = ocx * dir.x + ocy * dir.y + ocz * dir.z;
      const hc = ocx * ocx + ocy * ocy + ocz * ocz - 0.25 * 0.25;
      const hDisc = hb * hb - hc;
      if (hDisc >= 0) {
        const t = -hb - Math.sqrt(hDisc);
        if (t > 0.2 && t < bestDist) {
          bestDist = t;
          best = { index: i, dist: t, hitPoint: origin.clone().addScaledVector(dir, t), isHeadshot: true };
          continue;
        }
      }

      // Torso sphere
      const bcx = origin.x - c.x;
      const bcy = origin.y - 0.92;
      const bcz = origin.z - c.z;
      const bb = bcx * dir.x + bcy * dir.y + bcz * dir.z;
      const bc = bcx * bcx + bcy * bcy + bcz * bcz - 0.4 * 0.4;
      const bDisc = bb * bb - bc;
      if (bDisc >= 0) {
        const t = -bb - Math.sqrt(bDisc);
        if (t > 0.2 && t < bestDist) {
          bestDist = t;
          best = { index: i, dist: t, hitPoint: origin.clone().addScaledVector(dir, t), isHeadshot: false };
        }
      }
    }
    return best;
  }

  public damageCivilian(index: number, amount: number, knockDir: THREE.Vector3, _byPlayer: boolean): boolean {
    const c = this.pool[index];
    if (!c || !c.active || c.state === 'dead' || c.state === 'in_car') return false;

    c.hp -= amount;
    c.flashTimer = 0.16;
    if (c.hp <= 0) {
      c.state = 'dead';
      c.deathTimer = 3.6;
      c.helpSprite.visible = false;
      c.vx = knockDir.x * 4.5;
      c.vz = knockDir.z * 4.5;
      this.playClip(c, 'death', 1.15);
      return true;
    }

    // Injured civilian panics and sprints away
    c.state = 'flee';
    c.helpSprite.visible = false;
    c.wanderAngle = Math.atan2(knockDir.x, knockDir.z);
    return false;
  }

  public update(params: {
    dt: number;
    playerPos: THREE.Vector3;
    carPos: THREE.Vector3;
    carVel: THREE.Vector3;
    inCar: boolean;
    zombies: ZombieManager;
    onKilledByPlayer: (pos: THREE.Vector3) => void;
    onUnderAttack?: (pos: THREE.Vector3) => void;
    onOverrun?: (pos: THREE.Vector3) => void;
  }): void {
    const { dt, playerPos, carPos, carVel, zombies, onKilledByPlayer, onUnderAttack, onOverrun } = params;

    // Maintain healthy ambient population of survivors across Tashkent
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 1.8;
      const activeCount = this.pool.filter((c) => c.active).length;
      if (activeCount < 7) {
        const useLandmark = this.landmarks.length > 0 && Math.random() < 0.6;
        if (useLandmark) {
          const lm = this.landmarks[Math.floor(Math.random() * this.landmarks.length)];
          const a = Math.random() * Math.PI * 2;
          const d = 14 + Math.random() * 28;
          this.trySpawnAt(lm.x + Math.cos(a) * d, lm.z + Math.sin(a) * d);
        } else {
          const a = Math.random() * Math.PI * 2;
          const d = 52 + Math.random() * 98;
          this.trySpawnAt(playerPos.x + Math.cos(a) * d, playerPos.z + Math.sin(a) * d);
        }
      }
    }

    const carSpeedKmh = Math.hypot(carVel.x, carVel.z) * 3.6;

    for (let i = 0; i < this.pool.length; i++) {
      const c = this.pool[i];
      if (!c.active || c.state === 'in_car') continue;

      c.flashTimer = Math.max(0, c.flashTimer - dt);
      c.underAttackToastCooldown = Math.max(0, c.underAttackToastCooldown - dt);

      // Update sky distress flare for unrescued survivors
      if (c.state === 'dead' || c.state === 'following') {
        c.flareTimer = 0;
        c.flareGroup.visible = false;
      } else {
        if (c.flareTimer > 0) {
          c.flareTimer -= dt;
          const fade = Math.min(1, c.flareTimer / 2.0);
          const flicker = 0.8 + Math.sin(performance.now() * 0.025 + i) * 0.2;
          c.flareGroup.visible = true;
          c.flareBeamMat.opacity = 0.42 * fade * flicker;
          const progress = 1 - (c.flareTimer % 3.5) / 3.5;
          c.flareOrb.position.y = 3.5 + progress * 17;
          c.flareSmokeA.position.set(Math.sin(performance.now() * 0.001 + i) * 1.1, 14 + progress * 6, 0);
          c.flareSmokeB.position.set(Math.cos(performance.now() * 0.0008 + i) * 1.6, 20 + progress * 7, 0);
        } else {
          c.flareGroup.visible = false;
          c.flareCooldown -= dt;
          if (c.flareCooldown <= 0 && Math.hypot(playerPos.x - c.x, playerPos.z - c.z) < 280) {
            c.flareTimer = 9.5;
            c.flareCooldown = 18 + Math.random() * 14;
          }
        }
      }
      if (c.materials.length > 0) {
        for (let m = 0; m < c.materials.length; m++) {
          c.materials[m].emissive.setHex(c.flashTimer > 0 ? 0xff3b30 : 0x000000);
          c.materials[m].emissiveIntensity = c.flashTimer > 0 ? 0.65 : 0;
        }
      }

      if (c.state === 'dead') {
        c.deathTimer -= dt;
        c.x += c.vx * dt;
        c.z += c.vz * dt;
        c.vx *= Math.pow(0.08, dt);
        c.vz *= Math.pow(0.08, dt);
        c.root.position.set(c.x, 0, c.z);
        c.root.rotation.y = c.yaw;
        c.mixer?.update(dt);
        if (c.deathTimer <= 0) {
          c.active = false;
          c.root.visible = false;
        }
        continue;
      }

      const dToPlayer = Math.hypot(playerPos.x - c.x, playerPos.z - c.z);
      if (dToPlayer > 170 && c.state !== 'following') {
        c.active = false;
        c.root.visible = false;
        c.helpSprite.visible = false;
        continue;
      }

      // Vehicle roadkill detection
      const dToCar = Math.hypot(carPos.x - c.x, carPos.z - c.z);
      if (dToCar < 1.85 && carSpeedKmh >= 10) {
        const knockDir = new THREE.Vector3(carVel.x, 0, carVel.z);
        if (knockDir.lengthSq() > 0.01) knockDir.normalize();
        const killed = this.damageCivilian(i, 200, knockDir, true);
        if (killed) {
          onKilledByPlayer(new THREE.Vector3(c.x, 1.0, c.z));
        }
        continue;
      }

      // Zombie threat detection & damage
      const nearestZ = zombies.getNearestZombie(c.x, c.z, 24);
      c.attackCooldown = Math.max(0, c.attackCooldown - dt);
      if (nearestZ && nearestZ.dist < 1.75 && c.attackCooldown <= 0) {
        c.attackCooldown = 1.2;
        const kDir = new THREE.Vector3(c.x - nearestZ.x, 0, c.z - nearestZ.z).normalize();
        const died = this.damageCivilian(i, 16, kDir, false);
        const posVec = new THREE.Vector3(c.x, 1.0, c.z);
        if (died) {
          onOverrun?.(posVec);
          continue;
        }
        if (c.underAttackToastCooldown <= 0) {
          c.underAttackToastCooldown = 14;
          this.triggerFlare(i, 11);
          onUnderAttack?.(posVec);
        }
      }

      let moveSpeed = 0;
      let dirX = 0;
      let dirZ = 0;

      if (c.state === 'following') {
        const stopDist = 2.6;
        if (dToPlayer > stopDist) {
          dirX = (playerPos.x - c.x) / (dToPlayer || 1);
          dirZ = (playerPos.z - c.z) / (dToPlayer || 1);
          moveSpeed = 6.2;
          this.playClip(c, 'run', 1.05);
        } else {
          dirX = (playerPos.x - c.x) / (dToPlayer || 1);
          dirZ = (playerPos.z - c.z) / (dToPlayer || 1);
          this.playClip(c, 'idle', 1.0);
        }
        c.helpSprite.visible = false;
      } else {
        const zombieClose = nearestZ !== null && nearestZ.dist < 11;
        const zombieNear = nearestZ !== null && nearestZ.dist < 22;
        const playerNear = dToPlayer < 22;

        if (zombieClose && c.state !== 'flee') {
          c.state = 'flee';
        } else if (playerNear && (!zombieClose || dToPlayer < 32)) {
          c.state = 'calling';
        } else if (zombieNear) {
          c.state = 'flee';
        } else {
          c.state = 'roam';
        }

        if (c.state === 'calling') {
          dirX = (playerPos.x - c.x) / (dToPlayer || 1);
          dirZ = (playerPos.z - c.z) / (dToPlayer || 1);
          moveSpeed = 0;
          this.playClip(c, 'wave', 1.0);
          c.wavePhase += dt * 4.5;
          c.helpSprite.visible = true;
          c.helpSprite.position.y = 2.25 + Math.sin(c.wavePhase) * 0.1;
        } else if (c.state === 'flee' && nearestZ) {
          const awayX = c.x - nearestZ.x;
          const awayZ = c.z - nearestZ.z;
          const len = Math.hypot(awayX, awayZ) || 1;
          dirX = awayX / len;
          dirZ = awayZ / len;
          moveSpeed = c.speed;
          this.playClip(c, 'run', 1.1);
          c.helpSprite.visible = false;
        } else {
          c.wanderTimer -= dt;
          if (c.wanderTimer <= 0) {
            c.wanderTimer = 2.5 + Math.random() * 4.0;
            c.wanderAngle += (Math.random() - 0.5) * 1.8;
          }
          dirX = Math.sin(c.wanderAngle);
          dirZ = Math.cos(c.wanderAngle);
          moveSpeed = 1.65;
          this.playClip(c, 'walk', 0.9);
          c.helpSprite.visible = false;
        }
      }

      if (moveSpeed > 0) {
        if (c.avoidTimer > 0) {
          c.avoidTimer -= dt;
          const rot = c.avoidDir * 1.15;
          const cos = Math.cos(rot);
          const sin = Math.sin(rot);
          const rx = dirX * cos - dirZ * sin;
          const rz = dirX * sin + dirZ * cos;
          dirX = rx;
          dirZ = rz;
        } else if ((i + Math.floor(c.wavePhase)) % 4 === 0) {
          const hit = this.physics.castRay(c.x, 0.9, c.z, dirX, 0, dirZ, 2.0, GROUP_WORLD);
          if (hit.hit) {
            c.avoidTimer = 0.7;
            c.avoidDir = -c.avoidDir;
          }
        }
        c.x += dirX * moveSpeed * dt;
        c.z += dirZ * moveSpeed * dt;
      }

      if (Math.hypot(dirX, dirZ) > 0.01) {
        const desiredYaw = Math.atan2(dirX, dirZ);
        let diff = desiredYaw - c.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        c.yaw += diff * Math.min(dt * 8, 1);
      }

      c.root.position.set(c.x, 0, c.z);
      c.root.rotation.y = c.yaw;
      c.mixer?.update(dt);
    }
  }

  public getRadarBlips(px: number, pz: number, maxRange: number): Array<{ x: number; z: number; state: CivilianState }> {
    const out: Array<{ x: number; z: number; state: CivilianState }> = [];
    const rSq = maxRange * maxRange;
    for (const c of this.pool) {
      if (!c.active || c.state === 'dead' || c.state === 'in_car') continue;
      if ((c.x - px) ** 2 + (c.z - pz) ** 2 <= rSq) {
        out.push({ x: c.x, z: c.z, state: c.state });
      }
    }
    return out;
  }
}