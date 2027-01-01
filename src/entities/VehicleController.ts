import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { loadGltf, type VehicleAssetConfig, type WeaponAssetConfig } from '../core/AssetLoader';
import type { InputSnapshot } from '../core/InputManager';
import type { VehicleModifiers } from '../game/UpgradeSystem';
import { GROUP_WORLD, PhysicsWorld, makeGroups } from '../physics/PhysicsWorld';
import { VEHICLE_SPECS, combineVehicleStats, type VehicleClassSpec } from './VehicleSpecs';

export interface VehicleTelemetry {
  speedKmh: number;
  gearLabel: string;
  rpm: number;
  fuelPct: number;
  nitroPct: number;
  bodyHp: number;
  maxHp: number;
  lightsOn: boolean;
  lateralSlip: number;
  braking: boolean;
  vehicleLabel: string;
  seats: number;
}

const WHEEL_MOUNTS = [
  { x: -0.84, y: -0.05, z: 1.38, front: true },  // FL
  { x: 0.84, y: -0.05, z: 1.38, front: true },   // FR
  { x: -0.84, y: -0.05, z: -1.36, front: false }, // RL
  { x: 0.84, y: -0.05, z: -1.36, front: false },  // RR
];

export class VehicleController {
  public readonly root = new THREE.Group();
  public readonly body: RAPIER.RigidBody;
  private readonly fallbackGroup = new THREE.Group();
  private readonly wheelVisuals: THREE.Group[] = [];
  private gltfWheels: Array<{ obj: THREE.Object3D; front: boolean; baseRotY: number }> = [];
  private readonly headLights: THREE.SpotLight[] = [];
  private readonly headBulbMat: THREE.MeshStandardMaterial;
  private readonly tailBulbMat: THREE.MeshStandardMaterial;

  public headlightsEnabled = true;
  private lightsAutoMode = true;
  private fuel = 92;
  private nitro = 100;
  private bodyHp = 100;
  private maxHp = 100;
  private engineForceMult = 1.0;
  private maxSpeedBonusKmh = 0;
  private nitroRechargeMult = 1.0;
  private fuelBurnMult = 1.0;
  private ramDamageMult = 1.0;
  private impactDamageReduction = 0;
  private hordeDrag = 0;
  private activeSpec: VehicleClassSpec = VEHICLE_SPECS.player_sedan;
  private activeModelGroup: THREE.Object3D | null = null;
  private lastMods: VehicleModifiers | null = null;
  private readonly bullbarGroup = new THREE.Group();
  private readonly bullbarSideBars: THREE.Mesh[] = [];
  private readonly driveByMount = new THREE.Group();
  private readonly driveByPivot = new THREE.Group();
  private driveByMuzzle: THREE.Object3D | null = null;
  private driveByKick = 0;
  private driveByVisibleTimer = 0;
  private steerAngle = 0;
  private wheelSpin = 0;
  private currentRpm = 850;
  private currentGear = 1;
  private speedKmh = 0;
  private lateralSlip = 0;
  private isBraking = false;
  private spawnPos: { x: number; z: number; yaw: number };

  private readonly restLength = 0.56;
  private readonly wheelRadius = 0.34;
  private readonly stiffness = 34000;
  private readonly damping = 4400;
  private readonly mass = 1320;

  private readonly qTmp = new THREE.Quaternion();
  private readonly pTmp = new THREE.Vector3();
  private readonly upTmp = new THREE.Vector3();
  private readonly fwdTmp = new THREE.Vector3();
  private readonly rightTmp = new THREE.Vector3();

