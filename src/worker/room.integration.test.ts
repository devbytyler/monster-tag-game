import { cloudflare } from "@cloudflare/vite-plugin";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ROOM_STARTED_CLOSE_CODE,
  ServerMessageSchema,
  type ServerMessage,
} from "../shared/protocol";

class TestClient {
  readonly socket: WebSocket;
  private messages: ServerMessage[] = [];
  private notify: (() => void) | undefined;

  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.socket.addEventListener("message", (event) => {
      this.messages.push(ServerMessageSchema.parse(JSON.parse(String(event.data))));
      this.notify?.();
    });
  }

  async next(predicate: (message: ServerMessage) => boolean): Promise<ServerMessage> {
    const deadline = Date.now() + 5000;
    for (;;) {
      const index = this.messages.findIndex(predicate);
      if (index !== -1) return this.messages.splice(index, 1)[0];
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error("Timed out waiting for a room message");
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.notify = undefined;
          reject(new Error("Timed out waiting for a room message"));
        }, remaining);
        this.notify = () => {
          clearTimeout(timer);
          this.notify = undefined;
          resolve();
        };
      });
    }
  }

  send(message: object) {
    this.socket.send(JSON.stringify(message));
  }

  close(): Promise<void> {
    if (this.socket.readyState === WebSocket.CLOSED) return Promise.resolve();
    return new Promise((resolve) => {
      this.socket.addEventListener("close", () => resolve(), { once: true });
      this.socket.close();
    });
  }
}

describe("room WebSocket integration", () => {
  let server: ViteDevServer;
  let url: string;
  const clients: TestClient[] = [];

  beforeAll(async () => {
    server = await createServer({
      configFile: false,
      plugins: [cloudflare({ persistState: false, inspectorPort: false })],
      server: { host: "127.0.0.1", port: 0 },
      logLevel: "error",
    });
    await server.listen();
    const address = server.httpServer?.address();
    if (!address || typeof address === "string") throw new Error("Vite did not open a TCP port");
    url = `ws://127.0.0.1:${address.port}/parties/game-room/INTEGRATION`;
  }, 30000);

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close()));
    await server?.close();
  });

  it("moves players, rejects late joins, and resets after everyone leaves", async () => {
    const connect = (id: string) => {
      const client = new TestClient(`${url}?_pk=${id}`);
      clients.push(client);
      return client;
    };
    const stateWith = (count: number, started: boolean) => (message: ServerMessage) =>
      message.type === "room_state" &&
      message.players.length === count &&
      message.started === started;

    const first = connect("one");
    await first.next(stateWith(1, false));
    const second = connect("two");
    await Promise.all([first.next(stateWith(2, false)), second.next(stateWith(2, false))]);
    first.send({ type: "toggle_ready" });
    second.send({ type: "toggle_ready" });
    await first.next(
      (message) => message.type === "room_state" && message.players.every((player) => player.ready),
    );
    first.send({ type: "start" });
    const started = await second.next(stateWith(2, true));
    expect(
      started.type === "room_state" && started.players.every((player) => player.position),
    ).toBe(true);
    if (started.type !== "room_state") throw new Error("Missing started state");
    expect(started.players.filter((player) => player.isCursed)).toHaveLength(1);
    const firstSpawn = started.players.find((player) => player.id === "one")?.position;
    const secondSpawn = started.players.find((player) => player.id === "two")?.position;
    if (!firstSpawn || !secondSpawn) throw new Error("Missing spawn positions");
    first.send({ type: "move", x: firstSpawn.x > 320 ? -1 : 1, y: 0 });
    const moved = await second.next((message) => {
      if (message.type !== "room_state") return false;
      const position = message.players.find((player) => player.id === "one")?.position;
      return position !== null && position !== undefined && position.x !== firstSpawn.x;
    });
    if (moved.type !== "room_state") throw new Error("Missing movement state");
    expect(moved.players.find((player) => player.id === "two")?.position).toEqual(secondSpawn);
    first.send({ type: "move", x: 0, y: 0 });

    second.send({ type: "toggle_ready" });
    await second.next((message) => message.type === "error");
    const late = connect("late");
    const closed = new Promise<number>((resolve) => {
      late.socket.addEventListener("close", (event) => resolve(event.code), { once: true });
    });
    await late.next((message) => message.type === "join_rejected");
    late.socket.close(ROOM_STARTED_CLOSE_CODE);
    expect(await closed).toBe(ROOM_STARTED_CLOSE_CODE);

    await first.close();
    const remaining = await second.next(stateWith(1, true));
    expect(remaining.type === "room_state" && remaining.players[0].isCursed).toBe(true);
    await second.close();
    const next = connect("next");
    await next.next(stateWith(1, false));
  }, 15000);
});
