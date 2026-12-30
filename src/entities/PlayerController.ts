import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { loadGltf, type CharacterAssetConfig, type WeaponAssetConfig } from '../core/AssetLoader';
import type { InputSnapshot } from '../core/InputManager';
import type { WeaponId } from '../game/UpgradeSystem';
import { GROUP_PLAYER, GROUP_WORLD, PhysicsWorld, makeGroups } from '../physics/PhysicsWorld';

export interface PlayerTelemetry {
  hp: number;
  maxHp: number;
  staminaPct: number;
  sprinting: boolean;
  speedMs: number;
}

export class PlayerController {
  public readonly root = new THREE.Group();
  public readonly body: RAPIER.RigidBody;
  private readonly fallbackGroup = new THREE.Group();
  private readonly leftLeg: THREE.Mesh;
  private readonly rightLeg: THREE.Mesh;
  private readonly leftArm: THREE.Mesh;
  private readonly rightArm: THREE.Mesh;

  private mixer: THREE.AnimationMixer | null = null;
  private actions: Partial<Record<'idle' | 'walk' | 'run', THREE.AnimationAction>> = {};
  private currentAnim: 'idle' | 'walk' | 'run' = 'idle';

  private readonly weaponMount = new THREE.Group();
  private readonly weaponPivot = new THREE.Group();
  private readonly weaponModels: Partial<Record<WeaponId, THREE.Group>> = {};
  private readonly weaponMuzzles: Partial<Record<WeaponId, THREE.Object3D>> = {};
  private activeWeaponId: WeaponId = 'pistol';
  private recoilKick = 0;
  private meleeSwing = 0;
  private isAiming = false;

  private active = false;
  private hp = 100;
  private readonly maxHp = 100;
  private stamina = 100;
  private facingYaw = 0;
  private walkPhase = 0;
  private currentSpeed = 0;
  private jumpCooldown = 0;
  private readonly pTmp = new THREE.Vector3();

  constructor(
    private readonly physics: PhysicsWorld,
    scene: THREE.Scene,
  ) {
    this.root.name = 'player_survivor';

    this.body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(0, 1.5, 0)
        .lockRotations()
        .setLinearDamping(1.2)
        .setCanSleep(false),
    );
    const col = RAPIER.ColliderDesc.capsule(0.5, 0.34)
      .setFriction(0.0)
      .setRestitution(0.0)
      .setCollisionGroups(makeGroups(GROUP_PLAYER, GROUP_WORLD));
    physics.world.createCollider(col, this.body);
    this.body.setEnabled(false);

