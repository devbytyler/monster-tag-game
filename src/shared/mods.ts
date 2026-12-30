import type { ModDefinition } from "./mod";
import { sample } from "./util/sample";

export const shield = {
  name: "shield",
  shielded: true,
  time: 10,
  // hidden: chance(0.4),
} satisfies ModDefinition;

export const haste = {
  name: "haste",
  velocity: 50,
  time: 15,
  // hidden: chance(0.4),
} satisfies ModDefinition;

export const invisibility = {
  name: "invisibility",
  visible: false,
  time: 15,
  // hidden: chance(0.4),
} satisfies ModDefinition;

export const magnetism = {
  name: "magnetism",
  magnetism: 1,
  time: 10,
  // hidden: chance(0.4),
} satisfies ModDefinition;

export const life = {
  name: "life",
  health: 1,
  time: null,
  // hidden: chance(0.6),
} satisfies ModDefinition;

export const snare = {
  name: "snare",
  velocity: -999,
  blockedByShield: true,
  time: 3,
  // hidden: chance(0.6),
} satisfies ModDefinition;

export const disorientation = {
  name: "disorientation",
  reverseControls: true,
  blockedByShield: true,
  time: 5,
  // hidden: chance(0.6),
} satisfies ModDefinition;

export const allSeeing = {
  name: "all-seeing",
  allSeeing: true,
  time: 10,
  // hidden: chance(0.6),
} satisfies ModDefinition;

export const revive = {
  name: "revive",
  revive: true,
  time: null,
  // hidden: chance(0.6),
} satisfies ModDefinition;

export const cleanse = {
  name: "cleanse",
  cleanse: true,
  time: null,
  // hidden: chance(0.6),
} satisfies ModDefinition;

export const randomMod = sample([
  cleanse,
  shield,
  haste,
  invisibility,
  magnetism,
  life,
  allSeeing,
  revive,
  snare,
  disorientation,
]);
