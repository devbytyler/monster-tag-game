import { useState } from "react";
import usePartySocket from "partysocket/react";
import { ServerMessageSchema, type ClientMessage, type ServerMessage } from "../shared/protocol";

type ConnectionStatus = "connecting" | "connected" | "disconnected";
type RoomState = Extract<ServerMessage, { type: "room_state" }>;

interface RoomViewProps {
  roomCode: string;
  onLeave: () => void;
}

const statusStyles: Record<ConnectionStatus, string> = {
  connected: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
  connecting: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
  disconnected: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
};

export function RoomView({ roomCode, onLeave }: RoomViewProps) {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [lastPong, setLastPong] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const socket = usePartySocket({
    party: "game-room",
    room: roomCode,
    onOpen() {
      setStatus("connected");
    },
    onClose() {
      setStatus("disconnected");
      setRoomState(null);
      setLastPong(null);
    },
    onMessage(event) {
      if (typeof event.data !== "string") return;
      try {
        const parsed = ServerMessageSchema.safeParse(JSON.parse(event.data));
        if (!parsed.success) return;

        if (parsed.data.type === "room_state") {
          setRoomState(parsed.data);
        } else if (parsed.data.type === "pong") {
          setLastPong(new Date().toLocaleTimeString());
        }
      } catch {
        // Ignore non-JSON messages
      }
    },
  });

  const sendPing = () => {
    const msg: ClientMessage = { type: "ping" };
    socket.send(JSON.stringify(msg));
  };

  const copyInviteLink = async () => {
    await navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="w-full max-w-md space-y-6 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-8 shadow-2xl">
      <header className="space-y-2 text-center">
        <p className="text-xs font-semibold tracking-widest text-zinc-400 uppercase">Room Code</p>
        <h1 className="font-mono text-4xl font-black tracking-[0.2em] text-red-500">{roomCode}</h1>
      </header>

      <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
        <div className="flex items-center justify-between text-sm">
          <span className="text-zinc-400">Status</span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ring-1 ${statusStyles[status]}`}
          >
            {status}
          </span>
        </div>

        <div className="flex items-center justify-between text-sm">
          <span className="text-zinc-400">Players Connected</span>
          <span className="font-mono font-semibold text-zinc-100">
            {roomState ? roomState.players.length : "—"}
          </span>
        </div>

        {roomState && (
          <ul aria-label="Connected players" className="space-y-1 text-sm text-zinc-300">
            {roomState.players.map((player) => (
              <li key={player.id} className="break-all">
                {player.name}
                {player.id === socket.id && <span className="font-sans text-zinc-500"> (you)</span>}
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={sendPing}
            disabled={status !== "connected"}
            className="w-full cursor-pointer rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Ping Room{lastPong ? ` (pong @ ${lastPong})` : ""}
          </button>

          <button
            type="button"
            onClick={() => {
              void copyInviteLink();
            }}
            className="w-full cursor-pointer rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-zinc-700"
          >
            {copied ? "Copied Invite Link!" : "Copy Invite Link"}
          </button>

          <button
            type="button"
            onClick={onLeave}
            className="w-full cursor-pointer rounded-lg px-4 py-2 text-sm font-medium text-zinc-400 transition hover:bg-zinc-800/60 hover:text-zinc-200"
          >
            Leave Room
          </button>
        </div>
      </section>

      <section className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
        <h2 className="text-sm font-semibold text-zinc-200">Room state (debug)</h2>
        <p className="text-xs text-zinc-400">Latest server broadcast of connected players.</p>
        <pre className="overflow-x-auto rounded-lg bg-zinc-900 p-3 font-mono text-xs text-zinc-300">
          {roomState
            ? JSON.stringify(roomState, null, 2)
            : status === "disconnected"
              ? "Disconnected."
              : "Waiting for room state..."}
        </pre>
      </section>
    </div>
  );
}
