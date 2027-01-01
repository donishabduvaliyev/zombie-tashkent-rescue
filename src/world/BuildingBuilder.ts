import * as THREE from 'three';
import { Tree } from '@dgreenheck/ez-tree';
import { FacadeStyle, PropKind, type ChunkData } from '../shared/chunkFormat';
import type { MaterialLibrary } from './ProceduralTextures';

interface GeomAcc {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

function makeAcc(): GeomAcc {
  return { positions: [], normals: [], uvs: [], colors: [], indices: [] };
}

function toGeometry(acc: GeomAcc, withColors = false): THREE.BufferGeometry | null {
  if (acc.indices.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(acc.positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(acc.normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uvs, 2));
  if (withColors) {
    g.setAttribute('color', new THREE.Float32BufferAttribute(acc.colors, 3));
  }
  g.setIndex(acc.indices);
  g.computeBoundingSphere();
  return g;
}

function appendQuad(
  acc: GeomAcc,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  dx: number, dy: number, dz: number,
  nx: number, ny: number, nz: number,
  u0: number, v0: number, u1: number, v1: number,
  cr = 1, cg = 1, cb = 1,
): void {
  const k = acc.positions.length / 3;
  acc.positions.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
  acc.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
  acc.uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
  acc.colors.push(cr, cg, cb, cr, cg, cb, cr, cg, cb, cr, cg, cb);
  acc.indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
}

function appendBox(
  acc: GeomAcc,
  cx: number, cy: number, cz: number,
  sx: number, sy: number, sz: number,
): void {
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  // +Z, -Z, +X, -X, +Y
  appendQuad(acc, cx - hx, cy - hy, cz + hz, cx + hx, cy - hy, cz + hz, cx + hx, cy + hy, cz + hz, cx - hx, cy + hy, cz + hz, 0, 0, 1, 0, 0, 1, 1);
  appendQuad(acc, cx + hx, cy - hy, cz - hz, cx - hx, cy - hy, cz - hz, cx - hx, cy + hy, cz - hz, cx + hx, cy + hy, cz - hz, 0, 0, -1, 0, 0, 1, 1);
  appendQuad(acc, cx + hx, cy - hy, cz + hz, cx + hx, cy - hy, cz - hz, cx + hx, cy + hy, cz - hz, cx + hx, cy + hy, cz + hz, 1, 0, 0, 0, 0, 1, 1);
  appendQuad(acc, cx - hx, cy - hy, cz - hz, cx - hx, cy - hy, cz + hz, cx - hx, cy + hy, cz + hz, cx - hx, cy + hy, cz - hz, -1, 0, 0, 0, 0, 1, 1);
  appendQuad(acc, cx - hx, cy + hy, cz + hz, cx + hx, cy + hy, cz + hz, cx + hx, cy + hy, cz - hz, cx - hx, cy + hy, cz - hz, 0, 1, 0, 0, 0, 1, 1);
}

function appendBuildingWallsAndRoof(
  wallAcc: GeomAcc,
  roofAcc: GeomAcc | null,
  pts: Array<{ x: number; z: number }>,
  baseY: number,
  height: number,
  colorTint: number,
  addRelief = true,
): void {
  const n = pts.length;
  if (n < 3) return;
  const topY = baseY + height;
  const uvScale = 12.0;

  const cr = ((colorTint >> 16) & 0xff) / 255;
  const cg = ((colorTint >> 8) & 0xff) / 255;
  const cb = (colorTint & 0xff) / 255;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    if (a.x < minX) minX = a.x;
    if (a.x > maxX) maxX = a.x;
    if (a.z < minZ) minZ = a.z;
    if (a.z > maxZ) maxZ = a.z;

    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const segLen = Math.hypot(dx, dz);
    if (segLen < 0.05) continue;

    const nx = -dz / segLen;
    const nz = dx / segLen;
    const uMax = segLen / uvScale;
    const vMax = height / uvScale;

    appendQuad(
      wallAcc,
      a.x, baseY, a.z,
      b.x, baseY, b.z,
      b.x, topY, b.z,
      a.x, topY, a.z,
      nx, 0, nz,
      0, 0, uMax, vMax,
      cr, cg, cb,
    );

    if (addRelief && roofAcc && height >= 8) {
      // 3D base plinth / ground-floor skirt offset outward for crisp architectural relief
      if (height >= 10 && baseY < 0.5) {
        const pd = 0.24;
        const pTop = baseY + 3.0;
        appendQuad(
          roofAcc,
          a.x + nx * pd, baseY, a.z + nz * pd,
          b.x + nx * pd, baseY, b.z + nz * pd,
          b.x + nx * pd, pTop, b.z + nz * pd,
          a.x + nx * pd, pTop, a.z + nz * pd,
          nx, 0, nz,
          0, 0, 1, 0.2,
        );
        appendQuad(
          roofAcc,
          a.x, pTop, a.z,
          b.x, pTop, b.z,
          b.x + nx * pd, pTop, b.z + nz * pd,
          a.x + nx * pd, pTop, a.z + nz * pd,
          0, 1, 0,
          0, 0, 1, 0.1,
        );
      }

      // 3D overhanging top cornice + parapet lip (casts real shadow line along roofline!)
      const cd = 0.36;
      const cBot = topY - 0.32;
      const cTop = topY + 0.58;
      appendQuad(
        roofAcc,
        a.x + nx * cd, cBot, a.z + nz * cd,
        b.x + nx * cd, cBot, b.z + nz * cd,
        b.x + nx * cd, cTop, b.z + nz * cd,
        a.x + nx * cd, cTop, a.z + nz * cd,
        nx, 0, nz,
        0, 0, 1, 0.15,
      );
      appendQuad(
        roofAcc,
        a.x, cTop, a.z,
        b.x, cTop, b.z,
        b.x + nx * cd, cTop, b.z + nz * cd,
        a.x + nx * cd, cTop, a.z + nz * cd,
        0, 1, 0,
        0, 0, 1, 0.1,
      );
      appendQuad(
        roofAcc,
        a.x + nx * cd, cBot, a.z + nz * cd,
        b.x + nx * cd, cBot, b.z + nz * cd,
        b.x, cBot, b.z,
        a.x, cBot, a.z,
        0, -1, 0,
        0, 0, 1, 0.1,
      );

      // 3D projecting balcony slabs on taller residential/commercial walls (zero extra draw calls)
      if (height >= 12 && segLen >= 6.0 && (i % 2 === 0)) {
        const bd = 0.52;
        for (let by = baseY + 6.5; by < topY - 2.4; by += 3.5) {
          const sx = a.x + dx * 0.18;
          const sz = a.z + dz * 0.18;
          const ex = a.x + dx * 0.82;
          const ez = a.z + dz * 0.82;
          appendQuad(
            roofAcc,
            sx + nx * bd, by, sz + nz * bd,
            ex + nx * bd, by, ez + nz * bd,
            ex + nx * bd, by + 0.95, ez + nz * bd,
            sx + nx * bd, by + 0.95, sz + nz * bd,
            nx, 0, nz,
            0, 0, 1, 0.25,
          );
          appendQuad(
            roofAcc,
            sx, by + 0.95, sz,
            ex, by + 0.95, ez,
            ex + nx * bd, by + 0.95, ez + nz * bd,
            sx + nx * bd, by + 0.95, sz + nz * bd,
            0, 1, 0,
            0, 0, 1, 0.12,
          );
          appendQuad(
            roofAcc,
            sx + nx * bd, by, sz + nz * bd,
            ex + nx * bd, by, ez + nz * bd,
            ex, by, ez,
            sx, by, sz,
            0, -1, 0,
            0, 0, 1, 0.12,
          );
        }
      }
    }
  }

  if (roofAcc) {
    const contour = pts.map((p) => new THREE.Vector2(p.x, -p.z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const baseIdx = roofAcc.positions.length / 3;
    for (const p of pts) {
      roofAcc.positions.push(p.x, topY, p.z);
      roofAcc.normals.push(0, 1, 0);
      roofAcc.uvs.push(p.x * 0.05, p.z * 0.05);
    }
    for (const [i0, i1, i2] of tris) {
      roofAcc.indices.push(baseIdx + i0, baseIdx + i1, baseIdx + i2);
    }

    // 3D rooftop mechanical penthouse / HVAC units on larger flat-roofed buildings
    const bw = maxX - minX;
    const bd = maxZ - minZ;
    if (addRelief && height >= 14 && bw >= 14 && bd >= 14) {
      const cx = (minX + maxX) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      const pw = Math.min(bw * 0.28, 8.5);
      const pd = Math.min(bd * 0.26, 7.0);
      appendBox(roofAcc, cx, topY + 1.25, cz, pw, 2.5, pd);
      appendBox(roofAcc, cx + pw * 0.72, topY + 0.55, cz - pd * 0.35, 2.2, 1.1, 1.8);
    }
  }
}

export interface WorldExcludeBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function isBuildingExcluded(
  pts: Array<{ x: number; z: number }>,
  chunkOriginX: number,
  chunkOriginZ: number,
  excludeBox?: WorldExcludeBox | null,
): boolean {
  if (!excludeBox || pts.length === 0) return false;
  let sx = 0;
  let sz = 0;
  for (const p of pts) {
    sx += p.x;
    sz += p.z;
  }
  const wx = chunkOriginX + sx / pts.length;
  const wz = chunkOriginZ + sz / pts.length;
  return (
    wx >= excludeBox.minX &&
    wx <= excludeBox.maxX &&
    wz >= excludeBox.minZ &&
    wz <= excludeBox.maxZ
  );
}

export function buildChunkBuildings(
  chunk: ChunkData,
  mats: MaterialLibrary,
  excludeBox?: WorldExcludeBox | null,
): THREE.Group {
  const group = new THREE.Group();
  group.name = `buildings_${chunk.cx}_${chunk.cz}`;
  const ox = chunk.cx * 500;
  const oz = chunk.cz * 500;

  const styles = [
    FacadeStyle.SovietPanel,
    FacadeStyle.Brick,
    FacadeStyle.ModernGlass,
    FacadeStyle.Commercial,
    FacadeStyle.Mahalla,
    FacadeStyle.Monumental,
  ] as FacadeStyle[];

  const wallAccs = {} as Record<FacadeStyle, GeomAcc>;
  const roofAccs = {} as Record<FacadeStyle, GeomAcc>;
  for (const s of styles) {
    wallAccs[s] = makeAcc();
    roofAccs[s] = makeAcc();
  }

  for (const b of chunk.buildings) {
    if ((b.flags & 1) !== 0) continue;
    if (isBuildingExcluded(b.points, ox, oz, excludeBox)) continue;
    appendBuildingWallsAndRoof(
      wallAccs[b.facadeStyle],
      roofAccs[b.facadeStyle],
      b.points,
      b.baseY,
      b.height,
      b.colorTint || 0xffffff,
      true,
    );
  }

  for (const style of styles) {
    const wg = toGeometry(wallAccs[style], true);
    if (wg) {
      const m = new THREE.Mesh(wg, mats.facades[style].wall);
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
    }
    const rg = toGeometry(roofAccs[style], false);
    if (rg) {
      const m = new THREE.Mesh(rg, mats.facades[style].roof);
      m.castShadow = false;
      m.receiveShadow = true;
      group.add(m);
    }
  }

  return group;
}

/**
 * Lightweight 1-draw-call skyline silhouette mesh for distant outer ring chunks.
 */
export function buildChunkSkyline(
  chunk: ChunkData,
  mats: MaterialLibrary,
  excludeBox?: WorldExcludeBox | null,
): THREE.Group {
  const group = new THREE.Group();
  group.name = `skyline_${chunk.cx}_${chunk.cz}`;
  const wallAcc = makeAcc();
  const roofAcc = makeAcc();
  const ox = chunk.cx * 500;
  const oz = chunk.cz * 500;

  for (const b of chunk.buildings) {
    if ((b.flags & 1) !== 0) continue;
    if (isBuildingExcluded(b.points, ox, oz, excludeBox)) continue;
    appendBuildingWallsAndRoof(wallAcc, roofAcc, b.points, b.baseY, b.height, b.colorTint, false);
  }

  const wg = toGeometry(wallAcc, true);
  if (wg) group.add(new THREE.Mesh(wg, mats.skyline));
  const rg = toGeometry(roofAcc, false);
  if (rg) group.add(new THREE.Mesh(rg, mats.facades[FacadeStyle.SovietPanel].roof));

  return group;
}

function mergeSimpleGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let offset = 0;
  for (const g of geos) {
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
    }
    const idx = g.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++) indices.push(idx.getX(i) + offset);
    } else {
      for (let i = 0; i < pos.count; i++) indices.push(i + offset);
    }
    offset += pos.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setIndex(indices);
  return out;
}

