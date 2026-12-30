import * as THREE from 'three';
import { LanduseKind, RoadClass, type ChunkData, type RoadSegment } from '../shared/chunkFormat';
import type { MaterialLibrary } from './ProceduralTextures';

interface GeomAccumulator {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}

function makeAcc(): GeomAccumulator {
  return { positions: [], normals: [], uvs: [], indices: [] };
}

function toGeometry(acc: GeomAccumulator): THREE.BufferGeometry | null {
  if (acc.indices.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(acc.positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(acc.normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uvs, 2));
  g.setIndex(acc.indices);
  g.computeBoundingSphere();
  return g;
}

function appendRoadRibbon(acc: GeomAccumulator, seg: RoadSegment, y: number, extraWidth = 0): void {
  const pts = seg.points;
  if (pts.length < 2) return;
  const halfW = seg.width * 0.5 + extraWidth * 0.5;
  const baseIdx = acc.positions.length / 3;
  let dist = 0;

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (i > 0) {
      dist += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
    }

    let dx = 0;
    let dz = 0;
    if (i === 0) {
      dx = pts[1].x - p.x;
      dz = pts[1].z - p.z;
    } else if (i === pts.length - 1) {
      dx = p.x - pts[i - 1].x;
      dz = p.z - pts[i - 1].z;
    } else {
      const aDx = p.x - pts[i - 1].x;
      const aDz = p.z - pts[i - 1].z;
      const aLen = Math.hypot(aDx, aDz) || 1;
      const bDx = pts[i + 1].x - p.x;
      const bDz = pts[i + 1].z - p.z;
      const bLen = Math.hypot(bDx, bDz) || 1;
      dx = aDx / aLen + bDx / bLen;
      dz = aDz / aLen + bDz / bLen;
      if (Math.hypot(dx, dz) < 0.001) {
        dx = aDx;
        dz = aDz;
      }
    }

    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;

    acc.positions.push(p.x + nx * halfW, y, p.z + nz * halfW);
    acc.positions.push(p.x - nx * halfW, y, p.z - nz * halfW);
    acc.normals.push(0, 1, 0, 0, 1, 0);
    const v = dist / 14.0;
    acc.uvs.push(0, v, 1, v);

    if (i < pts.length - 1) {
      const k = baseIdx + i * 2;
      acc.indices.push(k, k + 2, k + 1);
      acc.indices.push(k + 1, k + 2, k + 3);
    }
  }
}

function appendDisc(acc: GeomAccumulator, cx: number, cz: number, radius: number, y: number, segs = 12): void {
  const baseIdx = acc.positions.length / 3;
  acc.positions.push(cx, y, cz);
  acc.normals.push(0, 1, 0);
  acc.uvs.push(0.5, 0.5);
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const px = cx + Math.cos(a) * radius;
    const pz = cz + Math.sin(a) * radius;
    acc.positions.push(px, y, pz);
    acc.normals.push(0, 1, 0);
    acc.uvs.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
  }
  for (let i = 0; i < segs; i++) {
    acc.indices.push(baseIdx, baseIdx + i + 2, baseIdx + i + 1);
  }
}

export function buildChunkRoadsAndLanduse(chunk: ChunkData, mats: MaterialLibrary): THREE.Group {
  const group = new THREE.Group();
  group.name = `roads_${chunk.cx}_${chunk.cz}`;

  const primaryTwoAcc = makeAcc();
  const primaryOneAcc = makeAcc();
  const secondaryAcc = makeAcc();
  const sidewalkAcc = makeAcc();
  const footwayAcc = makeAcc();
  const junctionAcc = makeAcc();

  let segIndex = 0;
  for (const r of chunk.roads) {
    const microBias = (segIndex++ % 7) * 0.0014;
    const oneway = (r.flags & 2) !== 0;
    const hasSidewalk = (r.flags & 4) !== 0;

    if (hasSidewalk) {
      appendRoadRibbon(sidewalkAcc, r, 0.032, 3.8);
    }

    if (r.roadClass <= RoadClass.Primary) {
      appendRoadRibbon(oneway ? primaryOneAcc : primaryTwoAcc, r, 0.072 + microBias);
    } else if (r.roadClass <= RoadClass.Service) {
      const y = r.roadClass === RoadClass.Secondary ? 0.058 : r.roadClass === RoadClass.Tertiary ? 0.049 : 0.042;
      appendRoadRibbon(secondaryAcc, r, y + microBias);
    } else {
      appendRoadRibbon(footwayAcc, r, 0.028 + microBias * 0.4);
    }
  }

  for (const j of chunk.junctions) {
    // Sit slightly beneath road ribbons so corner wedges fill cleanly without clipping lane lines or headlights
    appendDisc(junctionAcc, j.x, j.z, j.radius, j.isPrimary ? 0.052 : 0.04, 12);
  }

  const addMesh = (acc: GeomAccumulator, mat: THREE.Material) => {
    const g = toGeometry(acc);
    if (!g) return;
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    group.add(m);
  };

  addMesh(sidewalkAcc, mats.sidewalk);
  addMesh(footwayAcc, mats.roadFootway);
  addMesh(secondaryAcc, mats.roadSecondary);
  addMesh(primaryTwoAcc, mats.roadPrimaryTwoWay);
  addMesh(primaryOneAcc, mats.roadPrimaryOneWay);
  addMesh(junctionAcc, mats.roadJunction);

  // Landuse polygons (parks, plazas, water/canal)
  const landuseGroups: Record<LanduseKind, THREE.Shape[]> = {
    [LanduseKind.Park]: [],
    [LanduseKind.Plaza]: [],
    [LanduseKind.Water]: [],
  };

  for (const poly of chunk.landuse) {
    if (poly.points.length < 3) continue;
    const shape = new THREE.Shape();
    shape.moveTo(poly.points[0].x, -poly.points[0].z);
    for (let i = 1; i < poly.points.length; i++) {
      shape.lineTo(poly.points[i].x, -poly.points[i].z);
    }
    shape.closePath();
    landuseGroups[poly.kind].push(shape);
  }

  const yOffset: Record<LanduseKind, number> = {
    [LanduseKind.Water]: 0.01,
    [LanduseKind.Park]: 0.016,
    [LanduseKind.Plaza]: 0.022,
  };

  for (const kind of [LanduseKind.Water, LanduseKind.Park, LanduseKind.Plaza] as LanduseKind[]) {
    const shapes = landuseGroups[kind];
    if (shapes.length === 0) continue;
    const g = new THREE.ShapeGeometry(shapes);
    g.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(g, mats.landuse[kind]);
    mesh.position.y = yOffset[kind];
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  return group;
}
