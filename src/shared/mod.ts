import { ARENA_HEIGHT, ARENA_WIDTH, circlesCollide, type Position } from "./arena";
import type { CharacterStats } from "./character";
import { every, type Every } from "./every";
import { choiceOptions, resolveChoice, type Choice } from "./sample";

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
export type ModChoice = Choice<Mod>;
type ModEntry = ModChoice | Every<ModChoice>;
export type ModDefinitions = Iterable<ModEntry | Iterable<ModEntry>>;

/**
 * Validates and separates immediate and scheduled pickup definitions.
 *
 * @example
 * const { immediate, scheduled } = prepareModDefinitions([every(3, life)]);
 */
export function prepareModDefinitions(entries: ModDefinitions): {
  immediate: ModChoice[];
  scheduled: Every<ModChoice>[];
  all: Mod[];
} {
  const flattened: ModEntry[] = [];
  for (const entry of entries) {
    if (Symbol.iterator in entry) {
      for (const mod of entry) flattened.push(mod);
    } else {
      flattened.push(entry);
    }
  }
  const immediate: ModChoice[] = [];
  const scheduled: Every<ModChoice>[] = [];
  const all: Mod[] = [];
  const definitions = new Map<string, { stat: ModStat; locked: boolean }>();
  flattened.forEach((entry, index) => {
    const rule =
      "kind" in entry && entry.kind === "every" ? every(entry.interval, entry.value) : null;
    const choice = "kind" in entry && entry.kind === "every" ? entry.value : entry;
    for (const mod of choiceOptions(choice)) {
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
      all.push(mod);
    }
    if (rule) scheduled.push(rule);
    else immediate.push(choice);
  });
  return { immediate, scheduled, all };
}

export function createArenaMods(
  entries: ModDefinitions,
  random: () => number,
  includeScheduled = false,
): ArenaMod[] {
  const prepared = prepareModDefinitions(entries);
  const mods = includeScheduled ? prepared.all : prepared.immediate;
  return mods.map((choice, index) => {
    const mod = resolveChoice(choice, random);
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

/**
 * Places one pickup uniformly inside the arena.
 *
 * @example
 * const pickup = spawnArenaMod(life, "mod-1", () => 0.5);
 */
export function spawnArenaMod(choice: ModChoice, id: string, random: () => number): ArenaMod {
  const mod = resolveChoice(choice, random);
  return {
    ...mod,
    id,
    position: {
      x: MOD_RADIUS + random() * (ARENA_WIDTH - MOD_RADIUS * 2),
      y: MOD_RADIUS + random() * (ARENA_HEIGHT - MOD_RADIUS * 2),
    },
  };
}

export function touchesMod(position: Position, radius: number, mod: ArenaMod): boolean {
  return circlesCollide(position, radius, mod.position, MOD_RADIUS);
}
