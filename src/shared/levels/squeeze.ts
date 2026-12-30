import type { GameConfig } from "../game";
import { SIZE, SPEED } from "../levelStats";
import { haste, randomMod } from "../mods";
import { every, ish } from "../util";

/** Squeeze: Evade one enemy while the walls close in. */
export const squeeze: GameConfig = {
  name: "Squeeze",
  briefing: "A big ogre, and the walls are closing in.",
  enemies: [{ name: "ogre", size: SIZE.large, velocity: SPEED.slow, acceleration: 0 }],
  mods: [every(ish(5), haste), every(ish(15), randomMod)],
  // the walls stop after 75 seconds, leaving a narrow corridor
  squeeze: { speed: 2, limit: 100 },
};
