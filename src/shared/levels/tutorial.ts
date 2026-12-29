import type { GameConfig } from "../game";
import { SPEED } from "../levelStats";
import type { ModDefinition } from "../mod";
import { disorientation, haste, invisibility, life, magnetism, shield, snare } from "../mods";
import { repeat } from "../util";

const enemy = { name: "zombie-1", velocity: SPEED.verySlow, acceleration: 0 };
const allSeeing = { name: "all-seeing", allSeeing: true, time: 10 } satisfies ModDefinition;
const pickups = (mod: ModDefinition) => repeat(6, () => ({ ...mod, hidden: false }));

export const tutorialLevels: readonly GameConfig[] = [
  { duration: 10, enemies: [], mods: [pickups(haste)] },
  { duration: 10, enemies: [enemy], mods: [pickups(shield)] },
  { duration: 10, enemies: [enemy], mods: [pickups(life)] },
  { duration: 10, enemies: [], mods: [pickups(invisibility)] },
  {
    duration: 10,
    enemies: [],
    mods: [pickups(allSeeing), pickups(invisibility), repeat(4, () => ({ ...life, hidden: true }))],
  },
  { duration: 10, enemies: [], mods: [pickups(magnetism), pickups(life)] },
  { duration: 10, enemies: [], mods: [pickups(snare)] },
  { duration: 10, enemies: [], mods: [pickups(disorientation)] },
];
