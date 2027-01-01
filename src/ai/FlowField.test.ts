import { describe, expect, it } from 'vitest';
import { FlowField } from './FlowField';

describe('FlowField', () => {
  it('routes smoothly around a solid wall blocking direct path to target', () => {
    const ff = new FlowField(21, 5);
    // Horizontal wall at z = -15 spanning x ∈ [-20, 20], leaving gaps at x = ±25
    const wall = {
      isBlocked: (x: number, z: number) => Math.abs(z - -15) < 2.6 && Math.abs(x) <= 20,
    };
    ff.rebuild(0, 0, wall);

    const out = { x: 0, z: 0 };
    // Directly against the wall center at (0, -20) — must detour sideways (|dirX| > 0) rather than straight into wall!
    expect(ff.sample(0, -20, out)).toBe(true);
    expect(Math.abs(out.x)).toBeGreaterThan(0.3);

    // Walk along flow field from (0, -30) and verify we reach near (0, 0) without stepping on wall
    let cx = 0;
    let cz = -30;
    let reached = false;
    for (let step = 0; step < 60; step++) {
      if (Math.hypot(cx, cz) < 7) {
        reached = true;
        break;
      }
      expect(ff.sample(cx, cz, out)).toBe(true);
      cx += out.x * 3.0;
      cz += out.z * 3.0;
      expect(wall.isBlocked(cx, cz)).toBe(false);
    }
    expect(reached).toBe(true);
  });

  it('returns false for out-of-bounds and unreachable enclosed cells', () => {
    const ff = new FlowField(15, 5);
    // Sealed box around (-25, 0)
    const box = {
      isBlocked: (x: number, z: number) => {
        const dx = Math.abs(x + 25);
        const dz = Math.abs(z);
        return (Math.abs(dx - 5) < 2.6 && dz <= 7) || (Math.abs(dz - 5) < 2.6 && dx <= 7);
      },
    };
    ff.rebuild(0, 0, box);
    const out = { x: 0, z: 0 };

    // Out of bounds
    expect(ff.sample(500, 500, out)).toBe(false);
    // Completely enclosed inside box
    expect(ff.sample(-25, 0, out)).toBe(false);
    // Open cell converges toward origin
    expect(ff.sample(20, 0, out)).toBe(true);
    expect(out.x).toBeLessThan(-0.9);
  });
});
