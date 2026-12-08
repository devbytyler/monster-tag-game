import { useEffect, useRef, useState, type RefObject } from "react";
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

const ARENA_LABEL =
  "Game arena. Each visible player is labeled with their name. Without player sprites, your player is red and other players are blue. The cursed player glows amber, and shielded players are surrounded by a blue bubble. Enemies appear as monsters or purple dots. Speed pickups are green with an S, drag pickups are orange with a D, health pickups are pink with a plus, and shield pickups are blue with an O.";

export interface ImpactCueBatch {
  impacts: readonly EnemyImpact[];
  expiresAt: number;
}

interface GameCanvasProps {
  impactCues: RefObject<ImpactCueBatch[]>;
  snapshot: ReturnType<typeof createSnapshotBuffer<RoomState>>;
  currentPlayerId: string;
  enabled: boolean;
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
]);

function findEntity<T extends { id: string }>(entities: readonly T[], index: number, id: string) {
  const entity = entities[index];
  return entity?.id === id ? entity : entities.find((candidate) => candidate.id === id);
}

export function GameCanvas({
  impactCues,
  snapshot,
  currentPlayerId,
  enabled,
  onInputChange,
}: GameCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<Awaited<ReturnType<typeof createArenaRenderer>>>(null);
  const [renderFailed, setRenderFailed] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    void import("./arenaRenderer")
      .then(async ({ createArenaRenderer }) => {
        if (disposed) return;
        const renderer = await createArenaRenderer();
        if (disposed) {
          renderer.destroy();
          return;
        }
        renderer.canvas.className = "block h-auto w-full";
        renderer.canvas.setAttribute("aria-label", ARENA_LABEL);
        host.append(renderer.canvas);
        rendererRef.current = renderer;
      })
      .catch((error: unknown) => {
        if (disposed) return;
        console.error("Could not initialize the game canvas.", error);
        setRenderFailed(true);
      });
    return () => {
      disposed = true;
      rendererRef.current?.destroy();
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    const keys = new Set<string>();
    let input: MovementInput = { x: 0, y: 0 };
    const updateInput = () => {
      const next = {
        x:
          Number(keys.has("ArrowRight") || keys.has("KeyD")) -
          Number(keys.has("ArrowLeft") || keys.has("KeyA")),
        y:
          Number(keys.has("ArrowDown") || keys.has("KeyS")) -
          Number(keys.has("ArrowUp") || keys.has("KeyW")),
      };
      if (next.x !== input.x || next.y !== input.y) {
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
    const onVisibilityChange = () => {
      if (document.hidden) releaseKeys();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", releaseKeys);
    document.addEventListener("visibilitychange", onVisibilityChange);

    let lastSnapshot = snapshot.latest;
    const preparePlayers = (value: typeof lastSnapshot) =>
      value?.players.map((player) => ({
        player,
        isLocal: player.id === currentPlayerId,
        shielded: player.mods.some((mod) => mod.stat === "health" && mod.amount === null),
      })) ?? [];
    let renderPlayers = preparePlayers(lastSnapshot);
    let localPlayer = lastSnapshot?.players.find((player) => player.id === currentPlayerId);
    let localPosition = localPlayer?.position ?? null;
    let predicted: (Player & { health: number }) | null = null;
    let correction = { x: 0, y: 0 };

    let frame: number;
    let lastFrame: number | null = null;
    const render = (now: number) => {
      const dt = lastFrame === null ? 0 : Math.min((now - lastFrame) / 1000, 0.1);
      lastFrame = now;
      const current = snapshot.latest;
      if (current !== lastSnapshot) {
        lastSnapshot = current;
        renderPlayers = preparePlayers(current);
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
      if (localPosition && localPlayer) {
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
      const renderer = rendererRef.current;
      if (renderer) {
        const sample = snapshot.sample(now);
        const visiblePlayers = renderPlayers.flatMap(({ player, isLocal, shielded }, index) => {
          if (player.health === 0) return [];
          let position = isLocal ? localPosition : null;
          if (!isLocal && sample) {
            const from = findEntity(sample.from.players, index, player.id);
            const to = findEntity(sample.to.players, index, player.id);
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
                  isLocal,
                  shielded,
                  isCursed: player.isCursed,
                },
              ]
            : [];
        });
        const visibleEnemies =
          sample?.from.enemies.map((from, index) => {
            const to = findEntity(sample.to.enemies, index, from.id);
            return {
              id: from.id,
              position: to
                ? interpolatePosition(from.position, to.position, sample.progress)
                : from.position,
            };
          }) ?? [];
        renderer.draw(now, visiblePlayers, visibleEnemies, current?.arenaMods ?? [], cues);
      }
      frame = requestAnimationFrame(render);
    };
    frame = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", releaseKeys);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      releaseKeys();
    };
  }, [impactCues, snapshot, currentPlayerId, enabled, onInputChange]);

  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-zinc-700 bg-zinc-950">
      <div ref={hostRef} className="aspect-(--arena-ratio)" />
      {renderFailed && (
        <p role="alert" className="absolute inset-0 grid place-items-center p-4 text-zinc-200">
          The game canvas could not load.
        </p>
      )}
    </div>
  );
}
