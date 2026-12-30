import type { RoadClass, Vec2 } from './chunkFormat';

export interface NavNode {
  id: number;
  x: number;
  z: number;
}

export interface NavEdge {
  to: number;
  dist: number;
  roadClass: RoadClass;
}

export interface NavGraph {
  nodes: NavNode[];
  adj: NavEdge[][];
}

interface HeapItem {
  id: number;
  f: number;
}

class MinHeap {
  private items: HeapItem[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: HeapItem): void {
    this.items.push(item);
    let i = this.items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.items[p].f <= this.items[i].f) break;
      const tmp = this.items[p];
      this.items[p] = this.items[i];
      this.items[i] = tmp;
      i = p;
    }
  }

  pop(): HeapItem | undefined {
    const n = this.items.length;
    if (n === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (n > 1) {
      this.items[0] = last;
      let i = 0;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < this.items.length && this.items[l].f < this.items[smallest].f) smallest = l;
        if (r < this.items.length && this.items[r].f < this.items[smallest].f) smallest = r;
        if (smallest === i) break;
        const tmp = this.items[i];
        this.items[i] = this.items[smallest];
        this.items[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

export function findNearestNode(graph: NavGraph, x: number, z: number): number {
  let bestId = -1;
  let bestDistSq = Infinity;
  for (let i = 0; i < graph.nodes.length; i++) {
    const n = graph.nodes[i];
    if (graph.adj[i].length === 0) continue;
    const dx = n.x - x;
    const dz = n.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestId = i;
    }
  }
  return bestId;
}

const CLASS_WEIGHT: Record<number, number> = {
  0: 0.85,
  1: 0.92,
  2: 1.0,
  3: 1.08,
  4: 1.25,
  5: 1.45,
  6: 3.0,
};

/**
 * A* shortest road path returning world-space (x, z) waypoints.
 * Returns [] if either node is invalid or no path exists.
 */
export function findShortestPath(graph: NavGraph, startId: number, goalId: number): Vec2[] {
  const n = graph.nodes.length;
  if (startId < 0 || startId >= n || goalId < 0 || goalId >= n) return [];
  if (startId === goalId) {
    return [{ x: graph.nodes[startId].x, z: graph.nodes[startId].z }];
  }

  const goal = graph.nodes[goalId];
  const gScore = new Float64Array(n).fill(Infinity);
  const cameFrom = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);

  gScore[startId] = 0;
  const open = new MinHeap();
  const h0 = Math.hypot(goal.x - graph.nodes[startId].x, goal.z - graph.nodes[startId].z) * 0.85;
  open.push({ id: startId, f: h0 });

  while (open.size > 0) {
    const current = open.pop()!;
    if (closed[current.id]) continue;
    if (current.id === goalId) {
      const path: Vec2[] = [];
      let cur = goalId;
      while (cur !== -1) {
        const node = graph.nodes[cur];
        path.push({ x: node.x, z: node.z });
        cur = cameFrom[cur];
      }
      path.reverse();
      return path;
    }

    closed[current.id] = 1;
    const edges = graph.adj[current.id];
    const baseG = gScore[current.id];
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (closed[e.to]) continue;
      const weight = CLASS_WEIGHT[e.roadClass] ?? 1.2;
      const tentative = baseG + e.dist * weight;
      if (tentative < gScore[e.to]) {
        cameFrom[e.to] = current.id;
        gScore[e.to] = tentative;
        const tn = graph.nodes[e.to];
        const h = Math.hypot(goal.x - tn.x, goal.z - tn.z) * 0.85;
        open.push({ id: e.to, f: tentative + h });
      }
    }
  }

  return [];
}
