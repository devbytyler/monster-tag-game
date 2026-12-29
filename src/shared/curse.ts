import { circlesCollide, type Position } from "./arena";
import { PLAYER_RADIUS } from "./player";
import { DEFAULT_CHARACTER_SIZE } from "./character";

export const CURSE_IMMUNITY_SECONDS = 1.5;

export interface CurseState {
  cursedPlayerId: string | null;
  immunity: ReadonlyMap<string, number>;
}

export function advanceCurse(
  state: CurseState,
  players: readonly { id: string; position: Position; size: number; shielded?: boolean }[],
  dt: number,
): CurseState {
  const immunity = new Map<string, number>();
  for (const [id, remaining] of state.immunity) {
    if (remaining - dt > 1e-9) immunity.set(id, remaining - dt);
  }

  const cursed = players.find((player) => player.id === state.cursedPlayerId);
  if (!cursed) return { cursedPlayerId: state.cursedPlayerId, immunity };

  const target = players.find((player) => {
    if (player.id === cursed.id || player.shielded || immunity.has(player.id)) return false;
    return circlesCollide(
      player.position,
      (PLAYER_RADIUS * player.size) / DEFAULT_CHARACTER_SIZE,
      cursed.position,
      (PLAYER_RADIUS * cursed.size) / DEFAULT_CHARACTER_SIZE,
    );
  });
  if (!target) return { cursedPlayerId: cursed.id, immunity };

  immunity.set(cursed.id, CURSE_IMMUNITY_SECONDS);
  return { cursedPlayerId: target.id, immunity };
}
