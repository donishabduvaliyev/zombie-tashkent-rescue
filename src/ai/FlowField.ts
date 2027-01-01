export interface BlockedSampler {
  isBlocked(x: number, z: number): boolean;
}

const INF_DIST = 65535;
const ALL_DIRS: ReadonlyArray<[number, number, number]> = [
  [1, 0, 10],
  [-1, 0, 10],
  [0, 1, 10],
  [0, -1, 10],
  [1, 1, 14],
  [-1, 1, 14],
  [1, -1, 14],
  [-1, -1, 14],
];

/**
 * Zero-allocation local 2D Flow-Field (41x41 grid, 5m cells = 205m x 205m)
 * routing 150+ zombies around city blocks, alleys, and pileups at O(1) per zombie.
 */
export class FlowField {
  public readonly size: number;
  public readonly cellSize: number;
  private readonly half: number;
  private readonly count: number;

  private originX = 0;
  private originZ = 0;
  private built = false;

  private readonly blocked: Uint8Array;
  private readonly dist: Uint16Array;
  private readonly dirX: Float32Array;
  private readonly dirZ: Float32Array;
  // Simple circular min-bucket/FIFO queue (cardinal/diagonal costs 10/14)
  private readonly queue: Int32Array;
  private readonly inQueue: Uint8Array;

  constructor(size = 41, cellSize = 5) {
    this.size = size;
    this.cellSize = cellSize;
    this.half = Math.floor(size / 2);
    this.count = size * size;
    this.blocked = new Uint8Array(this.count);
    this.dist = new Uint16Array(this.count);
    this.dirX = new Float32Array(this.count);
    this.dirZ = new Float32Array(this.count);
    this.queue = new Int32Array(this.count * 4);
    this.inQueue = new Uint8Array(this.count);
  }

  public getOrigin(): { x: number; z: number } {
    return { x: this.originX, z: this.originZ };
  }

