import { describe, expect, it, vi } from "vitest";
import { ARENA_HEIGHT, ARENA_WIDTH } from "./arena";
import { PLAYER_RADIUS, PLAYER_SPEED, movePlayer, randomPlayerPosition } from "./player";

describe("player spawn positions", () => {
  it("uses the supplied randomness and keeps the full dot inside the arena", () => {
    const random = vi.fn().mockReturnValueOnce(0).mockReturnValueOnce(0.999999);
    const position = randomPlayerPosition(random);
    expect(position.x).toBe(PLAYER_RADIUS);
    expect(position.y).toBeGreaterThan(ARENA_HEIGHT - PLAYER_RADIUS - 0.01);
    expect(position.y).toBeLessThan(ARENA_HEIGHT - PLAYER_RADIUS);

    const opposite = randomPlayerPosition(() => 0.999999);
    expect(opposite.x).toBeLessThan(ARENA_WIDTH - PLAYER_RADIUS);
    expect(opposite.x).toBeGreaterThan(ARENA_WIDTH - PLAYER_RADIUS - 0.01);
  });

  describe("player movement", () => {
    it("uses elapsed time and normalizes diagonal movement", () => {
      const start = { x: 320, y: 200 };
      const right = movePlayer(start, { x: 1, y: 0 }, PLAYER_SPEED, 0.5);
      const diagonal = movePlayer(start, { x: 1, y: -1 }, PLAYER_SPEED, 0.5);
      expect(right).toEqual({ x: start.x + PLAYER_SPEED * 0.5, y: start.y });
      expect(Math.hypot(diagonal.x - start.x, diagonal.y - start.y)).toBeCloseTo(
        PLAYER_SPEED * 0.5,
      );
      const first = movePlayer(start, { x: -1, y: 1 }, PLAYER_SPEED, 0.2);
      const second = movePlayer(first, { x: -1, y: 1 }, PLAYER_SPEED, 0.3);
      const combined = movePlayer(start, { x: -1, y: 1 }, PLAYER_SPEED, 0.5);
      expect(second.x).toBeCloseTo(combined.x);
      expect(second.y).toBeCloseTo(combined.y);
      expect(movePlayer(start, { x: 0, y: 0 }, PLAYER_SPEED, 1)).toEqual(start);
      expect(movePlayer(start, { x: 1, y: 0 }, 0, 1)).toEqual(start);
      expect(movePlayer(start, { x: 1, y: 0 }, 40, 0.5)).toEqual({ x: 340, y: 200 });
    });

    it("keeps the entire player within each arena edge", () => {
      expect(movePlayer({ x: 20, y: 20 }, { x: -1, y: -1 }, PLAYER_SPEED, 2)).toEqual({
        x: PLAYER_RADIUS,
        y: PLAYER_RADIUS,
      });
      expect(movePlayer({ x: 620, y: 380 }, { x: 1, y: 1 }, PLAYER_SPEED, 2)).toEqual({
        x: ARENA_WIDTH - PLAYER_RADIUS,
        y: ARENA_HEIGHT - PLAYER_RADIUS,
      });
    });
  });
});
