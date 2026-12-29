import { modStat, type ActiveMod } from "../shared/mod";
import { getModAppearance } from "./modAppearance";
import { CountBadge } from "./CountBadge";

function effectLabel(mod: ActiveMod): string {
  const stat = modStat(mod);
  if (stat === "visible") return "Invisible";
  if (stat === "allSeeing") return "Reveals hidden pickups and invisible characters";
  if (stat === "reverseControls") return "Movement controls reversed";
  if (stat === "shielded") return "Shielded";
  const amount = mod[stat];
  const label =
    stat === "velocity"
      ? "Speed"
      : stat === "acceleration"
        ? "Acceleration"
        : stat === "magnetism"
          ? "Magnetism"
          : "Health";
  if (amount === null) return stat === "health" ? "Health protected" : `${label} locked`;
  if (amount === undefined) throw new Error(`Mod ${mod.name} is missing ${stat}.`);
  return `${label} ${amount > 0 ? "+" : ""}${amount}${stat === "acceleration" ? "%" : ""}`;
}

function description(mod: ActiveMod): string {
  const stacks = mod.stacks > 1 ? `, ${mod.stacks} stacks` : "";
  const seconds = Math.max(1, Math.ceil(mod.time - 1e-9));
  return `${mod.name}${stacks}, ${effectLabel(mod)}, ${seconds} seconds remaining`;
}

/**
 * Updates a mod's countdown ring and accessible description.
 *
 * @example
 * updateModIndicator(circle, activeMod);
 */
export function updateModIndicator(circle: SVGCircleElement, mod: ActiveMod): void {
  const remaining = Math.max(0, Math.min(1, mod.time / mod.duration));
  circle.setAttribute("stroke-dashoffset", String(1 - remaining));
  const item = circle.closest("li");
  if (item) {
    const label = description(mod);
    item.setAttribute("aria-label", label);
    item.setAttribute("title", label);
  }
}

export function ActiveMods({
  mods,
  onTimerRef,
}: {
  mods: readonly ActiveMod[];
  onTimerRef: (name: string, element: SVGCircleElement | null) => void;
}) {
  return (
    <ul aria-label="Active mods" className="flex min-w-0 flex-1 flex-wrap gap-3">
      {mods.map((mod) => {
        const { color, textColor, symbol, sprite } = getModAppearance(mod.name);
        return (
          <li
            key={mod.name}
            className="relative m-1"
            aria-label={description(mod)}
            title={description(mod)}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 28 28"
              className="pointer-events-none absolute -inset-1 size-8 -rotate-90"
            >
              <circle cx="14" cy="14" r="13" fill="none" stroke="#52525b" strokeWidth="1.5" />
              <circle
                ref={(element) => onTimerRef(mod.name, element)}
                cx="14"
                cy="14"
                r="13"
                fill="none"
                stroke="#a1a1aa"
                strokeWidth="1.5"
                pathLength="1"
                strokeDasharray="1"
                strokeDashoffset={1 - Math.max(0, Math.min(1, mod.time / mod.duration))}
              />
            </svg>
            <span
              className="grid size-6 place-items-center rounded-full font-sans text-sm font-bold"
              style={sprite ? undefined : { backgroundColor: color, color: textColor }}
            >
              {sprite ? (
                <img src={sprite} alt="" className="size-full object-contain" />
              ) : (
                <span aria-hidden="true">{symbol}</span>
              )}
            </span>
            {mod.stacks > 1 && <CountBadge count={mod.stacks} />}
          </li>
        );
      })}
    </ul>
  );
}
