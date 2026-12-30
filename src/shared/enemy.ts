import {
  ARENA_HEIGHT,
  ARENA_PLAY_INSET,
  ARENA_SIDE_WALL,
  ARENA_WIDTH,
  COLLISION_OVERLAP,
  type Position,
} from "./arena";
import { PLAYER_RADIUS } from "./player";
import {
  advanceCharacterMotion,
  characterBounds,
  DEFAULT_CHARACTER_SIZE,
  type Character,
} from "./character";

export const ENEMY_RADIUS = 8;
export const ENEMY_SIDE_EDGE = ARENA_SIDE_WALL + ENEMY_RADIUS;
const IDLE_RADIUS = 12;
const IDLE_SPEED = 15;

export interface Enemy extends Character {
  id: string;
  name: string;
  idleAngle?: number;
}

export interface EnemyImpact {
  playerPosition: Position;
  enemyPosition: Position;
}

/**
 * Returns the rounded collision footprint for an enemy of the given size.
 *
 * @example
 * enemyCollisionShape(48); // { halfWidth: 16, halfHeight: 20, radius: 8 }
 */
export function enemyCollisionShape(size: number) {
  // Fits the visible body, which leaves much of the square sprite frame transparent.
  return {
    halfWidth: size / 3,
    halfHeight: (size * 5) / 12,
    radius: ENEMY_RADIUS * Math.min(1, size / DEFAULT_CHARACTER_SIZE),
  };
}

// Lets the hit area, rather than the padded sprite frame, meet the walls.
function enemyBounds(size: number, wallInset = 0) {
  const { halfWidth, halfHeight } = enemyCollisionShape(size);
  const { radius } = characterBounds(size, ENEMY_RADIUS, 12);
  return {
    x: ARENA_SIDE_WALL + halfWidth + wallInset,
    y: Math.max(ARENA_PLAY_INSET + radius, 16 + halfHeight) + wallInset,
  };
}

function clampEnemyPosition(position: Position, size: number, wallInset: number): Position {
  const { x, y } = enemyBounds(size, wallInset);
  return {
    x: Math.max(x, Math.min(ARENA_WIDTH - x, position.x)),
    y: Math.max(y, Math.min(ARENA_HEIGHT - y, position.y)),
  };
}

function touchesPlayer(enemy: Enemy, player: { position: Position; size: number }): boolean {
  const { halfWidth, halfHeight, radius } = enemyCollisionShape(enemy.size);
  const dx = Math.max(0, Math.abs(enemy.position.x - player.position.x) - (halfWidth - radius));
  const dy = Math.max(0, Math.abs(enemy.position.y - player.position.y) - (halfHeight - radius));
  const playerRadius = (PLAYER_RADIUS * player.size) / DEFAULT_CHARACTER_SIZE;
  const reach = Math.max(0, radius + playerRadius - COLLISION_OVERLAP);
  return dx * dx + dy * dy <= reach * reach;
}

function idleEnemy(enemy: Enemy, dt: number, wallInset: number): Enemy {
  let current = enemy;
  const { x: sideEdge, y: edge } = enemyBounds(enemy.size, wallInset);
  let angle = enemy.idleAngle ?? 0;
  let remaining = dt;
  while (remaining > 0) {
    const duration = current.mods.reduce((time, mod) => Math.min(time, mod.time), remaining);
    const speed = Math.min(IDLE_SPEED, Math.max(0, current.velocity) * 0.35);
    const nextAngle = (angle + (speed * duration) / IDLE_RADIUS) % (2 * Math.PI);
    const position = {
      x: Math.max(
        sideEdge,
        Math.min(
          ARENA_WIDTH - sideEdge,
          current.position.x + IDLE_RADIUS * (Math.cos(nextAngle) - Math.cos(angle)),
        ),
      ),
      y: Math.max(
        edge,
        Math.min(
          ARENA_HEIGHT - edge,
          current.position.y + IDLE_RADIUS * (Math.sin(nextAngle) - Math.sin(angle)),
        ),
      ),
    };
    const character = advanceCharacterMotion(current, duration, 0).character;
    current = { ...character, position: clampEnemyPosition(position, character.size, wallInset) };
    angle = nextAngle;
    remaining -= duration;
  }
  return { ...current, idleAngle: angle };
}

export function advanceEnemies(
  enemies: readonly Enemy[],
  players: readonly { id: string; position: Position; visible: boolean; size: number }[],
  cursedPlayerId: string | null,
  dt: number,
  wallInset = 0,
): { enemies: Enemy[]; hits: { id: string; enemyPosition: Position }[] } {
  const target = players.find((player) => player.id === cursedPlayerId);
  const moved = enemies.map((enemy) => {
    const { x: sideEdge, y: edge } = enemyBounds(enemy.size, wallInset);
    const { idleAngle: _idleAngle, ...pursuing } = enemy;
    const sightTime =
      target && !target.visible
        ? enemy.mods.reduce((time, mod) => (mod.allSeeing ? Math.max(time, mod.time) : time), 0)
        : target
          ? dt
          : 0;
    const canChase = target && (target.visible || sightTime > 0);
    if (!canChase) return dt > 0 ? idleEnemy(enemy, dt, wallInset) : enemy;
    const targetX = Math.max(sideEdge, Math.min(ARENA_WIDTH - sideEdge, target.position.x));
    const targetY = Math.max(edge, Math.min(ARENA_HEIGHT - edge, target.position.y));
    const dx = targetX - enemy.position.x;
    const dy = targetY - enemy.position.y;
    const distance = Math.hypot(dx, dy);
    const chaseTime = Math.min(dt, sightTime);
    const motion = advanceCharacterMotion(pursuing, chaseTime, distance);
    const character = motion.character;
    const step = motion.distance;
    const position =
      distance === 0
        ? enemy.position
        : step === distance
          ? { x: targetX, y: targetY }
          : {
              x: Math.max(
                sideEdge,
                Math.min(ARENA_WIDTH - sideEdge, enemy.position.x + (dx / distance) * step),
              ),
              y: Math.max(
                edge,
                Math.min(ARENA_HEIGHT - edge, enemy.position.y + (dy / distance) * step),
              ),
            };
    const chased = {
      ...character,
      position: clampEnemyPosition(position, character.size, wallInset),
    };
    return dt > chaseTime ? idleEnemy(chased, dt - chaseTime, wallInset) : chased;
  });
  const hits = [];
  for (const player of players) {
    const enemy = moved.find((enemy) => touchesPlayer(enemy, player));
    if (enemy) hits.push({ id: player.id, enemyPosition: enemy.position });
  }
  return { enemies: moved, hits };
}
