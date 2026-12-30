import type { MatchFeedEntry, RoomState } from "../shared/protocol";
import type { SoundName } from "./sound";

type Player = RoomState["players"][number];

function localCues(previous: Player, next: Player): SoundName[] {
  if (next.health <= 0) return [];
  const cues: SoundName[] = [];
  if (next.health < previous.health) cues.push("hurt");
  if (next.isCursed && !previous.isCursed) cues.push("cursed");
  if (next.ensnared !== undefined && previous.ensnared === undefined) cues.push("snare");
  if (next.ensnared === undefined && previous.ensnared !== undefined) cues.push("escape");
  return cues;
}

function matchCues(previous: RoomState, next: RoomState, playerId: string): SoundName[] {
  const before = new Map(previous.players.map((player) => [player.id, player]));
  const cues = new Set<SoundName>();
  for (const player of next.players) {
    const old = before.get(player.id);
    if (!old) continue;
    if (player.health <= 0 && old.health > 0) cues.add("eliminated");
    if (player.health > 0 && old.health <= 0) cues.add("revive");
    if (player.id === playerId) {
      for (const cue of localCues(old, player)) cues.add(cue);
    } else if (player.isCursed && !old.isCursed) {
      cues.add("tag");
    }
  }
  if (next.collections && next.collections !== previous.collections) cues.add("pickup");
  if (next.enemies.length > previous.enemies.length) cues.add("spawn");
  return [...cues];
}

/**
 * Lists the sounds for the change between two room snapshots.
 *
 * @example
 * soundCues(previousState, nextState, "player-1"); // ["hurt"]
 */
export function soundCues(
  previous: RoomState | null,
  next: RoomState,
  playerId: string,
): SoundName[] {
  if (!previous) return [];
  if (!next.started)
    return !previous.started && next.players.length > previous.players.length ? ["join"] : [];
  if (next.matchElapsedMs === undefined) return [];
  // A new level resets everyone, so only announce it.
  if (previous.matchElapsedMs === undefined || previous.level !== next.level) {
    return next.matchElapsedMs < (next.levelStartedAtMs ?? 0) ? ["ready"] : ["go"];
  }
  return matchCues(previous, next, playerId);
}

/**
 * Picks the sound for new match feed entries: round and game results.
 *
 * @example
 * feedSound([{ id: 1, type: "round_won", name: "Ada" }], "Ada"); // "crown"
 */
export function feedSound(
  entries: readonly MatchFeedEntry[],
  localName: string | undefined,
): SoundName | null {
  let sound: SoundName | null = null;
  for (const entry of entries) {
    if (entry.type === "game_over") {
      const won =
        localName !== undefined &&
        (entry.winner === localName || entry.coWinners?.includes(localName) === true);
      return won ? "victory" : "gameOver";
    }
    if (entry.type === "round_won") sound = entry.name === localName ? "crown" : "roundOver";
  }
  return sound;
}
