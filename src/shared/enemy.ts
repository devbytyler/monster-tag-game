import { ARENA_HEIGHT, ARENA_WIDTH, circlesCollide, type Position } from "./arena";
import { PLAYER_RADIUS } from "./player";
import { advanceCharacterMods, type Character } from "./character";

export const ENEMY_RADIUS = 8;
export const ENEMY_SPEED = 100;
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
    const { character, velocity } = advanceCharacterMods(enemy, dt);
    if (!target) return character;
    const dx = target.position.x - enemy.position.x;
    const dy = target.position.y - enemy.position.y;
    const distance = Math.hypot(dx, dy);
    if (distance === 0) return character;
    const step = Math.min(distance, velocity * dt);
    return {
      ...character,
      position: {
        x: enemy.position.x + (dx / distance) * step,
        y: enemy.position.y + (dy / distance) * step,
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