  constructor(
    private readonly physics: PhysicsWorld,
    scene: THREE.Scene,
    spawn: { x: number; z: number; yaw: number },
  ) {
    this.spawnPos = { ...spawn };
    this.root.name = 'player_vehicle';

    const halfYaw = spawn.yaw * 0.5;
    this.body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(spawn.x, 0.9, spawn.z)
        .setRotation({ x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) })
        .setLinearDamping(0.14)
        .setAngularDamping(1.35)
        .setCanSleep(false),
    );

    const col = RAPIER.ColliderDesc.cuboid(0.92, 0.42, 2.15)
      .setTranslation(0, 0.14, 0)
      .setDensity(155) // ~1320 kg total mass
      .setFriction(0.28)
      .setRestitution(0.08)
      .setCollisionGroups(makeGroups(0x0002, GROUP_WORLD));
    physics.world.createCollider(col, this.body);

    // Sculpted modern Tashkent sedan visual fallback (Cobalt/Gentra inspired)
    const paint = new THREE.MeshStandardMaterial({
      color: '#dfe5ec',
      roughness: 0.22,
      metalness: 0.62,
    });
    const darkTrim = new THREE.MeshStandardMaterial({
      color: '#1b2028',
      roughness: 0.72,
      metalness: 0.25,
    });
    const glass = new THREE.MeshStandardMaterial({
      color: '#14202c',
      roughness: 0.08,
      metalness: 0.85,
    });
    this.headBulbMat = new THREE.MeshStandardMaterial({
      color: '#fff8e8',
      emissive: new THREE.Color('#fff1cc'),
      emissiveIntensity: 3.0,
    });
    this.tailBulbMat = new THREE.MeshStandardMaterial({
      color: '#aa1a1a',
      emissive: new THREE.Color('#ff1c1c'),
      emissiveIntensity: 0.6,
    });

    // Lower chassis
    const lower = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.56, 4.38), paint);
    lower.position.y = 0.08;
    lower.castShadow = true;
    lower.receiveShadow = true;
    this.fallbackGroup.add(lower);

    // Hood slope accent
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.12, 1.38), paint);
    hood.position.set(0, 0.36, 1.38);
    hood.rotation.x = 0.06;
    hood.castShadow = true;
    this.fallbackGroup.add(hood);

    // Cabin greenhouse
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.52, 2.08), glass);
    cabin.position.set(0, 0.58, -0.18);
    cabin.castShadow = true;
    this.fallbackGroup.add(cabin);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.08, 1.72), paint);
    roof.position.set(0, 0.86, -0.2);
    roof.castShadow = true;
    this.fallbackGroup.add(roof);

    // Front & rear bumpers / grille
    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.24, 0.08), darkTrim);
    grille.position.set(0, 0.08, 2.18);
    this.fallbackGroup.add(grille);

    const rearTrim = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.2, 0.08), darkTrim);
    rearTrim.position.set(0, -0.04, -2.18);
    this.fallbackGroup.add(rearTrim);

    // Side mirrors
    const mirrorGeo = new THREE.BoxGeometry(0.24, 0.12, 0.16);
    const mL = new THREE.Mesh(mirrorGeo, paint);
    mL.position.set(-0.98, 0.48, 0.56);
    const mR = new THREE.Mesh(mirrorGeo, paint);
    mR.position.set(0.98, 0.48, 0.56);
    this.fallbackGroup.add(mL, mR);

    // Headlight & taillight lenses
    const hlGeo = new THREE.BoxGeometry(0.42, 0.16, 0.08);
    const tlGeo = new THREE.BoxGeometry(0.48, 0.14, 0.08);
    const hlL = new THREE.Mesh(hlGeo, this.headBulbMat);
    hlL.position.set(-0.62, 0.18, 2.18);
    const hlR = new THREE.Mesh(hlGeo, this.headBulbMat);
    hlR.position.set(0.62, 0.18, 2.18);
    const tlL = new THREE.Mesh(tlGeo, this.tailBulbMat);
    tlL.position.set(-0.6, 0.22, -2.18);
    const tlR = new THREE.Mesh(tlGeo, this.tailBulbMat);
    tlR.position.set(0.6, 0.22, -2.18);
    this.fallbackGroup.add(hlL, hlR, tlL, tlR);
    this.root.add(this.fallbackGroup);

    // Reinforced 3D Steel Bullbar (unlocked & upgraded in Safe Garage Workbench)
    const steelMat = new THREE.MeshStandardMaterial({ color: '#1e242c', roughness: 0.42, metalness: 0.85 });
    const mainBar = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.14, 0.14), steelMat);
    mainBar.position.set(0, 0.18, 2.3);
    const lowBar = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.12, 0.14), steelMat);
    lowBar.position.set(0, -0.02, 2.3);
    const upL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.46, 0.14), steelMat);
    upL.position.set(-0.46, 0.08, 2.3);
    const upR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.46, 0.14), steelMat);
    upR.position.set(0.46, 0.08, 2.3);
    this.bullbarGroup.add(mainBar, lowBar, upL, upR);

    for (const sx of [-0.88, 0.88]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.36, 0.16), steelMat);
      side.position.set(sx, 0.12, 2.28);
      side.visible = false;
      this.bullbarSideBars.push(side);
      this.bullbarGroup.add(side);
    }
    this.bullbarGroup.visible = false;
    this.root.add(this.bullbarGroup);

    // Functional spotlights for headlights
    for (const sx of [-0.62, 0.62]) {
      const spot = new THREE.SpotLight('#fff0cf', 28, 72, Math.PI * 0.22, 0.45, 1.3);
      spot.position.set(sx, 0.25, 2.25);
      const target = new THREE.Object3D();
      target.position.set(sx * 0.5, -0.8, 28);
      this.root.add(spot, target);
      spot.target = target;
      this.headLights.push(spot);
    }

    // 4 wheels with alloy rims
    const tireGeo = new THREE.CylinderGeometry(this.wheelRadius, this.wheelRadius, 0.26, 18);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.275, 10);
    rimGeo.rotateZ(Math.PI / 2);
    const tireMat = new THREE.MeshStandardMaterial({ color: '#181a1f', roughness: 0.9 });
    const rimMat = new THREE.MeshStandardMaterial({ color: '#cfd6de', roughness: 0.25, metalness: 0.85 });

    for (const wm of WHEEL_MOUNTS) {
      const pivot = new THREE.Group();
      pivot.position.set(wm.x, wm.y - 0.3, wm.z);
      const spin = new THREE.Group();
      spin.add(new THREE.Mesh(tireGeo, tireMat));
      spin.add(new THREE.Mesh(rimGeo, rimMat));
      pivot.add(spin);
      this.fallbackGroup.add(pivot);
      this.wheelVisuals.push(pivot);
    }

    scene.add(this.root);
    this.syncVisual();
  }

  public async loadModel(cfg?: VehicleAssetConfig): Promise<void> {
    if (!cfg?.modelUrl) return;
    try {
      const gltf = await loadGltf(cfg.modelUrl);
      const carModel = gltf.scene;

      // Measure raw bounding box to normalize car length (~4.48m) and bottom alignment
      const rawBox = new THREE.Box3().setFromObject(carModel);
      const rawSize = rawBox.getSize(new THREE.Vector3());
      const rawLen = Math.max(rawSize.x, rawSize.z, 1);
      const targetLen = 4.48 * (cfg.scale ?? 1.0);
      const normScale = targetLen / rawLen;
      carModel.scale.setScalar(normScale);

      if (cfg.flipZ) {
        carModel.rotation.y = Math.PI;
      }
      carModel.updateMatrixWorld(true);

      const alignedBox = new THREE.Box3().setFromObject(carModel);
      const center = alignedBox.getCenter(new THREE.Vector3());
      carModel.position.x -= center.x;
      carModel.position.z -= center.z;
      carModel.position.y -= alignedBox.min.y - (cfg.yOffset ?? -0.58);

      // Enhance materials & shadows
      const bodyPaint = new THREE.MeshPhysicalMaterial({
        color: '#d8dee6',
        metalness: 0.72,
        roughness: 0.2,
        clearcoat: 0.9,
        clearcoatRoughness: 0.08,
      });
      const glassMat = new THREE.MeshPhysicalMaterial({
        color: '#111b24',
        metalness: 0.1,
        roughness: 0.06,
        transparent: true,
        opacity: 0.72,
      });

      this.gltfWheels = [];
      carModel.traverse((obj) => {
        const lower = obj.name.toLowerCase();
        if (lower === 'wheel_fl' || lower === 'wheel_fr' || lower === 'wheel_rl' || lower === 'wheel_rr') {
          this.gltfWheels.push({
            obj,
            front: lower.includes('fl') || lower.includes('fr'),
            baseRotY: obj.rotation.y,
          });
        }
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
          if (lower === 'body') {
            obj.material = bodyPaint;
          } else if (lower === 'glass') {
            obj.material = glassMat;
          } else if (obj.material instanceof THREE.MeshStandardMaterial) {
            obj.material = obj.material.clone();
            if (obj.material.metalness > 0.72) obj.material.metalness = 0.62;
            const lum = obj.material.color.r * 0.3 + obj.material.color.g * 0.59 + obj.material.color.b * 0.11;
            if (lum < 0.06 && obj.material.roughness > 0.15) {
              obj.material.color.offsetHSL(0, 0, 0.12);
            }
          }
        }
      });

      this.fallbackGroup.visible = false;
      this.activeModelGroup = carModel;
      this.root.add(carModel);
    } catch (err) {
      console.warn('Failed to load vehicle GLB, keeping procedural fallback.', err);
    }
  }

  public getActiveSpec(): VehicleClassSpec {
    return this.activeSpec;
  }

  public getRamDamageMult(): number {
    return this.ramDamageMult;
  }

  public getPassengerCapacity(): number {
    return this.activeSpec.passengerCapacity;
  }

  public async switchVehicle(
    spec: VehicleClassSpec,
    pos: THREE.Vector3,
    yaw: number,
    fuelPct: number,
    bodyHp: number,
    mods: VehicleModifiers,
  ): Promise<void> {
    this.activeSpec = spec;
    this.lastMods = mods;

    // Remove previous active model
    if (this.activeModelGroup) {
      this.root.remove(this.activeModelGroup);
      this.activeModelGroup = null;
    }
    this.gltfWheels = [];

    // Load new vehicle GLB (keep fallback visible if load fails)
    await this.loadModel({
      modelUrl: spec.modelUrl,
      scale: 1.0,
      flipZ: spec.flipZ ?? false,
      yOffset: spec.yOffset ?? -0.34,
      label: spec.label,
    });

    // Reposition rigid body at target car's spot with zero velocity
    const half = yaw * 0.5;
    this.body.setTranslation({ x: pos.x, y: 0.9, z: pos.z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);

    this.applyUpgrades(mods);
    this.fuel = Math.max(0, Math.min(100, fuelPct));
    this.bodyHp = Math.max(1, Math.min(this.maxHp, bodyHp));
    this.syncVisual();
  }

  public async loadDriveByWeapon(cfg?: WeaponAssetConfig): Promise<void> {
    this.driveByMount.position.set(-0.98, 0.54, 0.24);
    this.driveByMount.add(this.driveByPivot);
    this.driveByMount.visible = false;
    this.root.add(this.driveByMount);

    if (!cfg?.modelUrl) return;
    try {
      const gltf = await loadGltf(cfg.modelUrl);
      const pistol = gltf.scene;
      pistol.scale.setScalar((cfg.scale ?? 1.0) * 1.15);
      pistol.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = false;
        }
        if (obj.name === 'MuzzleSocket') this.driveByMuzzle = obj;
      });
      this.driveByPivot.add(pistol);
    } catch (err) {
      console.warn('Failed to load drive-by pistol GLB.', err);
    }
  }

  public triggerDriveByKick(): void {
    this.driveByKick = 1.0;
    this.driveByVisibleTimer = 1.1;
  }

  public updateDriveBy(dt: number, active: boolean, aiming: boolean, cameraWorldYaw: number): void {
    if (this.driveByKick > 0) this.driveByKick = Math.max(0, this.driveByKick - dt * 6.5);
    if (this.driveByVisibleTimer > 0) this.driveByVisibleTimer = Math.max(0, this.driveByVisibleTimer - dt);

    const show = active && (aiming || this.driveByVisibleTimer > 0);
    this.driveByMount.visible = show;
    if (!show) return;

    const carYaw = this.getYaw();
    // Point pistol toward camera look direction relative to chassis
    let relYaw = cameraWorldYaw + Math.PI - carYaw;
    while (relYaw > Math.PI) relYaw -= Math.PI * 2;
    while (relYaw < -Math.PI) relYaw += Math.PI * 2;
    this.driveByMount.rotation.set(0, relYaw, 0);
    this.driveByPivot.rotation.set(-this.driveByKick * 0.34, 0, 0);
    this.driveByPivot.position.set(0, this.driveByKick * 0.02, -this.driveByKick * 0.07);
  }

  public getDriveByMuzzleWorldPos(out: THREE.Vector3): boolean {
    if (!this.driveByMuzzle || !this.driveByMount.visible) return false;
    this.root.updateMatrixWorld(true);
    this.driveByMuzzle.getWorldPosition(out);
    return true;
  }

  public getPosition(): THREE.Vector3 {
    const t = this.body.translation();
    return this.pTmp.set(t.x, t.y, t.z);
  }

  public getQuaternion(): THREE.Quaternion {
    const r = this.body.rotation();
    return this.qTmp.set(r.x, r.y, r.z, r.w);
  }

  public getForward(): THREE.Vector3 {
    return this.fwdTmp.set(0, 0, 1).applyQuaternion(this.getQuaternion()).normalize();
  }

  public getYaw(): number {
    const f = this.getForward();
    return Math.atan2(f.x, f.z);
  }

  public toggleLights(): void {
    this.lightsAutoMode = false;
    this.headlightsEnabled = !this.headlightsEnabled;
  }

  public resetToRoad(): void {
    const pos = this.body.translation();
    const yaw = this.getYaw();
    const half = yaw * 0.5;
    this.body.setTranslation({ x: pos.x, y: 1.0, z: pos.z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.fuel = Math.max(this.fuel, 50);
  }

  public teleportToSpawn(): void {
    const half = this.spawnPos.yaw * 0.5;
    this.body.setTranslation({ x: this.spawnPos.x, y: 0.9, z: this.spawnPos.z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  public getVelocityVec(): THREE.Vector3 {
    const v = this.body.linvel();
    return new THREE.Vector3(v.x, v.y, v.z);
  }

  public applyUpgrades(mods: VehicleModifiers): void {
    this.lastMods = mods;
    const combined = combineVehicleStats(this.activeSpec, mods);
    const prevMax = this.maxHp;
    this.maxHp = combined.maxHp;
    if (this.maxHp > prevMax) {
      this.bodyHp = Math.min(this.maxHp, this.bodyHp + (this.maxHp - prevMax));
    } else {
      this.bodyHp = Math.min(this.maxHp, this.bodyHp);
    }
    this.engineForceMult = combined.engineForceMult;
    this.maxSpeedBonusKmh = combined.maxSpeedBonusKmh;
    this.nitroRechargeMult = combined.nitroRechargeMult;
    this.fuelBurnMult = combined.fuelBurnMult;
    this.ramDamageMult = combined.ramDamageMult;
    this.impactDamageReduction = mods.impactDamageReduction;

    this.bullbarGroup.visible = mods.bullbarLevel >= 1;
    const scaleY = mods.bullbarLevel >= 3 ? 1.2 : 1.0;
    this.bullbarGroup.scale.set(1, scaleY, 1);
    for (const s of this.bullbarSideBars) s.visible = mods.bullbarLevel >= 2;
  }

  public getLastModifiers(): VehicleModifiers | null {
    return this.lastMods;
  }

  public applyDamage(amount: number): void {
    this.bodyHp = Math.max(0, Math.min(this.maxHp, this.bodyHp - amount));
  }

  public applyHordeDrag(impulseStrength: number): void {
    this.hordeDrag = Math.min(1.0, this.hordeDrag + Math.max(0, impulseStrength));
  }

  public getLateralSlip(): number {
    return this.lateralSlip;
  }

  public repairAndRefuelFull(): void {
    this.bodyHp = this.maxHp;
    this.fuel = 100;
    this.nitro = 100;
  }

  public addFuel(pct: number): void {
    this.fuel = Math.min(100, this.fuel + pct);
  }

  public getTelemetry(): VehicleTelemetry {
    const gearLabel =
      this.speedKmh < -1.5 ? 'R' : Math.abs(this.speedKmh) < 1.2 ? 'N' : `D${this.currentGear}`;
    return {
      speedKmh: Math.round(Math.abs(this.speedKmh)),
      gearLabel,
      rpm: Math.round(this.currentRpm),
      fuelPct: Math.round(this.fuel),
      nitroPct: Math.round(this.nitro),
      bodyHp: Math.round(this.bodyHp),
      maxHp: this.maxHp,
      lightsOn: this.headlightsEnabled,
      lateralSlip: this.lateralSlip,
      braking: this.isBraking,
      vehicleLabel: this.activeSpec.label,
      seats: this.activeSpec.passengerCapacity,
    };
  }

  public fixedUpdate(dt: number, input: InputSnapshot, driverInside: boolean, nightFactor: number): void {
    if (this.lightsAutoMode) {
      this.headlightsEnabled = nightFactor > 0.22;
    }

    const pos = this.body.translation();
    const rot = this.body.rotation();
    this.qTmp.set(rot.x, rot.y, rot.z, rot.w);
    this.upTmp.set(0, 1, 0).applyQuaternion(this.qTmp).normalize();
    this.fwdTmp.set(0, 0, 1).applyQuaternion(this.qTmp).normalize();
    this.rightTmp.set(1, 0, 0).applyQuaternion(this.qTmp).normalize();

    const linVel = this.body.linvel();
    const angVel = this.body.angvel();
    const velVec = new THREE.Vector3(linVel.x, linVel.y, linVel.z);
    const forwardSpeed = velVec.dot(this.fwdTmp);
    this.speedKmh = forwardSpeed * 3.6;

    // Speed-sensitive Ackermann steering
    const targetSteer = driverInside ? -input.steer * THREE.MathUtils.lerp(0.56, 0.24, Math.min(Math.abs(this.speedKmh) / 140, 1)) : 0;
    this.steerAngle = THREE.MathUtils.lerp(this.steerAngle, targetSteer, dt * 8.5);

    const hasFuel = this.fuel > 0.1;
    const throttle = driverInside && hasFuel ? input.throttle : 0;
    const brakeInput = driverInside ? input.brake : 0.4;
    const handbrake = driverInside ? input.handbrake : true;
    const usingNitro = driverInside && hasFuel && input.nitro && this.nitro > 4 && throttle > 0.1;
    this.isBraking = brakeInput > 0.1 && forwardSpeed > 1.5;

    if (usingNitro) {
      this.nitro = Math.max(0, this.nitro - dt * 28);
    } else {
      this.nitro = Math.min(100, this.nitro + dt * 6 * this.nitroRechargeMult);
    }

    if (throttle > 0.05 && hasFuel) {
      this.fuel = Math.max(
        0,
        this.fuel - dt * (0.045 + throttle * 0.08 + (usingNitro ? 0.12 : 0)) * this.fuelBurnMult,
      );
    }

    // Automatic transmission simulation for telemetry & audio
    const absKmh = Math.abs(this.speedKmh);
    const thresholds = [0, 24, 48, 76, 108, 142];
    let gear = 1;
    for (let g = 1; g < thresholds.length; g++) {
      if (absKmh > thresholds[g]) gear = g + 1;
    }
    this.currentGear = gear;
    const gearMin = thresholds[gear - 1] ?? 0;
    const gearMax = thresholds[gear] ?? 185;
    const ratio = THREE.MathUtils.clamp((absKmh - gearMin) / Math.max(gearMax - gearMin, 1), 0, 1);
    const targetRpm = 850 + ratio * 4800 + throttle * 900;
    this.currentRpm = THREE.MathUtils.lerp(this.currentRpm, targetRpm, dt * 8);

    // 4-wheel raycast suspension + tire forces
    let maxSlip = 0;
    let groundedWheels = 0;

    const rayDir = this.upTmp.clone().negate();
    const maxRay = this.restLength + this.wheelRadius;

    for (let i = 0; i < WHEEL_MOUNTS.length; i++) {
      const wm = WHEEL_MOUNTS[i];
      const worldMount = new THREE.Vector3(wm.x, wm.y, wm.z).applyQuaternion(this.qTmp).add(new THREE.Vector3(pos.x, pos.y, pos.z));

      const hit = this.physics.castRay(
        worldMount.x,
        worldMount.y,
        worldMount.z,
        rayDir.x,
        rayDir.y,
        rayDir.z,
        maxRay,
        GROUP_WORLD,
      );

      const pivot = this.wheelVisuals[i];
      if (!hit.hit) {
        pivot.position.set(wm.x, wm.y - this.restLength, wm.z);
        continue;
      }

      groundedWheels++;
      const springLen = Math.max(0.05, hit.toi - this.wheelRadius);
      const compression = Math.max(0, this.restLength - springLen);
      pivot.position.set(wm.x, wm.y - springLen, wm.z);

      // Velocity at wheel contact point
      const rVec = worldMount.clone().sub(new THREE.Vector3(pos.x, pos.y, pos.z));
      const angVec = new THREE.Vector3(angVel.x, angVel.y, angVel.z);
      const pointVel = velVec.clone().add(angVec.cross(rVec));

      const suspVel = pointVel.dot(this.upTmp);
      const springForce = THREE.MathUtils.clamp(
        compression * this.stiffness - suspVel * this.damping,
        0,
        this.mass * 16,
      );

      // Wheel forward/right axes (front wheels steer)
      const wFwd = this.fwdTmp.clone();
      const wRight = this.rightTmp.clone();
      if (wm.front) {
        wFwd.applyAxisAngle(this.upTmp, this.steerAngle);
        wRight.applyAxisAngle(this.upTmp, this.steerAngle);
      }

      const wFwdVel = pointVel.dot(wFwd);
      const wLatVel = pointVel.dot(wRight);

      // Lateral tire grip (lower rear grip on handbrake for satisfying drifts)
      const grip = handbrake && !wm.front ? 0.24 : 1.0;
      const latForceMag = THREE.MathUtils.clamp(-wLatVel * this.mass * 2.15 * grip, -this.mass * 5.2, this.mass * 5.2);
      if (Math.abs(wLatVel) > 2.2) maxSlip = Math.max(maxSlip, Math.min(Math.abs(wLatVel) / 12, 1));

      // Drive / brake longitudinal force
      let driveForce = 0;
      const engineMag = (usingNitro ? 8200 : 4900) * this.engineForceMult;
      const topSpeed = (usingNitro ? 210 : 165) + this.maxSpeedBonusKmh;
      if (throttle > 0 && absKmh < topSpeed) {
        driveForce += throttle * engineMag;
      }
      if (brakeInput > 0) {
        if (wFwdVel > 0.6) {
          driveForce -= brakeInput * 6200;
        } else if (hasFuel && absKmh < 42) {
          driveForce -= brakeInput * 3200; // Reverse
        }
      }
      if (handbrake && !wm.front) {
        driveForce -= Math.sign(wFwdVel) * Math.min(Math.abs(wFwdVel) * 3200, 6800);
      }
      // Rolling drag
      driveForce -= wFwdVel * 145;

      const totalForce = new THREE.Vector3()
        .addScaledVector(this.upTmp, springForce)
        .addScaledVector(wFwd, driveForce)
        .addScaledVector(wRight, latForceMag);

      this.body.applyImpulseAtPoint(
        { x: totalForce.x * dt, y: totalForce.y * dt, z: totalForce.z * dt },
        { x: worldMount.x, y: worldMount.y, z: worldMount.z },
        true,
      );
    }

    // Subtle anti-roll stabilization when airborne or tilting heavily
    if (groundedWheels > 0 && this.upTmp.y < 0.96) {
      const stabilize = new THREE.Vector3().crossVectors(this.upTmp, new THREE.Vector3(0, 1, 0));
      this.body.applyTorqueImpulse(
        { x: stabilize.x * 2800 * dt, y: 0, z: stabilize.z * 2800 * dt },
        true,
      );
    }

    // Keep steering responsive at medium speed
    if (driverInside && groundedWheels >= 2 && Math.abs(forwardSpeed) > 1.2) {
      const yawBoost = -input.steer * Math.sign(forwardSpeed) * Math.min(Math.abs(forwardSpeed) / 14, 1) * (handbrake ? 2200 : 1200);
      this.body.applyTorqueImpulse({ x: 0, y: yawBoost * dt, z: 0 }, true);
    }

    // Horde weight bogging/drag (bullbar & armor reduce drag up to 65%)
    if (this.hordeDrag > 0.005) {
      const effDrag = this.hordeDrag * (1 - this.impactDamageReduction * 0.65);
      const damp = Math.max(0.76, 1 - effDrag * dt * 2.2);
      const lv = this.body.linvel();
      this.body.setLinvel({ x: lv.x * damp, y: lv.y, z: lv.z * damp }, true);
      this.hordeDrag = Math.max(0, this.hordeDrag - dt * 1.8);
    }

    this.lateralSlip = THREE.MathUtils.lerp(this.lateralSlip, maxSlip, dt * 10);
    this.wheelSpin += (forwardSpeed / this.wheelRadius) * dt;

    // Update wheel visual rotations (procedural fallback + GLB wheels)
    for (let i = 0; i < WHEEL_MOUNTS.length; i++) {
      const pivot = this.wheelVisuals[i];
      pivot.rotation.y = WHEEL_MOUNTS[i].front ? this.steerAngle : 0;
      const spinChild = pivot.children[0];
      if (spinChild) spinChild.rotation.x = this.wheelSpin;
    }
    for (const gw of this.gltfWheels) {
      gw.obj.rotation.order = 'YXZ';
      gw.obj.rotation.y = gw.baseRotY + (gw.front ? this.steerAngle : 0);
      gw.obj.rotation.x = -this.wheelSpin;
    }

    // Update light meshes & spotlights
    const lightInt = this.headlightsEnabled ? 22 + nightFactor * 48 : 0;
    for (const s of this.headLights) s.intensity = lightInt;
    this.headBulbMat.emissiveIntensity = this.headlightsEnabled ? 2.5 + nightFactor * 3.0 : 0.05;
    this.tailBulbMat.emissiveIntensity = this.isBraking || handbrake ? 4.2 : this.headlightsEnabled ? 1.4 : 0.15;

    // Safety floor if car somehow clips below map
    if (pos.y < -10) {
      this.teleportToSpawn();
    }

    this.syncVisual();
  }

  private syncVisual(): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.root.position.set(t.x, t.y, t.z);
    this.root.quaternion.set(r.x, r.y, r.z, r.w);
  }
}
