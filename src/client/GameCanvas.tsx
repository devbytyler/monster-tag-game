import { useEffect, useRef, type RefObject } from "react";
import {
  clampPlayerPosition,
  advancePlayer,
  advanceSnareEscape,
  type MovementInput,
} from "../shared/player";
import type { EnemyImpact } from "../shared/enemy";
import type { PickupCollection } from "../shared/mod";
import { isShielded } from "../shared/character";
import type { RoomState } from "../shared/protocol";
import type { createArenaRenderer } from "./arenaRenderer";
import { interpolatePosition, type createSnapshotBuffer } from "./snapshotBuffer";
import { TARGET_CUE_MS } from "./targetCues";

export interface ImpactCueBatch {
  impacts: readonly EnemyImpact[];
  expiresAt: number;
}

export type CollectionCue = PickupCollection & { startedAt: number; expiresAt: number };
export const COLLECTION_CUE_MS = 1100;

interface GameCanvasProps {
  renderer: Awaited<ReturnType<typeof createArenaRenderer>> | null;
  renderFailed: boolean;
  impactCues: RefObject<ImpactCueBatch[]>;
  collectionCues: RefObject<CollectionCue[]>;
  targetCues: RefObject<Map<string, number>>;
  snapshot: ReturnType<typeof createSnapshotBuffer<RoomState>>;
  currentPlayerId: string;
  enabled: boolean;
  smoothing: boolean;
  arenaStartId: number | undefined;
  onArenaDrawn: (startId: number) => void;
  onInputChange: (input: MovementInput) => void;
  onEscapeSnare: (id: string) => boolean;
}

const movementKeys = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ShiftLeft",
  "ShiftRight",
]);

function findEntity<T extends { id: string }>(entities: readonly T[], index: number, id: string) {
  const entity = entities[index];
  return entity?.id === id ? entity : entities.find((candidate) => candidate.id === id);
}

type RoomPlayer = RoomState["players"][number];
type PredictedPlayer = RoomPlayer & { position: NonNullable<RoomPlayer["position"]> };

/**
 * Checks whether the living local player can reveal hidden things.
 *
 * @example
 * hasAllSeeing(room.players, playerId);
 */
export function hasAllSeeing(
  players: readonly Pick<RoomPlayer, "id" | "health" | "mods">[],
  playerId: string,
): boolean {
  const viewer = players.find((player) => player.id === playerId);
  return !!viewer && viewer.health > 0 && viewer.mods.some((mod) => mod.allSeeing === true);
}

type RenderPlayer = {
  player: RoomPlayer;
  isLocal: boolean;
  shielded: boolean;
};

interface FrameState {
  lastSnapshot: RoomState | null;
  renderPlayers: RenderPlayer[];
  localPlayer: RoomPlayer | undefined;
  localPosition: RoomPlayer["position"];
  predicted: PredictedPlayer | null;
  correction: { x: number; y: number };
  lastFrame: number | null;
  drewArena: boolean;
  notified: boolean;
}

function preparePlayers(value: RoomState | null, currentPlayerId: string): RenderPlayer[] {
  return (
    value?.players.map((player) => ({
      player,
      isLocal: player.id === currentPlayerId,
      shielded: isShielded(player),
    })) ?? []
  );
}

function syncFrameSnapshot(
  state: FrameState,
  current: RoomState | null,
  currentPlayerId: string,
  smoothing: boolean,
) {
  if (current === state.lastSnapshot) return;
  const levelChanged = state.lastSnapshot?.level !== current?.level;
  state.lastSnapshot = current;
  state.renderPlayers = preparePlayers(current, currentPlayerId);
  if (!smoothing) return;

  const previous = state.localPlayer;
  state.localPlayer = current?.players.find((player) => player.id === currentPlayerId);
  if (state.localPlayer?.position && state.localPlayer.health > 0) {
    if (
      levelChanged ||
      !state.localPosition ||
      previous?.respawnVersion !== state.localPlayer.respawnVersion
    ) {
      state.localPosition = state.localPlayer.position;
    }
    state.predicted = { ...state.localPlayer, position: state.localPosition };
    state.correction = {
      x: state.localPlayer.position.x - state.localPosition.x,
      y: state.localPlayer.position.y - state.localPosition.y,
    };
  } else {
    state.localPosition = null;
    state.predicted = null;
  }
}

