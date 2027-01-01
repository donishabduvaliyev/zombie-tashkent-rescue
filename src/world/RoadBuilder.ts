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

function appendCurbStrips(acc: GeomAccumulator, seg: RoadSegment, baseY: number, curbH = 0.14, curbW = 0.24): void {
  const pts = seg.points;
  if (pts.length < 2) return;
  const bevel = 0.04;
  const innerOff = seg.width * 0.5 + 0.04;
  const innerBevel = innerOff + bevel;
  const outerBevel = innerOff + curbW - bevel;
  const outerOff = innerOff + curbW;
  const topY = baseY + curbH;

  for (let side = -1; side <= 1; side += 2) {
    const baseIdx = acc.positions.length / 3;
    let dist = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (i > 0) dist += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);

      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = (-dz / len) * side;
      const nz = (dx / len) * side;
      const v = dist / 2.0;

      // Beveled granite curb profile: inner chamfered face + flat top + outer chamfered lip
      const ix = p.x + nx * innerOff;
      const iz = p.z + nz * innerOff;
      const ibx = p.x + nx * innerBevel;
      const ibz = p.z + nz * innerBevel;
      const obx = p.x + nx * outerBevel;
      const obz = p.z + nz * outerBevel;
      const ox = p.x + nx * outerOff;
      const oz = p.z + nz * outerOff;

      // Flat granite top face (innerBevel -> outerBevel)
      acc.positions.push(ibx, topY, ibz, obx, topY, obz);
      acc.normals.push(0, 1, 0, 0, 1, 0);
      acc.uvs.push(0.2, v, 0.8, v);

      // Chamfered inner road-facing lip (innerOff/baseY -> innerBevel/topY)
      const invIL = 1 / Math.hypot(bevel, curbH);
      const inx = -nx * (curbH * invIL);
      const iny = bevel * invIL;
      const inz = -nz * (curbH * invIL);
      acc.positions.push(ix, baseY, iz, ibx, topY, ibz);
      acc.normals.push(inx, iny, inz, inx, iny, inz);
      acc.uvs.push(0, v, 0.2, v);

      // Chamfered outer lip transitioning to sidewalk (outerBevel/topY -> outerOff/baseY)
      const onx = nx * (curbH * invIL);
      const ony = bevel * invIL;
      const onz = nz * (curbH * invIL);
      acc.positions.push(obx, topY, obz, ox, baseY, oz);
      acc.normals.push(onx, ony, onz, onx, ony, onz);
      acc.uvs.push(0.8, v, 1.0, v);

      if (i < pts.length - 1) {
        const k = baseIdx + i * 6;
        if (side > 0) {
          acc.indices.push(k, k + 1, k + 6, k + 1, k + 7, k + 6);
          acc.indices.push(k + 2, k + 3, k + 8, k + 3, k + 9, k + 8);
          acc.indices.push(k + 4, k + 5, k + 10, k + 5, k + 11, k + 10);
        } else {
          acc.indices.push(k, k + 6, k + 1, k + 1, k + 6, k + 7);
          acc.indices.push(k + 2, k + 8, k + 3, k + 3, k + 8, k + 9);
          acc.indices.push(k + 4, k + 10, k + 5, k + 5, k + 10, k + 11);
        }
      }
    }
  }
}

function trimPolylineEnds(
  pts: Array<{ x: number; z: number }>,
  trimDist: number,
): Array<{ x: number; z: number }> {
  if (pts.length < 2) return [];
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  }
  const total = cum[cum.length - 1];
  if (total <= trimDist * 2 + 4.0) return [];

  const startTarget = trimDist;
  const endTarget = total - trimDist;
  const out: Array<{ x: number; z: number }> = [];

  const sampleAt = (d: number) => {
    for (let i = 1; i < pts.length; i++) {
      if (d <= cum[i]) {
        const span = cum[i] - cum[i - 1] || 1;
        const t = (d - cum[i - 1]) / span;
        return {
          x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t,
          z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * t,
        };
      }
    }
    return pts[pts.length - 1];
  };

  out.push(sampleAt(startTarget));
  for (let i = 1; i < pts.length - 1; i++) {
    if (cum[i] > startTarget && cum[i] < endTarget) {
      out.push(pts[i]);
    }
  }
  out.push(sampleAt(endTarget));
  return out;
}

