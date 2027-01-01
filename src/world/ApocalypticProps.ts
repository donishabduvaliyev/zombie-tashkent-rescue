import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { CityChunkManifest } from '../shared/chunkFormat';
import type { NavGraph } from '../shared/navGraph';
import { GROUP_WORLD, PhysicsWorld, makeGroups } from '../physics/PhysicsWorld';

export interface BarrelExplosionEvent {
  x: number;
  z: number;
  radius: number;
}

export interface PileupAnchor {
  x: number;
  z: number;
  yaw: number;
}

interface FuelBarrel {
  x: number;
  z: number;
  exploded: boolean;
  chainTimer: number;
}

interface FireballFx {
  active: boolean;
  x: number;
  y: number;
  z: number;
  age: number;
  maxAge: number;
}

/**
 * Instanced apocalyptic road props flanking multi-car pileups:
 * - Concrete military jersey barricades with static Rapier colliders
 * - Explosive red fuel barrels (shoot or ram > 22 km/h to chain-detonate)
 * - Shared fireball / shockwave / scorch decal FX pools (zero per-barrel lights)
 */
export class ApocalypticProps {
  private readonly root = new THREE.Group();
  private readonly barrels: FuelBarrel[] = [];
  private barrelBodyMesh: THREE.InstancedMesh | null = null;
  private barrelStripeMesh: THREE.InstancedMesh | null = null;
  private scorchMesh: THREE.InstancedMesh | null = null;
  private scorchCount = 0;
  private readonly maxScorches = 48;

  private readonly fireballs: FireballFx[] = [];
  private readonly fireballMesh: THREE.InstancedMesh;
  private readonly shockMesh: THREE.Mesh;
  private readonly shockMat: THREE.MeshBasicMaterial;
  private shockAge = 99;
  private readonly flashLight: THREE.PointLight;
  private flashTimer = 0;

  private readonly dummy = new THREE.Object3D();
  private barricadesCount = 0;

