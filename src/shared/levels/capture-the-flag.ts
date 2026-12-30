import type { GameConfig } from "../game";
import { SIZE, SPEED } from "../levelStats";
import { haste, randomMod } from "../mods";
import { every, ish } from "../util";

/** Capture the Flag: The curse is the flag, and the longest-holding survivor wins. */
export const captureTheFlag: GameConfig = {
  name: "Capture the Flag",
  briefing: "Touch the holder to take the flag. Hold it longest and stay alive!",
  duration: 45,
  enemies: [{ name: "golem-1", size: SIZE.normal, velocity: SPEED.slow, acceleration: 2 }],
  mods: [every(ish(5), haste), every(ish(15), randomMod)],
  captureTheFlag: true,
};
