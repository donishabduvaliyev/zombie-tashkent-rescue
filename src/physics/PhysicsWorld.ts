import RAPIER from '@dimforge/rapier3d-compat';
import type { ColliderBox } from '../shared/chunkFormat';

// Collision group bitmasks (high 16 = membership, low 16 = filter)
export const GROUP_WORLD = 0x0001;
export const GROUP_VEHICLE = 0x0002;
export const GROUP_PLAYER = 0x0004;

export function makeGroups(membership: number, filter: number): number {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

export class PhysicsWorld {
  public readonly world: RAPIER.World;
  private readonly chunkBodies = new Map<string, RAPIER.RigidBody[]>();

  private constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    // Continuous flat ground slab so chunk seams never cause suspension snags
    const groundBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
    const groundDesc = RAPIER.ColliderDesc.cuboid(4000, 0.5, 4000)
      .setFriction(0.95)
      .setRestitution(0.05)
      .setCollisionGroups(makeGroups(GROUP_WORLD, GROUP_VEHICLE | GROUP_PLAYER));
    this.world.createCollider(groundDesc, groundBody);
  }

  public static async create(): Promise<PhysicsWorld> {
    await RAPIER.init();
    return new PhysicsWorld();
  }

  public step(dt: number): void {
    this.world.timestep = dt;
    this.world.step();
  }

  public addStaticBox(
    groupKey: string,
    cx: number,
    cz: number,
    hx: number,
    hz: number,
    height: number,
    yaw: number,
  ): void {
    const halfY = Math.max(height * 0.5, 1);
    const halfRot = yaw * 0.5;
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation(cx, halfY, cz)
        .setRotation({ x: 0, y: Math.sin(halfRot), z: 0, w: Math.cos(halfRot) }),
    );
    const colDesc = RAPIER.ColliderDesc.cuboid(hx, halfY, hz)
      .setFriction(0.4)
      .setRestitution(0.1)
      .setCollisionGroups(makeGroups(GROUP_WORLD, GROUP_VEHICLE | GROUP_PLAYER));
    this.world.createCollider(colDesc, body);

    let list = this.chunkBodies.get(groupKey);
    if (!list) {
      list = [];
      this.chunkBodies.set(groupKey, list);
    }
    list.push(body);
  }

  public registerChunkColliders(
    chunkKey: string,
    offsetX: number,
    offsetZ: number,
    boxes: ColliderBox[],
  ): void {
    this.removeChunkColliders(chunkKey);
    const bodies: RAPIER.RigidBody[] = [];
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const halfY = Math.max(b.height * 0.5, 1.5);
      const halfYaw = b.yaw * 0.5;
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed()
          .setTranslation(offsetX + b.x, halfY, offsetZ + b.z)
          .setRotation({ x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) }),
      );
      const colDesc = RAPIER.ColliderDesc.cuboid(b.hx, halfY, b.hz)
        .setFriction(0.45)
        .setRestitution(0.08)
        .setCollisionGroups(makeGroups(GROUP_WORLD, GROUP_VEHICLE | GROUP_PLAYER));
      this.world.createCollider(colDesc, body);
      bodies.push(body);
    }
    this.chunkBodies.set(chunkKey, bodies);
  }

  public removeChunkColliders(chunkKey: string): void {
    const list = this.chunkBodies.get(chunkKey);
    if (!list) return;
    for (const body of list) {
      this.world.removeRigidBody(body);
    }
    this.chunkBodies.delete(chunkKey);
  }

  public castRay(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
    filterMask = GROUP_WORLD,
  ): { hit: boolean; toi: number; nx: number; ny: number; nz: number } {
    const ray = new RAPIER.Ray({ x: ox, y: oy, z: oz }, { x: dx, y: dy, z: dz });
    const groups = makeGroups(GROUP_PLAYER, filterMask);
    const hit = this.world.castRayAndGetNormal(ray, maxDist, true, undefined, groups);
    if (!hit) return { hit: false, toi: maxDist, nx: 0, ny: 1, nz: 0 };
    return {
      hit: true,
      toi: hit.timeOfImpact,
      nx: hit.normal.x,
      ny: hit.normal.y,
      nz: hit.normal.z,
    };
  }

  public dispose(): void {
    this.chunkBodies.clear();
    this.world.free();
  }
}
