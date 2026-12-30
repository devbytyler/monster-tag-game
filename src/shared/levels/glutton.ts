import type { GameConfig } from "../game";
import { SIZE, SPEED } from "../levelStats";
import { haste, randomMod } from "../mods";
import { every, ish } from "../util";

/** Glutton: Evade one steadily growing enemy for as long as possible. */
export const glutton: GameConfig = {
  name: "Glutton",
  briefing: "An ogre that never stops growing.",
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
  mods: [every(ish(5), haste), every(ish(15), randomMod)],
};
