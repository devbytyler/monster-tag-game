export const ARENA_WIDTH = 640;
export const ARENA_HEIGHT = 400;
// The side walls occupy eight pixels; the top and bottom use 16-pixel tiles.
export const ARENA_SIDE_WALL = 8;
// Includes clearance for sprites larger than their collision circles.
export const ARENA_PLAY_INSET = 22;
export const TICK_RATE = 30;
export const TICK_SECONDS = 1 / TICK_RATE;

export const COLLISION_OVERLAP = 5;

export interface Position {
  x: number;
  y: number;
}

export interface SpawnObstacle {
  position: Position;
  radius: number;
}

const SPAWN_CLEARANCE = 30;
const SPAWN_ATTEMPTS = 12;

/**
 * Finds a clear position, or returns null when the arena has no safe spot.
 *
 * @example
 * const position = trySafeSpawn(8, [], () => 0.5);
 */
export function trySafeSpawn(
  radius: number,
  occupied: readonly SpawnObstacle[],
  random: () => number,
): Position | null {
  const isSafe = ({ x, y }: Position) =>
    occupied.every(({ position, radius: otherRadius }) => {
      const gap = radius + otherRadius + SPAWN_CLEARANCE;
      return (x - position.x) ** 2 + (y - position.y) ** 2 >= gap ** 2;
    });

  const edge = ARENA_PLAY_INSET + radius;
  for (let attempt = 0; attempt < SPAWN_ATTEMPTS; attempt++) {
    const position = {
      x: edge + random() * (ARENA_WIDTH - 2 * edge),
      y: edge + random() * (ARENA_HEIGHT - 2 * edge),
    };
    if (isSafe(position)) return position;
  }
  for (let y = edge; y <= ARENA_HEIGHT - edge; y += 30) {
    for (let x = edge; x <= ARENA_WIDTH - edge; x += 30) {
      if (isSafe({ x, y })) return { x, y };
    }
  }
  return null;
}

export function safeSpawn(
  radius: number,
  occupied: readonly SpawnObstacle[],
  random: () => number,
): Position {
  const position = trySafeSpawn(radius, occupied, random);
  if (!position) throw new Error("Cannot find a safe spawn position.");
  return position;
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