  public rebuild(targetX: number, targetZ: number, sampler: BlockedSampler): void {
    const s = this.size;
    const cs = this.cellSize;
    const h = this.half;

    this.originX = Math.round(targetX / cs) * cs;
    this.originZ = Math.round(targetZ / cs) * cs;

    // 1. Sample blocked cells (keep center cell + immediate 4-neighbors walkable)
    for (let gz = 0; gz < s; gz++) {
      const wz = this.originZ + (gz - h) * cs;
      const row = gz * s;
      for (let gx = 0; gx < s; gx++) {
        const idx = row + gx;
        const wx = this.originX + (gx - h) * cs;
        const isCenterOrAdj = Math.abs(gx - h) + Math.abs(gz - h) <= 1;
        this.blocked[idx] = !isCenterOrAdj && sampler.isBlocked(wx, wz) ? 1 : 0;
        this.dist[idx] = INF_DIST;
        this.dirX[idx] = 0;
        this.dirZ[idx] = 0;
        this.inQueue[idx] = 0;
      }
    }

    // 2. SPFA / weighted BFS with costs 10 (cardinal) and 14 (diagonal, no corner-cutting)
    const centerIdx = h * s + h;
    this.dist[centerIdx] = 0;
    let qHead = 0;
    let qTail = 0;
    const qMask = this.queue.length - 1;
    const qLen = this.queue.length;
    const push = (idx: number) => {
      this.queue[qTail] = idx;
      qTail = (qTail + 1) % qLen;
      this.inQueue[idx] = 1;
    };
    const pop = (): number => {
      const v = this.queue[qHead];
      qHead = (qHead + 1) % qLen;
      this.inQueue[v] = 0;
      return v;
    };
    void qMask;

    push(centerIdx);
    while (qHead !== qTail) {
      const cur = pop();
      const cx = cur % s;
      const cz = (cur - cx) / s;
      const curD = this.dist[cur];

      for (let k = 0; k < ALL_DIRS.length; k++) {
        const [ox, oz, stepCost] = ALL_DIRS[k];
        const nx = cx + ox;
        const nz = cz + oz;
        if (nx < 0 || nz < 0 || nx >= s || nz >= s) continue;
        const nIdx = nz * s + nx;
        if (this.blocked[nIdx]) continue;
        // Prevent diagonal corner cutting through two adjacent blocked walls
        if (ox !== 0 && oz !== 0) {
          if (this.blocked[cz * s + nx] || this.blocked[nz * s + cx]) continue;
        }
        const nd = curD + stepCost;
        if (nd < this.dist[nIdx]) {
          this.dist[nIdx] = nd;
          if (!this.inQueue[nIdx]) push(nIdx);
        }
      }
    }

    // 3. Build smooth unit direction vectors pointing downhill toward target
    for (let gz = 0; gz < s; gz++) {
      const row = gz * s;
      for (let gx = 0; gx < s; gx++) {
        const idx = row + gx;
        const myD = this.dist[idx];
        if (myD === INF_DIST || myD === 0 || this.blocked[idx]) continue;

        let bestD = myD;
        let bx = 0;
        let bz = 0;
        for (let k = 0; k < ALL_DIRS.length; k++) {
          const [ox, oz] = ALL_DIRS[k];
          const nx = gx + ox;
          const nz = gz + oz;
          if (nx < 0 || nz < 0 || nx >= s || nz >= s) continue;
          const nIdx = nz * s + nx;
          if (this.blocked[nIdx]) continue;
          if (ox !== 0 && oz !== 0) {
            if (this.blocked[gz * s + nx] || this.blocked[nz * s + gx]) continue;
          }
          const nd = this.dist[nIdx];
          if (nd < bestD) {
            bestD = nd;
            bx = ox;
            bz = oz;
          }
        }
        if (bx === 0 && bz === 0) continue;

        // Average downhill neighbors strictly in the same hemisphere as the winning direction (bx, bz)
        // so corners stay smooth without symmetric opposing vectors ever cancelling out
        let avgX = 0;
        let avgZ = 0;
        for (let k = 0; k < ALL_DIRS.length; k++) {
          const [ox, oz] = ALL_DIRS[k];
          if (ox * bx + oz * bz < 0) continue;
          const nx = gx + ox;
          const nz = gz + oz;
          if (nx < 0 || nz < 0 || nx >= s || nz >= s) continue;
          const nIdx = nz * s + nx;
          if (this.blocked[nIdx]) continue;
          if (ox !== 0 && oz !== 0) {
            if (this.blocked[gz * s + nx] || this.blocked[nz * s + gx]) continue;
          }
          const nd = this.dist[nIdx];
          if (nd < myD) {
            const w = myD - nd;
            const len = Math.hypot(ox, oz) || 1;
            avgX += (ox / len) * w;
            avgZ += (oz / len) * w;
          }
        }

        const avgLen = Math.hypot(avgX, avgZ);
        if (avgLen > 0.05) {
          this.dirX[idx] = avgX / avgLen;
          this.dirZ[idx] = avgZ / avgLen;
        } else {
          const len = Math.hypot(bx, bz);
          this.dirX[idx] = bx / len;
          this.dirZ[idx] = bz / len;
        }
      }
    }

    this.built = true;
  }

  public sample(x: number, z: number, out: { x: number; z: number }): boolean {
    if (!this.built) return false;
    const gx = Math.round((x - this.originX) / this.cellSize) + this.half;
    const gz = Math.round((z - this.originZ) / this.cellSize) + this.half;
    if (gx < 0 || gz < 0 || gx >= this.size || gz >= this.size) return false;
    const idx = gz * this.size + gx;
    const d = this.dist[idx];
    if (d === INF_DIST || d === 0) return false;
    const dx = this.dirX[idx];
    const dz = this.dirZ[idx];
    if (dx === 0 && dz === 0) return false;
    out.x = dx;
    out.z = dz;
    return true;
  }

  public isCellBlocked(x: number, z: number): boolean {
    if (!this.built) return false;
    const gx = Math.round((x - this.originX) / this.cellSize) + this.half;
    const gz = Math.round((z - this.originZ) / this.cellSize) + this.half;
    if (gx < 0 || gz < 0 || gx >= this.size || gz >= this.size) return false;
    return this.blocked[gz * this.size + gx] === 1;
  }
}
