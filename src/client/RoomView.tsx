import { PartySocket } from "partysocket";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import usePartySocket from "partysocket/react";
import { ARENA_HEIGHT, ARENA_WIDTH } from "../shared/arena";
import { MAX_STAMINA, type MovementInput } from "../shared/player";
import {
  DELTA_SNAPSHOT_VERSION,
  MATCH_FEED_LIMIT,
  MATCH_FEED_PARAM,
  MATCH_FEED_VERSION,
  PlayerNameSchema,
  SNAPSHOT_VERSION_PARAM,
  ServerMessageSchema,
  applyRoomDelta,
  applyRoomTick,
  canStartRoom,
  type ClientMessage,
  type MatchFeedEntry,
  type RoomState,
} from "../shared/protocol";
import { GameCanvas, type ImpactCueBatch } from "./GameCanvas";
import { HealthHearts } from "./HealthHearts";
import { CharacterPicker, PlayerPortrait } from "./PlayerCharacter";
import { ActiveMods, updateModIndicator } from "./ActiveMods";
import type { createArenaRenderer } from "./arenaRenderer";
import { createSnapshotBuffer } from "./snapshotBuffer";

type ConnectionStatus = "connecting" | "connected" | "disconnected";
type SurvivalTime = { elapsedMs: number; receivedAt: number | null };
const roomQuery = {
  [SNAPSHOT_VERSION_PARAM]: DELTA_SNAPSHOT_VERSION,
  [MATCH_FEED_PARAM]: MATCH_FEED_VERSION,
};
const DEBUG_REFRESH_MS = 100;
const IMPACT_CUE_MS = 250;
const INVALID_ROOM_MESSAGE = "Received an invalid room message.";
const MISSING_SNAPSHOT = "Received a room update without a matching room snapshot.";
const arenaSizing: CSSProperties & { "--arena-ratio": number } = {
  "--arena-ratio": ARENA_WIDTH / ARENA_HEIGHT,
};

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
    case "enemy_spawned":
      return `${entry.name} spawned`;
    case "game_over":
      return entry.winner ? `${entry.winner} wins!` : "Game over.";
  }
}

