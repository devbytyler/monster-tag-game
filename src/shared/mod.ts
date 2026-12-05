import { ARENA_HEIGHT, ARENA_WIDTH, circlesCollide, type Position } from "./arena";

export const MOD_RADIUS = 7;
export const VELOCITY_MOD_BONUS = 50;
export const VELOCITY_MOD_SECONDS = 10;

export interface Mod {
  type: "velocity";
  amount: number;
  remainingSeconds: number | null;
}

export interface ArenaMod extends Mod {
  id: string;
  position: Position;
}

export function createArenaMods(random: () => number): ArenaMod[] {
  const count = 5;
  return Array.from({ length: count }, (_, index) => ({
    id: `mod-${index + 1}`,
    position: {
      x: (ARENA_WIDTH * (index + 0.25 + random() * 0.5)) / count,
      y: MOD_RADIUS + random() * (ARENA_HEIGHT - MOD_RADIUS * 2),
    },
    type: "velocity",
    amount: VELOCITY_MOD_BONUS,
    remainingSeconds: VELOCITY_MOD_SECONDS,
  }));
}

export function touchesMod(position: Position, radius: number, mod: ArenaMod): boolean {
  return circlesCollide(position, radius, mod.position, MOD_RADIUS);
}

export function advanceMods(mods: readonly Mod[], dt: number): Mod[] {
  return mods.flatMap((mod) => {
    if (mod.remainingSeconds === null) return [mod];
    const remainingSeconds = mod.remainingSeconds - dt;
    return remainingSeconds > 1e-9 ? [{ ...mod, remainingSeconds }] : [];
  });
}

export function modifiedVelocity(velocity: number, mods: readonly Mod[]): number {
  return velocity + mods.reduce((total, mod) => total + mod.amount, 0);
}

export function velocityForTick(velocity: number, mods: readonly Mod[], dt: number): number {
  if (dt <= 0) return modifiedVelocity(velocity, mods);
  return (
    velocity +
    mods.reduce(
      (total, mod) => total + mod.amount * Math.min(1, (mod.remainingSeconds ?? dt) / dt),
      0,
    )
  );
}
