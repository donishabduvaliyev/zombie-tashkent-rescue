import * as THREE from 'three';
import type { PoiConfig } from '../shared/chunkFormat';
import type { LootPayload } from '../game/GameLoopState';

export interface LootCrate {
  id: string;
  name: string;
  x: number;
  z: number;
  looted: boolean;
  mesh: THREE.Group;
  ring: THREE.Mesh;
  payload: LootPayload;
}

export class LootZoneManager {
  public readonly crates: LootCrate[] = [];
  private readonly root = new THREE.Group();
  private pulseTime = 0;

  constructor(scene: THREE.Scene, lootZones: PoiConfig[]) {
    this.root.name = 'loot_crates';

    const boxGeo = new THREE.BoxGeometry(1.5, 0.85, 0.95);
    const bandGeo = new THREE.BoxGeometry(1.54, 0.16, 0.99);
    const ringGeo = new THREE.RingGeometry(1.8, 2.35, 28);
    ringGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < lootZones.length; i++) {
      const lz = lootZones[i];
      const group = new THREE.Group();
      const boxMat = new THREE.MeshStandardMaterial({ color: '#47553b', roughness: 0.72, metalness: 0.2 });
      const bandMat = new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: new THREE.Color('#f59e0b'),
        emissiveIntensity: 0.7,
        roughness: 0.3,
      });
      const ringMat = new THREE.MeshBasicMaterial({
        color: '#f59e0b',
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      });

      const box = new THREE.Mesh(boxGeo, boxMat);
      box.position.y = 0.43;
      box.castShadow = true;
      const band = new THREE.Mesh(bandGeo, bandMat);
      band.position.y = 0.56;
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.y = 0.12;

      group.add(box, band, ring);
      group.position.set(lz.x, 0, lz.z);
      this.root.add(group);

      const isFuel = lz.name.toLowerCase().includes('fuel') || lz.name.toLowerCase().includes('garage');
      const isMed = lz.name.toLowerCase().includes('med');
      const isHigh = lz.name.toLowerCase().includes('convoy') || lz.name.toLowerCase().includes('checkpoint');

      this.crates.push({
        id: lz.id,
        name: lz.name,
        x: lz.x,
        z: lz.z,
        looted: false,
        mesh: group,
        ring,
        payload: {
          scrap: isHigh ? 42 : 24 + (i % 3) * 6,
          medkits: isMed ? 2 : i % 2 === 0 ? 1 : 0,
          fuelCans: isFuel ? 2 : i % 3 === 0 ? 1 : 0,
          pistolAmmo: 16,
          shotgunAmmo: isHigh ? 10 : 6,
          rifleAmmo: isHigh ? 32 : 16,
        },
      });
    }

    scene.add(this.root);
  }

  public getNearestAvailable(x: number, z: number, maxDist = 5.5): LootCrate | null {
    let best: LootCrate | null = null;
    let bestD = maxDist;
    for (const c of this.crates) {
      if (c.looted) continue;
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  public collect(crate: LootCrate): LootPayload {
    crate.looted = true;
    crate.mesh.visible = false;
    return crate.payload;
  }

  public respawnAll(): void {
    for (const c of this.crates) {
      c.looted = false;
      c.mesh.visible = true;
    }
  }

  public update(dt: number): void {
    this.pulseTime += dt * 3.0;
    const s = 0.9 + Math.sin(this.pulseTime) * 0.14;
    for (const c of this.crates) {
      if (c.looted) continue;
      c.ring.scale.set(s, 1, s);
    }
  }
}
