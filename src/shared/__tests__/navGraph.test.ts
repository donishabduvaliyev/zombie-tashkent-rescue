import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RoadClass } from '../chunkFormat';
import { findNearestNode, findShortestPath, type NavGraph } from '../navGraph';

describe('navGraph A*', () => {
  it('finds shortest weighted path and handles disconnected nodes', () => {
    const graph: NavGraph = {
      nodes: [
        { id: 0, x: 0, z: 0 },
        { id: 1, x: 100, z: 0 },
        { id: 2, x: 200, z: 0 },
        { id: 3, x: 100, z: 500 }, // disconnected
      ],
      adj: [
        [{ to: 1, dist: 100, roadClass: RoadClass.Primary }],
        [{ to: 2, dist: 100, roadClass: RoadClass.Primary }],
        [],
        [],
      ],
    };

    const p = findShortestPath(graph, 0, 2);
    expect(p).toHaveLength(3);
    expect(p[2]).toEqual({ x: 200, z: 0 });
    expect(findShortestPath(graph, 0, 3)).toEqual([]);
  });

  it('routes across the compiled Central Tashkent road graph', () => {
    const navPath = path.resolve(process.cwd(), 'public/assets/city/navgraph.json');
    const nav = JSON.parse(fs.readFileSync(navPath, 'utf8')) as NavGraph;
    const manifestPath = path.resolve(process.cwd(), 'public/assets/chunks/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    const start = findNearestNode(nav, manifest.spawnPoint.x, manifest.spawnPoint.z);
    const nestOne = manifest.heroLandmarks.find((l: { id: string }) => l.id === 'nest_one');
    const goal = findNearestNode(nav, nestOne.x, nestOne.z);

    expect(start).toBeGreaterThanOrEqual(0);
    expect(goal).toBeGreaterThanOrEqual(0);

    const route = findShortestPath(nav, start, goal);
    expect(route.length).toBeGreaterThan(10);
  });
});
