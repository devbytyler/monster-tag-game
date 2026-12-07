export const ARENA_WIDTH = 640;
export const ARENA_HEIGHT = 400;
export const TICK_RATE = 30;
export const TICK_SECONDS = 1 / TICK_RATE;

export const COLLISION_OVERLAP = 5;

export interface Position {
  x: number;
  y: number;
}

export function circlesCollide(
  first: Position,
  firstRadius: number,
  second: Position,
  secondRadius: number,
): boolean {
  const dx = first.x - second.x;
  const dy = first.y - second.y;
  const distance = Math.max(0, firstRadius + secondRadius - COLLISION_OVERLAP);
  return dx * dx + dy * dy <= distance * distance;
}
