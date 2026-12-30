import type { RoomState } from "../shared/protocol";

const MODE_TITLES: Record<RoomState["gameMode"], string> = {
  party: "Party",
  zombies: "Zombies",
  tutorial: "Tutorial",
};

/**
 * Builds the arena heading, numbering levels that have no name.
 *
 * @example
 * levelTitle({ gameMode: "zombies", level: 1 }); // "Zombies: Round 1"
 */
export function levelTitle({
  gameMode,
  level,
  levelName,
}: Pick<RoomState, "gameMode" | "level" | "levelName">): string {
  const numbered = `${gameMode === "zombies" ? "Round" : "Level"} ${level}`;
  return `${MODE_TITLES[gameMode]}: ${levelName ?? numbered}`;
}
