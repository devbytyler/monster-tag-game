import { describe, expect, it } from "vitest";
import { addCharacterMod, advanceCharacterMods } from "./character";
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
    const enemy = { position: { x: 0, y: 0 }, velocity: 8, mods: [] };
    const player = { ...enemy, health: 1 };
    const health: Mod = { type: "health", amount: 1, time: 10 };
    const speed: Mod = { type: "velocity", amount: 20, time: null };
    expect(addCharacterMod(enemy, health)).toBe(enemy);
    const boosted = addCharacterMod(addCharacterMod(player, health), speed);
    expect(boosted.health).toBe(2);
    expect(boosted.velocity).toBe(28);
    const expired = advanceCharacterMods(boosted, 10).character;
    expect(expired.health).toBe(1);
    expect(expired.velocity).toBe(28);
    expect(expired.mods).toEqual([speed]);
    expect(player.health).toBe(1);
  });
});
