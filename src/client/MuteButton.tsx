import { useState } from "react";
import { isMuted, setMuted } from "./sound";

export function MuteButton() {
  const [muted, setState] = useState(isMuted);
  return (
    <button
      type="button"
      aria-pressed={muted}
      aria-label="Mute sound"
      title={muted ? "Sound off" : "Sound on"}
      // Never take focus: Space is a gameplay key and would press a focused button.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        setMuted(!muted);
        setState(!muted);
      }}
      className="fixed top-2 right-2 z-10 grid size-9 cursor-pointer place-items-center rounded-lg border border-zinc-700 bg-zinc-900/80 text-zinc-300 transition hover:bg-zinc-800"
    >
      <svg
        aria-hidden="true"
        className="size-5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M11 5 6 9H3v6h3l5 4V5Z" />
        <path d={muted ? "m16 9 6 6m0-6-6 6" : "M15 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"} />
      </svg>
    </button>
  );
}
