import { useEffect, useState } from "react";
import type { RoomState } from "../shared/protocol";
import { levelTitle } from "./levelTitle";
import { playSound } from "./sound";

export type Intro = { state: RoomState; endsAt: number };

/**
 * Returns the briefing to show while a live level has yet to start, or null once it has.
 *
 * @example
 * levelIntro(roomState, performance.now()); // { state: roomState, endsAt: 4200 }
 */
export function levelIntro(state: RoomState, now: number): Intro | null {
  if (!state.started || state.matchElapsedMs === undefined) return null;
  const remaining = (state.levelStartedAtMs ?? 0) - state.matchElapsedMs;
  return remaining > 0 ? { state, endsAt: now + remaining } : null;
}

export function LevelIntro({ state, endsAt }: Intro) {
  const [over, setOver] = useState(false);

  useEffect(() => {
    const timer = setTimeout(
      () => {
        setOver(true);
        playSound("go");
      },
      Math.max(0, endsAt - performance.now()),
    );
    return () => clearTimeout(timer);
  }, [endsAt]);

  if (over) return null;
  return (
    <div
      role="status"
      className="pointer-events-none absolute inset-0 grid place-content-center gap-2 bg-zinc-950/70 p-4 text-center"
    >
      <p className="text-sm font-semibold tracking-widest text-amber-300 uppercase">Get ready</p>
      <p className="text-3xl font-black text-zinc-100">{levelTitle(state)}</p>
      <p className="text-lg font-bold text-emerald-300">
        {state.levelDuration === undefined
          ? "Survive as long as you can"
          : `Survive ${state.levelDuration} seconds`}
      </p>
      {state.levelBriefing && <p className="text-base text-zinc-200">{state.levelBriefing}</p>}
    </div>
  );
}
