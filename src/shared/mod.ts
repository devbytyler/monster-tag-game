import {
  ARENA_HEIGHT,
  ARENA_PLAY_INSET,
  ARENA_SIDE_WALL,
  ARENA_WIDTH,
  circlesCollide,
  type Position,
} from "./arena";
import type { CharacterStats } from "./character";
import { rollChance, type Chance } from "./util";
import { every, type Every } from "./util/every";
import { choiceOptions, resolveChoice, type Choice } from "./util/sample";

export const MOD_RADIUS = 9;
export const MOD_SIDE_EDGE = ARENA_SIDE_WALL + MOD_RADIUS;
const MOD_EDGE = ARENA_PLAY_INSET + MOD_RADIUS;

const NUMERIC_MOD_STATS = [
  "velocity",
  "acceleration",
  "health",
  "magnetism",
] as const satisfies readonly (keyof CharacterStats)[];
const MOD_STATS = [
  ...NUMERIC_MOD_STATS,
  "visible",
  "allSeeing",
  "reverseControls",
  "shielded",
] as const;
const MOD_PROPERTIES = new Set<string>(["name", "time", "hidden", "blockedByShield", ...MOD_STATS]);
export type ModStat = (typeof MOD_STATS)[number];
export type NumericModStat = (typeof NUMERIC_MOD_STATS)[number];
type ModEffect =
  | {
      [S in NumericModStat]:
        | (Record<S, number> &
            Partial<Record<Exclude<ModStat, S>, never>> & { time: number | null })
        | (Record<S, null> & Partial<Record<Exclude<ModStat, S>, never>> & { time: number });
    }[NumericModStat]
  | ({ visible: false; time: number } & Partial<Record<Exclude<ModStat, "visible">, never>>)
  | ({ allSeeing: true; time: number } & Partial<Record<Exclude<ModStat, "allSeeing">, never>>)
  | ({ shielded: true; time: number } & Partial<Record<Exclude<ModStat, "shielded">, never>>)
  | ({
      reverseControls: true;
      time: number;
    } & Partial<Record<Exclude<ModStat, "reverseControls">, never>>);
export type Mod = { name: string; hidden?: boolean; blockedByShield?: boolean } & ModEffect;
export type ModDefinition = {
  name: string;
  hidden?: boolean | Chance;
  blockedByShield?: boolean;
} & ModEffect;
export type ActiveMod = Mod & { time: number; duration: number; stacks: number };

export type ArenaMod = Mod & { id: string; position: Position };
export type PickupCollection = Pick<ArenaMod, "id" | "name" | "position">;
export type ModChoice = Choice<ModDefinition>;
type ModEntry = ModChoice | Every<ModChoice>;
export type ModDefinitions = Iterable<ModEntry | Iterable<ModEntry>>;

function validHidden(hidden: unknown): boolean {
  return (
    hidden === undefined ||
    typeof hidden === "boolean" ||
    (typeof hidden === "object" &&
      hidden !== null &&
      "kind" in hidden &&
      hidden.kind === "chance" &&
      "probability" in hidden &&
      typeof hidden.probability === "number" &&
      Number.isFinite(hidden.probability) &&
      hidden.probability >= 0 &&
      hidden.probability <= 1)
  );
}

function validAmount(stat: ModStat | undefined, amount: unknown, time: number | null): boolean {
  if (
    stat === "visible" ||
    stat === "allSeeing" ||
    stat === "reverseControls" ||
    stat === "shielded"
  )
    return amount === (stat !== "visible") && time !== null;
  return amount === null || (typeof amount === "number" && Number.isFinite(amount));
}

function validateMod(
  mod: ModDefinition,
  definition: { stat: ModStat; locked: boolean } | undefined,
  index: number,
): { stat: ModStat; locked: boolean } {
  const stats = MOD_STATS.filter((stat) => Object.prototype.hasOwnProperty.call(mod, stat));
  const stat = stats[0];
  const amount = stat === undefined ? undefined : mod[stat];
  const invalidDefinition =
    definition !== undefined &&
    (definition.stat !== stat || definition.locked !== (amount === null));
  const invalidAmount =
    !validAmount(stat, amount, mod.time) ||
    (mod.time !== null && (!Number.isFinite(mod.time) || mod.time <= 0)) ||
    (amount === null && mod.time === null) ||
    !validHidden(mod.hidden) ||
    (mod.blockedByShield !== undefined && typeof mod.blockedByShield !== "boolean");
  const hasUnknownProperty = Object.keys(mod).some((key) => !MOD_PROPERTIES.has(key));
  if (
    !mod.name.trim() ||
    hasUnknownProperty ||
    !stat ||
    stats.length !== 1 ||
    invalidAmount ||
    invalidDefinition
  ) {
    throw new Error(`Invalid mod at index ${index}.`);
  }
  return { stat, locked: amount === null };
}

