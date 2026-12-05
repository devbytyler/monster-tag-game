import { describe, expect, it } from "vitest";
import { addCharacterMod, advanceCharacterMods, advanceCharacterMotion } from "./character";
import { createArenaMods, type Mod } from "./mod";

describe("mods", () => {
  it("scatters the match's exact mod configurations", () => {
    const mods: Mod[] = [
      { type: "velocity", amount: 10, time: 10 },
      { type: "velocity", amount: 11, time: 20 },
      { type: "health", amount: 1, time: null },
      { type: "health", amount: 1, time: 10 },
    ];
    const scattered = createArenaMods(mods, () => 0.5);
    expect(scattered.map(({ type, amount, time }) => ({ type, amount, time }))).toEqual(mods);
    expect(createArenaMods([], () => 0.5)).toEqual([]);
    expect(() => createArenaMods([{ ...mods[0], time: 0 }], () => 0.5)).toThrow(
      "Invalid mod at index 0.",
    );
  });

  it("applies and expires each stat independently without affecting missing stats", () => {
    const enemy = { position: { x: 0, y: 0 }, velocity: 8, acceleration: 1, mods: [] };
    const player = { ...enemy, health: 1 };
    const health: Mod = { type: "health", amount: 1, time: 10 };
    const speed: Mod = { type: "velocity", amount: 20, time: null };
    expect(addCharacterMod(enemy, health)).toBe(enemy);
    const boosted = addCharacterMod(addCharacterMod(player, health), speed);
    expect(boosted.health).toBe(2);
    expect(boosted.velocity).toBe(28);
    const expired = advanceCharacterMods(boosted, 10);
    expect(expired.health).toBe(1);
    expect(expired.velocity).toBe(28);
    expect(expired.mods).toEqual([speed]);
    expect(player.health).toBe(1);
  });

  it("expires an acceleration mod partway through movement", () => {
    const player = { position: { x: 0, y: 0 }, velocity: 10, acceleration: 1, mods: [] };
    const boosted = addCharacterMod(player, { type: "acceleration", amount: 0.1, time: 0.5 });
    const result = advanceCharacterMotion(boosted, 1, 100);
    expect(result.character.acceleration).toBeCloseTo(1);
    expect(result.character.velocity).toBeCloseTo(10 * Math.sqrt(1.1));
    expect(result.distance).toBeCloseTo(
      (10 * (Math.sqrt(1.1) - 1)) / Math.log(1.1) + 5 * Math.sqrt(1.1),
    );
    expect(result.character.mods).toEqual([]);
  });

  it("restores neutral acceleration after stacked fractional mods expire", () => {
    const player = { position: { x: 0, y: 0 }, velocity: 10, acceleration: 1, mods: [] };
    const boosted = addCharacterMod(
      addCharacterMod(player, { type: "acceleration", amount: 0.1, time: 1 }),
      { type: "acceleration", amount: 0.4, time: 2 },
    );
    expect(advanceCharacterMotion(boosted, 2, 0).character.acceleration).toBe(1);
  });

  it("removes a temporary velocity boost but retains speed gained while it was active", () => {
    const enemy = { position: { x: 0, y: 0 }, velocity: 100, acceleration: 1.1, mods: [] };
    const boosted = addCharacterMod(enemy, { type: "velocity", amount: 50, time: 1 });
    const result = advanceCharacterMotion(boosted, 1, 1000);
    expect(result.character.velocity).toBeCloseTo(115);
    expect(result.character.mods).toEqual([]);
  });
});