function predictLocalPlayer(
  state: FrameState,
  input: MovementInput,
  dt: number,
  smoothing: boolean,
) {
  if (!smoothing || !state.localPosition || !state.localPlayer) return;
  state.predicted ??= { ...state.localPlayer, position: state.localPosition };
  const wallInset = state.lastSnapshot?.wallInset;
  state.predicted = advancePlayer(
    { ...state.predicted, position: state.localPosition },
    input,
    dt,
    wallInset,
  );
  state.localPosition = state.predicted.position;
  const factor = 1 - Math.exp(-10 * dt);
  state.localPosition = clampPlayerPosition(
    {
      x: state.localPosition.x + state.correction.x * factor,
      y: state.localPosition.y + state.correction.y * factor,
    },
    state.localPlayer.size,
    wallInset,
  );
  state.correction = {
    x: state.correction.x * (1 - factor),
    y: state.correction.y * (1 - factor),
  };
}

function buildVisiblePlayers(
  players: RenderPlayer[],
  sample: ReturnType<ReturnType<typeof createSnapshotBuffer<RoomState>>["sample"]>,
  smoothing: boolean,
  localPosition: RoomPlayer["position"],
) {
  return players.flatMap(({ player, isLocal, shielded }, index) => {
    if (player.health === 0) return [];
    let position = isLocal && smoothing ? localPosition : player.position;
    let respawnVersion = player.respawnVersion;
    if (sample && !isLocal) {
      const from = findEntity(sample.from.players, index, player.id);
      const to = findEntity(sample.to.players, index, player.id);
      respawnVersion = from?.respawnVersion ?? player.respawnVersion;
      position =
        from?.position && to?.position && from.respawnVersion === to.respawnVersion
          ? interpolatePosition(from.position, to.position, sample.progress)
          : (from?.position ?? null);
    }
    return position
      ? [
          {
            id: player.id,
            name: player.name,
            skin: player.skin,
            position,
            size: player.size,
            velocity: player.movementSpeed,
            respawnVersion,
            isLocal,
            shielded,
            isCursed: player.isCursed,
            visible: player.visible,
          },
        ]
      : [];
  });
}

function buildVisibleEnemies(
  sample: ReturnType<ReturnType<typeof createSnapshotBuffer<RoomState>>["sample"]>,
  current: RoomState,
) {
  return sample
    ? sample.from.enemies.map((from, index) => {
        const to = findEntity(sample.to.enemies, index, from.id);
        const enemy = current.enemies.find((item) => item.id === from.id);
        return {
          id: from.id,
          name: from.name,
          size: enemy?.size ?? from.size,
          visible: enemy?.visible ?? false,
          shielded: enemy ? isShielded(enemy) : false,
          position: to
            ? interpolatePosition(from.position, to.position, sample.progress)
            : from.position,
        };
      })
    : current.enemies.map((enemy) => ({ ...enemy, shielded: isShielded(enemy) }));
}

