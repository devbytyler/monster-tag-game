import { ARENA_HEIGHT, ARENA_SIDE_WALL, ARENA_WIDTH, circlesCollide, type Position } from "./arena";
import { PLAYER_RADIUS } from "./player";
import {
  advanceCharacterMotion,
  characterBounds,
  DEFAULT_CHARACTER_SIZE,
  type Character,
} from "./character";

export const ENEMY_RADIUS = 8;
// Enemy frames are 24 pixels wide after scaling.
export const ENEMY_SIDE_EDGE = ARENA_SIDE_WALL + 12;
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

function idleEnemy(enemy: Enemy, dt: number): Enemy {
  let current = enemy;
  const { x: sideEdge, y: edge } = characterBounds(enemy.size, ENEMY_RADIUS, 12);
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
    current = { ...advanceCharacterMotion(current, duration, 0).character, position };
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
): { enemies: Enemy[]; hits: { id: string; enemyPosition: Position }[] } {
  const target = players.find((player) => player.id === cursedPlayerId);
  const moved = enemies.map((enemy) => {
    const { x: sideEdge, y: edge } = characterBounds(enemy.size, ENEMY_RADIUS, 12);
    const { idleAngle: _idleAngle, ...pursuing } = enemy;
    const sightTime =
      target && !target.visible
        ? enemy.mods.reduce((time, mod) => (mod.allSeeing ? Math.max(time, mod.time) : time), 0)
        : target
          ? dt
          : 0;
    const canChase = target && (target.visible || sightTime > 0);
    if (!canChase) return dt > 0 ? idleEnemy(enemy, dt) : enemy;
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
    const chased = { ...character, position };
    return dt > chaseTime ? idleEnemy(chased, dt - chaseTime) : chased;
  });
  const hits = [];
  for (const player of players) {
    const enemy = moved.find((enemy) =>
      circlesCollide(
        player.position,
        (PLAYER_RADIUS * player.size) / DEFAULT_CHARACTER_SIZE,
        enemy.position,
        (ENEMY_RADIUS * enemy.size) / DEFAULT_CHARACTER_SIZE,
      ),
    );
    if (enemy) hits.push({ id: player.id, enemyPosition: enemy.position });
  }
  return { enemies: moved, hits };
}