/**
 * Returns the stat affected by a mod.
 *
 * @example
 * modStat({ name: "haste", velocity: 50, time: 10 }); // "velocity"
 */
export function modStat(mod: Mod): ModStat {
  const stat = MOD_STATS.find((key) => Object.prototype.hasOwnProperty.call(mod, key));
  if (!stat) throw new Error(`Mod ${mod.name} has no stat.`);
  return stat;
}

/**
 * Validates and separates immediate and scheduled pickup definitions.
 *
 * @example
 * const { immediate, scheduled } = prepareModDefinitions([every(3, life)]);
 */
export function prepareModDefinitions(entries: ModDefinitions): {
  immediate: ModChoice[];
  scheduled: Every<ModChoice>[];
  all: ModDefinition[];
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
  const all: ModDefinition[] = [];
  const definitions = new Map<string, { stat: ModStat; locked: boolean }>();
  flattened.forEach((entry, index) => {
    const rule =
      "kind" in entry && entry.kind === "every" ? every(entry.interval, entry.value) : null;
    const choice = "kind" in entry && entry.kind === "every" ? entry.value : entry;
    for (const mod of choiceOptions(choice)) {
      definitions.set(mod.name, validateMod(mod, definitions.get(mod.name), index));
      all.push(mod);
    }
    if (rule) scheduled.push(rule);
    else immediate.push(choice);
  });
  return { immediate, scheduled, all };
}

function resolveMod(choice: ModChoice, random: () => number): Mod {
  const { hidden, ...mod } = resolveChoice(choice, random);
  if (hidden === undefined) return mod;
  return { ...mod, hidden: typeof hidden === "object" ? rollChance(hidden, random) : hidden };
}

export function createArenaMods(
  entries: ModDefinitions,
  random: () => number,
  includeScheduled = false,
): ArenaMod[] {
  const prepared = prepareModDefinitions(entries);
  const mods = includeScheduled ? prepared.all : prepared.immediate;
  const arenaMods = mods.map((choice, index) => {
    const mod = resolveMod(choice, random);
    const x =
      ARENA_PLAY_INSET +
      ((ARENA_WIDTH - 2 * ARENA_PLAY_INSET) * (index + 0.25 + random() * 0.5)) / mods.length;
    return Object.assign({}, mod, {
      id: `mod-${index + 1}`,
      position: {
        x: Math.max(MOD_EDGE, Math.min(ARENA_WIDTH - MOD_EDGE, x)),
        y: MOD_EDGE + random() * (ARENA_HEIGHT - MOD_EDGE * 2),
      },
    });
  });
  // Shuffle positions rather than definitions so grouped types do not occupy grouped columns.
  for (let index = arenaMods.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [arenaMods[index].position, arenaMods[other].position] = [
      arenaMods[other].position,
      arenaMods[index].position,
    ];
  }
  return arenaMods;
}

/**
 * Keeps a pickup inside the walls, which may have closed in.
 *
 * @example
 * clampModPosition({ x: 0, y: 200 }, 50); // x is pushed to MOD_SIDE_EDGE + 50
 */
export function clampModPosition({ x, y }: Position, wallInset = 0): Position {
  const sideEdge = MOD_SIDE_EDGE + wallInset;
  const edge = MOD_EDGE + wallInset;
  return {
    x: Math.max(sideEdge, Math.min(ARENA_WIDTH - sideEdge, x)),
    y: Math.max(edge, Math.min(ARENA_HEIGHT - edge, y)),
  };
}

/**
 * Places one pickup uniformly inside the arena.
 *
 * @example
 * const pickup = spawnArenaMod(life, "mod-1", () => 0.5);
 */
export function spawnArenaMod(
  choice: ModChoice,
  id: string,
  random: () => number,
  wallInset = 0,
): ArenaMod {
  const mod = resolveMod(choice, random);
  const edge = MOD_EDGE + wallInset;
  return {
    ...mod,
    id,
    position: {
      x: edge + random() * (ARENA_WIDTH - edge * 2),
      y: edge + random() * (ARENA_HEIGHT - edge * 2),
    },
  };
}

export function touchesMod(position: Position, radius: number, mod: ArenaMod): boolean {
  return circlesCollide(position, radius, mod.position, MOD_RADIUS);
}
