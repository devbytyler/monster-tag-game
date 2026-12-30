import { DEFAULT_FREE_PLAY_SETTINGS, type FreePlaySettings } from "../freePlaySettings";
import { roamingEnemies, type GameConfig } from "../game";
import { randomMod } from "../mods";
import { every, ish } from "../util";

/**
 * Returns the lobby-configured rounds. One enemy is present from the start of each round,
 * and every round is competitive: its winner earns a crown.
 *
 * @example
 * const rounds = freePlay({ ...DEFAULT_FREE_PLAY_SETTINGS, rounds: 5 });
 */
export function freePlay({
  rounds,
  duration,
  modInterval,
  enemyInterval,
  enemyVelocity,
  enemyAcceleration,
}: FreePlaySettings = DEFAULT_FREE_PLAY_SETTINGS): Iterable<GameConfig> {
  const enemy = roamingEnemies(ish(enemyVelocity), enemyAcceleration);
  const round: GameConfig = {
    briefing: "Win the round to earn a crown.",
    competitive: true,
    ...(duration !== null && { duration }),
    enemies: enemyInterval === null ? [enemy] : [enemy, every(ish(enemyInterval), enemy)],
    mods: modInterval === null ? [] : [every(ish(modInterval), randomMod)],
  };
  return Array.from({ length: rounds }, () => round);
}
