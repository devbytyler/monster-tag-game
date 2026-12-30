import heartUrl from "./assets/heart.webp";
import shieldUrl from "./assets/shield.webp";
import hasteUrl from "./assets/haste.webp";
import snareUrl from "./assets/snare.webp";
import invisibilityUrl from "./assets/invisibility.webp";
import allSeeingUrl from "./assets/all-seeing.webp";
import magnetUrl from "./assets/magnet.webp";
import hiddenUrl from "./assets/mystery-box.webp";
import disorientationUrl from "./assets/disorientation.webp";
import reviveUrl from "./assets/revive.png";
import cleanseUrl from "./assets/cleanse.png";

export const modSprites = {
  life: heartUrl,
  shield: shieldUrl,
  haste: hasteUrl,
  snare: snareUrl,
  invisibility: invisibilityUrl,
  allSeeing: allSeeingUrl,
  magnet: magnetUrl,
  hidden: hiddenUrl,
  disorientation: disorientationUrl,
  revive: reviveUrl,
  cleanse: cleanseUrl,
};

interface ModAppearance {
  color: string;
  textColor: string;
  symbol: string;
  sprite?: string;
}

const modAppearances = new Map<string, ModAppearance>([
  ["haste", { color: "#44DDFF", textColor: "#052e16", symbol: "S", sprite: modSprites.haste }],
  ["snare", { color: "#77EE33", textColor: "#431407", symbol: "S", sprite: modSprites.snare }],
  ["life", { color: "#FF4444", textColor: "#4c0519", symbol: "+", sprite: modSprites.life }],
  ["shield", { color: "#FFD700", textColor: "#172554", symbol: "O", sprite: modSprites.shield }],
  [
    "invisibility",
    { color: "#bc82eb", textColor: "#1d1030", symbol: "I", sprite: modSprites.invisibility },
  ],
  [
    "all-seeing",
    { color: "#bc82eb", textColor: "#1d1030", symbol: "A", sprite: modSprites.allSeeing },
  ],
  ["magnetism", { color: "#ef4444", textColor: "#450a0a", symbol: "M", sprite: modSprites.magnet }],
  [
    "disorientation",
    { color: "#a855f7", textColor: "#1d1030", symbol: "D", sprite: modSprites.disorientation },
  ],
  ["revive", { color: "#FFD700", textColor: "#172554", symbol: "R", sprite: modSprites.revive }],
  ["cleanse", { color: "#FFC20E", textColor: "#172554", symbol: "C", sprite: modSprites.cleanse }],
]);
const unknownModAppearance = {
  color: "#a1a1aa",
  textColor: "#18181b",
  symbol: "?",
};
const hiddenModAppearance = { ...unknownModAppearance, sprite: modSprites.hidden };

export function getModAppearance(name: string, hidden = false): ModAppearance {
  if (hidden) return hiddenModAppearance;
  return modAppearances.get(name === "magnet" ? "magnetism" : name) ?? unknownModAppearance;
}
