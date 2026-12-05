import { ARENA_HEIGHT, ARENA_WIDTH, type Position } from "./arena";
import { advanceCharacterMotion, type Character } from "./character";

export interface Player extends Character {
  respawnVersion: number;
}

export const PLAYER_RADIUS = 6.5;
export const PLAYER_SPEED = 150;
export const PLAYER_ACCELERATION = 1;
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
  const distance = Math.max(0, velocity) * dt;
  return moveAlong(position, input.x / magnitude, input.y / magnitude, distance);
}

function moveAlong(position: Position, x: number, y: number, distance: number): Position {
  return clampPlayerPosition({
    x: position.x + x * distance,
    y: position.y + y * distance,
  });
}

export function advancePlayer<T extends Player>(player: T, input: MovementInput, dt: number): T {
  const magnitude = Math.hypot(input.x, input.y);
  const x = magnitude === 0 ? 0 : input.x / magnitude;
  const y = magnitude === 0 ? 0 : input.y / magnitude;
  const xDistance =
    x > 0
      ? (ARENA_WIDTH - PLAYER_RADIUS - player.position.x) / x
      : x < 0
        ? (PLAYER_RADIUS - player.position.x) / x
        : 0;
  const yDistance =
    y > 0
      ? (ARENA_HEIGHT - PLAYER_RADIUS - player.position.y) / y
      : y < 0
        ? (PLAYER_RADIUS - player.position.y) / y
        : 0;
  const maxDistance = Math.max(0, xDistance, yDistance);
  const { character, distance } = advanceCharacterMotion(player, dt, maxDistance);
  return {
    ...character,
    position:
      magnitude === 0 ? player.position : moveAlong(player.position, x, y, Math.max(0, distance)),
  };
}

export function randomPlayerPosition(random: () => number): Position {
  return {
    x: PLAYER_RADIUS + random() * (ARENA_WIDTH - PLAYER_RADIUS * 2),
    y: PLAYER_RADIUS + random() * (ARENA_HEIGHT - PLAYER_RADIUS * 2),
  };
}