interface TreeArchetype {
  barkGeom: THREE.BufferGeometry;
  barkMat: THREE.Material;
  leafGeom: THREE.BufferGeometry;
  leafMat: THREE.Material;
}

function buildEzTreeArchetype(preset: 'Ash Medium' | 'Pine Small', targetHeight: number, leafTint: number): TreeArchetype {
  const tree = new Tree();
  tree.loadPreset(preset);

  // Tune branch & leaf density for lush sunlit botanical detail at crisp 60 FPS instanced scale
  if (preset === 'Ash Medium') {
    tree.options.seed = 412;
    tree.options.branch.levels = 2;
    tree.options.branch.children[0] = Math.min(tree.options.branch.children[0], 5);
    tree.options.branch.children[1] = Math.min(tree.options.branch.children[1], 3);
    tree.options.branch.sections[0] = 5;
    tree.options.branch.sections[1] = 3;
    tree.options.branch.segments[0] = 5;
    tree.options.branch.segments[1] = 4;
    tree.options.leaves.count = 6;
    tree.options.leaves.size = 5.4;
    tree.options.leaves.tint = leafTint;
  } else {
    tree.options.seed = 773;
    tree.options.branch.levels = 2;
    tree.options.branch.children[0] = Math.min(tree.options.branch.children[0], 6);
    tree.options.branch.children[1] = Math.min(tree.options.branch.children[1], 2);
    tree.options.branch.sections[0] = 5;
    tree.options.branch.sections[1] = 3;
    tree.options.branch.segments[0] = 5;
    tree.options.branch.segments[1] = 3;
    tree.options.leaves.count = 5;
    tree.options.leaves.size = 4.6;
    tree.options.leaves.tint = leafTint;
  }
  tree.generate();

  const barkGeom = tree.branchesMesh.geometry;
  const leafGeom = tree.leavesMesh.geometry;

  // Normalize archetype height cleanly with base sitting on y = 0
  const box = new THREE.Box3();
  barkGeom.computeBoundingBox();
  leafGeom.computeBoundingBox();
  if (barkGeom.boundingBox) box.union(barkGeom.boundingBox);
  if (leafGeom.boundingBox) box.union(leafGeom.boundingBox);

  const height = Math.max(box.max.y - box.min.y, 1);
  const scale = targetHeight / height;
  const shiftY = -box.min.y;

  barkGeom.translate(0, shiftY, 0);
  barkGeom.scale(scale, scale, scale);
  barkGeom.computeBoundingSphere();

  leafGeom.translate(0, shiftY, 0);
  leafGeom.scale(scale, scale, scale);
  leafGeom.computeBoundingSphere();

  const rawLeafMat = (Array.isArray(tree.leavesMesh.material)
    ? tree.leavesMesh.material[0]
    : tree.leavesMesh.material) as THREE.MeshPhongMaterial;
  const rawBarkMat = (Array.isArray(tree.branchesMesh.material)
    ? tree.branchesMesh.material[0]
    : tree.branchesMesh.material) as THREE.MeshStandardMaterial;

  // Bright, sunlit foliage shading (avoids ez-tree MeshPhongMaterial near-black shadow sides)
  const leafMat = new THREE.MeshStandardMaterial({
    map: rawLeafMat.map ?? null,
    color: preset === 'Ash Medium' ? '#7bc456' : '#4f8a4c',
    emissive: new THREE.Color('#223819'),
    emissiveIntensity: 0.44,
    roughness: 0.76,
    metalness: 0.0,
    alphaTest: 0.4,
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
  });

  const barkMat = new THREE.MeshStandardMaterial({
    map: rawBarkMat.map ?? null,
    // Pale mottled Oriental plane (Chinar) bark for broadleaf trees
    color: preset === 'Ash Medium' ? '#a49682' : '#7f6e5b',
    roughness: 0.92,
    metalness: 0.0,
  });

  return { barkGeom, barkMat, leafGeom, leafMat };
}

