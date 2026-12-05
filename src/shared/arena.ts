export const ARENA_WIDTH = 640;
export const ARENA_HEIGHT = 400;
export const PLAYER_RADIUS = 10;
export const PLAYER_SPEED = 150;
export const TICK_RATE = 30;
export const TICK_SECONDS = 1 / TICK_RATE;

export interface PlayerPosition {
  x: number;
  y: number;
}

export interface MovementInput {
  x: number;
  y: number;
}

export function clampPlayerPosition(position: PlayerPosition): PlayerPosition {
  return {
    x: Math.max(PLAYER_RADIUS, Math.min(ARENA_WIDTH - PLAYER_RADIUS, position.x)),
    y: Math.max(PLAYER_RADIUS, Math.min(ARENA_HEIGHT - PLAYER_RADIUS, position.y)),
  };
}

export function movePlayer(
  position: PlayerPosition,
  input: MovementInput,
  velocity: number,
  dt: number,
): PlayerPosition {
  const magnitude = Math.hypot(input.x, input.y);
  if (magnitude === 0) return position;
  const distance = velocity * dt;
  return clampPlayerPosition({
    x: position.x + (input.x / magnitude) * distance,
    y: position.y + (input.y / magnitude) * distance,
  });
}

export function randomPlayerPosition(random: () => number): PlayerPosition {
  return {
    x: PLAYER_RADIUS + random() * (ARENA_WIDTH - PLAYER_RADIUS * 2),
    y: PLAYER_RADIUS + random() * (ARENA_HEIGHT - PLAYER_RADIUS * 2),
  };
}
