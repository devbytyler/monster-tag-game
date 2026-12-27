import type { RoomState } from "../shared/protocol";

export const TARGET_CUE_MS = 900;

type TargetSnapshot = {
  started: boolean;
  level?: number;
  matchElapsedMs?: number;
  players: readonly Pick<RoomState["players"][number], "id" | "isCursed" | "visible" | "health">[];
  enemies: readonly Pick<RoomState["enemies"][number], "id" | "mods">[];
};

/**
 * Finds enemies that acquired a target between authoritative room snapshots.
 *
 * @example
 * const alertedEnemyIds = targetAcquisitions(previousSnapshot, nextSnapshot);
 */
export function targetAcquisitions(
  previous: TargetSnapshot | null,
  next: TargetSnapshot,
): string[] {
  if (!previous || !next.started || next.matchElapsedMs === undefined) return [];
  const target = next.players.find((player) => player.isCursed && player.health > 0);
  if (!target) return [];
  const previouslyLive =
    previous.started && previous.matchElapsedMs !== undefined && previous.level === next.level;
  const oldTarget = previouslyLive
    ? previous.players.find((player) => player.isCursed && player.health > 0)
    : undefined;
  const oldEnemies = new Map(
    (previouslyLive ? previous.enemies : []).map((enemy) => [enemy.id, enemy]),
  );
  return next.enemies.flatMap((enemy) => {
    const seesTarget = target.visible || enemy.mods.some((mod) => mod.allSeeing === true);
    if (!seesTarget) return [];
    const old = oldEnemies.get(enemy.id);
    const alreadyChasing =
      old &&
      oldTarget?.id === target.id &&
      (oldTarget.visible || old.mods.some((mod) => mod.allSeeing === true));
    return alreadyChasing ? [] : [enemy.id];
  });
}
