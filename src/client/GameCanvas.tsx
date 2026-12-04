import { useEffect, useRef } from "react";
import { ARENA_HEIGHT, ARENA_WIDTH, PLAYER_RADIUS, type PlayerPosition } from "../shared/arena";

interface GameCanvasProps {
  players: readonly { id: string; position: PlayerPosition | null }[];
  currentPlayerId: string;
}

export function GameCanvas({ players, currentPlayerId }: GameCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) {
      console.error("Could not initialize the game canvas.");
      return;
    }

    context.clearRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);
    for (const player of players) {
      if (!player.position) continue;
      context.beginPath();
      context.arc(player.position.x, player.position.y, PLAYER_RADIUS, 0, Math.PI * 2);
      context.fillStyle = player.id === currentPlayerId ? "#f87171" : "#7dd3fc";
      context.fill();
    }
  }, [players, currentPlayerId]);

  return (
    <figure className="space-y-2">
      <canvas
        ref={canvasRef}
        width={ARENA_WIDTH}
        height={ARENA_HEIGHT}
        aria-label="Game arena. Your player is red; other players are blue."
        className="block h-auto w-full rounded-xl border border-zinc-700 bg-zinc-950"
      >
        Your browser does not support the game canvas.
      </canvas>
      <figcaption className="text-xs text-zinc-400">
        You are red. Other players are blue.
      </figcaption>
    </figure>
  );
}
