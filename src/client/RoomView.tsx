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
import {
  COLLECTION_CUE_MS,
  GameCanvas,
  type CollectionCue,
  type ImpactCueBatch,
} from "./GameCanvas";
import { HealthHearts } from "./HealthHearts";
import { CharacterPicker, PlayerPortrait } from "./PlayerCharacter";
import { ActiveMods, updateModIndicator } from "./ActiveMods";
import type { createArenaRenderer } from "./arenaRenderer";
import { createSnapshotBuffer } from "./snapshotBuffer";
import { targetAcquisitions } from "./targetCues";
import { updateStaminaMeter } from "./staminaMeter";
import { TitleImage } from "./TitleImage";
import { levelTitle } from "./levelTitle";
import { FreePlayOptions } from "./FreePlayOptions";
import { Scoreboard } from "./Scoreboard";
import { LevelIntro, levelIntro, type Intro } from "./LevelIntro";
import { clockValue, isAlive, updateLevelClock, type SurvivalTime } from "./levelClock";
import { loopSound, playSound } from "./sound";
import { feedSound, soundCues } from "./soundCues";

type ConnectionStatus = "connecting" | "connected" | "disconnected";
const roomQuery = {
  [SNAPSHOT_VERSION_PARAM]: DELTA_SNAPSHOT_VERSION,
  [MATCH_FEED_PARAM]: MATCH_FEED_VERSION,
};
const IMPACT_CUE_MS = 250;
const FEED_REPLAY_MS = 500;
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
    case "round_won":
      return entry.flagSeconds === undefined
        ? `${entry.name} wins a crown!`
        : `${entry.name} wins a crown, holding the flag for ${entry.flagSeconds.toFixed(1)}s!`;
    case "game_over":
      return formatGameOver(entry);
  }
}

function formatGameOver({
  winner,
  crowns,
  coWinners,
}: Extract<MatchFeedEntry, { type: "game_over" }>): string {
  if (!winner) return "Game over.";
  if (crowns === undefined) return `${winner} wins!`;
  const total = `${crowns} ${crowns === 1 ? "crown" : "crowns"}`;
  return coWinners
    ? `${[winner, ...coWinners].join(" and ")} tie for the win with ${total}!`
    : `${winner} wins the game with ${total}!`;
}