function drawFrame(
  state: FrameState,
  now: number,
  input: MovementInput,
  options: Pick<
    GameCanvasProps,
    | "renderer"
    | "impactCues"
    | "collectionCues"
    | "targetCues"
    | "snapshot"
    | "currentPlayerId"
    | "smoothing"
    | "arenaStartId"
    | "onArenaDrawn"
  >,
) {
  const dt = state.lastFrame === null ? 0 : Math.min((now - state.lastFrame) / 1000, 0.1);
  state.lastFrame = now;
  const current = options.snapshot.latest;
  syncFrameSnapshot(state, current, options.currentPlayerId, options.smoothing);
  predictLocalPlayer(state, input, dt, options.smoothing);
  const cues = options.impactCues.current;
  while (cues.length > 0 && cues[0].expiresAt <= now) cues.shift();
  const collections = options.collectionCues.current;
  while (collections.length > 0 && now >= collections[0].expiresAt) collections.shift();
  for (const [id, startedAt] of options.targetCues.current) {
    if (now - startedAt >= TARGET_CUE_MS) options.targetCues.current.delete(id);
  }
  if (!options.renderer || !current) return;

  const sample = options.smoothing ? options.snapshot.sample(now) : null;
  const visiblePlayers = buildVisiblePlayers(
    state.renderPlayers,
    sample,
    options.smoothing,
    state.localPosition,
  );
  const visibleEnemies = buildVisibleEnemies(sample, current);
  const localPosition = visiblePlayers.find((player) => player.isLocal)?.position;
  const cursedThreatDistance = localPosition
    ? current.enemies.reduce(
        (nearest, enemy) =>
          Math.min(
            nearest,
            Math.hypot(enemy.position.x - localPosition.x, enemy.position.y - localPosition.y),
          ),
        Infinity,
      )
    : Infinity;
  options.renderer.draw(
    now,
    visiblePlayers,
    visibleEnemies,
    current.arenaMods,
    cues,
    hasAllSeeing(current.players, options.currentPlayerId),
    cursedThreatDistance,
    options.targetCues.current,
    collections,
    current.wallInset,
  );
  if (
    !state.notified &&
    options.arenaStartId !== undefined &&
    current.arenaStartId === options.arenaStartId
  ) {
    if (state.drewArena || document.hidden) {
      options.onArenaDrawn(options.arenaStartId);
      state.notified = true;
    }
    state.drewArena = true;
  }
}

