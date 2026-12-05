import type { Position } from "./arena";
import type { ActiveMod, Mod, ModStat } from "./mod";

export interface CharacterStats {
  velocity: number;
  acceleration: number;
  health?: number;
}

export interface Character extends CharacterStats {
  position: Position;
  mods: readonly ActiveMod[];
}

export function advanceCharacterMods<T extends Character>(character: T, dt: number): T {
  let updated = character;
  const mods: ActiveMod[] = [];
  for (const mod of character.mods) {
    const time = mod.time - dt;
    if (time > 1e-9) {
      mods.push({ ...mod, time });
      continue;
    }
    if (mod.amount === null) continue;
    const value = updated[mod.stat];
    if (value === undefined) throw new Error(`Character is missing mod stat ${mod.stat}.`);
    const next = value - mod.amount;
    updated = {
      ...updated,
      [mod.stat]: mod.stat === "acceleration" && next < 1 && next > 1 - 1e-12 ? 1 : next,
    };
  }
  return { ...updated, mods };
}

export function addCharacterMod<T extends Character>(character: T, mod: Mod): T {
  const value = character[mod.stat];
  if (value === undefined) return character;
  const next = mod.amount === null ? value : value + mod.amount;
  if (
    !Number.isFinite(next) ||
    (mod.stat === "velocity" && next < 0) ||
    (mod.stat === "acceleration" && next < 1)
  ) {
    throw new Error(`Invalid ${mod.stat} after applying mod ${mod.type}.`);
  }
  if (mod.time === null) return { ...character, [mod.stat]: next };
  const existing = character.mods.find((active) => active.type === mod.type);
  if (!existing) return { ...character, [mod.stat]: next, mods: [...character.mods, { ...mod }] };
  if (existing.stat !== mod.stat || (existing.amount === null) !== (mod.amount === null)) {
    throw new Error(`Conflicting mod type ${mod.type}.`);
  }
  const time = existing.time + mod.time;
  const amount =
    existing.amount === null || mod.amount === null ? null : existing.amount + mod.amount;
  if (!Number.isFinite(time) || (amount !== null && !Number.isFinite(amount))) {
    throw new Error(`Mod ${mod.type} exceeded numeric limits.`);
  }
  const merged: ActiveMod = { type: mod.type, stat: mod.stat, amount, time };
  return {
    ...character,
    [mod.stat]: next,
    mods: character.mods.map((active) => (active === existing ? merged : active)),
  };
}

export function isStatLocked(character: Character, stat: ModStat): boolean {
  return character.mods.some((mod) => mod.stat === stat && mod.amount === null);
}

export function advanceCharacterMotion<T extends Character>(
  character: T,
  dt: number,
  maxDistance: number,
): { character: T; distance: number } {
  let updated = character;
  let remaining = dt;
  let distance = 0;
  while (remaining > 0) {
    const duration = Math.min(remaining, ...updated.mods.map((mod) => mod.time));
    const rate = isStatLocked(updated, "velocity") ? 0 : Math.log(updated.acceleration);
    let movingTime = 0;
    let traveled = 0;
    if (distance < maxDistance && updated.velocity > 0) {
      const available = maxDistance - distance;
      const timeToTarget =
        rate === 0
          ? available / updated.velocity
          : rate < 0 && available * -rate >= updated.velocity
            ? Infinity
            : Math.log1p((available * rate) / updated.velocity) / rate;
      movingTime = Math.min(duration, timeToTarget);
      traveled =
        rate === 0
          ? updated.velocity * movingTime
          : (updated.velocity * Math.expm1(rate * movingTime)) / rate;
      const velocity = updated.velocity * Math.exp(rate * movingTime);
      if (!Number.isFinite(velocity))
        throw new Error("Character velocity exceeded numeric limits.");
      updated = { ...updated, velocity };
    }
    distance = Math.min(maxDistance, distance + traveled);
    updated = advanceCharacterMods(updated, duration);
    remaining -= duration;
  }
  return { character: updated, distance };
}
