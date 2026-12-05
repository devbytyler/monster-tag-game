import { ARENA_HEIGHT, ARENA_WIDTH, PLAYER_RADIUS, type PlayerPosition } from "./arena";

export const ENEMY_RADIUS = 12;
export const ENEMY_SPEED = 80;
export const ENEMY_SPAWN = { x: ARENA_WIDTH / 2, y: ARENA_HEIGHT / 2 };

export interface Enemy {
  id: string;
  position: PlayerPosition;
  velocity: number;
}

export function advanceEnemies(
  enemies: readonly Enemy[],
  players: readonly { id: string; position: PlayerPosition }[],
  cursedPlayerId: string | null,
  dt: number,
): { enemies: Enemy[]; hitIds: string[] } {
  const target = players.find((player) => player.id === cursedPlayerId);
  const moved = enemies.map((enemy) => {
    if (!target) return enemy;
    const dx = target.position.x - enemy.position.x;
    const dy = target.position.y - enemy.position.y;
    const distance = Math.hypot(dx, dy);
    if (distance === 0) return enemy;
    const step = Math.min(distance, enemy.velocity * dt);
    return {
      ...enemy,
      position: {
        x: enemy.position.x + (dx / distance) * step,
        y: enemy.position.y + (dy / distance) * step,
      },
    };
  });
  const hitIds = players
    .filter((player) =>
      moved.some((enemy) => {
        const dx = player.position.x - enemy.position.x;
        const dy = player.position.y - enemy.position.y;
        return dx * dx + dy * dy <= (PLAYER_RADIUS + ENEMY_RADIUS) ** 2;
      }),
    )
    .map((player) => player.id);
  return { enemies: moved, hitIds };
}
