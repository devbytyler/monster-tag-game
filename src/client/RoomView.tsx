import { useCallback, useEffect, useRef, useState } from "react";
import usePartySocket from "partysocket/react";
import type { MovementInput } from "../shared/player";
import {
  COMPACT_SNAPSHOT_VERSION,
  MATCH_FEED_LIMIT,
  MATCH_FEED_PARAM,
  MATCH_FEED_VERSION,
  PlayerNameSchema,
  SNAPSHOT_VERSION_PARAM,
  ServerMessageSchema,
  applyRoomTick,
  canStartRoom,
  type ClientMessage,
  type MatchFeedEntry,
  type RoomState,
} from "../shared/protocol";
import { GameCanvas, type ImpactCueBatch } from "./GameCanvas";

type ConnectionStatus = "connecting" | "connected" | "disconnected";
const roomQuery = {
  [SNAPSHOT_VERSION_PARAM]: COMPACT_SNAPSHOT_VERSION,
  [MATCH_FEED_PARAM]: MATCH_FEED_VERSION,
};
const DEBUG_REFRESH_MS = 100;
const IMPACT_CUE_MS = 250;
const INVALID_ROOM_MESSAGE = "Received an invalid room message.";
const MISSING_SNAPSHOT = "Received a room update without a matching room snapshot.";

function formatMatchEvent(entry: MatchFeedEntry): string {
  switch (entry.type) {
    case "pickup_collected":
      return `${entry.name} collected ${entry.pickup}`;
    case "player_cursed":
      return `${entry.name} is cursed!`;
    case "player_eliminated":
      return `${entry.name} is eliminated`;
    case "player_respawned":
      return `${entry.name} respawned`;
  }
}

function sameRoomSummary(previous: RoomState | null, next: RoomState): boolean {
  return (
    previous !== null &&
    previous.started === next.started &&
    previous.connections === next.connections &&
    previous.players.length === next.players.length &&
    previous.players.every((player, index) => {
      const other = next.players[index];
      return (
        player.id === other.id &&
        player.name === other.name &&
        player.ready === other.ready &&
        player.isCursed === other.isCursed &&
        player.health === other.health
      );
    })
  );
}

interface RoomViewProps {
  roomCode: string;
  onLeave: () => void;
}

