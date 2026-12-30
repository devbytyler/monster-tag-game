import { GameConfig } from "../game";
import { ish } from "../util/ish";
import { SIZE, SPEED } from "../levelStats";
import { repeat } from "../util/repeat";
import { disorientation, snare } from "../mods";

/**
 * Mine Field: Many snares scattered around the arena
 */
export const mineField: GameConfig = {
  name: "Mine Field",
  briefing: "A shielded ogre. Watch out for traps.",
  enemies: [
    {
      name: "ogre",
      size: SIZE.normal,
      velocity: ish(SPEED.slow),
      acceleration: 1,
      shielded: true,
    },
  ],
  mods: [repeat(75, () => ({ ...snare })), repeat(25, () => ({ ...disorientation }))],
};
