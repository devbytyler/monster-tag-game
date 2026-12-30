import type { RoomState } from "../shared/protocol";
import crownUrl from "./assets/crown.png";
import { PlayerPortrait } from "./PlayerCharacter";

/**
 * Ranks party players by crowns, or by time with the flag during Capture the Flag.
 * Renders nothing outside party mode.
 *
 * @example
 * <Scoreboard players={roomState.players} />
 */
export function Scoreboard({ players }: { players: RoomState["players"] }) {
  const ranked = players
    .filter((player) => player.crowns !== undefined)
    .sort(
      (a, b) => (b.flagSeconds ?? -1) - (a.flagSeconds ?? -1) || (b.crowns ?? 0) - (a.crowns ?? 0),
    );
  if (ranked.length === 0) return null;
  return (
    <ol aria-label="Scoreboard" className="space-y-1 text-sm text-zinc-300">
      {ranked.map((player) => (
        <li
          key={player.id}
          className={`flex items-center gap-2 ${player.health > 0 ? "" : "opacity-50"}`}
        >
          <PlayerPortrait skin={player.skin} />
          <span className="min-w-0 flex-1 break-all">{player.name}</span>
          {player.flagSeconds !== undefined && (
            <>
              <span aria-hidden="true">{player.isCursed && "🚩"}</span>
              <span className="shrink-0 tabular-nums">{Math.floor(player.flagSeconds)}s</span>
            </>
          )}
          <span className="flex shrink-0 items-center gap-1 tabular-nums">
            <img src={crownUrl} alt="Crowns" className="size-5" />
            {player.crowns}
          </span>
        </li>
      ))}
    </ol>
  );
}
