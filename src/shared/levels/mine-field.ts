import { GameConfig } from "../game";
import { ish } from "../util/ish";
import { SIZE, SPEED } from "../levelStats";
import { repeat } from "../util/repeat";

/**
 * Mine Field: Many snares scattered around the arena
 */
export const mineField: GameConfig = {
  enemies: [
    {
      name: "ogre",
      size: SIZE.normal,
      velocity: ish(SPEED.slow),
      acceleration: 0,
    },
  ],
  mods: [repeat(100, () => ({ name: "snare", velocity: -999, time: 3 }))],
};

/**
 * Suggested improvements:
 * - Enemy should be impervious to the snares (perhaps via permanent shield?)
 */
