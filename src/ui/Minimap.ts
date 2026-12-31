import { CHUNK_SIZE, RoadClass, type CityChunkManifest, type Vec2 } from '../shared/chunkFormat';
import type { ChunkStreamer } from '../world/ChunkStreamer';
import type { ZombieKind } from '../entities/ZombieManager';
import type { CivilianState } from '../entities/CivilianManager';
import type { LootCrate } from '../world/LootZoneManager';

export class Minimap {
  public readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly size = 148;
  private readonly rangeMeters = 190;

  constructor(private readonly manifest: CityChunkManifest) {
    this.canvas = document.createElement('canvas');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = this.size * dpr;
    this.canvas.height = this.size * dpr;
    this.canvas.style.width = `${this.size}px`;
    this.canvas.style.height = `${this.size}px`;
    this.canvas.className = 'minimap-canvas';
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.scale(dpr, dpr);
  }

  public render(
    px: number,
    pz: number,
    headingYaw: number,
    streamer: ChunkStreamer,
    gpsRoute: Vec2[],
    zombies: Array<{ x: number; z: number; kind: ZombieKind }> = [],
    crates: LootCrate[] = [],
    civilians: Array<{ x: number; z: number; state: CivilianState }> = [],
    worldCars: Array<{ x: number; z: number; drivable: boolean }> = [],
  ): void {
    const ctx = this.ctx;
    const s = this.size;
    const half = s * 0.5;
    const scale = half / this.rangeMeters;

    ctx.clearRect(0, 0, s, s);
    ctx.save();
    ctx.fillStyle = '#0d131d';
    ctx.fillRect(0, 0, s, s);

    // Rotate map so player forward always points UP
    ctx.translate(half, half);
    ctx.rotate(headingYaw);

    const drawWorldPoint = (wx: number, wz: number): [number, number] => [
      (wx - px) * scale,
      (wz - pz) * scale,
    ];

    // Loaded chunk buildings & roads
    for (const ch of streamer.getLoadedChunks()) {
      if (ch.tier !== 'detail') continue;
      const ox = ch.cx * CHUNK_SIZE;
      const oz = ch.cz * CHUNK_SIZE;

      // Subtle building footprints
      ctx.fillStyle = 'rgba(130, 148, 172, 0.22)';
      for (const b of ch.data.buildings) {
        if (b.points.length < 3) continue;
        ctx.beginPath();
        const [sx, sy] = drawWorldPoint(ox + b.points[0].x, oz + b.points[0].z);
        ctx.moveTo(sx, sy);
        for (let i = 1; i < b.points.length; i++) {
          const [bx, by] = drawWorldPoint(ox + b.points[i].x, oz + b.points[i].z);
          ctx.lineTo(bx, by);
        }
        ctx.closePath();
        ctx.fill();
      }

      // Roads
      for (const r of ch.data.roads) {
        if (r.roadClass === RoadClass.Footway || r.points.length < 2) continue;
        ctx.beginPath();
        const [sx, sy] = drawWorldPoint(ox + r.points[0].x, oz + r.points[0].z);
        ctx.moveTo(sx, sy);
        for (let i = 1; i < r.points.length; i++) {
          const [rx, ry] = drawWorldPoint(ox + r.points[i].x, oz + r.points[i].z);
          ctx.lineTo(rx, ry);
        }
        ctx.strokeStyle =
          r.roadClass <= RoadClass.Primary
            ? '#cbd5e1'
            : r.roadClass <= RoadClass.Secondary
              ? '#8fa0b5'
              : '#4a5568';
        ctx.lineWidth = r.roadClass <= RoadClass.Primary ? 3.2 : r.roadClass <= RoadClass.Secondary ? 2.1 : 1.1;
        ctx.stroke();
      }
    }

    // Active A* GPS Route
    if (gpsRoute.length > 1) {
      ctx.beginPath();
      const [rx0, ry0] = drawWorldPoint(gpsRoute[0].x, gpsRoute[0].z);
      ctx.moveTo(rx0, ry0);
      for (let i = 1; i < gpsRoute.length; i++) {
        const [rx, ry] = drawWorldPoint(gpsRoute[i].x, gpsRoute[i].z);
        ctx.lineTo(rx, ry);
      }
      ctx.strokeStyle = '#c7ff36';
      ctx.lineWidth = 3.2;
      ctx.stroke();
    }

    // Loot zone markers (bright amber if active, dim grey if looted)
    if (crates.length > 0) {
      for (const c of crates) {
        const [lx, ly] = drawWorldPoint(c.x, c.z);
        if (Math.hypot(lx, ly) > half - 6) continue;
        ctx.fillStyle = c.looted ? 'rgba(148,163,184,0.4)' : '#f59e0b';
        ctx.beginPath();
        ctx.moveTo(lx, ly - 4);
        ctx.lineTo(lx + 4, ly);
        ctx.lineTo(lx, ly + 4);
        ctx.lineTo(lx - 4, ly);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      for (const lz of this.manifest.lootZones) {
        const [lx, ly] = drawWorldPoint(lz.x, lz.z);
        if (Math.hypot(lx, ly) > half - 6) continue;
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(lx, ly, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Live zombie radar blips
    for (const z of zombies) {
      const [zx, zy] = drawWorldPoint(z.x, z.z);
      if (Math.hypot(zx, zy) > half - 5) continue;
      ctx.fillStyle = z.kind === 'brute' ? '#ff2222' : z.kind === 'runner' ? '#fb7185' : '#ef4444';
      ctx.beginPath();
      ctx.arc(zx, zy, z.kind === 'brute' ? 3.2 : 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // Nearby abandoned cars (subtle grey) and parked drivable hero cars (gold square)
    for (const wc of worldCars) {
      const [wx, wy] = drawWorldPoint(wc.x, wc.z);
      if (Math.hypot(wx, wy) > half - 6) continue;
      if (wc.drivable) {
        ctx.fillStyle = '#facc15';
        ctx.fillRect(wx - 3.2, wy - 3.2, 6.4, 6.4);
        ctx.strokeStyle = '#0b0e14';
        ctx.lineWidth = 1;
        ctx.strokeRect(wx - 3.2, wy - 3.2, 6.4, 6.4);
      } else {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
        ctx.fillRect(wx - 1.8, wy - 1.8, 3.6, 3.6);
      }
    }

    // Only draw civilians already following you on foot — unrescued survivors stay hidden for tension
    for (const c of civilians) {
      if (c.state !== 'following') continue;
      const [cx, cy] = drawWorldPoint(c.x, c.z);
      if (Math.hypot(cx, cy) > half - 5) continue;
      ctx.fillStyle = '#4ade80';
      ctx.beginPath();
      ctx.arc(cx, cy, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Safe Garage zone ring + center beacon
    const [gx, gy] = drawWorldPoint(this.manifest.safeGarage.x, this.manifest.safeGarage.z);
    if (Math.hypot(gx, gy) < half + 18) {
      ctx.strokeStyle = 'rgba(34, 197, 94, 0.45)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(gx, gy, 24 * scale, 0, Math.PI * 2);
      ctx.stroke();
    }
    const gDist = Math.hypot(gx, gy);
    const clampG = gDist > half - 8 ? (half - 8) / gDist : 1;
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(gx * clampG, gy * clampG, 4.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0b0e14';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.restore();

    // Player directional triangle (always pointing UP)
    ctx.save();
    ctx.translate(half, half);
    ctx.fillStyle = '#c7ff36';
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5.5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5.5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#0b0e14';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();

    // Compass 'N' tick
    ctx.save();
    ctx.translate(half, half);
    const nAngle = headingYaw - Math.PI / 2;
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', Math.cos(nAngle) * (half - 10), Math.sin(nAngle) * (half - 10));
    ctx.restore();
  }
}
