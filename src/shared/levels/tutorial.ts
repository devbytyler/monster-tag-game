import type { GameConfig } from "../game";
import { SPEED } from "../levelStats";
import type { ModDefinition } from "../mod";
import {
  cleanse,
  disorientation,
  haste,
  invisibility,
  life,
  magnetism,
  revive,
  shield,
  snare,
} from "../mods";
import { every, repeat } from "../util";

const enemy = { name: "zombie-1", velocity: SPEED.verySlow, acceleration: 0 };
const allSeeing = { name: "all-seeing", allSeeing: true, time: 10 } satisfies ModDefinition;
const pickups = (mod: ModDefinition) => repeat(6, () => ({ ...mod, hidden: false }));

export const tutorialLevels: readonly GameConfig[] = [
  { briefing: "Haste makes you faster.", duration: 10, enemies: [], mods: [pickups(haste)] },
  {
    briefing: "A zombie! Shields protect you.",
    duration: 10,
    enemies: [enemy],
    mods: [pickups(shield)],
  },
  {
    briefing: "A zombie! Life grants extra health.",
    duration: 10,
    enemies: [enemy],
    mods: [pickups(life)],
  },
  {
    briefing: "Try invisibility.",
    duration: 10,
    enemies: [],
    mods: [pickups(invisibility)],
  },
  {
    briefing: "All-seeing reveals hidden pickups and players.",
    duration: 10,
    enemies: [],
    mods: [pickups(allSeeing), pickups(invisibility), repeat(4, () => ({ ...life, hidden: true }))],
  },
  {
    briefing: "Magnetism pulls pickups to you.",
    duration: 10,
    enemies: [],
    mods: [pickups(magnetism), pickups(life)],
  },
  {
    briefing: "Snares trap you. Tap Space to escape.",
    duration: 10,
    enemies: [],
    mods: [pickups(snare)],
  },
  {
    briefing: "Disorientation scrambles your controls.",
    duration: 10,
    enemies: [],
    mods: [pickups(disorientation)],
  },
  {
    briefing: "Revive brings back an eliminated friend.",
    duration: 10,
    enemies: [enemy],
    // Spread out so one is still around after somebody is eliminated.
    mods: [every(2, revive)],
  },
  {
    briefing: "Cursed? Cleanse passes it to a friend.",
    duration: 10,
    enemies: [enemy],
    mods: [pickups(cleanse)],
  },
];
