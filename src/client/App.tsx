// src/App.tsx

import { useState } from "react";
import usePartySocket from "partysocket/react";
import { ServerMessageSchema, type ClientMessage } from "../shared/protocol";
import reactLogo from "./assets/react.svg";
import viteLogo from "/vite.svg";
import cloudflareLogo from "./assets/Cloudflare_Logo.svg";
import honoLogo from "./assets/hono.svg";
import "./App.css";

function App() {
  const [count, setCount] = useState(0);
  const [name, setName] = useState("unknown");
  const [roomConnections, setRoomConnections] = useState<number | null>(null);

  const socket = usePartySocket({
    party: "game-room",
    room: "lobby",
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

  return (
    <>
      <div>
        <a href="https://vite.dev" target="_blank">
          <img src={viteLogo} className="logo" alt="Vite logo" />
        </a>
        <a href="https://react.dev" target="_blank">
          <img src={reactLogo} className="logo react" alt="React logo" />
        </a>
        <a href="https://hono.dev/" target="_blank">
          <img src={honoLogo} className="logo cloudflare" alt="Hono logo" />
        </a>
        <a href="https://workers.cloudflare.com/" target="_blank">
          <img src={cloudflareLogo} className="logo cloudflare" alt="Cloudflare logo" />
        </a>
      </div>
      <h1>Cursed!</h1>
      <div className="card">
        <button onClick={() => setCount((count) => count + 1)} aria-label="increment">
          count is {count}
        </button>
        <p>
          Edit <code>src/App.tsx</code> and save to test HMR
        </p>
      </div>
      <div className="card">
        <button
          onClick={() => {
            fetch("/api/")
              .then((res) => res.json() as Promise<{ name: string }>)
              .then((data) => setName(data.name));
          }}
          aria-label="get name"
        >
          Name from API is: {name}
        </button>
        <p>
          Edit <code>worker/index.ts</code> to change the name
        </p>
      </div>
      <div className="card">
        <button onClick={sendPing} aria-label="ping room">
          Ping Lobby{roomConnections !== null ? ` (${roomConnections} connected)` : ""}
        </button>
      </div>
      <p className="read-the-docs">Click on the logos to learn more</p>
    </>
  );
}

export default App;
