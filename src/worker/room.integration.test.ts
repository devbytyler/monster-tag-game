import { cloudflare } from "@cloudflare/vite-plugin";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { PLAYER_SKINS } from "../shared/playerSkins";
import {
  applyRoomDelta,
  applyRoomTick,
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

  next(predicate: (message: ServerMessage) => boolean): Promise<ServerMessage> {
    const deadline = Date.now() + 5000;
    const timeoutError = () =>
      new Error(`Timed out waiting for a room message matching ${predicate.toString()}`);
    const waitForMessage = async (): Promise<ServerMessage> => {
      const index = this.messages.findIndex(predicate);
      if (index !== -1) return this.messages.splice(index, 1)[0];
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw timeoutError();
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.notify = undefined;
          reject(timeoutError());
        }, remaining);
        this.notify = () => {
          clearTimeout(timer);
          this.notify = undefined;
          resolve();
        };
      });
      return waitForMessage();
    };
    return waitForMessage();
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

async function repeatSequentially(count: number, action: () => Promise<void>, index = 0) {
  if (index >= count) return;
  await action();
  return repeatSequentially(count, action, index + 1);
}

async function nextDelta(
  client: TestClient,
  preparing: (message: ServerMessage) => boolean,
  before: Extract<ServerMessage, { type: "room_state" }>,
): Promise<{
  before: Extract<ServerMessage, { type: "room_state" }>;
  delta: ServerMessage;
}> {
  const delta = await client.next((message) => message.type === "d" || preparing(message));
  if (delta.type !== "room_state") return { before, delta };
  if (delta.matchElapsedMs === undefined || delta.matchTick === undefined)
    throw new Error("Missing live time");
  return nextDelta(client, preparing, {
    ...delta,
    matchElapsedMs: delta.matchElapsedMs,
    matchTick: delta.matchTick,
  });
}

