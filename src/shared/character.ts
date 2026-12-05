import type { Position } from "./arena";
import { advanceMods, velocityForTick, type Mod } from "./mod";

export interface Character {
  position: Position;
  velocity: number;
  mods: readonly Mod[];
}

export function advanceCharacterMods<T extends Character>(
  character: T,
  dt: number,
): { character: T; velocity: number } {
  return {
    character: { ...character, mods: advanceMods(character.mods, dt) },
    velocity: velocityForTick(character.velocity, character.mods, dt),
  };
}

export function addCharacterMod<T extends Character>(character: T, mod: Mod): T {
  return { ...character, mods: [...character.mods, { ...mod }] };
}
