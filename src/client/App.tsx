import { useEffect, useState, type FormEvent } from "react";
import {
  ROOM_CODE_LENGTH,
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
  parseRoomCodeFromPath,
} from "../shared/roomCode";
import { MuteButton } from "./MuteButton";
import { RoomView } from "./RoomView";
import { installUiSounds } from "./sound";
import { TitleImage } from "./TitleImage";

function App() {
  const [roomCode, setRoomCode] = useState<string | null>(() =>
    parseRoomCodeFromPath(window.location.pathname),
  );
  const [joinInput, setJoinInput] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);

  useEffect(() => {
    // Canonicalize lowercase room URLs (e.g. /room/abcdef -> /room/ABCDEF)
    if (roomCode && window.location.pathname !== `/room/${roomCode}`) {
      window.history.replaceState(null, "", `/room/${roomCode}${window.location.search}`);
    }
  }, [roomCode]);

  useEffect(() => {
    const onPopState = () => {
      setRoomCode(parseRoomCodeFromPath(window.location.pathname));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => installUiSounds(document), []);

  const enterRoom = (code: string) => {
    const normalized = normalizeRoomCode(code);
    window.history.pushState(null, "", `/room/${normalized}${window.location.search}`);
    setRoomCode(normalized);
    setJoinInput("");
    setJoinError(null);
  };

  const leaveRoom = () => {
    window.history.pushState(null, "", "/");
    setRoomCode(null);
  };

  const handleCreateRoom = () => {
    enterRoom(generateRoomCode());
  };

  const handleJoinSubmit = (event: FormEvent) => {
    event.preventDefault();
    const normalized = normalizeRoomCode(joinInput);
    if (!isValidRoomCode(normalized)) {
      setJoinError(`Enter a ${ROOM_CODE_LENGTH}-letter room code (A–Z).`);
      return;
    }
    enterRoom(normalized);
  };

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-zinc-950 px-6 text-zinc-100">
      <MuteButton />
      {roomCode ? (
        <RoomView key={roomCode} roomCode={roomCode} onLeave={leaveRoom} />
      ) : (
        <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/70 shadow-2xl">
          <header>
            <TitleImage />
            <p className="px-6 pt-4 text-center text-sm text-zinc-400">
              Real-time multiplayer tag &amp; survival
            </p>
          </header>

          <div className="space-y-6 p-6">
            <button
              type="button"
              onClick={handleCreateRoom}
              className="w-full cursor-pointer rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-500"
            >
              Create Room
            </button>

            <div className="relative flex items-center">
              <div className="grow border-t border-zinc-800" />
              <span className="mx-3 text-xs tracking-wider text-zinc-500 uppercase">or join</span>
              <div className="grow border-t border-zinc-800" />
            </div>

            <form onSubmit={handleJoinSubmit} className="space-y-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={joinInput}
                  onChange={(e) => {
                    const lettersOnly = e.target.value
                      .replace(/[^a-zA-Z]/g, "")
                      .slice(0, ROOM_CODE_LENGTH);
                    setJoinInput(lettersOnly.toUpperCase());
                    if (joinError) setJoinError(null);
                  }}
                  placeholder="ABCDEF"
                  maxLength={ROOM_CODE_LENGTH}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="Room code"
                  className="h-11 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 text-center font-mono text-base tracking-[0.25em] text-zinc-100 uppercase placeholder:text-zinc-600 focus:border-red-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={joinInput.length !== ROOM_CODE_LENGTH}
                  className="h-11 cursor-pointer rounded-lg border border-zinc-700 bg-zinc-800 px-5 text-sm font-semibold text-zinc-100 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Join
                </button>
              </div>
              {joinError && <p className="text-center text-xs text-rose-400">{joinError}</p>}
            </form>
          </div>
        </div>
      )}
    </main>
  );
}

export default App;
