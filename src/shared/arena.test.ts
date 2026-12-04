import { describe, expect, it, vi } from "vitest";
import { ARENA_HEIGHT, ARENA_WIDTH, PLAYER_RADIUS, randomPlayerPosition } from "./arena";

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
});
