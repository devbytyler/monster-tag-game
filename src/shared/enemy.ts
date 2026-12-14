import { ARENA_HEIGHT, ARENA_WIDTH, circlesCollide, type Position } from "./arena";
import { PLAYER_RADIUS } from "./player";
import { advanceCharacterMotion, type Character } from "./character";

export const ENEMY_RADIUS = 8;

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
  const target = players.find((player) => player.id === cursedPlayerId && player.visible);
  const moved = enemies.map((enemy) => {
    const targetX = target
      ? Math.max(ENEMY_RADIUS, Math.min(ARENA_WIDTH - ENEMY_RADIUS, target.position.x))
      : enemy.position.x;
    const targetY = target
      ? Math.max(ENEMY_RADIUS, Math.min(ARENA_HEIGHT - ENEMY_RADIUS, target.position.y))
      : enemy.position.y;
    const dx = targetX - enemy.position.x;
    const dy = targetY - enemy.position.y;
    const distance = Math.hypot(dx, dy);
    const { character, distance: step } = advanceCharacterMotion(enemy, dt, distance);
    if (distance === 0) return character;
    if (step === distance) return { ...character, position: { x: targetX, y: targetY } };
    return {
      ...character,
      position: {
        x: Math.max(
          ENEMY_RADIUS,
          Math.min(ARENA_WIDTH - ENEMY_RADIUS, enemy.position.x + (dx / distance) * step),
        ),
        y: Math.max(
          ENEMY_RADIUS,
          Math.min(ARENA_HEIGHT - ENEMY_RADIUS, enemy.position.y + (dy / distance) * step),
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
