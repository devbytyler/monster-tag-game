import type { GameConfig } from "../game";
import { SIZE, SPEED } from "../levelStats";
import { haste } from "../mods";
import { every, ish } from "../util";

/** Glutton: Survive one steadily growing enemy until time runs out. */
export const glutton: GameConfig = {
  enemies: [
    {
      name: "ogre",
      size: SIZE.normal,
      velocity: SPEED.slow,
      acceleration: 0,
      growth: 5,
    },
  ],
  // spawn haste every 5 seconds to help players keep up with the growing enemy
  mods: [every(ish(5), haste)],
};