  constructor(
    scene: THREE.Scene,
    private readonly physics: PhysicsWorld,
    private readonly manifest: CityChunkManifest,
    private readonly navGraph: NavGraph,
  ) {
    this.root.name = 'apocalyptic_props';
    scene.add(this.root);

    const fbGeo = new THREE.SphereGeometry(1.0, 10, 8);
    const fbMat = new THREE.MeshBasicMaterial({
      color: '#ff7a18',
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.fireballMesh = new THREE.InstancedMesh(fbGeo, fbMat, 18);
    this.fireballMesh.frustumCulled = false;
    this.root.add(this.fireballMesh);
    for (let i = 0; i < 18; i++) {
      this.fireballs.push({ active: false, x: 0, y: -100, z: 0, age: 0, maxAge: 0.65 });
      this.dummy.position.set(0, -100, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.fireballMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.fireballMesh.instanceMatrix.needsUpdate = true;

    this.shockMat = new THREE.MeshBasicMaterial({
      color: '#ffbf52',
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.shockMesh = new THREE.Mesh(new THREE.RingGeometry(0.6, 1.0, 28), this.shockMat);
    this.shockMesh.rotation.x = -Math.PI / 2;
    this.shockMesh.position.y = 0.16;
    this.shockMesh.visible = false;
    this.root.add(this.shockMesh);

    this.flashLight = new THREE.PointLight('#ff8a2b', 0, 32, 1.6);
    this.root.add(this.flashLight);
  }

  private isSafeFromClearZones(x: number, z: number): boolean {
    if (Math.hypot(x - this.manifest.safeGarage.x, z - this.manifest.safeGarage.z) < 42) return false;
    if (Math.hypot(x - this.manifest.spawnPoint.x, z - this.manifest.spawnPoint.z) < 42) return false;
    for (const lm of this.manifest.heroLandmarks) {
      if (Math.hypot(x - lm.x, z - lm.z) < 26) return false;
    }
    return true;
  }

  private buildJerseyBarrierGeometry(): THREE.BufferGeometry {
    // Classic trapezoidal concrete jersey barricade (2.4m wide, 0.92m tall)
    const shape = new THREE.Shape();
    shape.moveTo(-0.34, 0);
    shape.lineTo(0.34, 0);
    shape.lineTo(0.24, 0.28);
    shape.lineTo(0.14, 0.92);
    shape.lineTo(-0.14, 0.92);
    shape.lineTo(-0.24, 0.28);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth: 2.35, bevelEnabled: false });
    geo.translate(0, 0, -1.175);
    geo.rotateY(Math.PI / 2); // Align width along X
    geo.computeVertexNormals();
    return geo;
  }

  public populateFromPileups(anchors: PileupAnchor[]): void {
    const barricadeTransforms: Array<{ x: number; z: number; yaw: number }> = [];
    const barrelPositions: Array<{ x: number; z: number }> = [];

    // Seed deterministic pseudo-random from anchor count
    let seed = 918273;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    // Place 2 angled jersey barricades flanking one side of ~22 pileups (never sealing slalom lane)
    const selected = anchors.slice(0, 22);
    for (let i = 0; i < selected.length; i++) {
      const a = selected[i];
      const cosY = Math.cos(a.yaw);
      const sinY = Math.sin(a.yaw);
      const side = i % 2 === 0 ? 1 : -1;

      for (let b = 0; b < 2; b++) {
        const lat = side * (3.9 + b * 2.5);
        const lon = (b === 0 ? -4.2 : -5.1) + (rand() - 0.5) * 1.0;
        const bx = a.x + cosY * lat + sinY * lon;
        const bz = a.z - sinY * lat + cosY * lon;
        if (!this.isSafeFromClearZones(bx, bz)) continue;
        if (this.physics.castRay(bx, 45, bz, 0, -1, 0, 44.5, GROUP_WORLD).hit) continue;
        barricadeTransforms.push({ x: bx, z: bz, yaw: a.yaw + side * 0.22 });
      }

      // 1-2 explosive fuel barrels beside each pileup cluster
      const barrelLat = side * (2.6 + rand() * 1.6);
      const barrelLon = 3.2 + rand() * 2.6;
      const fx = a.x + cosY * barrelLat + sinY * barrelLon;
      const fz = a.z - sinY * barrelLat + cosY * barrelLon;
      if (this.isSafeFromClearZones(fx, fz) && !this.physics.castRay(fx, 45, fz, 0, -1, 0, 44.5, GROUP_WORLD).hit) {
        barrelPositions.push({ x: fx, z: fz });
        if (barrelPositions.length < 36 && rand() < 0.65) {
          const fx2 = fx + (rand() - 0.5) * 2.4;
          const fz2 = fz + (rand() - 0.5) * 2.4;
          if (Math.hypot(fx2 - fx, fz2 - fz) > 1.0 && this.isSafeFromClearZones(fx2, fz2)) {
            barrelPositions.push({ x: fx2, z: fz2 });
          }
        }
      }
    }

    // Fill remaining barrels up to 36 at major intersections across Tashkent
    const roadNodes = this.navGraph.nodes.filter((n) => Math.hypot(n.x, n.z) < 520 && this.isSafeFromClearZones(n.x, n.z));
    for (let attempt = 0; attempt < roadNodes.length && barrelPositions.length < 36; attempt++) {
      const n = roadNodes[Math.floor(rand() * roadNodes.length)];
      if (!n) continue;
      const bx = n.x + (rand() > 0.5 ? 1 : -1) * 3.8;
      const bz = n.z + (rand() > 0.5 ? 1 : -1) * 3.8;
      if (!this.isSafeFromClearZones(bx, bz)) continue;
      if (barrelPositions.some((p) => Math.hypot(p.x - bx, p.z - bz) < 18)) continue;
      if (this.physics.castRay(bx, 45, bz, 0, -1, 0, 44.5, GROUP_WORLD).hit) continue;
      barrelPositions.push({ x: bx, z: bz });
    }

    // Instantiate Jersey Barricades + yellow/black hazard top stripes + Rapier static colliders
    if (barricadeTransforms.length > 0) {
      const bGeo = this.buildJerseyBarrierGeometry();
      const bMat = new THREE.MeshStandardMaterial({ color: '#9ca098', roughness: 0.92, metalness: 0.04 });
      const bMesh = new THREE.InstancedMesh(bGeo, bMat, barricadeTransforms.length);
      bMesh.castShadow = false;
      bMesh.receiveShadow = true;

      const sGeo = new THREE.BoxGeometry(2.26, 0.14, 0.3);
      const sMat = new THREE.MeshStandardMaterial({ color: '#e5b126', roughness: 0.65, metalness: 0.1 });
      const sMesh = new THREE.InstancedMesh(sGeo, sMat, barricadeTransforms.length);
      sMesh.castShadow = false;

      for (let i = 0; i < barricadeTransforms.length; i++) {
        const bt = barricadeTransforms[i];
        this.dummy.position.set(bt.x, 0, bt.z);
        this.dummy.rotation.set(0, bt.yaw, 0);
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        bMesh.setMatrixAt(i, this.dummy.matrix);

        this.dummy.position.set(bt.x, 0.82, bt.z);
        this.dummy.updateMatrix();
        sMesh.setMatrixAt(i, this.dummy.matrix);

        const half = bt.yaw * 0.5;
        const desc = RAPIER.ColliderDesc.cuboid(1.18, 0.46, 0.32)
          .setTranslation(bt.x, 0.46, bt.z)
          .setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) })
          .setCollisionGroups(makeGroups(GROUP_WORLD, 0xffff));
        this.physics.world.createCollider(desc);
      }
      bMesh.instanceMatrix.needsUpdate = true;
      sMesh.instanceMatrix.needsUpdate = true;
      this.root.add(bMesh, sMesh);
      this.barricadesCount = barricadeTransforms.length;
    }

    // Scorch decal pool (populated on explosions)
    const scGeo = new THREE.CircleGeometry(2.8, 16);
    scGeo.rotateX(-Math.PI / 2);
    const scMat = new THREE.MeshBasicMaterial({
      color: '#111111',
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    this.scorchMesh = new THREE.InstancedMesh(scGeo, scMat, this.maxScorches);
    this.scorchMesh.frustumCulled = false;
    for (let i = 0; i < this.maxScorches; i++) {
      this.dummy.position.set(0, -100, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.scorchMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.scorchMesh.instanceMatrix.needsUpdate = true;
    this.root.add(this.scorchMesh);

    // Instantiate Explosive Red Fuel Barrels
    if (barrelPositions.length > 0) {
      const bodyGeo = new THREE.CylinderGeometry(0.36, 0.36, 1.08, 12);
      const bodyMat = new THREE.MeshStandardMaterial({
        color: '#c92323',
        roughness: 0.45,
        metalness: 0.35,
      });
      this.barrelBodyMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, barrelPositions.length);
      this.barrelBodyMesh.castShadow = false;
      this.barrelBodyMesh.receiveShadow = true;

      const stripeGeo = new THREE.CylinderGeometry(0.372, 0.372, 0.14, 12);
      const stripeMat = new THREE.MeshStandardMaterial({
        color: '#facc15',
        roughness: 0.5,
        metalness: 0.2,
      });
      this.barrelStripeMesh = new THREE.InstancedMesh(stripeGeo, stripeMat, barrelPositions.length);
      this.barrelStripeMesh.castShadow = false;

      for (let i = 0; i < barrelPositions.length; i++) {
        const bp = barrelPositions[i];
        this.barrels.push({ x: bp.x, z: bp.z, exploded: false, chainTimer: -1 });
        this.dummy.position.set(bp.x, 0.54, bp.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        this.barrelBodyMesh.setMatrixAt(i, this.dummy.matrix);
        this.barrelStripeMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.barrelBodyMesh.instanceMatrix.needsUpdate = true;
      this.barrelStripeMesh.instanceMatrix.needsUpdate = true;
      this.root.add(this.barrelBodyMesh, this.barrelStripeMesh);
    }

    console.log(
      `[apocalyptic-props] spawned ${this.barricadesCount} jersey barricades & ${this.barrels.length} explosive barrels`,
    );
  }

  public getBarrelCount(): number {
    let c = 0;
    for (const b of this.barrels) if (!b.exploded) c++;
    return c;
  }

  public raycastBarrel(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
  ): { index: number; dist: number; hitPoint: THREE.Vector3 } | null {
    let best: { index: number; dist: number; hitPoint: THREE.Vector3 } | null = null;
    let bestDist = maxDist;

    for (let i = 0; i < this.barrels.length; i++) {
      const b = this.barrels[i];
      if (b.exploded) continue;
      // Bounding sphere around barrel center (r = 0.55m for crisp shootability)
      const cx = b.x;
      const cy = 0.58;
      const cz = b.z;
      const r = 0.55;
      const ocx = origin.x - cx;
      const ocy = origin.y - cy;
      const ocz = origin.z - cz;
      const hb = ocx * dir.x + ocy * dir.y + ocz * dir.z;
      const hc = ocx * ocx + ocy * ocy + ocz * ocz - r * r;
      const disc = hb * hb - hc;
      if (disc < 0) continue;
      const t = -hb - Math.sqrt(disc);
      if (t > 0.2 && t < bestDist) {
        bestDist = t;
        best = { index: i, dist: t, hitPoint: origin.clone().addScaledVector(dir, t) };
      }
    }
    return best;
  }

  public detonateBarrel(index: number): BarrelExplosionEvent | null {
    const b = this.barrels[index];
    if (!b || b.exploded) return null;
    b.exploded = true;
    b.chainTimer = -1;

    // Hide barrel instance
    if (this.barrelBodyMesh && this.barrelStripeMesh) {
      this.dummy.position.set(0, -100, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.barrelBodyMesh.setMatrixAt(index, this.dummy.matrix);
      this.barrelStripeMesh.setMatrixAt(index, this.dummy.matrix);
      this.barrelBodyMesh.instanceMatrix.needsUpdate = true;
      this.barrelStripeMesh.instanceMatrix.needsUpdate = true;
    }

    // Add persistent ground scorch decal
    if (this.scorchMesh && this.scorchCount < this.maxScorches) {
      this.dummy.position.set(b.x, 0.035, b.z);
      this.dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
      this.dummy.scale.setScalar(0.95 + Math.random() * 0.45);
      this.dummy.updateMatrix();
      this.scorchMesh.setMatrixAt(this.scorchCount++, this.dummy.matrix);
      this.scorchMesh.instanceMatrix.needsUpdate = true;
    }

    // Fireball burst pool
    let spawned = 0;
    for (const fb of this.fireballs) {
      if (fb.active) continue;
      fb.active = true;
      fb.x = b.x + (Math.random() - 0.5) * 1.8;
      fb.y = 0.6 + Math.random() * 1.2;
      fb.z = b.z + (Math.random() - 0.5) * 1.8;
      fb.age = 0;
      fb.maxAge = 0.48 + Math.random() * 0.28;
      spawned++;
      if (spawned >= 4) break;
    }

    // Shockwave ring + temporary flash light
    this.shockMesh.position.set(b.x, 0.22, b.z);
    this.shockMesh.scale.setScalar(0.5);
    this.shockMesh.visible = true;
    this.shockAge = 0;
    this.flashLight.position.set(b.x, 2.2, b.z);
    this.flashLight.intensity = 28;
    this.flashTimer = 0.42;

    // Queue chain detonation for nearby unexploded barrels (11m radius)
    for (let j = 0; j < this.barrels.length; j++) {
      const other = this.barrels[j];
      if (other.exploded || other.chainTimer >= 0) continue;
      if (Math.hypot(other.x - b.x, other.z - b.z) <= 11) {
        other.chainTimer = 0.22 + Math.random() * 0.14;
      }
    }

    return { x: b.x, z: b.z, radius: 14 };
  }

  public update(
    dt: number,
    carPos: THREE.Vector3,
    carSpeedKmh: number,
    onExplosion: (ev: BarrelExplosionEvent) => void,
  ): void {
    // Check car ramming & queued chain reactions
    for (let i = 0; i < this.barrels.length; i++) {
      const b = this.barrels[i];
      if (b.exploded) continue;
      if (b.chainTimer >= 0) {
        b.chainTimer -= dt;
        if (b.chainTimer <= 0) {
          const ev = this.detonateBarrel(i);
          if (ev) onExplosion(ev);
          continue;
        }
      }
      if (carSpeedKmh > 22 && Math.hypot(carPos.x - b.x, carPos.z - b.z) < 2.25) {
        const ev = this.detonateBarrel(i);
        if (ev) onExplosion(ev);
      }
    }

    // Animate fireball spheres
    let dirtyFb = false;
    for (let i = 0; i < this.fireballs.length; i++) {
      const fb = this.fireballs[i];
      if (!fb.active) continue;
      dirtyFb = true;
      fb.age += dt;
      if (fb.age >= fb.maxAge) {
        fb.active = false;
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0.001);
      } else {
        const t = fb.age / fb.maxAge;
        this.dummy.position.set(fb.x, fb.y + t * 3.8, fb.z);
        this.dummy.scale.setScalar((0.6 + t * 3.4) * (1 - t * 0.45));
      }
      this.dummy.updateMatrix();
      this.fireballMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (dirtyFb) this.fireballMesh.instanceMatrix.needsUpdate = true;

    // Shockwave ring
    if (this.shockAge < 0.55) {
      this.shockAge += dt;
      const t = Math.min(1, this.shockAge / 0.55);
      this.shockMesh.scale.setScalar(0.8 + t * 14);
      this.shockMat.opacity = (1 - t) * 0.72;
      if (t >= 1) this.shockMesh.visible = false;
    }

    // Flash light decay
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      this.flashLight.intensity = Math.max(0, (this.flashTimer / 0.42) * 28);
    }
  }
}
