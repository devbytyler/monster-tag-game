import { ARENA_HEIGHT, ARENA_WIDTH, circlesCollide, type Position } from "./arena";
import type { CharacterStats } from "./character";

export const MOD_RADIUS = 7;

export const MOD_TYPES = [
  "velocity",
  "acceleration",
  "health",
] as const satisfies readonly (keyof CharacterStats)[];
export type ModType = (typeof MOD_TYPES)[number];
export interface Mod {
  type: ModType;
  amount: number;
  time: number | null;
}

export type ArenaMod = Mod & { id: string; position: Position };

export function createArenaMods(mods: readonly Mod[], random: () => number): ArenaMod[] {
  return mods.map((mod, index) => {
    if (
      !MOD_TYPES.some((type) => type === mod.type) ||
      !Number.isFinite(mod.amount) ||
      mod.amount < 0 ||
      (mod.time !== null && (!Number.isFinite(mod.time) || mod.time <= 0))
    ) {
      throw new Error(`Invalid mod at index ${index}.`);
    }
    return {
      ...mod,
      id: `mod-${index + 1}`,
      position: {
        x: (ARENA_WIDTH * (index + 0.25 + random() * 0.5)) / mods.length,
        y: MOD_RADIUS + random() * (ARENA_HEIGHT - MOD_RADIUS * 2),
      },
    };
  });
}

export function touchesMod(position: Position, radius: number, mod: ArenaMod): boolean {
  return circlesCollide(position, radius, mod.position, MOD_RADIUS);
}
