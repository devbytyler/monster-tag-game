import { ARENA_HEIGHT, ARENA_SIDE_WALL, ARENA_WIDTH, type Position } from "./arena";
import {
  advanceCharacterMotion,
  characterBounds,
  DEFAULT_CHARACTER_SIZE,
  type Character,
} from "./character";
import { SPEED } from "./levelStats";

export interface Player extends Character {
  respawnVersion: number;
  stamina: number;
  exhaustion: number;
  ensnared?: string;
}

export const PLAYER_RADIUS = 6.5;
// Soldier sprites extend nine pixels horizontally from their center, including when flipped.
export const PLAYER_SIDE_EDGE = ARENA_SIDE_WALL + 9;
export const PLAYER_SPEED = SPEED.normal;
export const PLAYER_ACCELERATION = 0;
export const PLAYER_DEFAULT_HEALTH = 1;
export const MAX_STAMINA = 100;
const SNARE_ESCAPE_PER_TAP = 20;
const SNARE_ESCAPE_DRAIN = 15;
const SPRINT_MULTIPLIER = SPEED.fast / SPEED.normal;
const EXHAUSTION_MULTIPLIER = 0.75;
const SPRINT_DRAIN = 25;
const STAMINA_RECOVERY = 20;
export const EXHAUSTION_SECONDS = MAX_STAMINA / STAMINA_RECOVERY;

export interface MovementInput {
  x: number;
  y: number;
  sprint?: boolean;
}

/**
 * Advances the local escape meter; a completed escape stays full until the server releases it.
 *
 * @example
 * advanceSnareEscape(20, 0.1, true); // 38.5
 */
export function advanceSnareEscape(progress: number, dt: number, tapped = false): number {
  if (progress >= 100) return 100;
  return Math.min(
    100,
    Math.max(0, progress - SNARE_ESCAPE_DRAIN * dt) + (tapped ? SNARE_ESCAPE_PER_TAP : 0),
  );
}

function isSprinting(player: Player, input: MovementInput): boolean {
  return (
    !!input.sprint &&
    player.ensnared === undefined &&
    (input.x !== 0 || input.y !== 0) &&
    player.stamina > 0 &&
    player.exhaustion <= 0
  );
}

function movementMultiplier(player: Player, input: MovementInput): number {
  if (player.exhaustion > 0) return EXHAUSTION_MULTIPLIER;
  return isSprinting(player, input) ? SPRINT_MULTIPLIER : 1;
}

function movementInput(player: Player, input: MovementInput): MovementInput {
  return player.mods.some((mod) => mod.reverseControls)
    ? { ...input, x: -input.x, y: -input.y }
    : input;
}

/**
 * Returns the current movement speed, including sprint, exhaustion, and stat effects.
 *
 * @example
 * const speed = playerMovementSpeed(player, { x: 1, y: 0, sprint: true });
 */
export function playerMovementSpeed(player: Player, input: MovementInput, wallInset = 0): number {
  if (player.ensnared !== undefined) return 0;
  input = movementInput(player, input);
  const { x: sideEdge, y: edge } = characterBounds(player.size, PLAYER_RADIUS, 9, wallInset);
  const magnitude = Math.hypot(input.x, input.y);
  if (magnitude === 0) return 0;
  const x =
    (input.x < 0 && player.position.x <= sideEdge) ||
    (input.x > 0 && player.position.x >= ARENA_WIDTH - sideEdge)
      ? 0
      : input.x / magnitude;
  const y =
    (input.y < 0 && player.position.y <= edge) ||
    (input.y > 0 && player.position.y >= ARENA_HEIGHT - edge)
      ? 0
      : input.y / magnitude;
  return Math.hypot(x, y) * Math.max(0, player.velocity) * movementMultiplier(player, input);
}

