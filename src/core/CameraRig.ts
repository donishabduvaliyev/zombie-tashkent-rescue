import * as THREE from 'three';
import type { InputSnapshot } from './InputManager';
import { GROUP_WORLD, type PhysicsWorld } from '../physics/PhysicsWorld';

export type DriveCameraMode = 'chase' | 'hood' | 'cockpit';

export class CameraRig {
  public driveMode: DriveCameraMode = 'chase';
  public yaw = Math.PI;
  public pitch = 0.22;

  private orbitOffset = 0;
  private orbitIdleTimer = 0;
  private readonly currentPos = new THREE.Vector3(0, 8, 16);
  private readonly currentLook = new THREE.Vector3(0, 1, 0);

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly physics: PhysicsWorld,
  ) {}

  public cycleDriveMode(): DriveCameraMode {
    if (this.driveMode === 'chase') this.driveMode = 'hood';
    else if (this.driveMode === 'hood') this.driveMode = 'cockpit';
    else this.driveMode = 'chase';
    return this.driveMode;
  }

  public getDriveModeLabel(): string {
    return this.driveMode === 'chase' ? 'Chase' : this.driveMode === 'hood' ? 'Hood' : 'Cockpit';
  }

  public updateDriving(
    dt: number,
    input: InputSnapshot,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    speedKmh: number,
  ): void {
    if (Math.abs(input.lookDX) > 0.0005 || Math.abs(input.lookDY) > 0.0005) {
      this.orbitOffset -= input.lookDX;
      this.pitch = THREE.MathUtils.clamp(this.pitch + input.lookDY * 0.7, 0.06, 0.85);
      this.orbitIdleTimer = 2.0;
    } else if (this.orbitIdleTimer > 0) {
      this.orbitIdleTimer -= dt;
    } else {
      this.orbitOffset = THREE.MathUtils.lerp(this.orbitOffset, 0, Math.min(dt * 3.5, 1));
    }

    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(carQuat).normalize();
    this.yaw = Math.atan2(fwd.x, fwd.z) + Math.PI;

    if (this.driveMode === 'hood') {
      const mount = new THREE.Vector3(0, 0.56, 1.38).applyQuaternion(carQuat).add(carPos);
      const look = new THREE.Vector3(0, 0.36, 28).applyQuaternion(carQuat).add(carPos);
      this.camera.position.copy(mount);
      this.camera.lookAt(look);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 64 + Math.min(speedKmh / 14, 10), dt * 6);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.driveMode === 'cockpit') {
      // Clear forward dash/windshield framing for sculpted GLB cars
      const mount = new THREE.Vector3(-0.34, 0.62, 0.72).applyQuaternion(carQuat).add(carPos);
      const look = new THREE.Vector3(-0.08, 0.42, 24).applyQuaternion(carQuat).add(carPos);
      this.camera.position.copy(mount);
      this.camera.lookAt(look);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 68, dt * 6);
      this.camera.updateProjectionMatrix();
      return;
    }

    // GTA-style spring-damped Chase Cam with wall-clip raycast
    const dist = 7.4 + Math.min(speedKmh / 65, 2.2);
    const height = 2.5 + this.pitch * 3.2;
    const baseYaw = Math.atan2(fwd.x, fwd.z) + this.orbitOffset;
    const backDir = new THREE.Vector3(-Math.sin(baseYaw), 0, -Math.cos(baseYaw));

    const pivot = new THREE.Vector3(carPos.x, carPos.y + 1.45, carPos.z);
    const desiredPos = new THREE.Vector3(
      pivot.x + backDir.x * dist,
      pivot.y + height - 0.55,
      pivot.z + backDir.z * dist,
    );

    const rayVec = desiredPos.clone().sub(pivot);
    const rayLen = rayVec.length();
    const hit = this.physics.castRay(
      pivot.x,
      pivot.y,
      pivot.z,
      rayVec.x / rayLen,
      rayVec.y / rayLen,
      rayVec.z / rayLen,
      rayLen,
      GROUP_WORLD,
    );
    if (hit.hit) {
      const safeDist = Math.max(1.8, hit.toi - 0.5);
      desiredPos.copy(pivot).addScaledVector(rayVec.normalize(), safeDist);
    }

    const posLerp = 1 - Math.exp(-dt * 9.5);
    this.currentPos.lerp(desiredPos, posLerp);
    const desiredLook = new THREE.Vector3(carPos.x + fwd.x * 4.2, carPos.y + 0.95, carPos.z + fwd.z * 4.2);
    this.currentLook.lerp(desiredLook, 1 - Math.exp(-dt * 12));

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 60 + Math.min(speedKmh / 10, 14), dt * 5);
    this.camera.updateProjectionMatrix();
  }

  public updateOnFoot(dt: number, input: InputSnapshot, playerPos: THREE.Vector3): void {
    this.yaw -= input.lookDX;
    this.pitch = THREE.MathUtils.clamp(this.pitch + input.lookDY, -0.55, 0.95);

    const shoulderOffset = input.aim ? 0.72 : 0.52;
    const dist = input.aim ? 2.65 : 4.2;
    const pivot = new THREE.Vector3(playerPos.x, playerPos.y + (input.aim ? 1.34 : 1.48), playerPos.z);

    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    pivot.addScaledVector(right, shoulderOffset);

    const back = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch),
    );
    const desiredPos = pivot.clone().addScaledVector(back, dist);
    const rayVec = desiredPos.clone().sub(pivot);
    const rayLen = rayVec.length();
    const hit = this.physics.castRay(
      pivot.x,
      pivot.y,
      pivot.z,
      rayVec.x / rayLen,
      rayVec.y / rayLen,
      rayVec.z / rayLen,
      rayLen,
      GROUP_WORLD,
    );
    if (hit.hit) {
      desiredPos.copy(pivot).addScaledVector(rayVec.normalize(), Math.max(0.6, hit.toi - 0.35));
    }

    const lookAt = pivot.clone().addScaledVector(back, -18);
    this.currentPos.lerp(desiredPos, 1 - Math.exp(-dt * 18));
    this.currentLook.lerp(lookAt, 1 - Math.exp(-dt * 22));
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, input.aim ? 52 : 62, dt * 10);
    this.camera.updateProjectionMatrix();
  }
}
