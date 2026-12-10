import heartUrl from "./assets/heart.webp";
import shieldUrl from "./assets/shield.webp";

export const modSprites = { life: heartUrl, shield: shieldUrl };

interface ModAppearance {
  color: string;
  textColor: string;
  symbol: string;
  sprite?: string;
}

const modAppearances = new Map<string, ModAppearance>([
  ["haste", { color: "#44DDFF", textColor: "#052e16", symbol: "S" }],
  ["drag", { color: "#77EE33", textColor: "#431407", symbol: "D" }],
  ["life", { color: "#FF4444", textColor: "#4c0519", symbol: "+", sprite: modSprites.life }],
  ["shield", { color: "#FFD700", textColor: "#172554", symbol: "O", sprite: modSprites.shield }],
]);
const unknownModAppearance = {
  color: "#a1a1aa",
  textColor: "#18181b",
  symbol: "?",
};

export function getModAppearance(name: string): ModAppearance {
  return modAppearances.get(name) ?? unknownModAppearance;
}
