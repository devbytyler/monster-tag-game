import { type GameConfig } from "../game";
import { captureTheFlag, glutton, mineField, minions, speedDemon, squeeze } from "../levels";

/**
 * Returns a restartable, finite sequence of party levels, ending with Capture the Flag.
 * Every level is competitive: its winner earns a crown.
 *
 * @example
 * const firstLevel = party()[Symbol.iterator]().next().value;
 */
export function party(): Iterable<GameConfig> {
  return [mineField, speedDemon, minions, glutton, squeeze, captureTheFlag].map((level) =>
    Object.assign({ competitive: true }, level),
  );
}
