import { ARENA_HEIGHT, ARENA_WIDTH, circlesCollide, type Position } from "./arena";
import { PLAYER_RADIUS } from "./player";
import { advanceCharacterMotion, type Character } from "./character";

export const ENEMY_RADIUS = 8;
export const ENEMY_SPAWN = { x: ARENA_WIDTH / 2, y: ARENA_HEIGHT / 2 };

export interface Enemy extends Character {
  id: string;
}

export function advanceEnemies(
  enemies: readonly Enemy[],
  players: readonly { id: string; position: Position }[],
  cursedPlayerId: string | null,
  dt: number,
): { enemies: Enemy[]; hitIds: string[] } {
  const target = players.find((player) => player.id === cursedPlayerId);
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
  const hitIds = players
    .filter((player) =>
      moved.some((enemy) =>
        circlesCollide(player.position, PLAYER_RADIUS, enemy.position, ENEMY_RADIUS),
      ),
    )
    .map((player) => player.id);
  return { enemies: moved, hitIds };
}
