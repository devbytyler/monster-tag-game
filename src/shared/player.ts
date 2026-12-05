import { ARENA_HEIGHT, ARENA_WIDTH, type Position } from "./arena";
import type { Character } from "./character";

export interface Player extends Character {
  respawnVersion: number;
}

export const PLAYER_RADIUS = 6.5;
export const PLAYER_SPEED = 150;
export const PLAYER_DEFAULT_HEALTH = 1;

export interface MovementInput {
  x: number;
  y: number;
}

export function clampPlayerPosition(position: Position): Position {
  return {
    x: Math.max(PLAYER_RADIUS, Math.min(ARENA_WIDTH - PLAYER_RADIUS, position.x)),
    y: Math.max(PLAYER_RADIUS, Math.min(ARENA_HEIGHT - PLAYER_RADIUS, position.y)),
  };
}

export function movePlayer(
  position: Position,
  input: MovementInput,
  velocity: number,
  dt: number,
): Position {
  const magnitude = Math.hypot(input.x, input.y);
  if (magnitude === 0) return position;
  const distance = velocity * dt;
  return clampPlayerPosition({
    x: position.x + (input.x / magnitude) * distance,
    y: position.y + (input.y / magnitude) * distance,
  });
}

export function randomPlayerPosition(random: () => number): Position {
  return {
    x: PLAYER_RADIUS + random() * (ARENA_WIDTH - PLAYER_RADIUS * 2),
    y: PLAYER_RADIUS + random() * (ARENA_HEIGHT - PLAYER_RADIUS * 2),
  };
}
