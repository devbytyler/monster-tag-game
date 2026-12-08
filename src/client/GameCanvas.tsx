import { useEffect, useRef, useState, type RefObject } from "react";
import { TICK_SECONDS, type Position } from "../shared/arena";
import {
  clampPlayerPosition,
  advancePlayer,
  type MovementInput,
  type Player,
} from "../shared/player";
import type { Enemy, EnemyImpact } from "../shared/enemy";
import type { ActiveMod, ArenaMod } from "../shared/mod";
import type { createArenaRenderer } from "./arenaRenderer";

const ARENA_LABEL =
  "Game arena. Each visible player is labeled with their name. Without player sprites, your player is red and other players are blue. The cursed player glows amber, and shielded players are surrounded by a blue bubble. Enemies appear as monsters or purple dots. Speed pickups are green with an S, drag pickups are orange with a D, health pickups are pink with a plus, and shield pickups are blue with an O.";

export interface ImpactCueBatch {
  impacts: readonly EnemyImpact[];
  expiresAt: number;
}

interface GameCanvasProps {
  impactCues: RefObject<ImpactCueBatch[]>;
  snapshot: RefObject<{
    players: readonly {
      id: string;
      name: string;
      isCursed: boolean;
      health: number;
      velocity: number;
      acceleration: number;
      mods: readonly ActiveMod[];
      respawnVersion: number;
      position: Position | null;
    }[];
    enemies: readonly Enemy[];
    arenaMods: readonly ArenaMod[];
  } | null>;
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

    type Remote = { from: Position; to: Position; receivedAt: number };
    const remotes = new Map<string, Remote>();
    const enemies = new Map<string, Remote>();
    const interpolate = (remote: Remote, now: number): Position => {
      const t = Math.min(1, (now - remote.receivedAt) / (TICK_SECONDS * 1000));
      return {
        x: remote.from.x + (remote.to.x - remote.from.x) * t,
        y: remote.from.y + (remote.to.y - remote.from.y) * t,
      };
    };
    let lastSnapshot = snapshot.current;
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
    for (const player of lastSnapshot?.players ?? []) {
      if (player.id !== currentPlayerId && player.position) {
        remotes.set(player.id, { from: player.position, to: player.position, receivedAt: 0 });
      }
    }
    for (const enemy of lastSnapshot?.enemies ?? []) {
      enemies.set(enemy.id, { from: enemy.position, to: enemy.position, receivedAt: 0 });
    }

    let frame: number;
    let lastFrame: number | null = null;
    const render = (now: number) => {
      const dt = lastFrame === null ? 0 : Math.min((now - lastFrame) / 1000, 0.1);
      lastFrame = now;
      const current = snapshot.current;
      if (current !== lastSnapshot) {
        const previousPlayers = new Map(lastSnapshot?.players.map((player) => [player.id, player]));
        lastSnapshot = current;
        renderPlayers = preparePlayers(current);
        localPlayer = undefined;
        const ids = new Set<string>();
        for (const { player, isLocal } of renderPlayers) {
          if (isLocal && !localPlayer) localPlayer = player;
          if (isLocal && player.health === 0) {
            localPosition = null;
            predicted = null;
            continue;
          }
          if (!player.position) continue;
          const respawned =
            previousPlayers.get(player.id)?.respawnVersion !== player.respawnVersion;
          if (isLocal) {
            if (!localPosition || respawned) localPosition = player.position;
            predicted = { ...player, position: localPosition };
            correction = {
              x: player.position.x - localPosition.x,
              y: player.position.y - localPosition.y,
            };
          } else {
            ids.add(player.id);
            const previous = remotes.get(player.id);
            remotes.set(player.id, {
              from: previous && !respawned ? interpolate(previous, now) : player.position,
              to: player.position,
              receivedAt: now,
            });
          }
        }
        for (const id of remotes.keys()) {
          if (!ids.has(id)) remotes.delete(id);
        }
        const enemyIds = new Set<string>();
        for (const enemy of current?.enemies ?? []) {
          enemyIds.add(enemy.id);
          const previous = enemies.get(enemy.id);
          enemies.set(enemy.id, {
            from: previous ? interpolate(previous, now) : enemy.position,
            to: enemy.position,
            receivedAt: now,
          });
        }
        for (const id of enemies.keys()) {
          if (!enemyIds.has(id)) enemies.delete(id);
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
        const visiblePlayers = renderPlayers.flatMap(({ player, isLocal, shielded }) => {
          if (player.health === 0) return [];
          const remote = remotes.get(player.id);
          const position = isLocal ? localPosition : remote && interpolate(remote, now);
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
        const visibleEnemies = Array.from(enemies, ([id, remote]) => ({
          id,
          position: interpolate(remote, now),
        }));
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
