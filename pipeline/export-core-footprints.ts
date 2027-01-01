import fs from 'node:fs';
import path from 'node:path';
import { CHUNK_SIZE, decodeChunk, ensureCCW } from '../src/shared/chunkFormat';

const CHUNKS_DIR = path.resolve(process.cwd(), 'public/assets/chunks');
const OUT_FILE = path.resolve(process.cwd(), 'pipeline/cache/core-sectors.json');

// 1.5km x 1.5km Central Tashkent core: cx in [-2, -1, 0], cz in [-1, 0, 1]
// Covers Amir Temur Square, Hotel Uzbekistan, Forum Palace, Temurids Museum,
// Tashkent Chimes, Matbuotchilar, Broadway/Sayilgoh, Alisher Navoi Theatre.
const SECTOR_CX = [-2, -1, 0];
const SECTOR_CZ = [-1, 0, 1];

interface ExportedBuilding {
  osmId: number;
  baseY: number;
  height: number;
  roofType: number;
  facadeStyle: number;
  colorTint: number;
  points: Array<[number, number]>; // chunk-local [lx, lz] CCW
}

interface ExportedSector {
  key: string;
  cx: number;
  cz: number;
  chunkSize: number;
  originX: number;
  originZ: number;
  buildings: ExportedBuilding[];
}

function main(): void {
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  const sectors: ExportedSector[] = [];
  let totalBuildings = 0;

  for (const cx of SECTOR_CX) {
    for (const cz of SECTOR_CZ) {
      const key = `${cx}_${cz}`;
      const binPath = path.join(CHUNKS_DIR, `${key}.bin`);
      if (!fs.existsSync(binPath)) {
        console.warn(`[export-core] missing chunk ${binPath}, skipping`);
        continue;
      }
      const raw = fs.readFileSync(binPath);
      const chunk = decodeChunk(raw);
      const buildings: ExportedBuilding[] = [];

      for (const b of chunk.buildings) {
        // Skip hero landmark override footprints (bit 0)
        if ((b.flags & 1) !== 0) continue;
        if (b.points.length < 3) continue;
        const ccw = ensureCCW(b.points);
        // Clean consecutive near-duplicate vertices
        const pts: Array<[number, number]> = [];
        for (let i = 0; i < ccw.length; i++) {
          const p = ccw[i];
          const prev = pts.length > 0 ? pts[pts.length - 1] : null;
          if (!prev || Math.hypot(p.x - prev[0], p.z - prev[1]) > 0.15) {
            pts.push([Number(p.x.toFixed(3)), Number(p.z.toFixed(3))]);
          }
        }
        if (pts.length >= 2) {
          const first = pts[0];
          const last = pts[pts.length - 1];
          if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 0.15) {
            pts.pop();
          }
        }
        if (pts.length < 3) continue;

        buildings.push({
          osmId: b.osmId,
          baseY: Number(b.baseY.toFixed(2)),
          height: Number(Math.max(3.2, b.height).toFixed(2)),
          roofType: b.roofType,
          facadeStyle: b.facadeStyle,
          colorTint: b.colorTint,
          points: pts,
        });
      }

      totalBuildings += buildings.length;
      sectors.push({
        key,
        cx,
        cz,
        chunkSize: CHUNK_SIZE,
        originX: cx * CHUNK_SIZE,
        originZ: cz * CHUNK_SIZE,
        buildings,
      });
      console.log(`[export-core] sector ${key}: ${buildings.length} buildings`);
    }
  }

  fs.writeFileSync(OUT_FILE, JSON.stringify({ chunkSize: CHUNK_SIZE, sectors }));
  const kb = (fs.statSync(OUT_FILE).size / 1024).toFixed(1);
  console.log(`[export-core] wrote ${sectors.length} sectors, ${totalBuildings} buildings -> ${OUT_FILE} (${kb} KB)`);
}

main();