export interface SharedPropGeometries {
  pole: THREE.BufferGeometry;
  arm: THREE.BufferGeometry;
  bulb: THREE.BufferGeometry;
  lampGlowPool: THREE.BufferGeometry;
  broadTree: TreeArchetype;
  cypressTree: TreeArchetype;
  sigPole: THREE.BufferGeometry;
  sigRed: THREE.BufferGeometry;
  sigYellow: THREE.BufferGeometry;
  sigGreen: THREE.BufferGeometry;
  crosswalk: THREE.BufferGeometry;
  signPole: THREE.BufferGeometry;
  signBoard: THREE.BufferGeometry;
  benchWood: THREE.BufferGeometry;
  benchMetal: THREE.BufferGeometry;
  bollard: THREE.BufferGeometry;
  planterBox: THREE.BufferGeometry;
  planterBush: THREE.BufferGeometry;
  flowerBedBase: THREE.BufferGeometry;
  flowerBedLeaves: THREE.BufferGeometry;
  flowerBedBlooms: THREE.BufferGeometry;
  benchWoodMat: THREE.MeshStandardMaterial;
  planterBushMat: THREE.MeshStandardMaterial;
  flowerBloomMat: THREE.MeshStandardMaterial;
  dispose: () => void;
}

export function createSharedPropGeometries(): SharedPropGeometries {
  // Streetlamp with curved bracket & luminaire head
  const pole = new THREE.CylinderGeometry(0.08, 0.14, 7.0, 8);
  pole.translate(0, 3.5, 0);
  const arm = new THREE.BoxGeometry(0.12, 0.12, 1.65);
  arm.translate(0, 6.95, 0.78);
  const bulb = new THREE.BoxGeometry(0.42, 0.16, 0.8);
  bulb.translate(0, 6.84, 1.35);
  const lampGlowPool = new THREE.PlaneGeometry(14, 14);
  lampGlowPool.rotateX(-Math.PI / 2);
  lampGlowPool.translate(0, 0.11, 2.2);

  // Iconic towering Tashkent Chinar (Oriental plane) trees & lush cypresses powered by @dgreenheck/ez-tree
  const broadTree = buildEzTreeArchetype('Ash Medium', 11.2, 0x6eb84a);
  const cypressTree = buildEzTreeArchetype('Pine Small', 9.6, 0x4c8248);

  // Traffic signal gantry
  const sPost = new THREE.CylinderGeometry(0.08, 0.12, 5.2, 8);
  sPost.translate(0, 2.6, 0);
  const sArm = new THREE.BoxGeometry(0.12, 0.12, 2.6);
  sArm.translate(0, 5.05, 1.25);
  const sHead = new THREE.BoxGeometry(0.32, 0.92, 0.3);
  sHead.translate(0, 4.65, 2.15);
  const sigPole = mergeSimpleGeos([sPost, sArm, sHead]);

  const sigRed = new THREE.BoxGeometry(0.18, 0.18, 0.34);
  sigRed.translate(0, 4.92, 2.15);
  const sigYellow = new THREE.BoxGeometry(0.18, 0.18, 0.34);
  sigYellow.translate(0, 4.65, 2.15);
  const sigGreen = new THREE.BoxGeometry(0.18, 0.18, 0.34);
  sigGreen.translate(0, 4.38, 2.15);

  // Unit crosswalk decal (scaled by road width on X, fixed 3.6m length on Z)
  const crosswalk = new THREE.PlaneGeometry(1, 3.6);
  crosswalk.rotateX(-Math.PI / 2);
  crosswalk.translate(0, 0.095, 0);

  // Uzbek pedestrian crossing road sign (galvanized post + crisp square blue sign board)
  const signPole = new THREE.CylinderGeometry(0.032, 0.036, 2.85, 8);
  signPole.translate(0, 1.425, 0);
  const signBoard = new THREE.PlaneGeometry(0.68, 0.68);
  signBoard.translate(0, 2.55, 0.045);

  // Street furniture: park/boulevard bench, granite bollard, concrete planter box
  const bSeat = new THREE.BoxGeometry(1.85, 0.08, 0.48);
  bSeat.translate(0, 0.48, 0);
  const bBack = new THREE.BoxGeometry(1.85, 0.42, 0.07);
  bBack.rotateX(-0.18);
  bBack.translate(0, 0.78, -0.22);
  const benchWood = mergeSimpleGeos([bSeat, bBack]);

  const l1 = new THREE.BoxGeometry(0.08, 0.48, 0.46);
  l1.translate(-0.76, 0.24, 0);
  const l2 = new THREE.BoxGeometry(0.08, 0.48, 0.46);
  l2.translate(0.76, 0.24, 0);
  const benchMetal = mergeSimpleGeos([l1, l2]);

  const bollard = new THREE.CylinderGeometry(0.09, 0.11, 0.85, 8);
  bollard.translate(0, 0.425, 0);

  const planterBox = new THREE.BoxGeometry(1.6, 0.58, 0.75);
  planterBox.translate(0, 0.29, 0);
  const bushA = new THREE.DodecahedronGeometry(0.42, 0);
  bushA.scale(1.15, 0.72, 0.78);
  bushA.translate(-0.36, 0.76, 0);
  const bushB = new THREE.DodecahedronGeometry(0.38, 0);
  bushB.scale(1.1, 0.78, 0.74);
  bushB.translate(0.34, 0.74, 0);
  const planterBush = mergeSimpleGeos([bushA, bushB]);

  const benchWoodMat = new THREE.MeshStandardMaterial({ color: '#8f623d', roughness: 0.78, metalness: 0.04 });
  const planterBushMat = new THREE.MeshStandardMaterial({ color: '#4b853c', roughness: 0.84, metalness: 0.0 });

  // Vibrant Tashkent sidewalk & park flowerbeds (curbed bed + low foliage + colorful tulip/rose blooms)
  const flowerBedBase = new THREE.BoxGeometry(2.6, 0.22, 1.05);
  flowerBedBase.translate(0, 0.11, 0);
  const flL1 = new THREE.BoxGeometry(2.3, 0.14, 0.78);
  flL1.translate(0, 0.26, 0);
  const flowerBedLeaves = flL1;
  const flG1 = new THREE.DodecahedronGeometry(0.18, 0);
  flG1.translate(-0.78, 0.36, -0.1);
  const flG2 = new THREE.DodecahedronGeometry(0.2, 0);
  flG2.translate(-0.24, 0.38, 0.12);
  const flG3 = new THREE.DodecahedronGeometry(0.18, 0);
  flG3.translate(0.32, 0.37, -0.08);
  const flG4 = new THREE.DodecahedronGeometry(0.19, 0);
  flG4.translate(0.82, 0.36, 0.1);
  const flowerBedBlooms = mergeSimpleGeos([flG1, flG2, flG3, flG4]);
  const flowerBloomMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.72, metalness: 0.0 });

  return {
    pole,
    arm,
    bulb,
    lampGlowPool,
    broadTree,
    cypressTree,
    sigPole,
    sigRed,
    sigYellow,
    sigGreen,
    crosswalk,
    signPole,
    signBoard,
    benchWood,
    benchMetal,
    bollard,
    planterBox,
    planterBush,
    flowerBedBase,
    flowerBedLeaves,
    flowerBedBlooms,
    benchWoodMat,
    planterBushMat,
    flowerBloomMat,
    dispose: () => {
      pole.dispose();
      arm.dispose();
      bulb.dispose();
      lampGlowPool.dispose();
      broadTree.barkGeom.dispose();
      broadTree.barkMat.dispose();
      broadTree.leafGeom.dispose();
      broadTree.leafMat.dispose();
      cypressTree.barkGeom.dispose();
      cypressTree.barkMat.dispose();
      cypressTree.leafGeom.dispose();
      cypressTree.leafMat.dispose();
      sigPole.dispose();
      sigRed.dispose();
      sigYellow.dispose();
      sigGreen.dispose();
      crosswalk.dispose();
      signPole.dispose();
      signBoard.dispose();
      benchWood.dispose();
      benchMetal.dispose();
      bollard.dispose();
      planterBox.dispose();
      planterBush.dispose();
      flowerBedBase.dispose();
      flowerBedLeaves.dispose();
      flowerBedBlooms.dispose();
      benchWoodMat.dispose();
      planterBushMat.dispose();
      flowerBloomMat.dispose();
    },
  };
}

