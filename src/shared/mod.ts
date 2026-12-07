import { ARENA_HEIGHT, ARENA_WIDTH, circlesCollide, type Position } from "./arena";
import type { CharacterStats } from "./character";

export const MOD_RADIUS = 9;

export const MOD_STATS = [
  "velocity",
  "acceleration",
  "health",
] as const satisfies readonly (keyof CharacterStats)[];
export type ModStat = (typeof MOD_STATS)[number];
export type Mod = { name: string; stat: ModStat } & (
  | { amount: number; time: number | null }
  | { amount: null; time: number }
);
export type ActiveMod = Mod & { time: number };

export type ArenaMod = Mod & { id: string; position: Position };

export function createArenaMods(mods: readonly Mod[], random: () => number): ArenaMod[] {
  const definitions = new Map<string, { stat: ModStat; locked: boolean }>();
  return mods.map((mod, index) => {
    const definition = definitions.get(mod.name);
    if (
      !mod.name.trim() ||
      !MOD_STATS.some((stat) => stat === mod.stat) ||
      (mod.amount !== null && !Number.isFinite(mod.amount)) ||
      (mod.time !== null && (!Number.isFinite(mod.time) || mod.time <= 0)) ||
      (mod.amount === null && mod.time === null) ||
      (definition !== undefined &&
        (definition.stat !== mod.stat || definition.locked !== (mod.amount === null)))
    ) {
      throw new Error(`Invalid mod at index ${index}.`);
    }
    definitions.set(mod.name, { stat: mod.stat, locked: mod.amount === null });
    const x = (ARENA_WIDTH * (index + 0.25 + random() * 0.5)) / mods.length;
    return {
      ...mod,
      id: `mod-${index + 1}`,
      position: {
        x: Math.max(MOD_RADIUS, Math.min(ARENA_WIDTH - MOD_RADIUS, x)),
        y: MOD_RADIUS + random() * (ARENA_HEIGHT - MOD_RADIUS * 2),
      },
    };
  });
}

export function touchesMod(position: Position, radius: number, mod: ArenaMod): boolean {
  return circlesCollide(position, radius, mod.position, MOD_RADIUS);
}