function sameRoomSummary(
  previous: RoomState | null,
  next: RoomState,
  localPlayerId: string,
): boolean {
  return (
    previous !== null &&
    previous.started === next.started &&
    (previous.matchElapsedMs === undefined) === (next.matchElapsedMs === undefined) &&
    previous.players.length === next.players.length &&
    previous.players.every((player, index) => {
      const other = next.players[index];
      return (
        player.id === other.id &&
        player.name === other.name &&
        player.skin === other.skin &&
        player.ready === other.ready &&
        player.health === other.health &&
        (player.id !== localPlayerId ||
          (player.mods.length === other.mods.length &&
            player.mods.every((mod, modIndex) => {
              const nextMod = other.mods[modIndex];
              return (
                mod.name === nextMod.name &&
                mod.stacks === nextMod.stacks &&
                mod.velocity === nextMod.velocity &&
                mod.acceleration === nextMod.acceleration &&
                mod.health === nextMod.health
              );
            })))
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

function formatSurvivalTime(elapsedMs: number): string {
  const total = Math.floor(elapsedMs);
  const minutes = Math.floor(total / 60_000);
  const seconds = String(Math.floor(total / 1000) % 60).padStart(2, "0");
  const milliseconds = String(total % 1000).padStart(3, "0");
  return `${minutes}:${seconds}.${milliseconds}`;
}

function SurvivalClock({ elapsedMs, receivedAt }: SurvivalTime) {
  const timeRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const time = timeRef.current;
    if (!time || receivedAt === null) return;
    const update = (now: number) => {
      time.textContent = formatSurvivalTime(elapsedMs + Math.max(0, now - receivedAt));
      frame = requestAnimationFrame(update);
    };
    let frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [elapsedMs, receivedAt]);

  return (
    <p role="timer" className="text-sm text-zinc-300">
      Time survived:{" "}
      <span ref={timeRef} className="font-semibold tabular-nums">
        {formatSurvivalTime(elapsedMs)}
      </span>
    </p>
  );
}

type RoomServerMessage = ReturnType<typeof ServerMessageSchema.parse>;
type SnapshotMessage = Extract<
  RoomServerMessage,
  { type: "room_state" | "room_tick" | "d" | "match_live" }
>;

interface RoomMessageContext {
  snapshot: MutableRefObject<RoomState | null>;
  hasTickBaseline: MutableRefObject<boolean>;
  resyncRequested: MutableRefObject<boolean>;
  acknowledgedStartId: MutableRefObject<number | undefined>;
  inputAllowed: MutableRefObject<boolean>;
  impactCues: MutableRefObject<ImpactCueBatch[]>;
  gameSnapshot: ReturnType<typeof createSnapshotBuffer<RoomState>>;
  staminaRef: MutableRefObject<HTMLProgressElement | null>;
  exhaustionRef: MutableRefObject<HTMLSpanElement | null>;
  modTimers: MutableRefObject<Map<string, SVGCircleElement>>;
  detailsRef: MutableRefObject<HTMLDetailsElement | null>;
  debugTimer: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  setStatus: Dispatch<SetStateAction<ConnectionStatus>>;
  setRoomState: Dispatch<SetStateAction<RoomState | null>>;
  setRoomError: Dispatch<SetStateAction<string | null>>;
  setView: Dispatch<SetStateAction<"room" | "game">>;
  setMatchFeed: Dispatch<SetStateAction<MatchFeedEntry[]>>;
  setSurvivalTime: Dispatch<SetStateAction<SurvivalTime | null>>;
  updateDebug: (fallback: string) => void;
}

function requestRoomResync(peer: PartySocket, message: string, context: RoomMessageContext) {
  context.hasTickBaseline.current = false;
  context.setRoomError(message);
  if (!context.resyncRequested.current && peer.readyState === WebSocket.OPEN) {
    context.resyncRequested.current = true;
    peer.send(JSON.stringify({ type: "resync" } satisfies ClientMessage));
  }
}

function parseRoomMessage(event: MessageEvent, context: RoomMessageContext) {
  if (!(event.currentTarget instanceof PartySocket) || typeof event.data !== "string") return null;
  const peer = event.currentTarget;
  let raw: unknown;
  try {
    raw = JSON.parse(event.data);
  } catch {
    requestRoomResync(peer, INVALID_ROOM_MESSAGE, context);
    return null;
  }
  const parsed = ServerMessageSchema.safeParse(raw);
  if (!parsed.success) {
    requestRoomResync(peer, INVALID_ROOM_MESSAGE, context);
    return null;
  }
  return { peer, message: parsed.data };
}

function nextRoomSnapshot(message: SnapshotMessage, base: RoomState | null): RoomState | null {
  if (message.type === "room_state") return message;
  if (message.type === "room_tick") return applyRoomTick(base, message);
  if (message.type === "d") return applyRoomDelta(base, message);
  if (base?.started && base.matchElapsedMs === undefined) {
    return { ...base, matchElapsedMs: 0, matchTick: 0, arenaStartId: undefined };
  }
  return null;
}

function updatePlayerMeters(next: RoomState, peer: PartySocket, context: RoomMessageContext) {
  const staminaPlayer = next.players.find((player) => player.id === peer.id);
  if (staminaPlayer && context.staminaRef.current && context.exhaustionRef.current) {
    context.staminaRef.current.value = staminaPlayer.stamina;
    context.exhaustionRef.current.textContent = staminaPlayer.exhaustion > 0 ? "Exhausted" : "";
  }
  for (const mod of staminaPlayer?.mods ?? []) {
    const element = context.modTimers.current.get(mod.name);
    if (element) updateModIndicator(element, mod);
  }
}

function isAlive(state: RoomState | null, playerId: string): boolean {
  return (
    state?.started === true &&
    state.matchElapsedMs !== undefined &&
    state.players.some((player) => player.id === playerId && player.health > 0)
  );
}

function updateSurvivalTime(
  message: SnapshotMessage,
  next: RoomState,
  previous: RoomState | null,
  playerId: string,
  now: number,
  setSurvivalTime: Dispatch<SetStateAction<SurvivalTime | null>>,
) {
  if (message.type !== "room_state" && message.type !== "match_live") return;
  const aliveNow = isAlive(next, playerId);
  const aliveBefore = isAlive(previous, playerId);
  if (aliveNow && !aliveBefore && next.matchElapsedMs !== undefined) {
    setSurvivalTime({ elapsedMs: next.matchElapsedMs, receivedAt: now });
  } else if (!aliveNow && aliveBefore) {
    const elapsedMs = next.started ? next.matchElapsedMs : previous?.matchElapsedMs;
    if (elapsedMs !== undefined) setSurvivalTime({ elapsedMs, receivedAt: null });
  }
}

function updateGameSnapshot(
  next: RoomState,
  previous: RoomState | null,
  now: number,
  context: RoomMessageContext,
) {
  if (!next.started) return;
  if (!previous?.started) {
    context.gameSnapshot.clear();
    context.impactCues.current = [];
    context.setMatchFeed([]);
  }
  context.gameSnapshot.push(next, now, next.matchElapsedMs);
  if (!next.impacts) return;
  const cues = context.impactCues.current.filter(({ expiresAt }) => expiresAt > now);
  cues.push({ impacts: next.impacts, expiresAt: now + IMPACT_CUE_MS });
  context.impactCues.current = cues;
}

function updateRoomPresentation(
  next: RoomState,
  previous: RoomState | null,
  context: RoomMessageContext,
) {
  if (next.started && previous && !previous.started) {
    context.setView("game");
  } else if (!next.started && previous?.started && previous.matchElapsedMs === undefined) {
    context.setView("room");
  }
  const live = next.started && next.matchElapsedMs !== undefined;
  const wasLive = previous?.started === true && previous.matchElapsedMs !== undefined;
  if (live !== wasLive) context.inputAllowed.current = live;
  if (!next.started || !previous?.started) {
    context.updateDebug("Waiting for room state...");
  } else if (context.detailsRef.current?.open && context.debugTimer.current === null) {
    context.debugTimer.current = setTimeout(() => {
      context.debugTimer.current = null;
      context.updateDebug("Waiting for room state...");
    }, DEBUG_REFRESH_MS);
  }
}

function handleSnapshotMessage(
  message: SnapshotMessage,
  peer: PartySocket,
  context: RoomMessageContext,
) {
  const previous = context.snapshot.current;
  const base = context.hasTickBaseline.current ? previous : null;
  const next = nextRoomSnapshot(message, base);
  if (!next) {
    requestRoomResync(peer, MISSING_SNAPSHOT, context);
    return;
  }
  if (context.resyncRequested.current && message.type === "room_state") {
    context.resyncRequested.current = false;
    context.setRoomError((error) =>
      error === INVALID_ROOM_MESSAGE || error === MISSING_SNAPSHOT ? null : error,
    );
  }
  context.hasTickBaseline.current = next.started;
  if (previous?.arenaStartId !== next.arenaStartId) context.acknowledgedStartId.current = undefined;
  context.snapshot.current = next;
  const now = performance.now();
  updatePlayerMeters(next, peer, context);
  updateSurvivalTime(message, next, previous, peer.id, now, context.setSurvivalTime);
  updateGameSnapshot(next, previous, now, context);
  updateRoomPresentation(next, previous, context);
  if (!sameRoomSummary(previous, next, peer.id)) context.setRoomState(next);
  if (!previous) context.setStatus("connected");
}

function handleRoomSocketMessage(event: MessageEvent, context: RoomMessageContext) {
  const parsed = parseRoomMessage(event, context);
  if (!parsed) return;
  const { peer, message } = parsed;
  if (
    message.type === "room_state" ||
    message.type === "room_tick" ||
    message.type === "d" ||
    message.type === "match_live"
  ) {
    handleSnapshotMessage(message, peer, context);
  } else if (message.type === "match_feed") {
    const { entries } = message;
    context.setMatchFeed((previous) => [...previous, ...entries].slice(-MATCH_FEED_LIMIT));
  } else if (message.type === "error") {
    context.setRoomError(message.message);
  }
}

type RoomPlayer = RoomState["players"][number];
type SendRoomMessage = (message: ClientMessage) => boolean;

function DebugDetails({
  detailsRef,
  debugRef,
  showingGame,
  status,
  updateDebug,
}: {
  detailsRef: MutableRefObject<HTMLDetailsElement | null>;
  debugRef: MutableRefObject<HTMLPreElement | null>;
  showingGame: boolean;
  status: ConnectionStatus;
  updateDebug: (fallback: string) => void;
}) {
  return (
    <details
      ref={detailsRef}
      onToggle={() =>
        updateDebug(status === "disconnected" ? "Disconnected." : "Waiting for room state...")
      }
      className={
        showingGame
          ? "open:space-y-2"
          : "space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4"
      }
    >
      <summary className="cursor-pointer text-sm font-semibold text-zinc-200">
        Room state (debug)
      </summary>
      <p className="text-xs text-zinc-400">Latest server broadcast of connected players.</p>
      <pre
        ref={debugRef}
        className={`font-mono text-xs text-zinc-300 ${showingGame ? "max-h-[25dvh] overflow-auto" : "overflow-x-auto rounded-lg bg-zinc-900 p-3"}`}
      >
        Waiting for room state...
      </pre>
    </details>
  );
}

function MessageBoard({
  connectionNotice,
  errorNotice,
  matchFeed,
  localPlayerName,
}: {
  connectionNotice: React.ReactNode;
  errorNotice: React.ReactNode;
  matchFeed: MatchFeedEntry[];
  localPlayerName: string | undefined;
}) {
  return (
    <section
      aria-labelledby="message-board-heading"
      className="min-h-0 space-y-2 overflow-y-auto break-words text-sm"
    >
      <h2 id="message-board-heading">Message Board</h2>
      {connectionNotice}
      {errorNotice}
      <div role="log" aria-labelledby="message-board-heading">
        {matchFeed.length > 0 ? (
          <ol>
            {matchFeed.map((entry) => (
              <li
                key={entry.id}
                className={
                  localPlayerName &&
                  (entry.type === "game_over"
                    ? entry.winner === localPlayerName
                    : entry.type !== "enemy_spawned" &&
                      (entry.type !== "pickup_collected" || entry.collector === "player") &&
                      entry.name === localPlayerName)
                    ? "text-green-400"
                    : undefined
                }
              >
                {formatMatchEvent(entry)}
              </li>
            ))}
          </ol>
        ) : (
          !connectionNotice && !errorNotice && <p>No events yet.</p>
        )}
      </div>
    </section>
  );
}

function LobbyPlayers({
  roomState,
  currentPlayer,
  connected,
  renderer,
  socketId,
  sendMessage,
}: {
  roomState: RoomState;
  currentPlayer: RoomPlayer | undefined;
  connected: boolean;
  renderer: Awaited<ReturnType<typeof createArenaRenderer>> | null;
  socketId: string;
  sendMessage: SendRoomMessage;
}) {
  return (
    <ul aria-label="Connected players" className="space-y-2 text-sm text-zinc-300">
      {currentPlayer && (
        <li className="space-y-3">
          <CharacterPicker
            selected={currentPlayer.skin}
            disabled={!connected}
            onSelect={(skin) => sendMessage({ type: "set_skin", skin })}
          />
          <div className="flex items-start gap-2">
            <PlayerPortrait skin={currentPlayer.skin} />
            <PlayerNameInput
              key={currentPlayer.id}
              name={currentPlayer.name}
              disabled={!connected}
              onUpdate={(name) => sendMessage({ type: "set_name", name })}
            />
            <button
              type="button"
              aria-pressed={currentPlayer.ready}
              disabled={!connected || (!renderer && !currentPlayer.ready)}
              onClick={() => sendMessage({ type: "toggle_ready" })}
              className={`h-11 cursor-pointer rounded-lg border px-3 font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
                currentPlayer.ready
                  ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                  : "border-zinc-700 text-zinc-200 hover:bg-zinc-800"
              }`}
            >
              Ready
            </button>
          </div>
        </li>
      )}
      {roomState.players
        .filter((player) => player.id !== socketId)
        .map((player) => (
          <li key={player.id} className="flex items-center gap-2">
            <PlayerPortrait skin={player.skin} />
            <span className="min-w-0 flex-1 break-all">{player.name}</span>
            <span className="shrink-0 text-xs text-zinc-400">
              {player.ready ? "Ready" : "Not ready"}
            </span>
          </li>
        ))}
    </ul>
  );
}

function LobbyPanel({
  roomCode,
  roomState,
  currentPlayer,
  started,
  connected,
  renderFailed,
  renderer,
  socketId,
  canStart,
  copied,
  connectionNotice,
  errorNotice,
  sendMessage,
  copyInviteLink,
  onLeave,
  setView,
}: {
  roomCode: string;
  roomState: RoomState | null;
  currentPlayer: RoomPlayer | undefined;
  started: boolean;
  connected: boolean;
  renderFailed: boolean;
  renderer: Awaited<ReturnType<typeof createArenaRenderer>> | null;
  socketId: string;
  canStart: boolean;
  copied: boolean;
  connectionNotice: React.ReactNode;
  errorNotice: React.ReactNode;
  sendMessage: SendRoomMessage;
  copyInviteLink: () => void;
  onLeave: () => void;
  setView: Dispatch<SetStateAction<"room" | "game">>;
}) {
  return (
    <>
      <header className="space-y-2 text-center">
        <p className="text-xs font-semibold tracking-widest text-zinc-400 uppercase">Room Code</p>
        <h1 className="font-mono text-4xl font-black tracking-[0.2em] text-red-500">{roomCode}</h1>
      </header>
      <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
        {!started && connectionNotice}
        {!started && renderFailed ? (
          <p role="alert" className="text-sm text-rose-400">
            The arena could not load. Reopen the room to retry.
          </p>
        ) : !started && !renderer ? (
          <p role="status" className="text-sm text-zinc-400">
            Preparing arena before you ready up...
          </p>
        ) : null}
        {started ? (
          <>
            <p className="text-sm text-zinc-400">Game in progress</p>
            <ul aria-label="Connected players" className="space-y-2 text-sm text-zinc-300">
              {roomState?.players.map((player) => (
                <li key={player.id} className="flex items-center gap-2">
                  <PlayerPortrait skin={player.skin} />
                  <span className="min-w-0 flex-1 break-all">{player.name}</span>
                  <span className="shrink-0 text-xs text-zinc-400">
                    {player.health > 0 ? "Playing" : "Spectating"}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between text-sm">
              <span className="text-zinc-400">Players Connected</span>
              <span className="font-mono font-semibold text-zinc-100">
                {roomState ? roomState.players.length : "—"}
              </span>
            </div>
            {roomState && (
              <LobbyPlayers
                roomState={roomState}
                currentPlayer={currentPlayer}
                connected={connected}
                renderer={renderer}
                socketId={socketId}
                sendMessage={sendMessage}
              />
            )}
          </>
        )}

        {!started && errorNotice}

        <div className="flex flex-col gap-2 pt-1">
          {started ? (
            <button
              type="button"
              disabled={!connected}
              onClick={() => setView("game")}
              className="w-full cursor-pointer rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Watch Game
            </button>
          ) : (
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
                onClick={copyInviteLink}
                disabled={!connected}
                className="w-full cursor-pointer rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {copied ? "Copied Invite Link!" : "Copy Invite Link"}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onLeave}
            className="w-full cursor-pointer rounded-lg px-4 py-2 text-sm font-medium text-zinc-400 transition hover:bg-zinc-800/60 hover:text-zinc-200"
          >
            Exit room
          </button>
        </div>
      </section>
    </>
  );
}

function GamePanel({
  renderer,
  renderFailed,
  impactCues,
  gameSnapshot,
  socketId,
  playingGame,
  smoothing,
  arenaStartId,
  onArenaDrawn,
  sendInput,
  preparing,
  survivalTime,
  started,
  currentPlayer,
  participating,
  messageBoard,
  onLeaveGame,
  snapshot,
  modTimers,
  exhaustionRef,
  staminaRef,
}: {
  renderer: Awaited<ReturnType<typeof createArenaRenderer>> | null;
  renderFailed: boolean;
  impactCues: MutableRefObject<ImpactCueBatch[]>;
  gameSnapshot: ReturnType<typeof createSnapshotBuffer<RoomState>>;
  socketId: string;
  playingGame: boolean;
  smoothing: boolean;
  arenaStartId: number | undefined;
  onArenaDrawn: (startId: number) => void;
  sendInput: (input: MovementInput) => void;
  preparing: boolean;
  survivalTime: SurvivalTime | null;
  started: boolean;
  currentPlayer: RoomPlayer | undefined;
  participating: boolean;
  messageBoard: React.ReactNode;
  onLeaveGame: () => void;
  snapshot: MutableRefObject<RoomState | null>;
  modTimers: MutableRefObject<Map<string, SVGCircleElement>>;
  exhaustionRef: MutableRefObject<HTMLSpanElement | null>;
  staminaRef: MutableRefObject<HTMLProgressElement | null>;
}) {
  return (
    <div className="arena-layout">
      <GameCanvas
        renderer={renderer}
        renderFailed={renderFailed}
        impactCues={impactCues}
        snapshot={gameSnapshot}
        currentPlayerId={socketId}
        enabled={playingGame}
        smoothing={smoothing}
        arenaStartId={arenaStartId}
        onArenaDrawn={onArenaDrawn}
        onInputChange={sendInput}
      />
      <div className="arena-sidebar flex min-h-0 flex-col gap-4">
        {preparing && <p role="status">Waiting for players to draw the arena...</p>}
        {survivalTime && <SurvivalClock key={survivalTime.receivedAt} {...survivalTime} />}
        {started &&
          currentPlayer &&
          (currentPlayer.health > 0 ? (
            <div className="space-y-2 text-sm text-zinc-300">
              <div className="flex items-start gap-3">
                <HealthHearts health={currentPlayer.health} />
                {currentPlayer.mods.length > 0 && (
                  <ActiveMods
                    mods={currentPlayer.mods}
                    onTimerRef={(name, element) => {
                      if (!element) {
                        modTimers.current.delete(name);
                        return;
                      }
                      modTimers.current.set(name, element);
                      const mod = snapshot.current?.players
                        .find((player) => player.id === socketId)
                        ?.mods.find((item) => item.name === name);
                      if (mod) updateModIndicator(element, mod);
                    }}
                  />
                )}
              </div>
              <div className="space-y-1">
                <div className="flex justify-between">
                  <label htmlFor="stamina">Stamina</label>
                  <span
                    ref={(element) => {
                      exhaustionRef.current = element;
                      const player = snapshot.current?.players.find((item) => item.id === socketId);
                      if (element)
                        element.textContent = player && player.exhaustion > 0 ? "Exhausted" : "";
                    }}
                    className="text-amber-400"
                  />
                </div>
                <progress
                  ref={(element) => {
                    staminaRef.current = element;
                    const player = snapshot.current?.players.find((item) => item.id === socketId);
                    if (element) element.value = player?.stamina ?? MAX_STAMINA;
                  }}
                  id="stamina"
                  max={MAX_STAMINA}
                  defaultValue={MAX_STAMINA}
                  className="h-2 w-full accent-emerald-400"
                />
              </div>
            </div>
          ) : (
            <p role="status" className="text-sm font-semibold text-rose-400">
              You are spectating.
            </p>
          ))}
        {messageBoard}
        <button
          type="button"
          aria-label={participating ? undefined : "Exit to room"}
          onClick={onLeaveGame}
          className="mt-auto w-full shrink-0 cursor-pointer rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-zinc-700"
        >
          {preparing && participating
            ? "Cancel Start"
            : playingGame
              ? "Leave Game (Forfeit)"
              : "Exit"}
        </button>
      </div>
    </div>
  );
}

export function RoomView({ roomCode, onLeave }: RoomViewProps) {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [copied, setCopied] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [view, setView] = useState<"room" | "game">("room");
  const [matchFeed, setMatchFeed] = useState<MatchFeedEntry[]>([]);
  const [survivalTime, setSurvivalTime] = useState<SurvivalTime | null>(null);
  const [renderer, setRenderer] = useState<Awaited<ReturnType<typeof createArenaRenderer>> | null>(
    null,
  );
  const [renderFailed, setRenderFailed] = useState(false);
  const snapshot = useRef<RoomState | null>(null);
  const [smoothing] = useState(
    () => new URLSearchParams(window.location.search).get("smoothing") === "on",
  );
  const [gameSnapshot] = useState(() => createSnapshotBuffer<RoomState>(smoothing));
  const impactCues = useRef<ImpactCueBatch[]>([]);
  const hasTickBaseline = useRef(false);
  const resyncRequested = useRef(false);
  const acknowledgedStartId = useRef<number | undefined>(undefined);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const debugRef = useRef<HTMLPreElement>(null);
  const debugTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputAllowed = useRef(false);
  const staminaRef = useRef<HTMLProgressElement>(null);
  const exhaustionRef = useRef<HTMLSpanElement>(null);
  const modTimers = useRef(new Map<string, SVGCircleElement>());

  useEffect(() => {
    let disposed = false;
    let arena: typeof renderer = null;
    void import("./arenaRenderer")
      .then(async ({ createArenaRenderer }) => {
        if (disposed) return;
        const prepared = await createArenaRenderer();
        if (disposed) {
          prepared.destroy();
          return;
        }
        arena = prepared;
        arena.prepareRoster(snapshot.current?.players ?? []);
        setRenderer(arena);
      })
      .catch((error: unknown) => {
        if (disposed) return;
        console.error("Could not prepare the arena.", error);
        arena?.destroy();
        arena = null;
        setRenderFailed(true);
      });
    return () => {
      disposed = true;
      arena?.destroy();
    };
  }, []);

  useEffect(() => {
    if (view === "room" && roomState && !roomState.started)
      renderer?.prepareRoster(roomState.players);
  }, [renderer, roomState, view]);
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
      setMatchFeed([]);
      setSurvivalTime(null);
      inputAllowed.current = false;
      hasTickBaseline.current = false;
      resyncRequested.current = false;
      acknowledgedStartId.current = undefined;
      snapshot.current = null;
      gameSnapshot.clear();
      impactCues.current = [];
      updateDebug("Waiting for room state...");
    },
    onClose() {
      setStatus("disconnected");
      setRoomError(null);
      const now = performance.now();
      setSurvivalTime((time) =>
        time && time.receivedAt !== null
          ? {
              elapsedMs: time.elapsedMs + now - time.receivedAt,
              receivedAt: null,
            }
          : time,
      );
      updateDebug("Disconnected.");
    },
    onMessage(event) {
      handleRoomSocketMessage(event, {
        snapshot,
        hasTickBaseline,
        resyncRequested,
        acknowledgedStartId,
        inputAllowed,
        impactCues,
        gameSnapshot,
        staminaRef,
        exhaustionRef,
        modTimers,
        detailsRef,
        debugTimer,
        setStatus,
        setRoomState,
        setRoomError,
        setView,
        setMatchFeed,
        setSurvivalTime,
        updateDebug,
      });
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
  const onArenaDrawn = useCallback(
    (startId: number) => {
      const state = snapshot.current;
      if (
        state?.started &&
        state.arenaStartId === startId &&
        acknowledgedStartId.current !== startId &&
        state.players.some((player) => player.id === socket.id && player.health > 0) &&
        socket.readyState === WebSocket.OPEN
      ) {
        socket.send(
          JSON.stringify({
            type: "arena_ready",
            startId,
          } satisfies ClientMessage),
        );
        acknowledgedStartId.current = startId;
      }
    },
    [socket],
  );

  const currentPlayer = roomState?.players.find((player) => player.id === socket.id);
  const showingGame = view === "game";
  const connected = status === "connected";
  const started = roomState?.started === true;
  const participating =
    started && connected && currentPlayer !== undefined && currentPlayer.health > 0;
  const preparing = started && roomState.matchElapsedMs === undefined;
  const playingGame = participating && !preparing;
  const canStart =
    !!renderer && connected && roomState !== null && !started && canStartRoom(roomState.players);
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
  const connectionNotice = !connected && (
    <p role="status" className="text-sm text-amber-300">
      {status === "connecting"
        ? "Connecting to room..."
        : "Connection lost. Reconnecting... Room state may be out of date."}
    </p>
  );
  const errorNotice = roomError && (
    <p role="alert" className="text-sm text-rose-400">
      {roomError}
    </p>
  );
  const messageBoard = (
    <MessageBoard
      connectionNotice={connectionNotice}
      errorNotice={errorNotice}
      matchFeed={matchFeed}
      localPlayerName={currentPlayer?.name}
    />
  );

  return (
    <div
      className={`w-full ${showingGame ? "arena-frame" : "max-w-md space-y-6 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-8 shadow-2xl"}`}
      style={showingGame ? arenaSizing : undefined}
    >
      {showingGame ? (
        <GamePanel
          renderer={renderer}
          renderFailed={renderFailed}
          impactCues={impactCues}
          gameSnapshot={gameSnapshot}
          socketId={socket.id}
          playingGame={playingGame}
          smoothing={smoothing}
          arenaStartId={roomState?.arenaStartId}
          onArenaDrawn={onArenaDrawn}
          sendInput={sendInput}
          preparing={preparing}
          survivalTime={survivalTime}
          started={started}
          currentPlayer={currentPlayer}
          participating={participating}
          messageBoard={messageBoard}
          onLeaveGame={() => {
            if (participating) {
              if (!sendMessage({ type: "leave_game" })) return;
              inputAllowed.current = false;
            }
            setView("room");
          }}
          snapshot={snapshot}
          modTimers={modTimers}
          exhaustionRef={exhaustionRef}
          staminaRef={staminaRef}
        />
      ) : (
        <LobbyPanel
          roomCode={roomCode}
          roomState={roomState}
          currentPlayer={currentPlayer}
          started={started}
          connected={connected}
          renderFailed={renderFailed}
          renderer={renderer}
          socketId={socket.id}
          canStart={canStart}
          copied={copied}
          connectionNotice={connectionNotice}
          errorNotice={errorNotice}
          sendMessage={sendMessage}
          copyInviteLink={() => void copyInviteLink()}
          onLeave={onLeave}
          setView={setView}
        />
      )}

      <DebugDetails
        detailsRef={detailsRef}
        debugRef={debugRef}
        showingGame={showingGame}
        status={status}
        updateDebug={updateDebug}
      />
    </div>
  );
}