    // Clean articulated survivor fallback mesh (jacket, trousers, boots, backpack, head)
    const jacket = new THREE.MeshStandardMaterial({ color: '#39463b', roughness: 0.85 });
    const pants = new THREE.MeshStandardMaterial({ color: '#242930', roughness: 0.9 });
    const skin = new THREE.MeshStandardMaterial({ color: '#d8ad8a', roughness: 0.72 });
    const pack = new THREE.MeshStandardMaterial({ color: '#5c4b37', roughness: 0.9 });

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.28), jacket);
    torso.position.y = 0.24;
    torso.castShadow = true;
    this.fallbackGroup.add(torso);

    const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.42, 0.18), pack);
    backpack.position.set(0, 0.26, -0.22);
    backpack.castShadow = true;
    this.fallbackGroup.add(backpack);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), skin);
    head.position.y = 0.72;
    head.castShadow = true;
    this.fallbackGroup.add(head);

    const legGeo = new THREE.BoxGeometry(0.16, 0.62, 0.16);
    legGeo.translate(0, -0.31, 0);
    this.leftLeg = new THREE.Mesh(legGeo, pants);
    this.leftLeg.position.set(-0.12, -0.05, 0);
    this.leftLeg.castShadow = true;
    this.rightLeg = new THREE.Mesh(legGeo, pants);
    this.rightLeg.position.set(0.12, -0.05, 0);
    this.rightLeg.castShadow = true;
    this.fallbackGroup.add(this.leftLeg, this.rightLeg);

    const armGeo = new THREE.BoxGeometry(0.13, 0.54, 0.13);
    armGeo.translate(0, -0.24, 0);
    this.leftArm = new THREE.Mesh(armGeo, jacket);
    this.leftArm.position.set(-0.31, 0.5, 0);
    this.rightArm = new THREE.Mesh(armGeo, jacket);
    this.rightArm.position.set(0.31, 0.5, 0);
    this.fallbackGroup.add(this.leftArm, this.rightArm);
    this.weaponMount.add(this.weaponPivot);
    this.rightArm.add(this.weaponMount);
    this.weaponMount.position.set(0, -0.46, 0.14);
    this.root.add(this.fallbackGroup);

    // Subtle tactical rim fill behind/above survivor so head never glares under bloom
    const rimLight = new THREE.PointLight('#d8e8ff', 0.9, 8, 1.8);
    rimLight.position.set(0, 1.45, -1.1);
    this.root.add(rimLight);

    this.root.visible = false;
    scene.add(this.root);
  }

  public async loadModel(cfg?: CharacterAssetConfig): Promise<void> {
    if (!cfg?.modelUrl) return;
    try {
      const gltf = await loadGltf(cfg.modelUrl);
      const model = gltf.scene;
      model.scale.setScalar(cfg.scale ?? 1.0);
      if (cfg.flipZ) {
        model.rotation.y = Math.PI;
      }
      model.position.y = cfg.yOffset ?? -0.82;
      model.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });

      this.mixer = new THREE.AnimationMixer(model);
      for (const clip of gltf.animations) {
        const lower = clip.name.toLowerCase();
        if (lower.includes('idle')) this.actions.idle = this.mixer.clipAction(clip);
        else if (lower.includes('walk')) this.actions.walk = this.mixer.clipAction(clip);
        else if (lower.includes('run')) this.actions.run = this.mixer.clipAction(clip);
      }
      this.actions.idle?.play();
      this.currentAnim = 'idle';

      this.fallbackGroup.visible = false;
      this.root.add(model);
      model.updateMatrixWorld(true);

      // Attach weapon mount to Soldier.glb right hand bone (with inverse bone scale fix)
      let handBone: THREE.Object3D | undefined;
      model.traverse((obj) => {
        if (!handBone && (obj.name === 'mixamorig:RightHand' || /righthand$/i.test(obj.name))) {
          handBone = obj;
        }
      });
      if (handBone) {
        const ws = new THREE.Vector3();
        handBone.getWorldScale(ws);
        const inv = ws.x > 1e-4 ? 1.0 / ws.x : 1.0;
        handBone.add(this.weaponMount);
        this.weaponMount.scale.setScalar(inv);
        // Align grip into palm and point +Z forward out of the character's right hand
        this.weaponMount.position.set(0.0, 0.08 * inv, 0.02 * inv);
        this.weaponMount.rotation.set(Math.PI * 0.45, Math.PI, -Math.PI * 0.06);
      }
    } catch (err) {
      console.warn('Failed to load survivor GLB, keeping procedural fallback.', err);
    }
  }

  public async loadWeapons(weaponsCfg?: Record<string, WeaponAssetConfig>): Promise<void> {
    if (!weaponsCfg) return;
    const ids: WeaponId[] = ['crowbar', 'pistol', 'shotgun', 'rifle'];
    await Promise.all(
      ids.map(async (id) => {
        const cfg = weaponsCfg[id];
        if (!cfg?.modelUrl) return;
        try {
          const gltf = await loadGltf(cfg.modelUrl);
          const group = gltf.scene;
          group.scale.setScalar(cfg.scale ?? 1.0);
          if (cfg.offset) group.position.set(...cfg.offset);
          if (cfg.rotation) group.rotation.set(...cfg.rotation);
          let muzzle: THREE.Object3D | undefined;
          group.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              obj.castShadow = true;
              obj.receiveShadow = false;
            }
            if (obj.name === 'MuzzleSocket') muzzle = obj;
          });
          group.visible = id === this.activeWeaponId;
          this.weaponPivot.add(group);
          this.weaponModels[id] = group;
          if (muzzle) this.weaponMuzzles[id] = muzzle;
        } catch (err) {
          console.warn(`Failed to load weapon model ${id}`, err);
        }
      }),
    );
  }

  public setActiveWeapon(id: WeaponId): void {
    this.activeWeaponId = id;
    (Object.keys(this.weaponModels) as WeaponId[]).forEach((k) => {
      const m = this.weaponModels[k];
      if (m) m.visible = k === id;
    });
  }

  public triggerWeaponKick(isMelee: boolean): void {
    if (isMelee) {
      this.meleeSwing = 1.0;
    } else {
      this.recoilKick = Math.min(1.0, this.recoilKick + 0.72);
    }
  }

  public getWeaponMuzzleWorldPos(out: THREE.Vector3): boolean {
    const m = this.weaponMuzzles[this.activeWeaponId];
    if (!m || !this.active) return false;
    this.root.updateMatrixWorld(true);
    m.getWorldPosition(out);
    return true;
  }

  public updateAnimation(dt: number): void {
    if (!this.active) return;
    if (this.mixer) {
      const next: 'idle' | 'walk' | 'run' =
        this.currentSpeed > 5.8 ? 'run' : this.currentSpeed > 0.35 ? 'walk' : 'idle';
      if (next !== this.currentAnim) {
        const from = this.actions[this.currentAnim];
        const to = this.actions[next];
        if (to) {
          to.reset().fadeIn(0.18).play();
          from?.fadeOut(0.18);
        }
        this.currentAnim = next;
      }
      this.mixer.update(dt);
    }

    // Smooth weapon recoil kick / crowbar swing decay
    if (this.recoilKick > 0) this.recoilKick = Math.max(0, this.recoilKick - dt * 5.8);
    if (this.meleeSwing > 0) this.meleeSwing = Math.max(0, this.meleeSwing - dt * 4.2);

    const aimLift = this.isAiming ? -0.18 : 0.0;
    const kickPitch = -this.recoilKick * 0.32 + Math.sin(this.meleeSwing * Math.PI) * 1.1;
    this.weaponPivot.rotation.set(aimLift + kickPitch, 0, 0);
    this.weaponPivot.position.set(0, this.recoilKick * 0.025, -this.recoilKick * 0.06);
  }

  public isActive(): boolean {
    return this.active;
  }

  public getPosition(): THREE.Vector3 {
    const t = this.body.translation();
    return this.pTmp.set(t.x, t.y, t.z);
  }

  public getYaw(): number {
    return this.facingYaw;
  }

  public takeDamage(amount: number): boolean {
    this.hp = Math.max(0, this.hp - amount);
    return this.hp <= 0;
  }

  public heal(amount: number): void {
    this.hp = Math.min(this.maxHp, this.hp + amount);
  }

  public resetHealth(): void {
    this.hp = this.maxHp;
    this.stamina = 100;
  }

  public getTelemetry(): PlayerTelemetry {
    return {
      hp: Math.round(this.hp),
      maxHp: this.maxHp,
      staminaPct: Math.round(this.stamina),
      sprinting: this.currentSpeed > 6.0,
      speedMs: this.currentSpeed,
    };
  }

  public exitVehicle(carPos: THREE.Vector3, carQuat: THREE.Quaternion): void {
    // Prefer driver door (-X side), fall back to passenger side (+X) if blocked
    const leftOffset = new THREE.Vector3(-2.15, 0.4, 0).applyQuaternion(carQuat);
    const rightOffset = new THREE.Vector3(2.15, 0.4, 0).applyQuaternion(carQuat);
    const hitLeft = this.physics.castRay(
      carPos.x,
      carPos.y + 0.5,
      carPos.z,
      leftOffset.x / 2.15,
      0,
      leftOffset.z / 2.15,
      2.3,
      GROUP_WORLD,
    );
    const spawnOffset = hitLeft.hit ? rightOffset : leftOffset;

    this.body.setTranslation(
      { x: carPos.x + spawnOffset.x, y: 1.05, z: carPos.z + spawnOffset.z },
      true,
    );
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setEnabled(true);
    this.active = true;
    this.root.visible = true;
    this.syncVisual();
  }

  public enterVehicle(): void {
    this.active = false;
    this.body.setEnabled(false);
    this.root.visible = false;
  }

  public fixedUpdate(dt: number, input: InputSnapshot, cameraYaw: number): void {
    if (!this.active) return;

    const pos = this.body.translation();
    const vel = this.body.linvel();
    const forward = new THREE.Vector3(-Math.sin(cameraYaw), 0, -Math.cos(cameraYaw));
    const right = new THREE.Vector3(Math.cos(cameraYaw), 0, -Math.sin(cameraYaw));

    const moveDir = new THREE.Vector3()
      .addScaledVector(forward, input.moveZ)
      .addScaledVector(right, input.moveX);
    const moving = moveDir.lengthSq() > 0.01;
    if (moving) moveDir.normalize();

    const wantSprint = input.sprint && moving && this.stamina > 2 && !input.crouch;
    if (wantSprint) {
      this.stamina = Math.max(0, this.stamina - dt * 22);
    } else {
      this.stamina = Math.min(100, this.stamina + dt * 15);
    }

    const maxSpeed = input.crouch ? 2.6 : wantSprint ? 8.2 : 5.0;
    const targetVx = moveDir.x * maxSpeed;
    const targetVz = moveDir.z * maxSpeed;
    const lerp = Math.min(dt * 12, 1);

    let nextVy = vel.y;
    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
    const groundHit = this.physics.castRay(pos.x, pos.y, pos.z, 0, -1, 0, 1.05, GROUP_WORLD);
    if (input.jump && groundHit.hit && this.jumpCooldown <= 0) {
      nextVy = 5.8;
      this.jumpCooldown = 0.45;
    }

    this.body.setLinvel(
      {
        x: THREE.MathUtils.lerp(vel.x, targetVx, lerp),
        y: nextVy,
        z: THREE.MathUtils.lerp(vel.z, targetVz, lerp),
      },
      true,
    );

    this.isAiming = input.aim;
    if (moving) {
      const targetYaw = Math.atan2(moveDir.x, moveDir.z);
      let diff = targetYaw - this.facingYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.facingYaw += diff * Math.min(dt * 12, 1);
    } else if (input.aim) {
      this.facingYaw = cameraYaw + Math.PI;
    }

    this.currentSpeed = Math.hypot(vel.x, vel.z);
    if (this.currentSpeed > 0.35) {
      this.walkPhase += dt * (wantSprint ? 13 : 8.5);
      const swing = Math.sin(this.walkPhase) * (wantSprint ? 0.65 : 0.42);
      this.leftLeg.rotation.x = swing;
      this.rightLeg.rotation.x = -swing;
      this.leftArm.rotation.x = -swing * 0.8;
      this.rightArm.rotation.x = swing * 0.8;
    } else {
      this.leftLeg.rotation.x *= 0.8;
      this.rightLeg.rotation.x *= 0.8;
      this.leftArm.rotation.x *= 0.8;
      this.rightArm.rotation.x *= 0.8;
    }

    this.syncVisual();
  }

  private syncVisual(): void {
    const t = this.body.translation();
    this.root.position.set(t.x, t.y - 0.14, t.z);
    this.root.rotation.y = this.facingYaw;
  }
}
