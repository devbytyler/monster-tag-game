import type { Position } from "./arena";
import type { Mod } from "./mod";

export interface CharacterStats {
  velocity: number;
  acceleration: number;
  health?: number;
}

export interface Character extends CharacterStats {
  position: Position;
  mods: readonly Mod[];
}

export function advanceCharacterMods<T extends Character>(character: T, dt: number): T {
  let updated = character;
  const mods: Mod[] = [];
  for (const mod of character.mods) {
    if (mod.time === null) {
      mods.push(mod);
      continue;
    }
    const time = mod.time - dt;
    if (time > 1e-9) {
      mods.push({ ...mod, time });
      continue;
    }
    const value = updated[mod.type];
    if (value === undefined) throw new Error(`Character is missing mod stat ${mod.type}.`);
    const next = value - mod.amount;
    updated = {
      ...updated,
      [mod.type]: mod.type === "acceleration" && next < 1 && next > 1 - 1e-12 ? 1 : next,
    };
  }
  return { ...updated, mods };
}

export function addCharacterMod<T extends Character>(character: T, mod: Mod): T {
  const value = character[mod.type];
  if (value === undefined) return character;
  return {
    ...character,
    [mod.type]: value + mod.amount,
    mods: [...character.mods, { ...mod }],
  };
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
    const duration = Math.min(
      remaining,
      ...updated.mods.flatMap((mod) => (mod.time === null ? [] : [mod.time])),
    );
    const rate = Math.log(updated.acceleration);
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
