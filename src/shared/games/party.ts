import { DEFAULT_GAME_CONFIG, type GameConfig } from "../game";
import { glutton, mineField, minions, speedDemon, squeeze } from "../levels";

/**
 * Cycles through the party levels using their configured ending rules.
 *
 * @example
 * const firstLevel = party()[Symbol.iterator]().next().value;
 */
export function party(): Iterable<GameConfig> {
  return {
    *[Symbol.iterator]() {
      const levels = [mineField, speedDemon, minions, glutton, squeeze, DEFAULT_GAME_CONFIG];
      while (true) {
        yield* levels;
      }
    },
  };
}
