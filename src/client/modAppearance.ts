import heartUrl from "./assets/heart.webp";
import shieldUrl from "./assets/shield.webp";
import hasteUrl from "./assets/haste.webp";
import dragUrl from "./assets/drag.webp";
import invisibilityUrl from "./assets/invisibility.webp";

export const modSprites = {
  life: heartUrl,
  shield: shieldUrl,
  haste: hasteUrl,
  drag: dragUrl,
  invisibility: invisibilityUrl,
};

interface ModAppearance {
  color: string;
  textColor: string;
  symbol: string;
  sprite?: string;
}

const modAppearances = new Map<string, ModAppearance>([
  ["haste", { color: "#44DDFF", textColor: "#052e16", symbol: "S", sprite: modSprites.haste }],
  ["drag", { color: "#77EE33", textColor: "#431407", symbol: "D", sprite: modSprites.drag }],
  ["life", { color: "#FF4444", textColor: "#4c0519", symbol: "+", sprite: modSprites.life }],
  ["shield", { color: "#FFD700", textColor: "#172554", symbol: "O", sprite: modSprites.shield }],
  [
    "invisibility",
    { color: "#bc82eb", textColor: "#1d1030", symbol: "I", sprite: modSprites.invisibility },
  ],
]);
const unknownModAppearance = {
  color: "#a1a1aa",
  textColor: "#18181b",
  symbol: "?",
};

export function getModAppearance(name: string): ModAppearance {
  return modAppearances.get(name) ?? unknownModAppearance;
}
