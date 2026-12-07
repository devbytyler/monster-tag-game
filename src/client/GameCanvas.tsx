import { useEffect, useRef, type RefObject } from "react";
import { ARENA_HEIGHT, ARENA_WIDTH, TICK_SECONDS, type Position } from "../shared/arena";
import {
  clampPlayerPosition,
  advancePlayer,
  PLAYER_RADIUS,
  type MovementInput,
  type Player,
} from "../shared/player";
import { CURSE_IMMUNITY_SECONDS } from "../shared/curse";
import { ENEMY_RADIUS, type Enemy, type EnemyImpact } from "../shared/enemy";
import { MOD_RADIUS, type ActiveMod, type ArenaMod } from "../shared/mod";

const CANVAS_SCALE = 2;
const IMPACT_RADIUS = 5;
const MOD_APPEARANCE: Record<string, { color: string; textColor: string; symbol: string }> = {
  haste: { color: "#34d399", textColor: "#052e16", symbol: "S" },
  drag: { color: "#fb923c", textColor: "#431407", symbol: "D" },
  life: { color: "#fb7185", textColor: "#4c0519", symbol: "+" },
  shield: { color: "#60a5fa", textColor: "#172554", symbol: "O" },
};
const UNKNOWN_MOD_APPEARANCE = { color: "#a1a1aa", textColor: "#18181b", symbol: "?" };

export interface ImpactCueBatch {
  impacts: readonly EnemyImpact[];
  expiresAt: number;
}

interface GameCanvasProps {
  impactCues: RefObject<ImpactCueBatch[]>;
  snapshot: RefObject<{
    players: readonly {
      id: string;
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
  finished: boolean;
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
  finished,
  onInputChange,
}: GameCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) {
      console.error("Could not initialize the game canvas.");
      return;
    }
    context.setTransform(CANVAS_SCALE, 0, 0, CANVAS_SCALE, 0, 0);
    context.font = "bold 9px sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";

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
      context.clearRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);
      for (const mod of current?.arenaMods ?? []) {
        const definition = MOD_APPEARANCE[mod.name] ?? UNKNOWN_MOD_APPEARANCE;
        context.beginPath();
        context.arc(mod.position.x, mod.position.y, MOD_RADIUS, 0, Math.PI * 2);
        context.fillStyle = definition.color;
        context.fill();
        context.fillStyle = definition.textColor;
        context.fillText(definition.symbol, mod.position.x, mod.position.y);
      }
      for (const { player, isLocal, shielded } of renderPlayers) {
        if (player.health === 0) continue;
        const remote = remotes.get(player.id);
        const position = isLocal ? localPosition : remote && interpolate(remote, now);
        if (!position) continue;
        context.beginPath();
        context.arc(position.x, position.y, PLAYER_RADIUS, 0, Math.PI * 2);
        context.fillStyle = isLocal ? "#f87171" : "#7dd3fc";
        context.fill();
        if (shielded) {
          context.strokeStyle = "#60a5fa";
          context.lineWidth = 2;
          context.beginPath();
          context.arc(position.x, position.y, PLAYER_RADIUS + 3, 0, Math.PI * 2);
          context.stroke();
        }
        if (player.isCursed) {
          context.strokeStyle = "#facc15";
          context.lineWidth = 2;
          context.beginPath();
          context.arc(position.x, position.y, PLAYER_RADIUS - 1, 0, Math.PI * 2);
          context.stroke();
        }
      }
      for (const enemy of current?.enemies ?? []) {
        const remote = enemies.get(enemy.id);
        if (!remote) continue;
        const position = interpolate(remote, now);
        context.beginPath();
        context.arc(position.x, position.y, ENEMY_RADIUS, 0, Math.PI * 2);
        context.fillStyle = "#c084fc";
        context.fill();
      }
      const cues = impactCues.current;
      while (cues.length > 0 && cues[0].expiresAt <= now) cues.shift();
      for (const { impacts } of cues) {
        context.lineWidth = 2;
        context.strokeStyle = "#fef08a";
        for (const { playerPosition, enemyPosition } of impacts) {
          context.beginPath();
          context.arc(
            (playerPosition.x + enemyPosition.x) / 2,
            (playerPosition.y + enemyPosition.y) / 2,
            IMPACT_RADIUS,
            0,
            Math.PI * 2,
          );
          context.stroke();
        }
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
    <figure className="space-y-2">
      <canvas
        ref={canvasRef}
        width={ARENA_WIDTH * CANVAS_SCALE}
        height={ARENA_HEIGHT * CANVAS_SCALE}
        aria-label="Game arena. Your player is red, other players are blue, the cursed player has a gold ring, shielded players have a blue ring, enemies are purple, speed pickups are green with an S, drag pickups are orange with a D, health pickups are pink with a plus, and shield pickups are blue with an O."
        className="block h-auto w-full rounded-xl border border-zinc-700 bg-zinc-950"
      >
        Your browser does not support the game canvas.
      </canvas>
      <figcaption className="text-xs text-zinc-400">
        {finished ? (
          "The game has ended. Return to the room when you are ready."
        ) : (
          <>
            Move with WASD or the arrow keys. Gold ring means cursed. After passing it, you are
            immune for {CURSE_IMMUNITY_SECONDS} seconds. You are red; other players are blue. Avoid
            the purple enemy: it chases the cursed player but costs anyone it touches one health.
            Collect green S pickups for a temporary speed boost or pink plus pickups for extra
            health. Blue O pickups temporarily shield you from monster hits; orange D pickups slow
            you down.
          </>
        )}
      </figcaption>
    </figure>
  );
}
