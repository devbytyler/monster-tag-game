import { every } from "../util/every";
import { GameConfig } from "../game";
import { ish } from "../util/ish";
import { SIZE, SPEED } from "../levelStats";
import { randomMod } from "../mods";

/**
 * Minions: One large, slow enemy that spawns many small, fast enemies
 */
export const minions: GameConfig = {
  name: "Minions",
  briefing: "A giant skeleton that keeps summoning minions.",
  enemies: [
    {
      name: "skeleton-1",
      size: SIZE.veryLarge,
      velocity: SPEED.verySlow,
      acceleration: 0,
    },
    every(ish(2), {
      name: "skeleton-2",
      size: ish(SIZE.small),
      velocity: ish(SPEED.slow),
      acceleration: 1,
    }),
  ],
  mods: [every(ish(15), randomMod)],
};
