import { describe, expect, it } from "vitest";
import { advanceMods, modifiedVelocity, velocityForTick, type Mod } from "./mod";

describe("mods", () => {
  it("expires temporary mods independently while preserving permanent mods", () => {
    const mods: Mod[] = [
      { type: "velocity", amount: 50, remainingSeconds: 1 },
      { type: "velocity", amount: 20, remainingSeconds: null },
      { type: "velocity", amount: 30, remainingSeconds: 2 },
    ];
    expect(modifiedVelocity(100, mods)).toBe(200);
    expect(velocityForTick(100, mods, 2)).toBe(175);
    expect(advanceMods(mods, 1)).toEqual([
      { type: "velocity", amount: 20, remainingSeconds: null },
      { type: "velocity", amount: 30, remainingSeconds: 1 },
    ]);
    expect(mods[0].remainingSeconds).toBe(1);
  });
});
