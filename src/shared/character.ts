import type { Position } from "./arena";
import type { Mod, ModType } from "./mod";

export interface CharacterStats {
  velocity: number;
  health?: number;
}

export interface Character extends CharacterStats {
  position: Position;
  mods: readonly Mod[];
}

function statForTick(character: Character, stat: ModType, value: number, dt: number): number {
  if (dt <= 0) return value;
  return character.mods.reduce(
    (result, mod) =>
      mod.type === stat && mod.time !== null
        ? result - mod.amount * Math.max(0, 1 - mod.time / dt)
        : result,
    value,
  );
}

export function advanceCharacterMods<T extends Character>(
  character: T,
  dt: number,
): { character: T; velocity: number } {
  let updated = character;
  const velocity = statForTick(character, "velocity", character.velocity, dt);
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
    updated = { ...updated, [mod.type]: value - mod.amount };
  }
  return { character: { ...updated, mods }, velocity };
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