function isAboutPlayer(entry: MatchFeedEntry, name: string): boolean {
  switch (entry.type) {
    case "game_over":
      return entry.winner === name || (entry.coWinners?.includes(name) ?? false);
    case "enemy_spawned":
      return false;
    case "pickup_collected":
      return entry.collector === "player" && entry.name === name;
    default:
      return entry.name === name;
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
    previous.gameMode === next.gameMode &&
    JSON.stringify(previous.freePlay) === JSON.stringify(next.freePlay) &&
    previous.level === next.level &&
    previous.levelDuration === next.levelDuration &&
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
        player.crowns === other.crowns &&
        // The flag scoreboard shows whole seconds and marks the holder.
        Math.floor(player.flagSeconds ?? -1) === Math.floor(other.flagSeconds ?? -1) &&
        (player.flagSeconds === undefined || player.isCursed === other.isCursed) &&
        (player.id !== localPlayerId ||
          (player.isCursed === other.isCursed &&
            player.mods.length === other.mods.length &&
            player.mods.every((mod, modIndex) => {
              const nextMod = other.mods[modIndex];
              return (
                mod.name === nextMod.name &&
                mod.stacks === nextMod.stacks &&
                mod.velocity === nextMod.velocity &&
                mod.acceleration === nextMod.acceleration &&
                mod.health === nextMod.health &&
                mod.shielded === nextMod.shielded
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

function SurvivalClock({ elapsedMs, receivedAt, duration }: SurvivalTime) {
  const timeRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const time = timeRef.current;
    if (!time || receivedAt === null) return;
    let ticked = 0;
    const update = (now: number) => {
      const value = clockValue({ elapsedMs, receivedAt, duration }, now);
      time.textContent = formatSurvivalTime(value);
      // Count down the last three seconds of a timed level.
      const second = Math.ceil(value / 1000);
      if (duration !== undefined && second >= 1 && second <= 3 && second !== ticked) {
        ticked = second;
        playSound("tick");
      }
      frame = requestAnimationFrame(update);
    };
    let frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [elapsedMs, receivedAt, duration]);

  return (
    <p
      role="timer"
      aria-label="Time remaining"
      className="rounded-md border border-amber-500/25 bg-zinc-950/70 px-2 font-mono text-xl leading-[1.625rem] font-bold tracking-tight text-amber-300 tabular-nums"
    >
      <span ref={timeRef}>
        {formatSurvivalTime(clockValue({ elapsedMs, receivedAt, duration }))}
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
  joinedAt: MutableRefObject<number>;
  impactCues: MutableRefObject<ImpactCueBatch[]>;
  collectionCues: MutableRefObject<CollectionCue[]>;
  targetCues: MutableRefObject<Map<string, number>>;
  gameSnapshot: ReturnType<typeof createSnapshotBuffer<RoomState>>;
  staminaRef: MutableRefObject<HTMLProgressElement | null>;
  exhaustionRef: MutableRefObject<HTMLSpanElement | null>;
  modTimers: MutableRefObject<Map<string, SVGCircleElement>>;
  setStatus: Dispatch<SetStateAction<ConnectionStatus>>;
  setRoomState: Dispatch<SetStateAction<RoomState | null>>;
  setRoomError: Dispatch<SetStateAction<string | null>>;
  setView: Dispatch<SetStateAction<"room" | "game">>;
  setMatchFeed: Dispatch<SetStateAction<MatchFeedEntry[]>>;
  setSurvivalTime: Dispatch<SetStateAction<SurvivalTime | null>>;
  setIntro: Dispatch<SetStateAction<Intro | null>>;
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
    return {
      ...base,
      levelStartedAtMs: message.levelStartedAtMs,
      matchElapsedMs: 0,
      matchTick: 0,
      arenaStartId: undefined,
    };
  }
  return null;
}

function updatePlayerMeters(next: RoomState, peer: PartySocket, context: RoomMessageContext) {
  const staminaPlayer = next.players.find((player) => player.id === peer.id);
  if (staminaPlayer) {
    if (context.staminaRef.current)
      updateStaminaMeter(
        context.staminaRef.current,
        staminaPlayer.stamina,
        staminaPlayer.exhaustion,
      );
    if (context.exhaustionRef.current) {
      const status = staminaPlayer.exhaustion > 0 ? "Exhausted" : "";
      if (context.exhaustionRef.current.textContent !== status)
        context.exhaustionRef.current.textContent = status;
    }
  }
  for (const mod of staminaPlayer?.mods ?? []) {
    const element = context.modTimers.current.get(mod.name);
    if (element) updateModIndicator(element, mod);
  }
}

function updateLevelTiming(
  message: SnapshotMessage,
  next: RoomState,
  previous: RoomState | null,
  playerId: string,
  now: number,
  context: RoomMessageContext,
) {
  if (message.type !== "room_state" && message.type !== "match_live") return;
  context.setSurvivalTime((time) => updateLevelClock(time, next, previous, playerId, now));
  const intro = levelIntro(next, now);
  if (intro || !next.started) context.setIntro(intro);
}

function updateGameSnapshot(
  next: RoomState,
  previous: RoomState | null,
  now: number,
  context: RoomMessageContext,
) {
  if (!next.started) return;
  if (!previous?.started || previous.level !== next.level) {
    context.gameSnapshot.clear();
    context.impactCues.current = [];
    context.collectionCues.current = [];
    context.targetCues.current.clear();
    if (!previous?.started) context.setMatchFeed([]);
  }
  for (const id of targetAcquisitions(previous, next)) context.targetCues.current.set(id, now);
  context.gameSnapshot.push(next, now, next.matchElapsedMs);
  if (next.collections) {
    context.collectionCues.current = [
      ...context.collectionCues.current.filter(({ expiresAt }) => expiresAt > now),
      ...next.collections.map((collection) => ({
        ...collection,
        startedAt: now,
        expiresAt: now + COLLECTION_CUE_MS,
      })),
    ];
  }
  if (!next.impacts) return;
  const cues = context.impactCues.current.filter(({ expiresAt }) => expiresAt > now);
  cues.push({ impacts: next.impacts, expiresAt: now + IMPACT_CUE_MS });
  context.impactCues.current = cues;
}

function updateRoomPresentation(
  next: RoomState,
  previous: RoomState | null,
  playerId: string,
  context: RoomMessageContext,
) {
  if (next.started && previous && !previous.started) {
    context.setView("game");
  } else if (
    previous?.started &&
    next.started &&
    previous.level !== next.level &&
    !isAlive(previous, playerId) &&
    isAlive(next, playerId)
  ) {
    context.setView("game");
  } else if (!next.started && previous?.started && previous.matchElapsedMs === undefined) {
    context.setView("room");
  }
  const live = next.started && next.matchElapsedMs !== undefined;
  const wasLive = previous?.started === true && previous.matchElapsedMs !== undefined;
  if (live !== wasLive) context.inputAllowed.current = live;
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
  for (const cue of soundCues(previous, next, peer.id)) playSound(cue);
  if (!previous) context.joinedAt.current = now;
  updateLevelTiming(message, next, previous, peer.id, now, context);
  updateGameSnapshot(next, previous, now, context);
  updateRoomPresentation(next, previous, peer.id, context);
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
    // Joining replays recent history right away; only live results should be heard.
    if (performance.now() - context.joinedAt.current > FEED_REPLAY_MS) {
      const name = context.snapshot.current?.players.find((player) => player.id === peer.id)?.name;
      const sound = feedSound(entries, name);
      if (sound) playSound(sound);
    }
  } else if (message.type === "error") {
    context.setRoomError(message.message);
  }
}

type RoomPlayer = RoomState["players"][number];
type SendRoomMessage = (message: ClientMessage) => boolean;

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
                  localPlayerName && isAboutPlayer(entry, localPlayerName)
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

function ReadyCheck() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m5 12 4 4L19 6" />
    </svg>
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
              className={`inline-flex h-11 min-w-20 cursor-pointer items-center justify-center gap-1 rounded-lg border px-3 font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
                currentPlayer.ready
                  ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                  : "border-zinc-700 text-zinc-200 hover:bg-zinc-800"
              }`}
            >
              {currentPlayer.ready && <ReadyCheck />}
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
            <span
              className={`inline-flex shrink-0 items-center gap-1 text-xs ${
                player.ready ? "font-medium text-emerald-400" : "text-zinc-400"
              }`}
            >
              {player.ready && <ReadyCheck />}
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
            {roomState && (
              <>
                <label className="block space-y-1 text-sm text-zinc-300">
                  <span>Game mode</span>
                  <select
                    className="select h-11 w-full rounded-lg border border-zinc-700 bg-zinc-950 pl-3 text-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
                    value={roomState.gameMode}
                    disabled={!connected}
                    onChange={(event) => {
                      const gameMode = event.target.value;
                      if (
                        gameMode === "party" ||
                        gameMode === "zombies" ||
                        gameMode === "tutorial" ||
                        gameMode === "freeplay"
                      ) {
                        sendMessage({ type: "set_game_mode", gameMode });
                      }
                    }}
                  >
                    <option value="party">Party</option>
                    <option value="zombies">Zombies</option>
                    <option value="tutorial">Tutorial</option>
                    <option value="freeplay">Free Play</option>
                  </select>
                </label>
                {roomState.freePlay && (
                  <FreePlayOptions
                    settings={roomState.freePlay}
                    disabled={!connected}
                    onChange={(settings) => sendMessage({ type: "set_free_play", settings })}
                  />
                )}
                <LobbyPlayers
                  roomState={roomState}
                  currentPlayer={currentPlayer}
                  connected={connected}
                  renderer={renderer}
                  socketId={socketId}
                  sendMessage={sendMessage}
                />
              </>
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

function curseMessage(player: RoomPlayer | undefined) {
  if (!player?.isCursed || player.health <= 0) return null;
  return player.flagSeconds === undefined ? "You are cursed!" : "You have the flag!";
}

/** Beats while the player is cursed, once any "Get ready" screen is over. */
function useHeartbeat(player: RoomPlayer | undefined, preparing: boolean, intro: Intro | null) {
  const active = !preparing && curseMessage(player) !== null;
  const startsAt = intro?.endsAt ?? 0;
  useEffect(() => {
    if (!active) return;
    let stop: (() => void) | undefined;
    const timer = setTimeout(
      () => {
        stop = loopSound("heartbeat");
      },
      Math.max(0, startsAt - performance.now()),
    );
    return () => {
      clearTimeout(timer);
      stop?.();
    };
  }, [active, startsAt]);
}

function GamePanel({
  renderer,
  renderFailed,
  impactCues,
  collectionCues,
  targetCues,
  gameSnapshot,
  socketId,
  playingGame,
  smoothing,
  arenaStartId,
  onArenaDrawn,
  sendInput,
  sendEscapeSnare,
  preparing,
  survivalTime,
  intro,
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
  collectionCues: MutableRefObject<CollectionCue[]>;
  targetCues: MutableRefObject<Map<string, number>>;
  gameSnapshot: ReturnType<typeof createSnapshotBuffer<RoomState>>;
  socketId: string;
  playingGame: boolean;
  smoothing: boolean;
  arenaStartId: number | undefined;
  onArenaDrawn: (startId: number) => void;
  sendInput: (input: MovementInput) => void;
  sendEscapeSnare: (id: string) => boolean;
  preparing: boolean;
  survivalTime: SurvivalTime | null;
  intro: Intro | null;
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
  const current = snapshot.current;
  useHeartbeat(currentPlayer, preparing, intro);
  return (
    <div className="arena-layout">
      <div className="arena-header grid min-h-7 grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div>
          {started && current?.level !== undefined && (
            <h2 className="text-lg leading-7 font-bold text-zinc-100">{levelTitle(current)}</h2>
          )}
        </div>
        <p role="status" className="text-lg leading-7 font-black text-orange-400">
          {started && curseMessage(currentPlayer)}
        </p>
        <div className="flex justify-end">
          {survivalTime?.duration !== undefined && (
            <SurvivalClock key={survivalTime.receivedAt} {...survivalTime} />
          )}
        </div>
      </div>
      <GameCanvas
        renderer={renderer}
        renderFailed={renderFailed}
        impactCues={impactCues}
        collectionCues={collectionCues}
        targetCues={targetCues}
        snapshot={gameSnapshot}
        currentPlayerId={socketId}
        enabled={playingGame}
        smoothing={smoothing}
        arenaStartId={arenaStartId}
        onArenaDrawn={onArenaDrawn}
        onInputChange={sendInput}
        onEscapeSnare={sendEscapeSnare}
      >
        {intro && <LevelIntro key={intro.endsAt} {...intro} />}
      </GameCanvas>
      <div className="arena-sidebar flex min-h-0 flex-col gap-4">
        {preparing && <p role="status">Waiting for players to draw the arena...</p>}
        {current && <Scoreboard players={current.players} />}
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
                <div className="flex justify-between text-xs font-semibold tracking-wide uppercase">
                  <label htmlFor="stamina">Stamina</label>
                  <span
                    ref={(element) => {
                      exhaustionRef.current = element;
                      const player = snapshot.current?.players.find((item) => item.id === socketId);
                      if (element) {
                        const status = player && player.exhaustion > 0 ? "Exhausted" : "";
                        if (element.textContent !== status) element.textContent = status;
                      }
                    }}
                    id="stamina-exhaustion"
                    aria-live="polite"
                    className="text-yellow-300"
                  />
                </div>
                <progress
                  ref={(element) => {
                    staminaRef.current = element;
                    const player = snapshot.current?.players.find((item) => item.id === socketId);
                    if (element)
                      updateStaminaMeter(
                        element,
                        player?.stamina ?? MAX_STAMINA,
                        player?.exhaustion ?? 0,
                      );
                  }}
                  id="stamina"
                  aria-describedby="stamina-exhaustion"
                  max={MAX_STAMINA}
                  defaultValue={MAX_STAMINA}
                  className="stamina-meter"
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
  const [intro, setIntro] = useState<Intro | null>(null);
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
  const collectionCues = useRef<CollectionCue[]>([]);
  const targetCues = useRef(new Map<string, number>());
  const hasTickBaseline = useRef(false);
  const resyncRequested = useRef(false);
  const acknowledgedStartId = useRef<number | undefined>(undefined);
  const inputAllowed = useRef(false);
  const joinedAt = useRef(0);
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
      setIntro(null);
      inputAllowed.current = false;
      hasTickBaseline.current = false;
      resyncRequested.current = false;
      acknowledgedStartId.current = undefined;
      snapshot.current = null;
      gameSnapshot.clear();
      impactCues.current = [];
      collectionCues.current = [];
      targetCues.current.clear();
    },
    onClose() {
      setStatus("disconnected");
      setRoomError(null);
      const now = performance.now();
      setSurvivalTime((time) =>
        time && time.receivedAt !== null
          ? {
              ...time,
              elapsedMs: time.elapsedMs + Math.max(0, now - time.receivedAt),
              receivedAt: null,
            }
          : time,
      );
    },
    onMessage(event) {
      handleRoomSocketMessage(event, {
        snapshot,
        hasTickBaseline,
        resyncRequested,
        acknowledgedStartId,
        inputAllowed,
        joinedAt,
        impactCues,
        collectionCues,
        targetCues,
        gameSnapshot,
        staminaRef,
        exhaustionRef,
        modTimers,
        setStatus,
        setRoomState,
        setRoomError,
        setView,
        setMatchFeed,
        setSurvivalTime,
        setIntro,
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
  const sendEscapeSnare = useCallback(
    (id: string): boolean => {
      const player = snapshot.current?.players.find((item) => item.id === socket.id);
      if (
        inputAllowed.current &&
        socket.readyState === WebSocket.OPEN &&
        snapshot.current?.started &&
        player &&
        player.health > 0 &&
        player.ensnared === id
      ) {
        socket.send(JSON.stringify({ type: "escape_snare", id } satisfies ClientMessage));
        return true;
      }
      return false;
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
      className={`w-full ${showingGame ? "arena-frame" : "max-w-lg overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/70 shadow-2xl"}`}
      style={showingGame ? arenaSizing : undefined}
    >
      {showingGame ? (
        <GamePanel
          renderer={renderer}
          renderFailed={renderFailed}
          impactCues={impactCues}
          collectionCues={collectionCues}
          targetCues={targetCues}
          gameSnapshot={gameSnapshot}
          socketId={socket.id}
          playingGame={playingGame}
          smoothing={smoothing}
          arenaStartId={roomState?.arenaStartId}
          onArenaDrawn={onArenaDrawn}
          sendInput={sendInput}
          sendEscapeSnare={sendEscapeSnare}
          preparing={preparing}
          survivalTime={survivalTime}
          intro={intro}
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
        <>
          <TitleImage />
          <div className="space-y-6 p-8">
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
          </div>
        </>
      )}
    </div>
  );
}
