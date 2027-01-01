import * as THREE from 'three';
import type { WeaponId } from '../game/UpgradeSystem';
import type { GameLoopState } from '../game/GameLoopState';
import { GROUP_WORLD, type PhysicsWorld } from '../physics/PhysicsWorld';
import type { ZombieManager } from '../entities/ZombieManager';
import type { CivilianManager } from '../entities/CivilianManager';
import type { ApocalypticProps, BarrelExplosionEvent } from '../world/ApocalypticProps';
import type { AudioEngine } from '../audio/AudioEngine';

export interface WeaponSpec {
  slot: 1 | 2 | 3 | 4;
  id: WeaponId;
  label: string;
  damage: number;
  headshotMult: number;
  pellets: number;
  spread: number;
  cooldown: number;
  reloadSec: number;
  magSize: number;
  range: number;
  noiseRadius: number;
  knockSpeed: number;
  ammoKey: 'pistol' | 'shotgun' | 'rifle' | null;
}

export const WEAPON_SPECS: WeaponSpec[] = [
  {
    slot: 1,
    id: 'crowbar',
    label: 'Crowbar',
    damage: 45,
    headshotMult: 1.5,
    pellets: 1,
    spread: 0,
    cooldown: 0.45,
    reloadSec: 0,
    magSize: 0,
    range: 3.1,
    noiseRadius: 10,
    knockSpeed: 4.5,
    ammoKey: null,
  },
  {
    slot: 2,
    id: 'pistol',
    label: '9mm Pistol',
    damage: 36,
    headshotMult: 2.3,
    pellets: 1,
    spread: 0.015,
    cooldown: 0.24,
    reloadSec: 1.1,
    magSize: 12,
    range: 85,
    noiseRadius: 48,
    knockSpeed: 3.2,
    ammoKey: 'pistol',
  },
  {
    slot: 3,
    id: 'shotgun',
    label: 'Shotgun',
    damage: 26,
    headshotMult: 1.8,
    pellets: 7,
    spread: 0.075,
    cooldown: 0.72,
    reloadSec: 1.6,
    magSize: 6,
    range: 34,
    noiseRadius: 78,
    knockSpeed: 7.5,
    ammoKey: 'shotgun',
  },
  {
    slot: 4,
    id: 'rifle',
    label: 'AK-74',
    damage: 32,
    headshotMult: 2.2,
    pellets: 1,
    spread: 0.024,
    cooldown: 0.11,
    reloadSec: 1.5,
    magSize: 30,
    range: 120,
    noiseRadius: 95,
    knockSpeed: 4.0,
    ammoKey: 'rifle',
  },
];

interface Tracer {
  line: THREE.Line;
  life: number;
}

interface Particle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  color: THREE.Color;
}

export interface HitFeedback {
  type: 'hit' | 'headshot' | 'kill';
  timer: number;
}

export class WeaponSystem {
  public activeSlot: 1 | 2 | 3 | 4 = 2;
  public mag: Record<'pistol' | 'shotgun' | 'rifle', number> = {
    pistol: 12,
    shotgun: 6,
    rifle: 30,
  };
  public reloadTimer = 0;
  private cooldown = 0;

  private readonly tracers: Tracer[] = [];
  private readonly flashLight: THREE.PointLight;
  private flashTimer = 0;
  private readonly particles: Particle[] = [];
  private readonly particleMesh: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();

