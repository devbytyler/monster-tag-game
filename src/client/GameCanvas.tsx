import { useEffect, useRef, type RefObject } from "react";
import {
  clampPlayerPosition,
  advancePlayer,
  type MovementInput,
  type Player,
} from "../shared/player";
import type { EnemyImpact } from "../shared/enemy";
import type { RoomState } from "../shared/protocol";
import type { createArenaRenderer } from "./arenaRenderer";
import { interpolatePosition, type createSnapshotBuffer } from "./snapshotBuffer";

export interface ImpactCueBatch {
  impacts: readonly EnemyImpact[];
  expiresAt: number;
}

interface GameCanvasProps {
  renderer: Awaited<ReturnType<typeof createArenaRenderer>> | null;
  renderFailed: boolean;
  impactCues: RefObject<ImpactCueBatch[]>;
  snapshot: ReturnType<typeof createSnapshotBuffer<RoomState>>;
  currentPlayerId: string;
  enabled: boolean;
  smoothing: boolean;
  arenaStartId: number | undefined;
  onArenaDrawn: (startId: number) => void;
  onInputChange: (input: MovementInput) => void;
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

export function GameCanvas({
  renderer,
  renderFailed,
  impactCues,
  snapshot,
  currentPlayerId,
  enabled,
  smoothing,
  arenaStartId,
  onArenaDrawn,
  onInputChange,
}: GameCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null);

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
      if (!enabled || !movementKeys.has(event.code)) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement)
      )
        return;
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

    let lastSnapshot = snapshot.latest;
    const preparePlayers = (value: typeof lastSnapshot) =>
      value?.players.map((player) => ({
        player,
        isLocal: player.id === currentPlayerId,
        shielded: player.mods.some((mod) => mod.health === null),
      })) ?? [];
    let renderPlayers = preparePlayers(lastSnapshot);
    let localPlayer = smoothing
      ? lastSnapshot?.players.find((player) => player.id === currentPlayerId)
      : undefined;
    let localPosition = localPlayer?.position ?? null;
    let predicted: (Player & { health: number }) | null = null;
    let correction = { x: 0, y: 0 };

    let lastFrame: number | null = null;
    let drewArena = false;
    let notified = false;
    const draw = (now: number) => {
      const dt = lastFrame === null ? 0 : Math.min((now - lastFrame) / 1000, 0.1);
      lastFrame = now;
      const current = snapshot.latest;
      if (current !== lastSnapshot) {
        lastSnapshot = current;
        renderPlayers = preparePlayers(current);
        if (smoothing) {
          const previous = localPlayer;
          localPlayer = current?.players.find((player) => player.id === currentPlayerId);
          if (localPlayer?.position && localPlayer.health > 0) {
            if (!localPosition || previous?.respawnVersion !== localPlayer.respawnVersion) {
              localPosition = localPlayer.position;
            }
            predicted = { ...localPlayer, position: localPosition };
            correction = {
              x: localPlayer.position.x - localPosition.x,
              y: localPlayer.position.y - localPosition.y,
            };
          } else {
            localPosition = null;
            predicted = null;
          }
        }
      }
      if (smoothing && localPosition && localPlayer) {
        predicted ??= { ...localPlayer, position: localPosition };
        predicted = advancePlayer({ ...predicted, position: localPosition }, input, dt);
        localPosition = predicted.position;
        const factor = 1 - Math.exp(-10 * dt);
        localPosition = clampPlayerPosition({
          x: localPosition.x + correction.x * factor,
          y: localPosition.y + correction.y * factor,
        });
        correction = { x: correction.x * (1 - factor), y: correction.y * (1 - factor) };
      }
      const cues = impactCues.current;
      while (cues.length > 0 && cues[0].expiresAt <= now) cues.shift();
      if (renderer && current) {
        const sample = smoothing ? snapshot.sample(now) : null;
        const visiblePlayers = renderPlayers.flatMap(({ player, isLocal, shielded }, index) => {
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
                  position,
                  velocity: player.movementSpeed,
                  respawnVersion,
                  isLocal,
                  shielded,
                  isCursed: player.isCursed,
                },
              ]
            : [];
        });
        const visibleEnemies = sample
          ? sample.from.enemies.map((from, index) => {
              const to = findEntity(sample.to.enemies, index, from.id);
              return {
                id: from.id,
                name: from.name,
                position: to
                  ? interpolatePosition(from.position, to.position, sample.progress)
                  : from.position,
              };
            })
          : current.enemies;
        renderer.draw(now, visiblePlayers, visibleEnemies, current.arenaMods, cues);
        if (!notified && arenaStartId !== undefined && current.arenaStartId === arenaStartId) {
          if (drewArena || document.hidden) {
            onArenaDrawn(arenaStartId);
            notified = true;
          }
          drewArena = true;
        }
      }
    };
    const onVisibilityChange = () => {
      if (!document.hidden) return;
      releaseKeys();
      // Hidden tabs can draw, but the browser can suspend their animation frames indefinitely.
      if (
        renderer &&
        !notified &&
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
    snapshot,
    currentPlayerId,
    enabled,
    smoothing,
    arenaStartId,
    onArenaDrawn,
    onInputChange,
  ]);

  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-zinc-700 bg-zinc-950">
      <div ref={hostRef} className="aspect-(--arena-ratio)" />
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