export function clampPlayerPosition(
  position: Position,
  size = DEFAULT_CHARACTER_SIZE,
  wallInset = 0,
): Position {
  const { x: sideEdge, y: edge } = characterBounds(size, PLAYER_RADIUS, 9, wallInset);
  return {
    x: Math.max(sideEdge, Math.min(ARENA_WIDTH - sideEdge, position.x)),
    y: Math.max(edge, Math.min(ARENA_HEIGHT - edge, position.y)),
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

function moveAlong(
  position: Position,
  x: number,
  y: number,
  distance: number,
  size?: number,
  wallInset?: number,
): Position {
  return clampPlayerPosition(
    { x: position.x + x * distance, y: position.y + y * distance },
    size,
    wallInset,
  );
}

/**
 * Moves a player and keeps them inside the walls, which may have closed in.
 *
 * @example
 * const next = advancePlayer(player, { x: 1, y: 0 }, 1 / 30, state.wallInset);
 */
export function advancePlayer<T extends Player>(
  player: T,
  input: MovementInput,
  dt: number,
  wallInset = 0,
): T {
  if (!(dt > 0)) return player;
  let updated: T = Object.assign({}, player);
  let remaining = dt;
  while (remaining > 0) {
    if (updated.exhaustion > 0 && updated.stamina >= MAX_STAMINA - 1e-9) {
      Object.assign(updated, { stamina: MAX_STAMINA, exhaustion: 0 });
    }
    const sprinting = isSprinting(updated, input);
    const duration = Math.min(
      remaining,
      sprinting
        ? updated.stamina / SPRINT_DRAIN
        : updated.exhaustion > 0
          ? (MAX_STAMINA - updated.stamina) / STAMINA_RECOVERY
          : remaining,
      ...updated.mods.filter((mod) => mod.reverseControls).map((mod) => mod.time),
    );
    updated = advancePlayerMotion(
      updated,
      updated.ensnared === undefined ? movementInput(updated, input) : { x: 0, y: 0 },
      duration,
      movementMultiplier(updated, input),
      wallInset,
    );
    const nextStamina = sprinting
      ? Math.max(0, updated.stamina - SPRINT_DRAIN * duration)
      : Math.min(MAX_STAMINA, updated.stamina + STAMINA_RECOVERY * duration);
    const stamina =
      updated.exhaustion > 0 && nextStamina >= MAX_STAMINA - 1e-9 ? MAX_STAMINA : nextStamina;
    const exhaustion = updated.exhaustion > 0 ? (MAX_STAMINA - stamina) / STAMINA_RECOVERY : 0;
    Object.assign(updated, {
      stamina,
      exhaustion: sprinting && stamina <= 1e-9 ? EXHAUSTION_SECONDS : exhaustion,
    });
    if (sprinting && stamina <= 1e-9) Object.assign(updated, { stamina: 0 });
    remaining -= duration;
  }
  return updated;
}

function advancePlayerMotion<T extends Player>(
  player: T,
  input: MovementInput,
  dt: number,
  multiplier: number,
  wallInset: number,
): T {
  const magnitude = Math.hypot(input.x, input.y);
  const x = magnitude === 0 ? 0 : input.x / magnitude;
  const y = magnitude === 0 ? 0 : input.y / magnitude;
  const { x: sideEdge, y: edge } = characterBounds(player.size, PLAYER_RADIUS, 9, wallInset);
  const xDistance =
    x > 0
      ? (ARENA_WIDTH - sideEdge - player.position.x) / x
      : x < 0
        ? (sideEdge - player.position.x) / x
        : 0;
  const yDistance =
    y > 0
      ? (ARENA_HEIGHT - edge - player.position.y) / y
      : y < 0
        ? (edge - player.position.y) / y
        : 0;
  const maxDistance = Math.max(0, xDistance, yDistance);
  const { character, distance } = advanceCharacterMotion(player, dt, maxDistance, multiplier);
  return {
    ...character,
    position: moveAlong(player.position, x, y, Math.max(0, distance), character.size, wallInset),
  };
}