  public hitFeedback: HitFeedback = { type: 'hit', timer: 0 };
  private civilians: CivilianManager | null = null;
  private onCivilianKill: ((hitPoint: THREE.Vector3) => void) | null = null;
  private barrels: ApocalypticProps | null = null;
  private onBarrelExplode: ((ev: BarrelExplosionEvent) => void) | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly physics: PhysicsWorld,
    private readonly zombies: ZombieManager,
    private readonly gameState: GameLoopState,
    private readonly audio: AudioEngine,
    private readonly onKill: (isHeadshot: boolean, kind: string) => void,
  ) {
    this.flashLight = new THREE.PointLight('#ffd27a', 0, 14, 1.8);
    this.scene.add(this.flashLight);

    const pGeo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
    const pMat = new THREE.MeshBasicMaterial();
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, 48);
    this.particleMesh.frustumCulled = false;
    this.scene.add(this.particleMesh);
    for (let i = 0; i < 48; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        color: new THREE.Color('#cc1e1e'),
      });
    }
  }

  public setCivilianTarget(civilians: CivilianManager, onCivilianKill: (hitPoint: THREE.Vector3) => void): void {
    this.civilians = civilians;
    this.onCivilianKill = onCivilianKill;
  }

  public setBarrelTarget(props: ApocalypticProps, onBarrelExplode: (ev: BarrelExplosionEvent) => void): void {
    this.barrels = props;
    this.onBarrelExplode = onBarrelExplode;
  }

  public getActiveSpec(): WeaponSpec {
    return WEAPON_SPECS[this.activeSlot - 1];
  }

  public selectSlot(slot: 1 | 2 | 3 | 4): boolean {
    const spec = WEAPON_SPECS[slot - 1];
    if (!this.gameState.data.unlockedWeapons[spec.id]) return false;
    if (this.activeSlot !== slot) {
      this.activeSlot = slot;
      this.reloadTimer = 0;
    }
    return true;
  }

  public startReload(): boolean {
    const spec = this.getActiveSpec();
    if (!spec.ammoKey || this.reloadTimer > 0) return false;
    if (this.mag[spec.ammoKey] >= spec.magSize) return false;
    if (this.gameState.data.ammo[spec.ammoKey] <= 0) return false;
    this.reloadTimer = spec.reloadSec;
    this.audio.playReload();
    return true;
  }

  public getAmmoLabel(slot: 1 | 2 | 3 | 4 = this.activeSlot): string {
    const spec = WEAPON_SPECS[slot - 1];
    if (!spec.ammoKey) return '∞';
    if (this.activeSlot === slot && this.reloadTimer > 0) return 'RLD';
    return `${this.mag[spec.ammoKey]}/${this.gameState.data.ammo[spec.ammoKey]}`;
  }

  private spawnBurst(pos: THREE.Vector3, blood: boolean, count = 6): void {
    let spawned = 0;
    for (const p of this.particles) {
      if (p.active) continue;
      p.active = true;
      p.x = pos.x;
      p.y = pos.y;
      p.z = pos.z;
      p.vx = (Math.random() - 0.5) * 6;
      p.vy = 1.5 + Math.random() * 4.5;
      p.vz = (Math.random() - 0.5) * 6;
      p.life = 0.35 + Math.random() * 0.25;
      p.color.setHex(blood ? 0xb91c1c : 0xfacc15);
      spawned++;
      if (spawned >= count) break;
    }
  }

  public spawnBloodBurst(pos: THREE.Vector3, count = 10): void {
    this.spawnBurst(pos, true, count);
  }

  public spawnExplosionBurst(pos: THREE.Vector3): void {
    let spawned = 0;
    for (const p of this.particles) {
      if (p.active) continue;
      p.active = true;
      p.x = pos.x + (Math.random() - 0.5) * 1.4;
      p.y = pos.y + 0.5 + Math.random() * 1.2;
      p.z = pos.z + (Math.random() - 0.5) * 1.4;
      const a = Math.random() * Math.PI * 2;
      const spd = 6 + Math.random() * 12;
      p.vx = Math.cos(a) * spd;
      p.vy = 4 + Math.random() * 9;
      p.vz = Math.sin(a) * spd;
      p.life = 0.45 + Math.random() * 0.4;
      p.color.setHex(Math.random() < 0.5 ? 0xff6a1a : Math.random() < 0.5 ? 0xfacc15 : 0xef4444);
      spawned++;
      if (spawned >= 26) break;
    }
  }

  private spawnTracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const geom = new THREE.BufferGeometry().setFromPoints([from, to]);
    const mat = new THREE.LineBasicMaterial({
      color: '#ffdf8c',
      transparent: true,
      opacity: 0.85,
    });
    const line = new THREE.Line(geom, mat);
    this.scene.add(line);
    this.tracers.push({ line, life: 0.065 });
  }

  public tryFire(
    camera: THREE.Camera,
    shooterPos: THREE.Vector3,
    driveBy = false,
    muzzleOrigin?: THREE.Vector3,
  ): boolean {
    if (this.cooldown > 0 || this.reloadTimer > 0) return false;
    // Drive-by always uses 9mm pistol
    const spec = driveBy ? WEAPON_SPECS[1] : this.getActiveSpec();
    if (!this.gameState.data.unlockedWeapons[spec.id]) return false;

    if (spec.ammoKey) {
      if (this.mag[spec.ammoKey] <= 0) {
        this.startReload();
        return false;
      }
      this.mag[spec.ammoKey] -= 1;
    }

    this.cooldown = spec.cooldown;
    this.audio.playGunshot(spec.id);
    this.zombies.emitNoise(shooterPos.x, shooterPos.z, spec.noiseRadius);

    const origin = new THREE.Vector3();
    camera.getWorldPosition(origin);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    const tracerStart = muzzleOrigin
      ? muzzleOrigin.clone()
      : shooterPos.clone().add(new THREE.Vector3(0, 1.25, 0)).addScaledVector(forward, 0.6);

    if (spec.ammoKey) {
      this.flashLight.position.copy(tracerStart);
      this.flashLight.intensity = 10;
      this.flashTimer = 0.05;
    }

    let anyHit = false;
    let anyHeadshot = false;
    let anyKill = false;

    for (let p = 0; p < spec.pellets; p++) {
      const dir = forward.clone();
      if (spec.spread > 0) {
        dir.x += (Math.random() - 0.5) * spec.spread;
        dir.y += (Math.random() - 0.5) * spec.spread;
        dir.z += (Math.random() - 0.5) * spec.spread;
        dir.normalize();
      }

      const wallHit = this.physics.castRay(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, spec.range, GROUP_WORLD);
      const maxD = wallHit.hit ? wallHit.toi : spec.range;
      const bHit = this.barrels ? this.barrels.raycastBarrel(origin, dir, maxD) : null;
      const zHit = this.zombies.raycastZombie(origin, dir, maxD);
      const cHit = this.civilians ? this.civilians.raycastCivilian(origin, dir, maxD) : null;

      // Explosive barrel check first if closer than zombie/civilian
      if (bHit && (!zHit || bHit.dist < zHit.dist) && (!cHit || bHit.dist < cHit.dist)) {
        anyHit = true;
        const ev = this.barrels!.detonateBarrel(bHit.index);
        if (ev) this.onBarrelExplode?.(ev);
        if (spec.ammoKey) this.spawnTracer(tracerStart, bHit.hitPoint);
      } else if (cHit && (!zHit || cHit.dist < zHit.dist)) {
        anyHit = true;
        const dmg = spec.damage * (cHit.isHeadshot ? 2.5 : 1.15);
        const knockDir = new THREE.Vector3(dir.x, 0, dir.z).normalize();
        const killed = this.civilians!.damageCivilian(cHit.index, dmg, knockDir, true);
        if (killed) {
          anyKill = true;
          this.onCivilianKill?.(cHit.hitPoint);
        }
        this.spawnBurst(cHit.hitPoint, true, 7);
        if (spec.ammoKey) this.spawnTracer(tracerStart, cHit.hitPoint);
      } else if (zHit) {
        anyHit = true;
        const dmg = spec.damage * (zHit.isHeadshot ? spec.headshotMult : 1.0);
        const knockDir = new THREE.Vector3(dir.x, 0, dir.z).normalize();
        const res = this.zombies.damageZombie(zHit.index, dmg, knockDir, spec.knockSpeed);
        if (zHit.isHeadshot) anyHeadshot = true;
        if (res.killed) {
          anyKill = true;
          this.onKill(zHit.isHeadshot, res.kind);
        }
        this.spawnBurst(zHit.hitPoint, true, zHit.isHeadshot ? 9 : 5);
        if (spec.ammoKey) this.spawnTracer(tracerStart, zHit.hitPoint);
      } else {
        const end = origin.clone().addScaledVector(dir, maxD);
        if (wallHit.hit) this.spawnBurst(end, false, 3);
        if (spec.ammoKey) this.spawnTracer(tracerStart, end);
      }
    }

    if (anyHit) {
      this.audio.playZombieHit(anyHeadshot || anyKill);
      this.hitFeedback = {
        type: anyKill ? 'kill' : anyHeadshot ? 'headshot' : 'hit',
        timer: 0.22,
      };
    }

    // Auto-reload when magazine runs dry
    if (spec.ammoKey && this.mag[spec.ammoKey] <= 0 && this.gameState.data.ammo[spec.ammoKey] > 0) {
      this.reloadTimer = spec.reloadSec;
    }
    return true;
  }

  public update(dt: number): void {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.hitFeedback.timer = Math.max(0, this.hitFeedback.timer - dt);

    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.reloadTimer = 0;
        const spec = this.getActiveSpec();
        if (spec.ammoKey) {
          const need = spec.magSize - this.mag[spec.ammoKey];
          const avail = this.gameState.data.ammo[spec.ammoKey];
          const load = Math.min(need, avail);
          this.mag[spec.ammoKey] += load;
          this.gameState.data.ammo[spec.ammoKey] -= load;
          this.gameState.saveToStorage();
        }
      }
    }

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) this.flashLight.intensity = 0;
    }

    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.life -= dt;
      if (tr.life <= 0) {
        this.scene.remove(tr.line);
        tr.line.geometry.dispose();
        (tr.line.material as THREE.Material).dispose();
        this.tracers.splice(i, 1);
      }
    }

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.vy -= 14 * dt;
      p.x += p.vx * dt;
      p.y = Math.max(0.08, p.y + p.vy * dt);
      p.z += p.vz * dt;
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.scale.setScalar(Math.min(1, p.life * 2.5));
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this.dummy.matrix);
      this.particleMesh.setColorAt(i, p.color);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
  }
}
