import { every } from "../util/every";
import { GameConfig } from "../game";
import { ish } from "../util/ish";
import { SIZE, SPEED } from "../levelStats";
import { randomMod } from "../mods";

/**
 * Speed Demon
 * One fast enemy that accerates over time.
 * Lots of speed powerups to keep up with them.
 */
export const speedDemon: GameConfig = {
  name: "Speed Demon",
  briefing: "A golem that keeps getting faster. Grab haste!",
  enemies: [
    {
      name: "golem-2",
      size: ish(SIZE.normal),
      velocity: ish(SPEED.slow),
      acceleration: 5,
    },
  ],
  mods: [every(ish(1), { name: "haste", velocity: 10, time: 10 }), every(ish(15), randomMod)],
};