function PlayerNameInput({
  name,
  disabled,
  onUpdate,
}: {
  name: string;
  disabled: boolean;
  onUpdate: (name: string) => boolean;
}) {
  const [draft, setDraft] = useState(name);
  const [error, setError] = useState(false);
  const lastSentName = useRef(name);

  return (
    <div className="min-w-0 flex-1">
      <input
        aria-label="Your player name"
        aria-invalid={error}
        aria-describedby={error ? "player-name-error" : undefined}
        className="h-11 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2 text-zinc-100 focus:border-red-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        maxLength={32}
        disabled={disabled}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          setError(false);
        }}
        onBlur={() => {
          if (disabled) return;
          const parsed = PlayerNameSchema.safeParse(draft);
          if (!parsed.success) {
            setError(true);
            return;
          }
          setDraft(parsed.data);
          if (parsed.data !== lastSentName.current && onUpdate(parsed.data)) {
            lastSentName.current = parsed.data;
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      {error && (
        <p id="player-name-error" role="alert" className="mt-1 text-xs text-rose-400">
          Enter a name of 1–32 characters without control characters.
        </p>
      )}
    </div>
  );
}

export function RoomView({ roomCode, onLeave }: RoomViewProps) {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [copied, setCopied] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [view, setView] = useState<"room" | "game">("room");
  const [gameResult, setGameResult] = useState<string | null>(null);
  const [matchFeed, setMatchFeed] = useState<MatchFeedEntry[]>([]);
  const snapshot = useRef<RoomState | null>(null);
  const gameSnapshot = useRef<RoomState | null>(null);
  const impactCues = useRef<ImpactCueBatch[]>([]);
  const hasTickBaseline = useRef(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const debugRef = useRef<HTMLPreElement>(null);
  const debugTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputAllowed = useRef(false);

  useEffect(
    () => () => {
      if (debugTimer.current !== null) clearTimeout(debugTimer.current);
    },
    [],
  );

  const updateDebug = (fallback: string) => {
    if (debugTimer.current !== null) {
      clearTimeout(debugTimer.current);
      debugTimer.current = null;
    }
    if (debugRef.current && detailsRef.current?.open) {
      debugRef.current.textContent = snapshot.current
        ? JSON.stringify(snapshot.current, null, 2)
        : fallback;
    }
  };

  const socket = usePartySocket({
    party: "game-room",
    room: roomCode,
    query: roomQuery,
    onOpen() {
      setStatus("connecting");
      setRoomState(null);
      setRoomError(null);
      setView("room");
      setGameResult(null);
      setMatchFeed([]);
      inputAllowed.current = false;
      hasTickBaseline.current = false;
      snapshot.current = null;
      gameSnapshot.current = null;
      impactCues.current = [];
      updateDebug("Waiting for room state...");
    },
    onClose() {
      setStatus("disconnected");
      setRoomError(null);
      updateDebug("Disconnected.");
    },
    onMessage(event) {
      if (typeof event.data !== "string") return;
      let raw: unknown;
      try {
        raw = JSON.parse(event.data);
      } catch {
        hasTickBaseline.current = false;
        setRoomError(INVALID_ROOM_MESSAGE);
        return;
      }
      const parsed = ServerMessageSchema.safeParse(raw);
      if (!parsed.success) {
        if (typeof raw === "object" && raw !== null && "type" in raw && raw.type === "room_state") {
          hasTickBaseline.current = false;
        }
        setRoomError(INVALID_ROOM_MESSAGE);
        return;
      }

      if (parsed.data.type === "room_state" || parsed.data.type === "room_tick") {
        const previous = snapshot.current;
        const next =
          parsed.data.type === "room_state"
            ? parsed.data
            : applyRoomTick(hasTickBaseline.current ? previous : null, parsed.data);
        if (!next) {
          hasTickBaseline.current = false;
          setRoomError(MISSING_SNAPSHOT);
          return;
        }
        if (!hasTickBaseline.current && previous?.started) {
          setRoomError((error) =>
            error === INVALID_ROOM_MESSAGE || error === MISSING_SNAPSHOT ? null : error,
          );
        }
        hasTickBaseline.current = next.started;
        snapshot.current = next;
        if (next.started) {
          gameSnapshot.current = next;
          if (!previous?.started) {
            impactCues.current = [];
            setMatchFeed([]);
          }
          if (next.impacts) {
            const now = performance.now();
            const cues = impactCues.current.filter(({ expiresAt }) => expiresAt > now);
            cues.push({ impacts: next.impacts, expiresAt: now + IMPACT_CUE_MS });
            impactCues.current = cues;
          }
        }
        if (next.started && previous && !previous.started) {
          inputAllowed.current = true;
          setView("game");
          setGameResult(null);
        } else if (!next.started && previous?.started) {
          inputAllowed.current = false;
        }
        if (!next.started || !previous?.started) {
          updateDebug("Waiting for room state...");
        } else if (detailsRef.current?.open && debugTimer.current === null) {
          debugTimer.current = setTimeout(() => {
            debugTimer.current = null;
            updateDebug("Waiting for room state...");
          }, DEBUG_REFRESH_MS);
        }
        if (!sameRoomSummary(previous, next)) setRoomState(next);
        if (!previous) setStatus("connected");
      } else if (parsed.data.type === "match_feed") {
        const { entries } = parsed.data;
        setMatchFeed((previous) => [...previous, ...entries].slice(-MATCH_FEED_LIMIT));
      } else if (parsed.data.type === "game_over") {
        setGameResult(parsed.data.winner ? `${parsed.data.winner} wins!` : "Game over.");
      } else if (parsed.data.type === "error") {
        setRoomError(parsed.data.message);
      }
    },
  });

  const sendInput = useCallback(
    (input: MovementInput) => {
      const player = snapshot.current?.players.find((item) => item.id === socket.id);
      if (
        inputAllowed.current &&
        socket.readyState === WebSocket.OPEN &&
        snapshot.current?.started &&
        player &&
        player.health > 0
      ) {
        socket.send(JSON.stringify({ type: "move", ...input } satisfies ClientMessage));
      }
    },
    [socket],
  );

  const currentPlayer = roomState?.players.find((player) => player.id === socket.id);
  const cursedPlayer = roomState?.players.find((player) => player.isCursed);
  const otherPlayers = roomState?.players.filter((player) => player.id !== socket.id) ?? [];
  const showingGame = view === "game";
  const canStart =
    status === "connected" && roomState && !roomState.started && canStartRoom(roomState.players);
  const sendMessage = (message: ClientMessage): boolean => {
    if (socket.readyState !== WebSocket.OPEN) {
      setRoomError("Connection unavailable. Please wait to reconnect.");
      return false;
    }
    setRoomError(null);
    socket.send(JSON.stringify(message));
    return true;
  };
  const copyInviteLink = async () => {
    await navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      className={`w-full ${showingGame ? "max-w-6xl" : "max-w-md"} space-y-6 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-8 shadow-2xl`}
    >
      {!showingGame && (
        <header className="space-y-2 text-center">
          <p className="text-xs font-semibold tracking-widest text-zinc-400 uppercase">Room Code</p>
          <h1 className="font-mono text-4xl font-black tracking-[0.2em] text-red-500">
            {roomCode}
          </h1>
        </header>
      )}

      {showingGame && (
        <>
          {roomState?.started && currentPlayer?.health === 0 && (
            <p role="status" className="text-center text-sm font-semibold text-rose-400">
              You are spectating.
            </p>
          )}
          {roomState?.started && currentPlayer && currentPlayer.health > 0 && (
            <p className="text-center text-sm text-zinc-300">Health: {currentPlayer.health}</p>
          )}
          <p role="status" className="text-center text-sm font-semibold text-yellow-400">
            {!roomState?.started
              ? gameResult
              : cursedPlayer?.id === socket.id
                ? "You are cursed!"
                : cursedPlayer
                  ? `${cursedPlayer.name} is cursed!`
                  : "No player is cursed."}
          </p>
          <GameCanvas
            impactCues={impactCues}
            snapshot={gameSnapshot}
            currentPlayerId={socket.id}
            finished={!roomState?.started}
            enabled={
              roomState?.started === true &&
              status === "connected" &&
              currentPlayer !== undefined &&
              currentPlayer.health > 0
            }
            onInputChange={sendInput}
          />
        </>
      )}

      <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
        {status !== "connected" && (
          <p role="status" className="text-sm text-amber-300">
            {status === "connecting"
              ? "Connecting to room..."
              : "Connection lost. Reconnecting... Room state may be out of date."}
          </p>
        )}

        {roomState?.started && view === "room" && (
          <>
            <p className="text-sm text-zinc-400">Game in progress</p>
            <ul aria-label="Connected players" className="space-y-2 text-sm text-zinc-300">
              {roomState.players.map((player) => (
                <li key={player.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 break-all">{player.name}</span>
                  <span className="shrink-0 text-xs text-zinc-400">
                    {player.health > 0 ? "Playing" : "Spectating"}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}

        {!showingGame && !roomState?.started && (
          <>
            <div className="flex items-center justify-between text-sm">
              <span className="text-zinc-400">Players Connected</span>
              <span className="font-mono font-semibold text-zinc-100">
                {roomState ? roomState.players.length : "—"}
              </span>
            </div>

            {roomState && (
              <ul aria-label="Connected players" className="space-y-2 text-sm text-zinc-300">
                {currentPlayer && (
                  <li className="flex items-start gap-2">
                    <PlayerNameInput
                      key={currentPlayer.id}
                      name={currentPlayer.name}
                      disabled={status !== "connected"}
                      onUpdate={(name) => sendMessage({ type: "set_name", name })}
                    />
                    <button
                      type="button"
                      aria-pressed={currentPlayer.ready}
                      disabled={status !== "connected"}
                      onClick={() => sendMessage({ type: "toggle_ready" })}
                      className={`h-11 cursor-pointer rounded-lg border px-3 font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
                        currentPlayer.ready
                          ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                          : "border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                      }`}
                    >
                      Ready
                    </button>
                  </li>
                )}
                {otherPlayers.map((player) => (
                  <li key={player.id} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 break-all">{player.name}</span>
                    <span className="shrink-0 text-xs text-zinc-400">
                      {player.ready ? "Ready" : "Not ready"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {roomError && (
          <p role="alert" className="text-sm text-rose-400">
            {roomError}
          </p>
        )}

        <div className="flex flex-col gap-2 pt-1">
          {showingGame && !roomState?.started && (
            <button
              type="button"
              onClick={() => setView("room")}
              className="w-full cursor-pointer rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-zinc-700"
            >
              Back to Room
            </button>
          )}
          {roomState?.started && (
            <button
              type="button"
              disabled={view === "room" && status !== "connected"}
              onClick={() => {
                if (view === "room") {
                  setView("game");
                } else if (status !== "connected" || currentPlayer?.health === 0) {
                  setView("room");
                } else if (currentPlayer && sendMessage({ type: "leave_game" })) {
                  inputAllowed.current = false;
                  setView("room");
                }
              }}
              className="w-full cursor-pointer rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {view === "room"
                ? "Watch Game"
                : status !== "connected" || currentPlayer?.health === 0
                  ? "Back to Room"
                  : "Leave Game (Forfeit)"}
            </button>
          )}
          {!showingGame && !roomState?.started && (
            <>
              <button
                type="button"
                onClick={() => sendMessage({ type: "start" })}
                disabled={!canStart}
                className="w-full cursor-pointer rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
              >
                Start
              </button>

              <button
                type="button"
                onClick={() => {
                  void copyInviteLink();
                }}
                disabled={status !== "connected"}
                className="w-full cursor-pointer rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {copied ? "Copied Invite Link!" : "Copy Invite Link"}
              </button>
            </>
          )}

          {!showingGame && (
            <button
              type="button"
              onClick={onLeave}
              className="w-full cursor-pointer rounded-lg px-4 py-2 text-sm font-medium text-zinc-400 transition hover:bg-zinc-800/60 hover:text-zinc-200"
            >
              Leave Room
            </button>
          )}
        </div>
      </section>

      {(showingGame || roomState?.started) && (
        <section aria-labelledby="message-board-heading" className="space-y-2 break-words text-sm">
          <h2 id="message-board-heading">Message Board</h2>
          <div role="log" aria-labelledby="message-board-heading">
            {matchFeed.length === 0 ? (
              <p>No events yet.</p>
            ) : (
              <ol>
                {matchFeed.map((entry) => (
                  <li key={entry.id}>{formatMatchEvent(entry)}</li>
                ))}
              </ol>
            )}
          </div>
        </section>
      )}

      <details
        ref={detailsRef}
        open={!showingGame}
        onToggle={() =>
          updateDebug(status === "disconnected" ? "Disconnected." : "Waiting for room state...")
        }
        className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4"
      >
        <summary className="cursor-pointer text-sm font-semibold text-zinc-200">
          Room state (debug)
        </summary>
        <p className="text-xs text-zinc-400">Latest server broadcast of connected players.</p>
        <pre
          ref={debugRef}
          className="overflow-x-auto rounded-lg bg-zinc-900 p-3 font-mono text-xs text-zinc-300"
        >
          Waiting for room state...
        </pre>
      </details>
    </div>
  );
}
