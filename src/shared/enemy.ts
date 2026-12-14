import {
  ARENA_HEIGHT,
  ARENA_PLAY_INSET,
  ARENA_SIDE_WALL,
  ARENA_WIDTH,
  circlesCollide,
  type Position,
} from "./arena";
import { PLAYER_RADIUS } from "./player";
import { advanceCharacterMotion, type Character } from "./character";

export const ENEMY_RADIUS = 8;
// Enemy frames are 24 pixels wide after scaling.
export const ENEMY_SIDE_EDGE = ARENA_SIDE_WALL + 12;
const ENEMY_EDGE = ARENA_PLAY_INSET + ENEMY_RADIUS;

export interface Enemy extends Character {
  id: string;
  name: string;
}

export interface EnemyImpact {
  playerPosition: Position;
  enemyPosition: Position;
}

export function advanceEnemies(
  enemies: readonly Enemy[],
  players: readonly { id: string; position: Position; visible: boolean }[],
  cursedPlayerId: string | null,
  dt: number,
): { enemies: Enemy[]; hits: { id: string; enemyPosition: Position }[] } {
  const target = players.find((player) => player.id === cursedPlayerId);
  const moved = enemies.map((enemy) => {
    const sightTime =
      target && !target.visible
        ? enemy.mods.reduce((time, mod) => (mod.allSeeing ? Math.max(time, mod.time) : time), 0)
        : dt;
    const canChase = target && (target.visible || sightTime > 0);
    const targetX = canChase
      ? Math.max(ENEMY_SIDE_EDGE, Math.min(ARENA_WIDTH - ENEMY_SIDE_EDGE, target.position.x))
      : enemy.position.x;
    const targetY = canChase
      ? Math.max(ENEMY_EDGE, Math.min(ARENA_HEIGHT - ENEMY_EDGE, target.position.y))
      : enemy.position.y;
    const dx = targetX - enemy.position.x;
    const dy = targetY - enemy.position.y;
    const distance = Math.hypot(dx, dy);
    const chaseTime = Math.min(dt, sightTime);
    const motion = advanceCharacterMotion(enemy, chaseTime, distance);
    const character = advanceCharacterMotion(motion.character, dt - chaseTime, 0).character;
    const step = motion.distance;
    if (distance === 0) return character;
    if (step === distance) return { ...character, position: { x: targetX, y: targetY } };
    return {
      ...character,
      position: {
        x: Math.max(
          ENEMY_SIDE_EDGE,
          Math.min(ARENA_WIDTH - ENEMY_SIDE_EDGE, enemy.position.x + (dx / distance) * step),
        ),
        y: Math.max(
          ENEMY_EDGE,
          Math.min(ARENA_HEIGHT - ENEMY_EDGE, enemy.position.y + (dy / distance) * step),
        ),
      },
    };
  });
  const hits = [];
  for (const player of players) {
    const enemy = moved.find((enemy) =>
      circlesCollide(player.position, PLAYER_RADIUS, enemy.position, ENEMY_RADIUS),
    );
    if (enemy) hits.push({ id: player.id, enemyPosition: enemy.position });
  }
  return { enemies: moved, hits };
}
