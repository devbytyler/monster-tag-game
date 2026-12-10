import { describe, expect, it } from "vitest";
import { PLAYER_SPEED } from "../shared/player";
import { createVelocityTrail } from "./velocityTrail";

function length(points: readonly { x: number; y: number }[]) {
  return points.slice(1).reduce((total, point, index) => {
    const previous = points[index];
    return total + Math.hypot(point.x - previous.x, point.y - previous.y);
  }, 0);
}

describe("velocity trails", () => {
  it("shows no trail at or below base speed and lengthens it above base", () => {
    const trail = createVelocityTrail();
    trail.update({ x: 0, y: 0 }, PLAYER_SPEED, 0, 0);
    for (let x = 10; x <= 100; x += 10) trail.update({ x, y: 0 }, PLAYER_SPEED, 0, x);
    const normal = trail.update({ x: 110, y: 0 }, PLAYER_SPEED, 0, 110);
    const belowBase = trail.update({ x: 110, y: 0 }, PLAYER_SPEED - 20, 0, 111);
    const boosted = trail.update({ x: 120, y: 0 }, PLAYER_SPEED + 50, 0, 120);
    const fast = trail.update({ x: 130, y: 0 }, PLAYER_SPEED + 150, 0, 130);
    const capped = trail.update({ x: 140, y: 0 }, 1000, 0, 140);

    expect(normal).toEqual([]);
    expect(belowBase).toEqual([]);
    expect(length(boosted)).toBeCloseTo(14);
    expect(length(fast)).toBeCloseTo(42);
    expect(length(capped)).toBeCloseTo(64);
    expect(fast[0]).toEqual({ x: 130, y: 0 });
    expect(fast[fast.length - 1]).toEqual({ x: 88, y: 0 });
  });

  it("follows turns and clears when stopped, respawned, or returning after a long pause", () => {
    const trail = createVelocityTrail();
    trail.update({ x: 0, y: 0 }, 300, 0, 0);
    trail.update({ x: 10, y: 0 }, 300, 0, 20);
    const turn = trail.update({ x: 10, y: 10 }, 300, 0, 40);
    expect(turn).toEqual([
      { x: 10, y: 10 },
      { x: 10, y: 0 },
      { x: 0, y: 0 },
    ]);
    expect(trail.update({ x: 10, y: 10 }, 300, 0, 100)).toBe(turn);
    const slower = trail.update({ x: 10, y: 10 }, PLAYER_SPEED, 0, 110);
    expect(slower).toEqual([]);
    expect(slower).not.toBe(turn);
    expect(trail.update({ x: 10, y: 10 }, 300, 0, 161)).toEqual([]);
    expect(trail.update({ x: 20, y: 10 }, 0, 0, 180)).toEqual([]);
    expect(trail.update({ x: 100, y: 100 }, 300, 1, 200)).toEqual([]);
    expect(trail.update({ x: 110, y: 100 }, 300, 1, 220)).toHaveLength(2);
    expect(trail.update({ x: 200, y: 100 }, 300, 1, 500)).toEqual([]);
    expect(trail.update({ x: 210, y: 100 }, 300, 1, 520)).toEqual([
      { x: 210, y: 100 },
      { x: 200, y: 100 },
    ]);
  });
});
