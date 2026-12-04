import { PLAYER_RADIUS, type PlayerPosition } from "./arena";

export const CURSE_IMMUNITY_SECONDS = 1.5;

export interface CurseState {
  cursedPlayerId: string | null;
  immunity: ReadonlyMap<string, number>;
}

export function advanceCurse(
  state: CurseState,
  players: readonly { id: string; position: PlayerPosition }[],
  dt: number,
): CurseState {
  const immunity = new Map<string, number>();
  for (const [id, remaining] of state.immunity) {
    if (remaining - dt > 1e-9) immunity.set(id, remaining - dt);
  }

  const cursed = players.find((player) => player.id === state.cursedPlayerId);
  if (!cursed) return { cursedPlayerId: state.cursedPlayerId, immunity };

  const target = players.find((player) => {
    if (player.id === cursed.id || immunity.has(player.id)) return false;
    const dx = player.position.x - cursed.position.x;
    const dy = player.position.y - cursed.position.y;
    return dx * dx + dy * dy <= (PLAYER_RADIUS * 2) ** 2;
  });
  if (!target) return { cursedPlayerId: cursed.id, immunity };

  immunity.set(cursed.id, CURSE_IMMUNITY_SECONDS);
  return { cursedPlayerId: target.id, immunity };
}