function appendMedianStrip(
  curbAcc: GeomAccumulator,
  grassAcc: GeomAccumulator,
  seg: RoadSegment,
  baseY: number,
  medianW = 1.4,
  medianH = 0.19,
): void {
  const pts = trimPolylineEnds(seg.points, 3.2);
  if (pts.length < 2) return;

  const halfW = medianW * 0.5;
  const curbLip = 0.14;
  const innerGrassW = halfW - curbLip;
  const topY = baseY + (medianH - baseY);
  const grassBaseIdx = grassAcc.positions.length / 3;
  const curbSides: Array<{ x: number; z: number; nx: number; nz: number; v: number }> = [];
  let dist = 0;

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (i > 0) dist += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);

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
    const v = dist / 4.0;

    curbSides.push({ x: p.x, z: p.z, nx, nz, v });

    // Top lawn surface inset inside the granite curb borders
    grassAcc.positions.push(p.x + nx * innerGrassW, topY, p.z + nz * innerGrassW);
    grassAcc.positions.push(p.x - nx * innerGrassW, topY, p.z - nz * innerGrassW);
    grassAcc.normals.push(0, 1, 0, 0, 1, 0);
    grassAcc.uvs.push(0, v, 1, v);

    if (i < pts.length - 1) {
      const k = grassBaseIdx + i * 2;
      grassAcc.indices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }

  // Granite curb border strips and vertical walls on both sides of the median
  for (let side = -1; side <= 1; side += 2) {
    const cBase = curbAcc.positions.length / 3;
    for (let i = 0; i < curbSides.length; i++) {
      const s = curbSides[i];
      const snx = s.nx * side;
      const snz = s.nz * side;
      const ix = s.x + snx * innerGrassW;
      const iz = s.z + snz * innerGrassW;
      const ox = s.x + snx * halfW;
      const oz = s.z + snz * halfW;

      // Top granite lip
      curbAcc.positions.push(ix, topY, iz, ox, topY, oz);
      curbAcc.normals.push(0, 1, 0, 0, 1, 0);
      curbAcc.uvs.push(0, s.v, 0.25, s.v);

      // Outer vertical curb wall
      curbAcc.positions.push(ox, baseY, oz, ox, topY, oz);
      curbAcc.normals.push(snx, 0, snz, snx, 0, snz);
      curbAcc.uvs.push(0.25, s.v, 0.5, s.v);

      if (i < curbSides.length - 1) {
        const k = cBase + i * 4;
        if (side > 0) {
          curbAcc.indices.push(k, k + 1, k + 4, k + 1, k + 5, k + 4);
          curbAcc.indices.push(k + 2, k + 6, k + 3, k + 3, k + 6, k + 7);
        } else {
          curbAcc.indices.push(k, k + 4, k + 1, k + 1, k + 4, k + 5);
          curbAcc.indices.push(k + 2, k + 3, k + 6, k + 3, k + 7, k + 6);
        }
      }
    }
  }

  // Granite end caps sealing start and end of median strip
  const caps: Array<{ idx: number; dir: -1 | 1 }> = [
    { idx: 0, dir: -1 },
    { idx: curbSides.length - 1, dir: 1 },
  ];
  for (const cap of caps) {
    const s = curbSides[cap.idx];
    const tx = s.nz * cap.dir;
    const tz = -s.nx * cap.dir;
    const lx = s.x + s.nx * halfW;
    const lz = s.z + s.nz * halfW;
    const rx = s.x - s.nx * halfW;
    const rz = s.z - s.nz * halfW;
    const k = curbAcc.positions.length / 3;
    curbAcc.positions.push(lx, baseY, lz, rx, baseY, rz, rx, topY, rz, lx, topY, lz);
    curbAcc.normals.push(tx, 0, tz, tx, 0, tz, tx, 0, tz, tx, 0, tz);
    curbAcc.uvs.push(0, 0, 1, 0, 1, 0.25, 0, 0.25);
    if (cap.dir > 0) {
      curbAcc.indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
    } else {
      curbAcc.indices.push(k, k + 2, k + 1, k, k + 3, k + 2);
    }
  }
}

export function buildChunkRoadsAndLanduse(chunk: ChunkData, mats: MaterialLibrary): THREE.Group {
  const group = new THREE.Group();
  group.name = `roads_${chunk.cx}_${chunk.cz}`;

  const primaryTwoAcc = makeAcc();
  const primaryOneAcc = makeAcc();
  const secondaryAcc = makeAcc();
  const sidewalkAcc = makeAcc();
  const curbAcc = makeAcc();
  const medianGrassAcc = makeAcc();
  const footwayAcc = makeAcc();
  const junctionAcc = makeAcc();

  let segIndex = 0;
  for (const r of chunk.roads) {
    const microBias = (segIndex++ % 7) * 0.0014;
    const oneway = (r.flags & 2) !== 0;
    const hasSidewalk = (r.flags & 4) !== 0;

    if (hasSidewalk) {
      appendRoadRibbon(sidewalkAcc, r, 0.032, 3.8);
      if (r.roadClass <= RoadClass.Secondary) {
        appendCurbStrips(curbAcc, r, 0.032);
      }
    }

    if (r.roadClass <= RoadClass.Primary) {
      appendRoadRibbon(oneway ? primaryOneAcc : primaryTwoAcc, r, 0.072 + microBias);
      if (!oneway && r.width >= 14) {
        appendMedianStrip(curbAcc, medianGrassAcc, r, 0.072 + microBias);
      }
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
  addMesh(curbAcc, mats.curb);
  addMesh(medianGrassAcc, mats.medianGrass);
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
    [LanduseKind.Water]: 0.012,
    [LanduseKind.Park]: 0.018,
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