export function GameCanvas({
  renderer,
  renderFailed,
  impactCues,
  collectionCues,
  targetCues,
  snapshot,
  currentPlayerId,
  enabled,
  smoothing,
  arenaStartId,
  onArenaDrawn,
  onInputChange,
  onEscapeSnare,
}: GameCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const snareRef = useRef<HTMLDivElement>(null);
  const escapeProgressRef = useRef<HTMLProgressElement>(null);
  const escapeRef = useRef<{
    snare?: string;
    progress: number;
    updatedAt: number;
    notified: boolean;
  }>({ progress: 0, updatedAt: 0, notified: false });

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !renderer) return;
    const { canvas } = renderer;
    host.append(canvas);
    return () => canvas.remove();
  }, [renderer]);

  useEffect(() => {
    const keys = new Set<string>();
    let input: MovementInput = { x: 0, y: 0, sprint: false };
    const updateEscape = (now: number, tapped = false) => {
      const current = snapshot.latest;
      const player = current?.players.find((item) => item.id === currentPlayerId);
      const snareId = enabled && player && player.health > 0 ? player.ensnared : undefined;
      const snare =
        snareId === undefined
          ? undefined
          : `${current?.arenaStartId}:${current?.level}:${player?.respawnVersion}:${snareId}`;
      const escape = escapeRef.current;
      if (snare !== escape.snare) {
        Object.assign(escape, { snare, progress: 0, updatedAt: now, notified: false });
      }
      escape.progress = advanceSnareEscape(
        escape.progress,
        Math.max(0, now - escape.updatedAt) / 1000,
        snareId !== undefined && tapped,
      );
      escape.updatedAt = now;
      if (snareRef.current)
        snareRef.current.hidden = snareId === undefined || escape.progress >= 100;
      if (escapeProgressRef.current) escapeProgressRef.current.value = escape.progress;
      if (snareId !== undefined && escape.progress >= 100 && !escape.notified) {
        escape.notified = onEscapeSnare(snareId);
      }
    };
    const updateInput = () => {
      const next = {
        x:
          Number(keys.has("ArrowRight") || keys.has("KeyD")) -
          Number(keys.has("ArrowLeft") || keys.has("KeyA")),
        y:
          Number(keys.has("ArrowDown") || keys.has("KeyS")) -
          Number(keys.has("ArrowUp") || keys.has("KeyW")),
        sprint: keys.has("ShiftLeft") || keys.has("ShiftRight"),
      };
      if (next.x !== input.x || next.y !== input.y || next.sprint !== input.sprint) {
        input = next;
        onInputChange(input);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!enabled || (!movementKeys.has(event.code) && event.code !== "Space")) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement)
      )
        return;
      if (event.code === "Space") {
        const player = snapshot.latest?.players.find((item) => item.id === currentPlayerId);
        if (!player || player.health <= 0 || player.ensnared === undefined) return;
        event.preventDefault();
        if (!event.repeat && !keys.has("Space")) updateEscape(performance.now(), true);
        keys.add("Space");
        return;
      }
      event.preventDefault();
      keys.add(event.code);
      updateInput();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!keys.delete(event.code)) return;
      event.preventDefault();
      updateInput();
    };
    const releaseKeys = () => {
      keys.clear();
      updateInput();
    };

    const state: FrameState = {
      lastSnapshot: snapshot.latest,
      renderPlayers: preparePlayers(snapshot.latest, currentPlayerId),
      localPlayer: smoothing
        ? snapshot.latest?.players.find((player) => player.id === currentPlayerId)
        : undefined,
      localPosition: null,
      predicted: null,
      correction: { x: 0, y: 0 },
      lastFrame: null,
      drewArena: false,
      notified: false,
    };
    state.localPosition = state.localPlayer?.position ?? null;
    const frameOptions = {
      renderer,
      impactCues,
      collectionCues,
      targetCues,
      snapshot,
      currentPlayerId,
      smoothing,
      arenaStartId,
      onArenaDrawn,
    };
    const draw = (now: number) => {
      drawFrame(state, now, input, frameOptions);
      updateEscape(now);
    };
    const onVisibilityChange = () => {
      if (!document.hidden) return;
      releaseKeys();
      // Hidden tabs can draw, but the browser can suspend their animation frames indefinitely.
      if (
        renderer &&
        !state.notified &&
        arenaStartId === snapshot.latest?.arenaStartId &&
        arenaStartId !== undefined
      )
        draw(performance.now());
    };
    const render = (now: number) => {
      draw(now);
      frame = requestAnimationFrame(render);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", releaseKeys);
    document.addEventListener("visibilitychange", onVisibilityChange);
    onVisibilityChange();
    let frame = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", releaseKeys);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      releaseKeys();
    };
  }, [
    renderer,
    impactCues,
    collectionCues,
    targetCues,
    snapshot,
    currentPlayerId,
    enabled,
    smoothing,
    arenaStartId,
    onArenaDrawn,
    onInputChange,
    onEscapeSnare,
  ]);

  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-zinc-700 bg-zinc-950">
      <div ref={hostRef} className="aspect-(--arena-ratio)" />
      <div
        ref={snareRef}
        hidden
        className="pointer-events-none absolute inset-x-0 bottom-4 mx-auto w-64 rounded-lg border border-lime-400 bg-zinc-950/90 p-3 text-center text-sm text-lime-300"
      >
        <p id="snare-instructions" role="status">
          Ensnared! Tap Space to escape
        </p>
        <progress
          ref={escapeProgressRef}
          aria-label="Snare escape progress"
          aria-describedby="snare-instructions"
          max={100}
          defaultValue={0}
          className="mt-2 block h-3 w-full accent-lime-400"
        />
      </div>
      {renderFailed ? (
        <p role="alert" className="absolute inset-0 grid place-items-center p-4 text-zinc-200">
          The game canvas could not load.
        </p>
      ) : !renderer ? (
        <p role="status" className="absolute inset-0 grid place-items-center p-4 text-zinc-200">
          Preparing arena...
        </p>
      ) : null}
    </div>
  );
}
