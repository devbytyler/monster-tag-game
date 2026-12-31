import { type GameConfig } from "../game";
import { SIZE, SPEED } from "../levelStats";
import { randomMod } from "../mods";
import { every, ish, repeat } from "../util";

/**
 * Generates unlimited timed survival rounds with round-squared zombie counts.
 * Each iterator starts a new match and retains no previous rounds or enemy definitions.
 *
 * @example
 * const rounds = zombies()[Symbol.iterator]();
 * const firstRound = rounds.next().value;
 * const state = createGame(players, random, firstRound);
 */
export function zombies(): Iterable<GameConfig> {
  return {
    *[Symbol.iterator]() {
      for (let round = 1; ; round++) {
        yield {
          briefing: round === 1 ? "One slow zombie." : `${round ** 2} slow zombies.`,
          duration: 20,
          enemies: repeat(round ** 2, (index) => ({
            name: `zombie-${(index % 3) + 1}`,
            size: SIZE.normal,
            velocity: ish(SPEED.slow),
            acceleration: 0,
          })),
          mods: [every(ish(15), randomMod)],
        };
      }
    },
  };
}
