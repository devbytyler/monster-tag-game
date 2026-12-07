const modAppearances = new Map([
  ["haste", { color: "#34d399", textColor: "#052e16", symbol: "S" }],
  ["drag", { color: "#fb923c", textColor: "#431407", symbol: "D" }],
  ["life", { color: "#fb7185", textColor: "#4c0519", symbol: "+" }],
  ["shield", { color: "#60a5fa", textColor: "#172554", symbol: "O" }],
]);
const unknownModAppearance = { color: "#a1a1aa", textColor: "#18181b", symbol: "?" };

export function getModAppearance(name: string) {
  return modAppearances.get(name) ?? unknownModAppearance;
}
