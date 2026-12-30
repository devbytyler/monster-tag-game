import type { RoomState } from "../shared/protocol";

export type SurvivalTime = { elapsedMs: number; receivedAt: number | null; duration?: number };

/**
 * Returns the displayed milliseconds for an untimed or timed level.
 * @example clockValue({ elapsedMs: 2000, receivedAt: null, duration: 10 }) // 8000
 */
export function clockValue(time: SurvivalTime, now = time.receivedAt ?? 0): number {
  const elapsed =
    time.elapsedMs + (time.receivedAt === null ? 0 : Math.max(0, now - time.receivedAt));
  return time.duration === undefined ? elapsed : Math.max(0, time.duration * 1000 - elapsed);
}

/**
 * Updates the level clock from a full room snapshot.
 * @example updateLevelClock(null, nextRoomState, previousRoomState, "player-1", performance.now())
 */
export function updateLevelClock(
  time: SurvivalTime | null,
  next: RoomState,
  previous: RoomState | null,
  playerId: string,
  now: number,
): SurvivalTime | null {
  const live = next.started && next.matchElapsedMs !== undefined;
  const levelChanged = previous?.level !== next.level;
  if (live && next.levelDuration !== undefined && next.matchElapsedMs !== undefined) {
    return {
      elapsedMs: Math.max(0, next.matchElapsedMs - (next.levelStartedAtMs ?? 0)),
      // Hold the countdown until the pre-level pause ends.
      receivedAt: now + Math.max(0, (next.levelStartedAtMs ?? 0) - next.matchElapsedMs),
      duration: next.levelDuration,
    };
  }
  if (!next.started && previous?.started && previous.levelDuration !== undefined) {
    return previous.matchElapsedMs === undefined
      ? time
      : {
          elapsedMs: Math.max(0, previous.matchElapsedMs - (previous.levelStartedAtMs ?? 0)),
          receivedAt: null,
          duration: previous.levelDuration,
        };
  }
  return updateUntimedClock(time, next, previous, playerId, now, live, levelChanged);
}

function updateUntimedClock(
  time: SurvivalTime | null,
  next: RoomState,
  previous: RoomState | null,
  playerId: string,
  now: number,
  live: boolean,
  levelChanged: boolean,
): SurvivalTime | null {
  const aliveNow = isAlive(next, playerId);
  const aliveBefore = isAlive(previous, playerId);
  if (aliveNow && (!aliveBefore || levelChanged) && next.matchElapsedMs !== undefined)
    return {
      elapsedMs: Math.max(0, next.matchElapsedMs - (next.levelStartedAtMs ?? 0)),
      receivedAt: now,
    };
  if (live && levelChanged) return null;
  if (!aliveNow && aliveBefore) {
    const elapsedMs = next.started ? next.matchElapsedMs : previous?.matchElapsedMs;
    if (elapsedMs !== undefined)
      return { elapsedMs: elapsedMs - (previous?.levelStartedAtMs ?? 0), receivedAt: null };
  }
  return time;
}

/**
 * Reports whether a player is alive in a live snapshot.
 * @example isAlive(roomState, "player-1")
 */
export function isAlive(state: RoomState | null, playerId: string): boolean {
  return (
    state?.started === true &&
    state.matchElapsedMs !== undefined &&
    state.players.some((player) => player.id === playerId && player.health > 0)
  );
}