function requireRoomState(
  message: ServerMessage,
  error: string,
): Extract<ServerMessage, { type: "room_state" }> {
  if (message.type !== "room_state") throw new Error(error);
  return message;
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

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.close()));
  });

  afterAll(async () => {
    await server?.close();
  });

  it("shares lobby mode changes and starts the chosen game", async () => {
    const first = new TestClient(`${url}?_pk=mode-one`);
    const second = new TestClient(`${url}?_pk=mode-two`);
    clients.push(first, second);
    const lobby = (message: ServerMessage) =>
      message.type === "room_state" && !message.started && message.players.length === 2;
    await Promise.all([first.next(lobby), second.next(lobby)]);
    first.send({ type: "set_game_mode", gameMode: "party" });
    const partyLobby = (message: ServerMessage) =>
      message.type === "room_state" && lobby(message) && message.gameMode === "party";
    await Promise.all([first.next(partyLobby), second.next(partyLobby)]);
    first.send({ type: "toggle_ready" });
    second.send({ type: "toggle_ready" });
    await first.next(
      (message) =>
        message.type === "room_state" &&
        lobby(message) &&
        message.players.every((player) => player.ready),
    );
    second.send({ type: "start" });
    const started = requireRoomState(
      await first.next((message) => message.type === "room_state" && message.started),
      "Missing party start",
    );
    expect(started).toMatchObject({
      gameMode: "party",
      level: 1,
      enemies: [{ name: "ogre" }],
    });
    expect(started.levelDuration).toBeUndefined();
  });

  it("shares the Tutorial selection and starts its first level", async () => {
    const first = new TestClient(`${url}?_pk=tutorial-one`);
    const second = new TestClient(`${url}?_pk=tutorial-two`);
    clients.push(first, second);
    const lobby = (message: ServerMessage) =>
      message.type === "room_state" && !message.started && message.players.length === 2;
    await Promise.all([first.next(lobby), second.next(lobby)]);
    first.send({ type: "set_game_mode", gameMode: "tutorial" });
    const selected = (message: ServerMessage) =>
      message.type === "room_state" && lobby(message) && message.gameMode === "tutorial";
    await Promise.all([first.next(selected), second.next(selected)]);
    first.send({ type: "toggle_ready" });
    second.send({ type: "toggle_ready" });
    await first.next(
      (message) =>
        message.type === "room_state" &&
        selected(message) &&
        message.players.every((player) => player.ready),
    );
    second.send({ type: "start" });
    const started = requireRoomState(
      await first.next((message) => message.type === "room_state" && message.started),
      "Missing tutorial start",
    );
    expect(started).toMatchObject({
      gameMode: "tutorial",
      level: 1,
      levelDuration: 10,
      enemies: [],
      arenaMods: expect.arrayContaining([expect.objectContaining({ name: "haste" })]),
    });
  });

  it("accepts late spectators and includes them in the next match", async () => {
    const connect = (id: string, feed = false) => {
      const client = new TestClient(`${url}?_pk=${id}${feed ? "&feed=1" : ""}`);
      clients.push(client);
      return client;
    };
    const stateWith = (count: number, started: boolean) => (message: ServerMessage) =>
      message.type === "room_state" &&
      message.players.length === count &&
      message.started === started;

    const first = connect("one");
    await first.next(stateWith(1, false));
    const second = connect("two", true);
    await Promise.all([first.next(stateWith(2, false)), second.next(stateWith(2, false))]);
    first.send({ type: "set_name", name: "Alice" });
    second.send({ type: "set_name", name: "Blake" });
    first.send({ type: "set_skin", skin: "dark-oracle-3" });
    second.send({ type: "set_skin", skin: "seer-3" });
    first.send({ type: "toggle_ready" });
    second.send({ type: "toggle_ready" });
    await first.next(
      (message) => message.type === "room_state" && message.players.every((player) => player.ready),
    );
    first.send({ type: "start" });
    const started = requireRoomState(
      await second.next(stateWith(2, true)),
      "Missing started state",
    );
    expect(
      started.type === "room_state" && started.players.every((player) => player.position),
    ).toBe(true);
    expect(started.players.filter((player) => player.isCursed)).toHaveLength(1);
    expect(Object.fromEntries(started.players.map((player) => [player.id, player.skin]))).toEqual({
      one: "dark-oracle-3",
      two: "seer-3",
    });
    const feed = (message: ServerMessage) => message.type === "match_feed";
    const opening = {
      id: 1,
      type: "player_cursed",
      name: started.players.find((player) => player.isCursed)?.name,
    };
    expect(await second.next(feed)).toEqual({ type: "match_feed", entries: [opening] });
    first.send({ type: "ping" });
    expect(await first.next((message) => feed(message) || message.type === "pong")).toEqual({
      type: "pong",
      connections: 2,
    });
    expect(started.players.every((player) => player.mods.length === 0)).toBe(true);
    const firstSpawn = started.players.find((player) => player.id === "one")?.position;
    const secondSpawn = started.players.find((player) => player.id === "two")?.position;
    if (!firstSpawn || !secondSpawn) throw new Error("Missing spawn positions");
    first.send({ type: "move", x: firstSpawn.x > 320 ? -1 : 1, y: 0 });
    const moved = await second.next((message) => {
      if (message.type !== "room_state") return false;
      const position = message.players.find((player) => player.id === "one")?.position;
      return position !== null && position !== undefined && position.x !== firstSpawn.x;
    });
    expect(
      requireRoomState(moved, "Missing movement state").players.find(
        (player) => player.id === "two",
      )?.position,
    ).toEqual(secondSpawn);
    first.send({ type: "move", x: 0, y: 0 });

    second.send({ type: "toggle_ready" });
    await second.next((message) => message.type === "error");
    const late = connect("late", true);
    const joined = await late.next(stateWith(3, true));
    if (joined.type !== "room_state") throw new Error("Missing spectator state");
    expect(joined.players.find((player) => player.id === "late")).toMatchObject({
      health: 0,
      position: null,
      isCursed: false,
    });
    expect(await late.next(feed)).toMatchObject({
      type: "match_feed",
      entries: expect.arrayContaining([opening]),
    });
    late.send({ type: "move", x: 1, y: 0 });
    expect(await late.next((message) => message.type === "error")).toEqual({
      type: "error",
      message: "Spectators cannot move.",
    });

    await first.close();
    const firstName = started.players.find((player) => player.id === "one")?.name;
    const eliminated = (name: string | undefined) => (message: ServerMessage) =>
      message.type === "match_feed" &&
      message.entries.some((entry) => entry.type === "player_eliminated" && entry.name === name);
    const departure = await second.next(eliminated(firstName));
    expect(await late.next(eliminated(firstName))).toEqual(departure);
    const gameOver = (message: ServerMessage) =>
      message.type === "match_feed" && message.entries.some((entry) => entry.type === "game_over");
    const loneSurvivor = await second.next(
      (message) =>
        message.type === "room_state" &&
        message.started &&
        message.players.length === 2 &&
        message.players.find((player) => player.id === "two")?.isCursed === true,
    );
    expect(loneSurvivor).toMatchObject({ started: true });
    second.send({ type: "leave_game" });
    const finalDeparture = await second.next(eliminated("Blake"));
    expect(await late.next(eliminated("Blake"))).toEqual(finalDeparture);
    const result = await second.next(gameOver);
    expect(await late.next(gameOver)).toEqual(result);
    if (departure.type !== "match_feed" || result.type !== "match_feed")
      throw new Error("Missing match feed");
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({ type: "game_over", winner: null });
    expect(result.entries[0].id).toBeGreaterThan(
      departure.entries[departure.entries.length - 1].id,
    );
    const remaining = await second.next(
      (message) =>
        message.type === "room_state" &&
        !message.started &&
        message.players.some((player) => player.id === "late"),
    );
    if (remaining.type !== "room_state") throw new Error("Missing lobby state");
    expect(remaining.players.every((player) => !player.ready && player.health === 1)).toBe(true);
    expect(remaining.arenaMods).toEqual([]);
    second.send({ type: "move", x: 1, y: 0 });
    second.send({ type: "ping" });
    expect(
      await second.next((message) => message.type === "error" || message.type === "pong"),
    ).toEqual({
      type: "pong",
      connections: 2,
    });
    second.send({ type: "toggle_ready" });
    late.send({ type: "toggle_ready" });
    await second.next(
      (message) =>
        message.type === "room_state" &&
        !message.started &&
        message.players.length === 2 &&
        message.players.some((player) => player.id === "late") &&
        message.players.every((player) => player.ready),
    );
    second.send({ type: "start" });
    const rematch = await late.next(
      (message) =>
        message.type === "room_state" &&
        message.started &&
        message.players.length === 2 &&
        message.players.every((player) => player.position !== null),
    );
    expect(
      rematch.type === "room_state" && rematch.players.every((player) => player.health === 1),
    ).toBe(true);
    if (rematch.type !== "room_state") throw new Error("Missing rematch state");
    expect(
      await late.next((message) => message.type === "match_feed" && message.entries[0].id === 1),
    ).toEqual({
      type: "match_feed",
      entries: [
        {
          id: 1,
          type: "player_cursed",
          name: rematch.players.find((player) => player.isCursed)?.name,
        },
      ],
    });
    second.send({ type: "leave_game" });
    const forfeit = await late.next(eliminated("Blake"));
    expect(await second.next(eliminated("Blake"))).toEqual(forfeit);
    const continuing = await late.next(
      (message) =>
        message.type === "room_state" &&
        message.started &&
        message.players.find((player) => player.id === "two")?.health === 0 &&
        message.players.find((player) => player.id === "late")?.isCursed === true,
    );
    expect(continuing).toMatchObject({ started: true });
    late.send({ type: "leave_game" });
    const rematchResult = await second.next(gameOver);
    expect(rematchResult).toEqual(await late.next(gameOver));
    expect(rematchResult).toMatchObject({
      entries: [{ type: "game_over", winner: null }],
    });
    await late.close();
    await second.close();
    const next = connect("next");
    await next.next(stateWith(1, false));
    await next.close();
  }, 15000);

  it("rejoins a disconnected player as a spectator while the match continues", async () => {
    const connect = (id: string) => {
      const client = new TestClient(`${url}?_pk=${id}`);
      clients.push(client);
      return client;
    };
    const first = connect("rejoin-one");
    const second = connect("rejoin-two");
    const third = connect("rejoin-three");
    const threePlayers = (message: ServerMessage) =>
      message.type === "room_state" && message.players.length === 3;
    await Promise.all([first, second, third].map((client) => client.next(threePlayers)));
    for (const client of [first, second, third]) client.send({ type: "toggle_ready" });
    await first.next(
      (message) =>
        message.type === "room_state" &&
        message.players.length === 3 &&
        message.players.every((player) => player.ready),
    );
    first.send({ type: "start" });
    await second.next((message) => message.type === "room_state" && message.started);
    await first.close();
    await second.next(
      (message) => message.type === "room_state" && message.started && message.players.length === 2,
    );
    const rejoined = connect("rejoin-one");
    const state = await rejoined.next(
      (message) => message.type === "room_state" && message.started && message.players.length === 3,
    );
    if (state.type !== "room_state") throw new Error("Missing spectator state");
    expect(state.players.find((player) => player.id === "rejoin-one")).toMatchObject({
      health: 0,
      position: null,
      isCursed: false,
    });
    expect(state.players.filter((player) => player.health > 0)).toHaveLength(2);
    await Promise.all([rejoined.close(), second.close(), third.close()]);
  }, 15000);

  it("sends equivalent full and compact states to mixed clients, including a late spectator", async () => {
    const connect = (id: string, version?: string) => {
      const client = new TestClient(`${url}?_pk=${id}${version ? `&snapshot=${version}` : ""}`);
      clients.push(client);
      return client;
    };
    const fullWith = (count: number, started: boolean) => (message: ServerMessage) =>
      message.type === "room_state" && message.connections === count && message.started === started;
    const playersById = new Map([
      ["mixed-one", connect("mixed-one")],
      ["mixed-two", connect("mixed-two", "2")],
      ["mixed-three", connect("mixed-three", "unrecognized")],
      ["mixed-four", connect("mixed-four", "2")],
    ]);
    const players = [...playersById.values()];
    await Promise.all(players.map((client) => client.next(fullWith(4, false))));
    for (const client of players) client.send({ type: "toggle_ready" });
    await players[0].next(
      (message) => message.type === "room_state" && message.players.every((player) => player.ready),
    );
    players[0].send({ type: "start" });
    const starts = await Promise.all(players.map((client) => client.next(fullWith(4, true))));
    const first = starts[0];
    if (first.type !== "room_state") throw new Error("Missing initial full snapshot");
    expect(starts.every((state) => JSON.stringify(state) === JSON.stringify(first))).toBe(true);
    for (const player of first.players) {
      expect(PLAYER_SKINS).toContain(player.skin);
      const client = playersById.get(player.id);
      const position = player.position;
      if (!client || !position) throw new Error("Missing player");
      client.send({ type: "move", x: position.x < 320 ? -1 : 1, y: position.y < 200 ? -1 : 1 });
    }

    const live = (message: ServerMessage) =>
      message.type === "room_tick" || (message.type === "room_state" && message.started);
    let compactCount = 0;
    let previous = first;
    await repeatSequentially(10, async () => {
      const [legacy, compact, unknown, otherCompact] = await Promise.all(
        players.map((client) => client.next(live)),
      );
      expect(legacy.type).toBe("room_state");
      expect(unknown).toEqual(legacy);
      expect(otherCompact).toEqual(compact);
      if (compact.type === "room_tick") {
        expect(compact.players.every((player) => !("skin" in player))).toBe(true);
        expect(compact.matchElapsedMs).toBeGreaterThan(first.matchElapsedMs ?? 0);
        expect(applyRoomTick(previous, compact)).toEqual(legacy);
        compactCount++;
      } else {
        expect(compact).toEqual(legacy);
        if (legacy.type !== "room_state") throw new Error("Missing legacy update");
        previous = legacy;
      }
    });
    expect(compactCount).toBeGreaterThan(0);
    const late = connect("mixed-late", "2");
    const joined = await late.next(live);
    if (joined.type !== "room_state") throw new Error("Late spectator did not receive a baseline");
    expect(joined.connections).toBe(5);
    expect(joined.matchElapsedMs).toBeGreaterThan(first.matchElapsedMs ?? 0);
    expect(joined.players.find((player) => player.id === "mixed-late")).toMatchObject({
      health: 0,
      position: null,
    });
    expect(await players[1].next(fullWith(5, true))).toEqual(joined);
    await Promise.all([...players, late].map((client) => client.close()));
  }, 15000);

  it("holds the simulation until every delta player has drawn the arena", async () => {
    const alice = new TestClient(`${url}-READY?_pk=alice&snapshot=3`);
    const blake = new TestClient(`${url}-READY?_pk=blake&snapshot=3`);
    clients.push(alice, blake);
    const joined = (m: ServerMessage) => m.type === "room_state" && m.connections === 2;
    await Promise.all([alice.next(joined), blake.next(joined)]);
    alice.send({ type: "set_game_mode", gameMode: "zombies" });
    alice.send({ type: "toggle_ready" });
    blake.send({ type: "toggle_ready" });
    await alice.next(
      (m) => joined(m) && m.type === "room_state" && m.players.every((p) => p.ready),
    );
    alice.send({ type: "start" });
    const preparing = (m: ServerMessage) => m.type === "room_state" && m.started;
    const [spawn] = await Promise.all([alice.next(preparing), blake.next(preparing)]);
    if (spawn.type !== "room_state") throw new Error("Missing spawn frame");
    expect(spawn.matchElapsedMs).toBeUndefined();
    expect(spawn.arenaStartId).toBeGreaterThan(0);
    alice.send({ type: "arena_ready", startId: spawn.arenaStartId });
    await new Promise((resolve) => setTimeout(resolve, 150));
    alice.send({ type: "resync" });
    expect(await alice.next(preparing)).toEqual(spawn);
    blake.send({ type: "arena_ready", startId: spawn.arenaStartId });
    await Promise.all([
      alice.next((m) => m.type === "match_live"),
      blake.next((m) => m.type === "match_live"),
    ]);
    const aliceIndex = spawn.players.findIndex((player) => player.id === "alice");
    const alicePosition = spawn.players[aliceIndex]?.position;
    if (!alicePosition) throw new Error("Missing Alice's spawn position");
    alice.send({ type: "move", x: alicePosition.x < 320 ? 1 : -1, y: 0 });
    const { before, delta } = await nextDelta(alice, preparing, {
      ...spawn,
      matchElapsedMs: 0,
      matchTick: 0,
    });
    if (delta.type !== "d") throw new Error("Missing movement frame");
    expect(delta.p?.some(([index]) => index === aliceIndex)).toBe(true);
    const state = applyRoomDelta(before, delta);
    expect(state?.players[aliceIndex].position).not.toEqual(before.players[aliceIndex].position);
    alice.send({ type: "resync" });
    const resynced = await alice.next(preparing);
    expect(resynced).toMatchObject({
      matchTick: expect.any(Number),
      players: spawn.players.map(({ id }) => ({ id })),
    });
    await Promise.all([alice.close(), blake.close()]);
  });

  it("cancels a pending hunt when a participant leaves without recording a forfeit", async () => {
    const client = new TestClient(`${url}-CANCEL?_pk=cancel-start&snapshot=3&feed=1`);
    clients.push(client);
    await client.next((m) => m.type === "room_state");
    client.send({ type: "toggle_ready" });
    await client.next((m) => m.type === "room_state" && m.players[0].ready);
    client.send({ type: "start" });
    await client.next((m) => m.type === "room_state" && m.started);
    client.send({ type: "leave_game" });
    const state = await client.next((m) => m.type === "room_state" && !m.started);
    expect(state).toMatchObject({ players: [{ health: 1, position: null }] });
    expect(await client.next((m) => m.type === "error" || m.type === "match_feed")).toMatchObject({
      type: "error",
      message: "Match start cancelled by a player.",
    });
    await client.close();
  });
});
