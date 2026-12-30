import { ARENA_HEIGHT, ARENA_PLAY_INSET, ARENA_SIDE_WALL, type Position } from "./arena";
import { modStat, type ActiveMod, type Mod, type ModStat, type NumericModStat } from "./mod";

export interface CharacterStats {
  size: number;
  growth?: number;
  velocity: number;
  acceleration: number;
  magnetism: number;
  health?: number;
  visible: boolean;
}

export const DEFAULT_CHARACTER_SIZE = 24;
export const MAX_CHARACTER_SIZE = ARENA_HEIGHT - 2 * ARENA_PLAY_INSET;

/**
 * Scales collision and wall clearance from their default character dimensions.
 *
 * @example
 * characterBounds(48, 8, 12); // { radius: 16, x: 32, y: 40 }
 * characterBounds(48, 8, 12, 10); // closing walls: { radius: 16, x: 42, y: 50 }
 */
export function characterBounds(
  size: number,
  defaultRadius: number,
  defaultHalfWidth: number,
  wallInset = 0,
) {
  const scale = size / DEFAULT_CHARACTER_SIZE;
  const radius = defaultRadius * scale;
  return {
    radius,
    x: ARENA_SIDE_WALL + defaultHalfWidth * scale + wallInset,
    y: Math.max(ARENA_PLAY_INSET + radius, 16 + size / 2) + wallInset,
  };
}

export interface Character extends CharacterStats {
  position: Position;
  mods: readonly ActiveMod[];
  shielded?: boolean;
}

function addToStat<T extends Character>(character: T, stat: NumericModStat, amount: number): T {
  const value = character[stat];
  if (value === undefined) throw new Error(`Character is missing mod stat ${stat}.`);
  const next = value + amount;
  if (!Number.isFinite(next) || (stat === "acceleration" && next < -1e-10)) {
    throw new Error(`Invalid ${stat} after applying mod.`);
  }
  return {
    ...character,
    [stat]: stat === "acceleration" && next < 0 ? 0 : next,
  };
}

/**
 * Removes all temporary effects and reverses their additive stat changes.
 *
 * @example
 * const restored = clearCharacterMods(boostedCharacter);
 */
export function clearCharacterMods<T extends Character>(character: T): T {
  if (character.mods.length === 0) return character;
  const amounts: Record<NumericModStat, number> = {
    velocity: 0,
    acceleration: 0,
    health: 0,
    magnetism: 0,
  };
  for (const mod of character.mods) {
    const stat = modStat(mod);
    if (
      stat === "visible" ||
      stat === "allSeeing" ||
      stat === "reverseControls" ||
      stat === "shielded"
    )
      continue;
    const amount = (mod as unknown as Partial<Record<NumericModStat, number | null>>)[stat];
    if (amount === undefined) throw new Error(`Mod ${mod.name} is missing ${stat}.`);
    if (amount !== null) amounts[stat] += amount;
  }
  let updated = character;
  for (const stat of ["velocity", "acceleration", "health", "magnetism"] as const) {
    if (amounts[stat] !== 0) updated = addToStat(updated, stat, -amounts[stat]);
  }
  return {
    ...updated,
    visible: character.mods.some((mod) => mod.visible === false) ? true : character.visible,
    mods: [],
  };
}

export function advanceCharacterMods<T extends Character>(character: T, dt: number): T {
  if (character.mods.length === 0) return character;
  let updated = character;
  let visibilityExpired = false;
  const mods: ActiveMod[] = [];
  for (const mod of character.mods) {
    const time = mod.time - dt;
    if (time > 1e-9) {
      mods.push({ ...mod, time });
      continue;
    }
    const stat = modStat(mod);
    if (stat === "visible") {
      visibilityExpired = true;
      continue;
    }
    if (stat === "allSeeing" || stat === "reverseControls" || stat === "shielded") continue;
    const amount = mod[stat];
    if (amount === null) continue;
    if (amount === undefined) throw new Error(`Mod ${mod.name} is missing ${stat}.`);
    updated = addToStat(updated, stat, -amount);
  }
  return {
    ...updated,
    visible: visibilityExpired ? !mods.some((mod) => mod.visible === false) : character.visible,
    mods,
  };
}

