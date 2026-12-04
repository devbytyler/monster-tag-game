import { useState } from "react";
import usePartySocket from "partysocket/react";
import { ServerMessageSchema, type ClientMessage } from "../shared/protocol";

type ConnectionStatus = "connecting" | "connected" | "disconnected";

function App() {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [roomConnections, setRoomConnections] = useState<number | null>(null);
  const [apiName, setApiName] = useState<string | null>(null);

  const socket = usePartySocket({
    party: "game-room",
    room: "lobby",
    onOpen() {
      setStatus("connected");
    },
    onClose() {
      setStatus("disconnected");
    },
    onMessage(event) {
      if (typeof event.data !== "string") return;
      try {
        const parsed = ServerMessageSchema.safeParse(JSON.parse(event.data));
        if (parsed.success && parsed.data.type === "pong") {
          setRoomConnections(parsed.data.connections);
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

  const checkApi = async () => {
    const res = await fetch("/api/");
    const data = (await res.json()) as { name: string };
    setApiName(data.name);
  };

  const statusStyles: Record<ConnectionStatus, string> = {
    connected: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
    connecting: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
    disconnected: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-zinc-950 px-6 text-zinc-100">
      <div className="w-full max-w-md space-y-6 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-8 shadow-2xl">
        <header className="space-y-2 text-center">
          <h1 className="text-4xl font-black tracking-tight text-red-500">Cursed!</h1>
          <p className="text-sm text-zinc-400">Real-time multiplayer tag &amp; survival</p>
        </header>

        <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
          <div className="flex items-center justify-between text-sm">
            <span className="text-zinc-400">Lobby WebSocket</span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ring-1 ${statusStyles[status]}`}
            >
              {status}
            </span>
          </div>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={sendPing}
              disabled={status !== "connected"}
              className="w-full cursor-pointer rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Ping Lobby{roomConnections !== null ? ` (${roomConnections} connected)` : ""}
            </button>

            <button
              type="button"
              onClick={() => {
                void checkApi();
              }}
              className="w-full cursor-pointer rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-zinc-700"
            >
              Check Worker API{apiName ? ` (${apiName})` : ""}
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}

export default App;
