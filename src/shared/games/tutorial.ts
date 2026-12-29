import type { GameConfig } from "../game";
import { tutorialLevels } from "../levels";

/**
 * Returns a restartable, finite sequence of pickup tutorial levels.
 *
 * @example
 * const firstLevel = tutorial()[Symbol.iterator]().next().value;
 */
export function tutorial(): Iterable<GameConfig> {
  return tutorialLevels;
}
