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

function addToStat<T extends Character>(character: T, stat: ModStat, amount: number): T {
  const value = character[stat];
  if (value === undefined) throw new Error(`Character is missing mod stat ${stat}.`);
  const next = value + amount;
  if (!Number.isFinite(next) || (stat === "acceleration" && next < 1 - 1e-12)) {
    throw new Error(`Invalid ${stat} after applying mod.`);
  }
  return {
    ...character,
    [stat]: stat === "acceleration" && next < 1 ? 1 : next,
  };
}

export function advanceCharacterMods<T extends Character>(character: T, dt: number): T {
  if (character.mods.length === 0) return character;
  let updated = character;
  const mods: ActiveMod[] = [];
  for (const mod of character.mods) {
    const time = mod.time - dt;
    if (time > 1e-9) {
      mods.push({ ...mod, time });
      continue;
    }
    if (mod.amount === null) continue;
    updated = addToStat(updated, mod.stat, -mod.amount);
  }
  return { ...updated, mods };
}

export function addCharacterMod<T extends Character>(character: T, mod: Mod): T {
  const value = character[mod.stat];
  if (value === undefined) return character;
  const updated = mod.amount === null ? character : addToStat(character, mod.stat, mod.amount);
  if (mod.time === null) return updated;
  const existing = character.mods.find((active) => active.name === mod.name);
  if (!existing) return { ...updated, mods: [...character.mods, { ...mod }] };
  if (existing.stat !== mod.stat || (existing.amount === null) !== (mod.amount === null)) {
    throw new Error(`Conflicting mod name ${mod.name}.`);
  }
  const time = existing.time + mod.time;
  const amount =
    existing.amount === null || mod.amount === null ? null : existing.amount + mod.amount;
  if (!Number.isFinite(time) || (amount !== null && !Number.isFinite(amount))) {
    throw new Error(`Mod ${mod.name} exceeded numeric limits.`);
  }
  const merged: ActiveMod = { name: mod.name, stat: mod.stat, amount, time };
  return {
    ...updated,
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
    let duration = remaining;
    let velocityLocked = false;
    for (const mod of updated.mods) {
      duration = Math.min(duration, mod.time);
      if (mod.stat === "velocity" && mod.amount === null) velocityLocked = true;
    }
    let traveled = 0;
    if (distance < maxDistance && updated.velocity > 0) {
      const rate =
        velocityLocked || updated.acceleration === 1 ? 0 : Math.log(updated.acceleration);
      const available = maxDistance - distance;
      const timeToTarget =
        rate === 0
          ? available / updated.velocity
          : rate < 0 && available * -rate >= updated.velocity
            ? Infinity
            : Math.log1p((available * rate) / updated.velocity) / rate;
      const movingTime = Math.min(duration, timeToTarget);
      traveled =
        rate === 0
          ? updated.velocity * movingTime
          : (updated.velocity * Math.expm1(rate * movingTime)) / rate;
      if (rate !== 0 || !Number.isFinite(updated.velocity)) {
        const velocity = updated.velocity * Math.exp(rate * movingTime);
        if (!Number.isFinite(velocity))
          throw new Error("Character velocity exceeded numeric limits.");
        updated = { ...updated, velocity };
      }
    }
    distance = Math.min(maxDistance, distance + traveled);
    updated = advanceCharacterMods(updated, duration);
    remaining -= duration;
  }
  return { character: updated, distance };
}