export function buildChunkProps(
  chunk: ChunkData,
  mats: MaterialLibrary,
  geoms: SharedPropGeometries,
): THREE.Group {
  const group = new THREE.Group();
  group.name = `props_${chunk.cx}_${chunk.cz}`;

  const lamps = chunk.props.filter((p) => p.kind === PropKind.Streetlight);
  const broads = chunk.props.filter((p) => p.kind === PropKind.TreeBroadleaf);
  const cypress = chunk.props.filter((p) => p.kind === PropKind.TreeCypress);
  const signals = chunk.props.filter((p) => p.kind === PropKind.TrafficLight);
  const crossings = chunk.props.filter((p) => p.kind === PropKind.Crosswalk);

  const dummy = new THREE.Object3D();

  if (lamps.length > 0) {
    const poles = new THREE.InstancedMesh(geoms.pole, mats.lampPole, lamps.length);
    const arms = new THREE.InstancedMesh(geoms.arm, mats.lampPole, lamps.length);
    const bulbs = new THREE.InstancedMesh(geoms.bulb, mats.lampBulb, lamps.length);
    const glowPools = new THREE.InstancedMesh(geoms.lampGlowPool, mats.lampGlow, lamps.length);
    for (let i = 0; i < lamps.length; i++) {
      const p = lamps[i];
      dummy.position.set(p.x, 0, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      arms.setMatrixAt(i, dummy.matrix);
      bulbs.setMatrixAt(i, dummy.matrix);
      glowPools.setMatrixAt(i, dummy.matrix);
    }
    poles.instanceMatrix.needsUpdate = true;
    arms.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;
    glowPools.instanceMatrix.needsUpdate = true;
    group.add(poles, arms, bulbs, glowPools);
  }

  if (broads.length > 0) {
    const barks = new THREE.InstancedMesh(geoms.broadTree.barkGeom, geoms.broadTree.barkMat, broads.length);
    const leaves = new THREE.InstancedMesh(geoms.broadTree.leafGeom, geoms.broadTree.leafMat, broads.length);
    barks.castShadow = false;
    barks.receiveShadow = true;
    leaves.castShadow = false;
    leaves.receiveShadow = true;
    for (let i = 0; i < broads.length; i++) {
      const p = broads[i];
      dummy.position.set(p.x, 0, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      barks.setMatrixAt(i, dummy.matrix);
      leaves.setMatrixAt(i, dummy.matrix);
    }
    barks.instanceMatrix.needsUpdate = true;
    leaves.instanceMatrix.needsUpdate = true;
    group.add(barks, leaves);
  }

  if (cypress.length > 0) {
    const barks = new THREE.InstancedMesh(geoms.cypressTree.barkGeom, geoms.cypressTree.barkMat, cypress.length);
    const leaves = new THREE.InstancedMesh(geoms.cypressTree.leafGeom, geoms.cypressTree.leafMat, cypress.length);
    barks.castShadow = false;
    barks.receiveShadow = true;
    leaves.castShadow = false;
    leaves.receiveShadow = true;
    for (let i = 0; i < cypress.length; i++) {
      const p = cypress[i];
      dummy.position.set(p.x, 0, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      barks.setMatrixAt(i, dummy.matrix);
      leaves.setMatrixAt(i, dummy.matrix);
    }
    barks.instanceMatrix.needsUpdate = true;
    leaves.instanceMatrix.needsUpdate = true;
    group.add(barks, leaves);
  }

  if (signals.length > 0) {
    const poles = new THREE.InstancedMesh(geoms.sigPole, mats.signalPole, signals.length);
    const reds = new THREE.InstancedMesh(geoms.sigRed, mats.signalRed, signals.length);
    const yellows = new THREE.InstancedMesh(geoms.sigYellow, mats.signalYellow, signals.length);
    const greens = new THREE.InstancedMesh(geoms.sigGreen, mats.signalGreen, signals.length);
    for (let i = 0; i < signals.length; i++) {
      const p = signals[i];
      dummy.position.set(p.x, 0, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      reds.setMatrixAt(i, dummy.matrix);
      yellows.setMatrixAt(i, dummy.matrix);
      greens.setMatrixAt(i, dummy.matrix);
    }
    poles.instanceMatrix.needsUpdate = true;
    reds.instanceMatrix.needsUpdate = true;
    yellows.instanceMatrix.needsUpdate = true;
    greens.instanceMatrix.needsUpdate = true;
    group.add(poles, reds, yellows, greens);
  }

  if (crossings.length > 0) {
    const decals = new THREE.InstancedMesh(geoms.crosswalk, mats.crosswalk, crossings.length);
    decals.receiveShadow = true;
    for (let i = 0; i < crossings.length; i++) {
      const p = crossings[i];
      dummy.position.set(p.x, 0, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(Math.max(4.5, p.scale), 1, 1);
      dummy.updateMatrix();
      decals.setMatrixAt(i, dummy.matrix);
    }
    decals.instanceMatrix.needsUpdate = true;
    group.add(decals);
  }

  // Instanced Uzbek road signs placed beside traffic lights and every 2nd crosswalk (safely off-road on sidewalk)
  const signPlacements: Array<{ x: number; z: number; yaw: number }> = [];
  for (let i = 0; i < signals.length; i++) {
    const p = signals[i];
    const tx = Math.cos(p.yaw);
    const tz = -Math.sin(p.yaw);
    const fx = Math.sin(p.yaw);
    const fz = Math.cos(p.yaw);
    // Offset along sidewalk tangent and slightly back (-fwd) away from curb
    signPlacements.push({
      x: p.x + tx * 1.4 - fx * 0.65,
      z: p.z + tz * 1.4 - fz * 0.65,
      yaw: p.yaw,
    });
  }
  for (let i = 0; i < crossings.length; i += 2) {
    const p = crossings[i];
    const roadHalfW = Math.max(4.5, p.scale) * 0.5;
    const tx = Math.cos(p.yaw);
    const tz = -Math.sin(p.yaw);
    // Place beyond the road edge cleanly onto the sidewalk
    signPlacements.push({
      x: p.x + tx * (roadHalfW + 1.35),
      z: p.z + tz * (roadHalfW + 1.35),
      yaw: p.yaw,
    });
  }
  if (signPlacements.length > 0) {
    const signPoles = new THREE.InstancedMesh(geoms.signPole, mats.roadSignPole, signPlacements.length);
    const signBoards = new THREE.InstancedMesh(geoms.signBoard, mats.roadSignFace, signPlacements.length);
    signPoles.castShadow = true;
    signBoards.castShadow = true;
    for (let i = 0; i < signPlacements.length; i++) {
      const s = signPlacements[i];
      dummy.position.set(s.x, 0.032, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      signPoles.setMatrixAt(i, dummy.matrix);
      signBoards.setMatrixAt(i, dummy.matrix);
    }
    signPoles.instanceMatrix.needsUpdate = true;
    signBoards.instanceMatrix.needsUpdate = true;
    group.add(signPoles, signBoards);
  }

  // Lightweight inhabited Tashkent street furniture (strictly offset on the sidewalk/park side of existing off-road props)
  const benchAnchors = broads.filter((_, i) => i % 3 === 1);
  if (benchAnchors.length > 0) {
    const woods = new THREE.InstancedMesh(geoms.benchWood, geoms.benchWoodMat, benchAnchors.length);
    const legs = new THREE.InstancedMesh(geoms.benchMetal, mats.lampPole, benchAnchors.length);
    woods.receiveShadow = true;
    for (let i = 0; i < benchAnchors.length; i++) {
      const p = benchAnchors[i];
      const offX = Math.cos(p.yaw) * 1.9;
      const offZ = -Math.sin(p.yaw) * 1.9;
      dummy.position.set(p.x + offX, 0.032, p.z + offZ);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      woods.setMatrixAt(i, dummy.matrix);
      legs.setMatrixAt(i, dummy.matrix);
    }
    woods.instanceMatrix.needsUpdate = true;
    legs.instanceMatrix.needsUpdate = true;
    group.add(woods, legs);
  }

  const bollardAnchors = lamps.filter((_, i) => i % 2 === 0);
  if (bollardAnchors.length > 0) {
    const bollards = new THREE.InstancedMesh(geoms.bollard, mats.curb, bollardAnchors.length * 2);
    bollards.receiveShadow = true;
    let bi = 0;
    for (let i = 0; i < bollardAnchors.length; i++) {
      const p = bollardAnchors[i];
      // Place flanking along the sidewalk tangent (perpendicular to arm forward +Z direction)
      const tx = Math.cos(p.yaw);
      const tz = -Math.sin(p.yaw);
      for (const s of [-1.2, 1.2]) {
        dummy.position.set(p.x + tx * s, 0.032, p.z + tz * s);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        bollards.setMatrixAt(bi++, dummy.matrix);
      }
    }
    bollards.instanceMatrix.needsUpdate = true;
    group.add(bollards);
  }

  const planterAnchors = lamps.filter((_, i) => i % 4 === 1);
  if (planterAnchors.length > 0) {
    const boxes = new THREE.InstancedMesh(geoms.planterBox, mats.curb, planterAnchors.length);
    const bushes = new THREE.InstancedMesh(geoms.planterBush, geoms.planterBushMat, planterAnchors.length);
    const pBlooms = new THREE.InstancedMesh(geoms.flowerBedBlooms, geoms.flowerBloomMat, planterAnchors.length);
    const bloomPalette = [0xdc3e4d, 0xf2b705, 0xe86c4a, 0xd65c8e];
    const tmpCol = new THREE.Color();
    boxes.receiveShadow = true;
    bushes.receiveShadow = true;
    for (let i = 0; i < planterAnchors.length; i++) {
      const p = planterAnchors[i];
      const tx = Math.cos(p.yaw) * 2.3;
      const tz = -Math.sin(p.yaw) * 2.3;
      dummy.position.set(p.x + tx, 0.032, p.z + tz);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      boxes.setMatrixAt(i, dummy.matrix);
      bushes.setMatrixAt(i, dummy.matrix);
      dummy.position.set(p.x + tx, 0.62, p.z + tz);
      dummy.scale.set(0.55, 0.72, 0.58);
      dummy.updateMatrix();
      pBlooms.setMatrixAt(i, dummy.matrix);
      pBlooms.setColorAt(i, tmpCol.setHex(bloomPalette[i % bloomPalette.length]));
    }
    boxes.instanceMatrix.needsUpdate = true;
    bushes.instanceMatrix.needsUpdate = true;
    pBlooms.instanceMatrix.needsUpdate = true;
    if (pBlooms.instanceColor) pBlooms.instanceColor.needsUpdate = true;
    group.add(boxes, bushes, pBlooms);
  }

  // Colorful Tashkent tulip/rose flowerbeds along shaded boulevard trees & parks
  const flowerAnchors = broads.filter((_, i) => i % 2 === 0);
  if (flowerAnchors.length > 0) {
    const bases = new THREE.InstancedMesh(geoms.flowerBedBase, mats.curb, flowerAnchors.length);
    const leaves = new THREE.InstancedMesh(geoms.flowerBedLeaves, geoms.planterBushMat, flowerAnchors.length);
    const blooms = new THREE.InstancedMesh(geoms.flowerBedBlooms, geoms.flowerBloomMat, flowerAnchors.length);
    const bloomPalette = [0xdc3e4d, 0xf2b705, 0xe86c4a, 0xc9426b, 0xf59e0b];
    const tmpCol = new THREE.Color();
    bases.receiveShadow = true;
    leaves.receiveShadow = true;
    for (let i = 0; i < flowerAnchors.length; i++) {
      const p = flowerAnchors[i];
      const offX = -Math.cos(p.yaw) * 1.45;
      const offZ = Math.sin(p.yaw) * 1.45;
      dummy.position.set(p.x + offX, 0.032, p.z + offZ);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      bases.setMatrixAt(i, dummy.matrix);
      leaves.setMatrixAt(i, dummy.matrix);
      blooms.setMatrixAt(i, dummy.matrix);
      blooms.setColorAt(i, tmpCol.setHex(bloomPalette[i % bloomPalette.length]));
    }
    bases.instanceMatrix.needsUpdate = true;
    leaves.instanceMatrix.needsUpdate = true;
    blooms.instanceMatrix.needsUpdate = true;
    if (blooms.instanceColor) blooms.instanceColor.needsUpdate = true;
    group.add(bases, leaves, blooms);
  }

  return group;
}