function addBooleanMod<T extends Character>(character: T, mod: Mod): T {
  const effect = mod as Mod & Partial<Record<ModStat, unknown>>;
  if (
    (effect.visible !== false &&
      effect.allSeeing !== true &&
      effect.reverseControls !== true &&
      effect.shielded !== true) ||
    mod.time === null
  )
    throw new Error(`Invalid mod ${mod.name}.`);
  const existing = character.mods.find((active) => active.name === mod.name);
  if (existing && modStat(existing) !== modStat(mod))
    throw new Error(`Conflicting mod name ${mod.name}.`);
  const time = (existing?.time ?? 0) + mod.time;
  const stacks = (existing?.stacks ?? 0) + 1;
  if (!Number.isFinite(time) || !Number.isSafeInteger(stacks))
    throw new Error(`Mod ${mod.name} exceeded numeric limits.`);
  const next = { ...mod, time, duration: time, stacks };
  return {
    ...character,
    visible: effect.visible === false ? false : character.visible,
    mods: existing
      ? character.mods.map((active) => (active === existing ? next : active))
      : [...character.mods, next],
  };
}

export function addCharacterMod<T extends Character>(character: T, mod: Mod): T {
  const stat = modStat(mod);
  if (
    stat === "visible" ||
    stat === "allSeeing" ||
    stat === "reverseControls" ||
    stat === "shielded"
  )
    return addBooleanMod(character, mod);
  const amount = mod[stat];
  if (amount === undefined) throw new Error(`Mod ${mod.name} is missing ${stat}.`);
  const value = character[stat];
  if (value === undefined) return character;
  const updated = amount === null ? character : addToStat(character, stat, amount);
  if (mod.time === null) return updated;
  const existing = character.mods.find((active) => active.name === mod.name);
  if (!existing)
    return { ...updated, mods: [...character.mods, { ...mod, duration: mod.time, stacks: 1 }] };
  const existingStat = modStat(existing);
  const existingAmount = (existing as unknown as Partial<Record<NumericModStat, number | null>>)[
    stat
  ];
  if (existingStat !== stat || (existingAmount === null) !== (amount === null)) {
    throw new Error(`Conflicting mod name ${mod.name}.`);
  }
  const time = existing.time + mod.time;
  if (existingAmount === undefined) throw new Error(`Mod ${existing.name} is missing ${stat}.`);
  const mergedAmount = existingAmount === null || amount === null ? null : existingAmount + amount;
  const stacks = existing.stacks + 1;
  if (
    !Number.isFinite(time) ||
    !Number.isSafeInteger(stacks) ||
    (mergedAmount !== null && !Number.isFinite(mergedAmount))
  ) {
    throw new Error(`Mod ${mod.name} exceeded numeric limits.`);
  }
  const merged = { ...existing, [stat]: mergedAmount, time, duration: time, stacks };
  return {
    ...updated,
    mods: character.mods.map((active) => (active === existing ? merged : active)),
  };
}

export function isStatLocked(character: Character, stat: NumericModStat): boolean {
  return character.mods.some((mod) => mod[stat] === null);
}

/**
 * Checks innate and temporary shield protection.
 *
 * @example
 * isShielded(character); // true while a shield mod is active
 */
export function isShielded(character: Pick<Character, "mods" | "shielded">): boolean {
  return character.shielded === true || character.mods.some((mod) => mod.shielded === true);
}

export function advanceCharacterMotion<T extends Character>(
  character: T,
  dt: number,
  maxDistance: number,
  speedMultiplier = 1,
): { character: T; distance: number } {
  if (!(dt > 0)) return { character, distance: 0 };
  let updated: T = Object.assign({}, character);
  let remaining = dt;
  let distance = 0;
  while (remaining > 0) {
    let duration = remaining;
    let velocityLocked = false;
    for (const mod of updated.mods) {
      duration = Math.min(duration, mod.time);
      if (mod.velocity === null) velocityLocked = true;
    }
    let traveled = 0;
    if (distance < maxDistance && updated.velocity > 0) {
      const rate = velocityLocked ? 0 : Math.log1p(updated.acceleration / 100);
      const available = maxDistance - distance;
      const speed = updated.velocity * speedMultiplier;
      const timeToTarget =
        rate === 0
          ? available / speed
          : rate < 0 && available * -rate >= speed
            ? Infinity
            : Math.log1p((available * rate) / speed) / rate;
      const movingTime = Math.min(duration, timeToTarget);
      traveled = rate === 0 ? speed * movingTime : (speed * Math.expm1(rate * movingTime)) / rate;
      if (rate !== 0 || !Number.isFinite(updated.velocity)) {
        const velocity = updated.velocity * Math.exp(rate * movingTime);
        if (!Number.isFinite(velocity))
          throw new Error("Character velocity exceeded numeric limits.");
        Object.assign(updated, { velocity });
      }
    }
    distance = Math.min(maxDistance, distance + traveled);
    updated = advanceCharacterMods(updated, duration);
    remaining -= duration;
  }
  if (updated.growth) {
    updated = {
      ...updated,
      size: Math.min(MAX_CHARACTER_SIZE, updated.size + updated.growth * dt),
    };
  }
  return { character: updated, distance };
}
