import type { Connection } from "partyserver";
import { afterEach, describe, expect, it, vi } from "vitest";

// Most tests exercise live play, so they skip the pause before each level.
const intermission = vi.hoisted(() => ({ ms: 0 }));
vi.mock("../shared/levelIntro", () => ({
  get LEVEL_INTERMISSION_MS() {
    return intermission.ms;
  },
}));

vi.mock("partyserver", () => ({
  Server: class {
    getConnections() {
      return [];
    }
    broadcast() {}
  },
  routePartykitRequest: vi.fn().mockResolvedValue(null),
}));

import {
  ARENA_HEIGHT,
  ARENA_PLAY_INSET,
  ARENA_WIDTH,
  COLLISION_OVERLAP,
  TICK_SECONDS,
  type Position,
} from "../shared/arena";
import { addCharacterMod, DEFAULT_CHARACTER_SIZE } from "../shared/character";
import * as enemySimulation from "../shared/enemy";
import { ENEMY_RADIUS } from "../shared/enemy";
import * as gameSimulation from "../shared/game";
import { DEFAULT_GAME_CONFIG } from "../shared/game";
import { zombies } from "../shared/games";
import { createArenaMods, MOD_RADIUS } from "../shared/mod";
import { advancePlayer, PLAYER_RADIUS, PLAYER_SPEED } from "../shared/player";
import { PLAYER_SKINS, type PlayerSkin } from "../shared/playerSkins";
import type { GameMode } from "../shared/protocol";
import {
  applyRoomDelta,
  applyRoomTick,
  MATCH_FEED_LIMIT,
  ServerMessageSchema,
} from "../shared/protocol";
import { every, ish, repeat } from "../shared/util";
import app from "./index";
import { GameRoom } from "./room";

const DEFAULT_ENEMY_VELOCITY = 45;
const PICKUP_OFFSET = 20;
const FEED_CONTEXT = { request: new Request("https://example.test/room?feed=1") };
const IMMEDIATE_ENEMIES = repeat(5, () => ({
  name: "golem",
  velocity: ish(50),
  acceleration: ish(2.5),
}));

function useImmediateEnemies(mods = DEFAULT_GAME_CONFIG.mods) {
  const { createGame, restoreGame } = gameSimulation;
  const config = { ...DEFAULT_GAME_CONFIG, enemies: IMMEDIATE_ENEMIES, mods };
  vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) =>
    createGame(players, rng, config),
  );
  vi.spyOn(gameSimulation, "restoreGame").mockImplementation((players, multiplayer, rng) =>
    restoreGame(players, multiplayer, rng, config),
  );
}

type State = {
  name: string;
  skin?: PlayerSkin;
  ready: boolean;
  gameMode?: GameMode;
  isCursed: boolean;
  position: Position | null;
  velocity?: number;
  health: number;
  matchStartedAt?: number;
  matchFeed?: boolean;
};

function makeConnection(id: string) {
  let state: State | null = null;
  const connection = {
    id,
    get state() {
      return state;
    },
    setState(value: State | ((previous: State | null) => State) | null) {
      state = typeof value === "function" ? value(state) : value;
      return state;
    },
  } as Connection<State>;
  connection.send = vi.fn();
  connection.close = vi.fn();
  return connection;
}

function lastMessage(player: Connection<State>) {
  return ServerMessageSchema.parse(JSON.parse(String(vi.mocked(player.send).mock.lastCall?.[0])));
}

// e.g. selectZombies(room, player) after room.onConnect(player), before starting.
function selectZombies(room: GameRoom, player: Connection<State>) {
  room.onMessage(player, JSON.stringify({ type: "set_game_mode", gameMode: "zombies" }));
}

function expectGameOverFeed(player: Connection<State>, winner: string | null | undefined) {
  expect(lastMessage(player)).toEqual({
    type: "match_feed",
    entries: [{ id: expect.any(Number), type: "game_over", winner }],
  });
}

function ticksUntilEnemyHit(enemy: Position, player: Position) {
  const { halfHeight, radius } = enemySimulation.enemyCollisionShape(DEFAULT_CHARACTER_SIZE);
  const distance = Math.hypot(
    enemy.x - player.x,
    Math.max(0, Math.abs(enemy.y - player.y) - (halfHeight - radius)),
  );
  const hitRange = PLAYER_RADIUS + ENEMY_RADIUS - COLLISION_OVERLAP;
  return Math.max(1, Math.ceil((distance - hitRange) / (DEFAULT_ENEMY_VELOCITY * TICK_SECONDS)));
}

function advanceEnemyToHit(enemy: Position, player: Position) {
  const ticks = ticksUntilEnemyHit(enemy, player);
  for (let tick = 0; tick < ticks; tick++) vi.advanceTimersToNextTimer();
}

function stopEnemyPursuit() {
  const advanceEnemies = enemySimulation.advanceEnemies;
  vi.spyOn(enemySimulation, "advanceEnemies").mockImplementation(
    (enemies, players, _cursedPlayerId, dt) => advanceEnemies(enemies, players, null, dt),
  );
}

function arrangeHastePickup(collector: "player" | "enemy") {
  const { createGame } = gameSimulation;
  vi.spyOn(gameSimulation, "createGame").mockImplementationOnce((players) => {
    const game = createGame(players, () => 0.5, { enemies: [], mods: [] });
    const player = game.activePlayers.values().next().value;
    if (!player) throw new Error("Missing pickup test player");
    const { x, y } = player.position;
    const enemies =
      collector === "player"
        ? []
        : [
            {
              size: 24,
              id: "enemy-1",
              name: "golem",
              position: { x: x - 100, y },
              velocity: 50,
              acceleration: 0,
              magnetism: 0,
              visible: true,
              mods: [],
            },
          ];
    const pickupX = (enemies[0]?.position.x ?? x) + PICKUP_OFFSET;
    return {
      ...game,
      enemies,
      arenaMods: [
        {
          id: "mod-1",
          name: "haste",
          velocity: 50,
          time: 10,
          position: { x: pickupX, y },
        },
      ],
    };
  });
}

describe("worker", () => {
  afterEach(() => {
    intermission.ms = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("returns Cloudflare from /api/", async () => {
    const res = await app.request("/api/");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: "Cloudflare" });
  });

  describe("room players", () => {
    it("holds play and the level clock for a pause before every level", () => {
      vi.useFakeTimers();
      intermission.ms = 3000;
      const { createGame } = gameSimulation;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, random) =>
        createGame(players, random, { duration: 1, enemies: [], mods: [] }),
      );
      const advance = vi.spyOn(gameSimulation, "advanceGame");
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      room.onConnect(player);
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      const resync = () => {
        room.onMessage(player, JSON.stringify({ type: "resync" }));
        return lastMessage(player);
      };
      expect(resync()).toMatchObject({ level: 1, levelStartedAtMs: 3000 });

      vi.advanceTimersByTime(2950);
      expect(advance).not.toHaveBeenCalled();
      vi.advanceTimersByTime(100);
      expect(advance).toHaveBeenCalled();

      vi.advanceTimersByTime(1000);
      expect(resync()).toMatchObject({ level: 2 });
      advance.mockClear();
      vi.advanceTimersByTime(2900);
      expect(advance).not.toHaveBeenCalled();
      vi.advanceTimersByTime(200);
      expect(advance).toHaveBeenCalled();
      room.onClose(player);
    });

    it("starts, restores, and completes the selected tutorial", () => {
      vi.useFakeTimers();
      vi.spyOn(enemySimulation, "advanceEnemies").mockImplementation((enemies) => ({
        enemies: [...enemies],
        hits: [],
      }));
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      room.onConnect(player);
      room.onMessage(player, JSON.stringify({ type: "set_game_mode", gameMode: "tutorial" }));
      const restoredLobby = new GameRoom({} as DurableObjectState, {} as Env);
      vi.spyOn(restoredLobby, "getConnections").mockReturnValue([player]);
      restoredLobby.onStart();
      restoredLobby.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      restoredLobby.onMessage(player, JSON.stringify({ type: "start" }));
      restoredLobby.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({
        started: true,
        gameMode: "tutorial",
        level: 1,
        levelDuration: 10,
        enemies: [],
        arenaMods: expect.arrayContaining([expect.objectContaining({ name: "haste" })]),
      });
      vi.advanceTimersByTime(20_035);
      restoredLobby.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({
        started: true,
        gameMode: "tutorial",
        level: 3,
        arenaMods: expect.arrayContaining([expect.objectContaining({ name: "life" })]),
      });
      const restoredAt = Date.now();
      vi.clearAllTimers();
      vi.setSystemTime(restoredAt);

      const restoredMatch = new GameRoom({} as DurableObjectState, {} as Env);
      vi.spyOn(restoredMatch, "getConnections").mockReturnValue([player]);
      restoredMatch.onStart();
      restoredMatch.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({
        started: true,
        gameMode: "tutorial",
        level: 3,
        arenaMods: expect.arrayContaining([expect.objectContaining({ name: "life" })]),
      });
      for (let level = 4; level <= 8; level++) {
        vi.advanceTimersByTime(10_050);
        restoredMatch.onMessage(player, JSON.stringify({ type: "resync" }));
        expect(lastMessage(player)).toMatchObject({ started: true, gameMode: "tutorial", level });
      }
      restoredMatch.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({
        started: true,
        gameMode: "tutorial",
        level: 8,
        arenaMods: expect.arrayContaining([expect.objectContaining({ name: "disorientation" })]),
      });
      vi.advanceTimersByTime(10_035);
      restoredMatch.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({ started: false, gameMode: "tutorial" });
      expect(vi.getTimerCount()).toBe(0);
    });

    it("advances party rounds at the last survivor and keeps forfeits and spectators out", () => {
      vi.useFakeTimers();
      const advance = vi
        .spyOn(enemySimulation, "advanceEnemies")
        .mockImplementation((enemies) => ({ enemies: [...enemies], hits: [] }));
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const [first, forfeited, last, spectator] = ["one", "two", "three", "spectator"].map(
        makeConnection,
      );
      const connections = vi
        .spyOn(room, "getConnections")
        .mockReturnValue([first, forfeited, last]);
      for (const player of [first, forfeited, last]) room.onConnect(player);
      room.onMessage(first, JSON.stringify({ type: "set_game_mode", gameMode: "party" }));
      for (const player of [first, forfeited, last]) {
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      }
      room.onMessage(first, JSON.stringify({ type: "start" }));
      connections.mockReturnValue([first, forfeited, last, spectator]);
      room.onConnect(spectator);
      const eliminate = (id: string) => {
        advance.mockImplementationOnce((enemies, players) => ({
          enemies: [...enemies],
          hits: players
            .filter((player) => player.id === id)
            .map((player) => ({ id, enemyPosition: player.position })),
        }));
        vi.advanceTimersToNextTimer();
      };
      eliminate("one");
      room.onMessage(last, JSON.stringify({ type: "resync" }));
      expect(lastMessage(last)).toMatchObject({
        level: 1,
        players: [{ health: 0 }, { health: 1 }, { health: 1 }, { health: 0 }],
      });
      // Forfeiting leaves one player standing, who wins the round.
      room.onMessage(forfeited, JSON.stringify({ type: "leave_game" }));
      room.onMessage(first, JSON.stringify({ type: "resync" }));
      expect(lastMessage(first)).toMatchObject({
        started: true,
        level: 2,
        players: [{ health: 1, crowns: 0 }, { health: 0 }, { health: 1, crowns: 1 }, { health: 0 }],
      });
      eliminate("one");
      room.onMessage(first, JSON.stringify({ type: "resync" }));
      expect(lastMessage(first)).toMatchObject({
        level: 3,
        players: [{ crowns: 0 }, {}, { crowns: 2 }, {}],
      });
      eliminate("three");
      room.onMessage(first, JSON.stringify({ type: "resync" }));
      expect(lastMessage(first)).toMatchObject({
        started: true,
        level: 4,
        players: [{ health: 1, crowns: 1 }, { health: 0 }, { health: 1, crowns: 2 }, { health: 0 }],
      });
      room.onMessage(first, JSON.stringify({ type: "leave_game" }));
      room.onMessage(last, JSON.stringify({ type: "leave_game" }));
      expect(vi.getTimerCount()).toBe(0);
    });

    it("ends the party after Capture the Flag and crowns its winner", () => {
      vi.useFakeTimers();
      vi.spyOn(enemySimulation, "advanceEnemies").mockImplementation((enemies) => ({
        enemies: [...enemies],
        hits: [],
      }));
      const { createGame } = gameSimulation;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) =>
        createGame(players, rng, {
          enemies: [],
          mods: [],
          duration: 2,
          captureTheFlag: true,
        }),
      );
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      room.onConnect(player, FEED_CONTEXT);
      room.onMessage(player, JSON.stringify({ type: "set_game_mode", gameMode: "party" }));
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));

      // Each of the five earlier levels is replaced by a short Capture the Flag round.
      for (let level = 1; level < 6; level++) vi.advanceTimersByTime(2_035);
      room.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({ started: true, level: 6 });
      vi.mocked(player.send).mockClear();
      vi.advanceTimersByTime(2_035);

      const messages = vi
        .mocked(player.send)
        .mock.calls.map(([data]) => ServerMessageSchema.parse(JSON.parse(String(data))));
      const entries = messages.flatMap((message) =>
        message.type === "match_feed" ? message.entries : [],
      );
      const name = player.state?.name;
      expect(entries).toContainEqual(
        expect.objectContaining({ type: "round_won", name, flagSeconds: 2 }),
      );
      expect(entries).toContainEqual(
        expect.objectContaining({ type: "game_over", winner: name, crowns: 6 }),
      );
      room.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({ started: false, players: [{ crowns: 6 }] });
      expect(vi.getTimerCount()).toBe(0);
    });

    it("plays the lobby-configured Free Play rounds and restores their settings", () => {
      vi.useFakeTimers();
      vi.spyOn(enemySimulation, "advanceEnemies").mockImplementation((enemies) => ({
        enemies: [...enemies],
        hits: [],
      }));
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      room.onConnect(player, FEED_CONTEXT);
      const settings = {
        rounds: 2,
        duration: 5,
        modInterval: null,
        enemyInterval: null,
        enemyVelocity: 150,
        enemyAcceleration: 5,
      };
      room.onMessage(player, JSON.stringify({ type: "set_game_mode", gameMode: "freeplay" }));
      room.onMessage(player, JSON.stringify({ type: "set_free_play", settings }));

      const restored = new GameRoom({} as DurableObjectState, {} as Env);
      vi.spyOn(restored, "getConnections").mockReturnValue([player]);
      restored.onStart();
      restored.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      restored.onMessage(player, JSON.stringify({ type: "start" }));
      restored.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({
        freePlay: settings,
        level: 1,
        levelDuration: 5,
        enemies: [{ acceleration: 5 }],
        arenaMods: [],
      });
      restored.onMessage(player, JSON.stringify({ type: "set_free_play", settings }));
      expect(lastMessage(player)).toMatchObject({ type: "error" });

      vi.advanceTimersByTime(5_035);
      restored.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({ level: 2, players: [{ crowns: 1 }] });
      vi.advanceTimersByTime(5_035);
      restored.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({ started: false, players: [{ crowns: 2 }] });
      expect(vi.getTimerCount()).toBe(0);
    });

    it("shares the selected mode and restores party progression after a room restart", () => {
      vi.useFakeTimers();
      vi.spyOn(enemySimulation, "advanceEnemies").mockImplementation((enemies) => ({
        enemies: [...enemies],
        hits: [],
      }));
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const players = [makeConnection("one"), makeConnection("two")];
      vi.spyOn(room, "getConnections").mockReturnValue(players);
      const broadcast = vi.spyOn(room, "broadcast");
      for (const player of players) room.onConnect(player);
      room.onMessage(players[1], JSON.stringify({ type: "set_game_mode", gameMode: "party" }));
      expect(players.map((player) => player.state?.gameMode)).toEqual(["party", "party"]);
      expect(JSON.parse(String(broadcast.mock.lastCall?.[0]))).toMatchObject({
        started: false,
        gameMode: "party",
      });

      const restoredLobby = new GameRoom({} as DurableObjectState, {} as Env);
      vi.spyOn(restoredLobby, "getConnections").mockReturnValue(players);
      restoredLobby.onStart();
      for (const player of players) {
        restoredLobby.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      }
      restoredLobby.onMessage(players[0], JSON.stringify({ type: "start" }));
      restoredLobby.onMessage(players[0], JSON.stringify({ type: "resync" }));
      expect(lastMessage(players[0])).toMatchObject({
        gameMode: "party",
        level: 1,
        levelName: "Mine Field",
        enemies: [{ name: "ogre" }],
      });
      expect(lastMessage(players[0])).not.toHaveProperty("levelDuration");
      restoredLobby.onMessage(
        players[1],
        JSON.stringify({ type: "set_game_mode", gameMode: "zombies" }),
      );
      expect(lastMessage(players[1])).toEqual({
        type: "error",
        message: "Game mode cannot be changed after the room starts.",
      });
      vi.advanceTimersByTime(30_035);
      restoredLobby.onMessage(players[0], JSON.stringify({ type: "resync" }));
      expect(lastMessage(players[0])).toMatchObject({ gameMode: "party", level: 1 });
      vi.mocked(enemySimulation.advanceEnemies).mockImplementationOnce((enemies, active) => ({
        enemies: [...enemies],
        hits: active.map(({ id, position }) => ({ id, enemyPosition: position })),
      }));
      vi.advanceTimersToNextTimer();
      restoredLobby.onMessage(players[0], JSON.stringify({ type: "resync" }));
      expect(lastMessage(players[0])).toMatchObject({
        gameMode: "party",
        level: 2,
        enemies: [{ name: "golem-2" }],
        players: [{ health: 1 }, { health: 1 }],
      });
      vi.clearAllTimers();

      const restoredMatch = new GameRoom({} as DurableObjectState, {} as Env);
      vi.spyOn(restoredMatch, "getConnections").mockReturnValue(players);
      restoredMatch.onStart();
      restoredMatch.onMessage(players[0], JSON.stringify({ type: "resync" }));
      expect(lastMessage(players[0])).toMatchObject({
        gameMode: "party",
        level: 2,
        enemies: [{ name: "golem-2" }],
      });
      for (const player of players) {
        restoredMatch.onMessage(player, JSON.stringify({ type: "leave_game" }));
      }
      expect(vi.getTimerCount()).toBe(0);
      restoredMatch.onMessage(
        players[0],
        JSON.stringify({ type: "set_game_mode", gameMode: "zombies" }),
      );
      for (const player of players) {
        restoredMatch.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      }
      restoredMatch.onMessage(players[0], JSON.stringify({ type: "start" }));
      restoredMatch.onMessage(players[0], JSON.stringify({ type: "resync" }));
      expect(lastMessage(players[0])).toMatchObject({
        gameMode: "zombies",
        level: 1,
        levelDuration: 20,
        enemies: [{ name: "zombie-1" }],
      });
      for (const player of players) {
        restoredMatch.onMessage(player, JSON.stringify({ type: "leave_game" }));
      }
      expect(vi.getTimerCount()).toBe(0);
    });

    it("gives each Zombies room an independent lazy round sequence", () => {
      vi.useFakeTimers();
      vi.spyOn(enemySimulation, "advanceEnemies").mockImplementation((enemies) => ({
        enemies: [...enemies],
        hits: [],
      }));
      const firstRoom = new GameRoom({} as DurableObjectState, {} as Env);
      const secondRoom = new GameRoom({} as DurableObjectState, {} as Env);
      const first = makeConnection("one");
      const second = makeConnection("two");
      const start = (room: GameRoom, player: Connection<State>) => {
        vi.spyOn(room, "getConnections").mockReturnValue([player]);
        room.onConnect(player);
        selectZombies(room, player);
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
        room.onMessage(player, JSON.stringify({ type: "start" }));
      };
      const snapshot = (room: GameRoom, player: Connection<State>) => {
        room.onMessage(player, JSON.stringify({ type: "resync" }));
        const state = lastMessage(player);
        if (state.type !== "room_state") throw new Error("Missing zombie room snapshot");
        return state;
      };
      start(firstRoom, first);
      const initial = snapshot(firstRoom, first);
      expect(initial).toMatchObject({
        started: true,
        level: 1,
        levelDuration: 20,
        enemies: [{ name: "zombie-1" }],
      });
      expect(initial.enemies).toHaveLength(1);
      vi.advanceTimersByTime(20_035);
      expect(snapshot(firstRoom, first).enemies).toHaveLength(4);
      start(secondRoom, second);
      expect(snapshot(secondRoom, second).enemies).toHaveLength(1);
      vi.advanceTimersByTime(20_035);
      expect(snapshot(firstRoom, first)).toMatchObject({ level: 3 });
      expect(snapshot(firstRoom, first).enemies).toHaveLength(9);
      expect(snapshot(secondRoom, second)).toMatchObject({ level: 2 });
      expect(snapshot(secondRoom, second).enemies).toHaveLength(4);
      firstRoom.onMessage(first, JSON.stringify({ type: "leave_game" }));
      secondRoom.onMessage(second, JSON.stringify({ type: "leave_game" }));
      expect(vi.getTimerCount()).toBe(0);
    });

    it("advances timed solo survival rounds but ends the match when the player is out", () => {
      vi.useFakeTimers();
      const first = zombies()[Symbol.iterator]().next();
      if (first.done) throw new Error("Missing zombie round");
      const create = gameSimulation.createGame;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) =>
        create(players, rng, { ...first.value, duration: 1, enemies: [], mods: [] }),
      );
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      room.onConnect(player, FEED_CONTEXT);
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      vi.advanceTimersByTime(1000);
      room.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({ started: true, level: 2 });
      room.onMessage(player, JSON.stringify({ type: "leave_game" }));
      expectGameOverFeed(player, null);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("advances the last survivor through multiple levels without reviving eliminated players", () => {
      vi.useFakeTimers();
      const first = zombies()[Symbol.iterator]().next();
      if (first.done) throw new Error("Missing zombie round");
      const create = gameSimulation.createGame;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) =>
        create(players, rng, { ...first.value, enemies: [], mods: [] }),
      );
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const players = [makeConnection("one"), makeConnection("two")];
      vi.spyOn(room, "getConnections").mockReturnValue(players);
      const broadcast = vi.spyOn(room, "broadcast");
      for (const player of players) {
        room.onConnect(player, FEED_CONTEXT);
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      }
      selectZombies(room, players[0]);
      room.onMessage(players[0], JSON.stringify({ type: "start" }));
      vi.spyOn(enemySimulation, "advanceEnemies").mockImplementationOnce((enemies, active) => ({
        enemies: [...enemies],
        hits: active
          .filter(({ id }) => id === "one")
          .map(({ id, position }) => ({ id, enemyPosition: position })),
      }));
      vi.advanceTimersToNextTimer();
      let state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      expect(state).toMatchObject({
        started: true,
        level: 1,
        players: [
          { health: 0, position: null },
          { health: 1, isCursed: true },
        ],
      });
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(40_070);
      room.onMessage(players[1], JSON.stringify({ type: "resync" }));
      state = lastMessage(players[1]);
      expect(state).toMatchObject({
        started: true,
        level: 3,
        players: [
          { health: 0, position: null },
          { health: 1, isCursed: true },
        ],
      });
      expect(players[0].state?.health).toBe(0);
      expect(players[0].state?.position).toBeNull();
      vi.spyOn(enemySimulation, "advanceEnemies").mockImplementationOnce((enemies, active) => ({
        enemies: [...enemies],
        hits: active.map(({ id, position }) => ({ id, enemyPosition: position })),
      }));
      vi.advanceTimersToNextTimer();
      expectGameOverFeed(players[1], null);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("announces enemies present at match start and after restoration", () => {
      useImmediateEnemies();
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      room.onConnect(player, FEED_CONTEXT);
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      expect(lastMessage(player)).toEqual({
        type: "match_feed",
        entries: Array.from(IMMEDIATE_ENEMIES, (_, index) => ({
          id: index + 2,
          type: "enemy_spawned",
          name: "golem",
        })),
      });
      room.onClose(player);

      const restored = new GameRoom({} as DurableObjectState, {} as Env);
      player.setState({
        name: "One",
        ready: true,
        isCursed: true,
        health: 1,
        position: { x: 100, y: 100 },
        matchFeed: true,
      });
      vi.spyOn(restored, "getConnections").mockReturnValue([player]);
      restored.onStart();
      expect(lastMessage(player)).toMatchObject({
        type: "match_feed",
        entries: [
          { type: "enemy_spawned", name: "golem" },
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.anything(),
        ],
      });
      restored.onClose(player);
    });

    it("broadcasts scheduled enemy rosters and stops spawning when the game ends", () => {
      vi.useFakeTimers();
      const { createGame } = gameSimulation;
      vi.spyOn(gameSimulation, "createGame").mockImplementationOnce((players, random) =>
        createGame(players, random, {
          enemies: [every(10, { name: "golem", velocity: 0, acceleration: 0 })],
          mods: [],
        }),
      );
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      const connections = vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player, {
        request: new Request("https://example.test/room?snapshot=3&feed=1"),
      });
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      room.onMessage(player, JSON.stringify({ type: "arena_ready", startId: 1 }));
      const writesAtStart = vi.spyOn(player, "setState");
      for (let tick = 0; tick < 299; tick++) vi.advanceTimersToNextTimer();
      expect(broadcast).not.toHaveBeenCalledWith(expect.stringContaining('"id":"enemy-1"'));
      vi.advanceTimersToNextTimer();
      const state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      expect(state.type).toBe("room_state");
      if (state.type !== "room_state") throw new Error("Missing roster snapshot");
      expect(state.enemies.map(({ id }) => id)).toEqual(["enemy-1"]);
      expect(lastMessage(player)).toEqual({
        type: "match_feed",
        entries: [{ id: 2, type: "enemy_spawned", name: "golem" }],
      });
      expect(writesAtStart).not.toHaveBeenCalled();
      for (let tick = 0; tick < 300; tick++) vi.advanceTimersToNextTimer();
      expect(lastMessage(player)).toEqual({
        type: "match_feed",
        entries: [{ id: 3, type: "enemy_spawned", name: "golem" }],
      });
      const spectator = makeConnection("late");
      connections.mockReturnValue([player, spectator]);
      room.onConnect(spectator, FEED_CONTEXT);
      expect(lastMessage(spectator)).toMatchObject({
        type: "match_feed",
        entries: [
          { id: 1, type: "player_cursed" },
          { id: 2, type: "enemy_spawned", name: "golem" },
          { id: 3, type: "enemy_spawned", name: "golem" },
        ],
      });
      room.onMessage(player, JSON.stringify({ type: "leave_game" }));
      expect(vi.getTimerCount()).toBe(0);
      const callsAfterEnd = broadcast.mock.calls.length;
      vi.advanceTimersByTime(20000);
      expect(broadcast).toHaveBeenCalledTimes(callsAfterEnd);
    });

    it("broadcasts players joining and excludes a closing connection", () => {
      useImmediateEnemies();
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const first = makeConnection("one");
      const second = makeConnection("two");
      const connections = vi.spyOn(room, "getConnections").mockReturnValue([first]);
      const broadcast = vi.spyOn(room, "broadcast");

      room.onConnect(first);
      const firstName = first.state?.name;
      const firstSkin = first.state!.skin;
      expect(firstName).toMatch(/^[a-z]+-[a-z]+$/);
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          gameMode: "party",
          started: false,
          connections: 1,
          arenaMods: [],
          enemies: [],
          players: [
            {
              size: 24,
              id: "one",
              name: firstName,
              skin: firstSkin,
              ready: false,
              isCursed: false,
              health: 1,
              velocity: PLAYER_SPEED,
              acceleration: 0,
              magnetism: 0,
              visible: true,
              mods: [],
              respawnVersion: 0,
              stamina: 100,
              exhaustion: 0,
              movementSpeed: 0,
              position: null,
            },
          ],
        }),
      );

      connections.mockReturnValue([first, second]);
      room.onConnect(second);
      const secondName = second.state?.name;
      const secondSkin = second.state!.skin;
      expect(secondName).toMatch(/^[a-z]+-[a-z]+$/);
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          gameMode: "party",
          started: false,
          connections: 2,
          arenaMods: [],
          enemies: [],
          players: [
            {
              size: 24,
              id: "one",
              name: firstName,
              skin: firstSkin,
              ready: false,
              isCursed: false,
              health: 1,
              velocity: PLAYER_SPEED,
              acceleration: 0,
              magnetism: 0,
              visible: true,
              mods: [],
              respawnVersion: 0,
              stamina: 100,
              exhaustion: 0,
              movementSpeed: 0,
              position: null,
            },
            {
              size: 24,
              id: "two",
              name: secondName,
              skin: secondSkin,
              ready: false,
              isCursed: false,
              health: 1,
              velocity: PLAYER_SPEED,
              acceleration: 0,
              magnetism: 0,
              visible: true,
              mods: [],
              respawnVersion: 0,
              stamina: 100,
              exhaustion: 0,
              movementSpeed: 0,
              position: null,
            },
          ],
        }),
      );

      room.onMessage(first, JSON.stringify({ type: "set_name", name: "  Alice  ", id: "two" }));
      expect(first.state).toEqual({
        name: "Alice",
        skin: firstSkin,
        ready: false,
        isCursed: false,
        position: null,
        velocity: PLAYER_SPEED,
        health: 1,
      });
      expect(second.state).toEqual({
        name: secondName,
        skin: secondSkin,
        ready: false,
        isCursed: false,
        position: null,
        velocity: PLAYER_SPEED,
        health: 1,
      });
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          gameMode: "party",
          started: false,
          connections: 2,
          arenaMods: [],
          enemies: [],
          players: [
            {
              size: 24,
              id: "one",
              name: "Alice",
              skin: firstSkin,
              ready: false,
              isCursed: false,
              health: 1,
              velocity: PLAYER_SPEED,
              acceleration: 0,
              magnetism: 0,
              visible: true,
              mods: [],
              respawnVersion: 0,
              stamina: 100,
              exhaustion: 0,
              movementSpeed: 0,
              position: null,
            },
            {
              size: 24,
              id: "two",
              name: secondName,
              skin: secondSkin,
              ready: false,
              isCursed: false,
              health: 1,
              velocity: PLAYER_SPEED,
              acceleration: 0,
              magnetism: 0,
              visible: true,
              mods: [],
              respawnVersion: 0,
              stamina: 100,
              exhaustion: 0,
              movementSpeed: 0,
              position: null,
            },
          ],
        }),
      );
      room.onMessage(first, JSON.stringify({ type: "toggle_ready" }));
      expect(first.state).toEqual({
        name: "Alice",
        skin: firstSkin,
        ready: true,
        isCursed: false,
        position: null,
        velocity: PLAYER_SPEED,
        health: 1,
      });
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          gameMode: "party",
          started: false,
          connections: 2,
          arenaMods: [],
          enemies: [],
          players: [
            {
              size: 24,
              id: "one",
              name: "Alice",
              skin: firstSkin,
              ready: true,
              isCursed: false,
              health: 1,
              velocity: PLAYER_SPEED,
              acceleration: 0,
              magnetism: 0,
              visible: true,
              mods: [],
              respawnVersion: 0,
              stamina: 100,
              exhaustion: 0,
              movementSpeed: 0,
              position: null,
            },
            {
              size: 24,
              id: "two",
              name: secondName,
              skin: secondSkin,
              ready: false,
              isCursed: false,
              health: 1,
              velocity: PLAYER_SPEED,
              acceleration: 0,
              magnetism: 0,
              visible: true,
              mods: [],
              respawnVersion: 0,
              stamina: 100,
              exhaustion: 0,
              movementSpeed: 0,
              position: null,
            },
          ],
        }),
      );
      room.onMessage(first, JSON.stringify({ type: "toggle_ready" }));
      expect(first.state).toEqual({
        name: "Alice",
        skin: firstSkin,
        ready: false,
        isCursed: false,
        position: null,
        velocity: PLAYER_SPEED,
        health: 1,
      });
      const broadcastCount = broadcast.mock.calls.length;
      room.onMessage(first, JSON.stringify({ type: "set_name", name: "  " }));
      expect(first.state).toEqual({
        name: "Alice",
        skin: firstSkin,
        ready: false,
        isCursed: false,
        position: null,
        velocity: PLAYER_SPEED,
        health: 1,
      });
      expect(broadcast).toHaveBeenCalledTimes(broadcastCount);
      expect(first.send).toHaveBeenCalledWith(
        JSON.stringify({ type: "error", message: "Invalid room message." }),
      );

      room.onMessage(first, JSON.stringify({ type: "toggle_ready" }));
      const beforeRejectedStart = broadcast.mock.calls.length;
      room.onMessage(first, JSON.stringify({ type: "start" }));
      expect(first.send).toHaveBeenLastCalledWith(
        JSON.stringify({ type: "error", message: "All players must be ready." }),
      );
      expect(broadcast).toHaveBeenCalledTimes(beforeRejectedStart);

      room.onMessage(second, JSON.stringify({ type: "toggle_ready" }));
      selectZombies(room, first);
      vi.spyOn(Math, "random").mockReturnValue(0);
      room.onMessage(first, JSON.stringify({ type: "start" }));
      const firstPosition = first.state?.position;
      const secondPosition = second.state?.position;
      for (const position of [firstPosition, secondPosition]) {
        expect(position?.x).toBeGreaterThanOrEqual(ARENA_PLAY_INSET + PLAYER_RADIUS);
        expect(position?.x).toBeLessThanOrEqual(ARENA_WIDTH - ARENA_PLAY_INSET - PLAYER_RADIUS);
        expect(position?.y).toBeGreaterThanOrEqual(ARENA_PLAY_INSET + PLAYER_RADIUS);
        expect(position?.y).toBeLessThanOrEqual(ARENA_HEIGHT - ARENA_PLAY_INSET - PLAYER_RADIUS);
      }
      expect(ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])))).toEqual({
        type: "room_state",
        gameMode: "zombies",
        started: true,
        level: 1,
        levelStartedAtMs: 0,
        matchElapsedMs: 0,
        matchTick: 0,
        connections: 2,
        arenaMods: createArenaMods(DEFAULT_GAME_CONFIG.mods, () => 0),
        enemies: Array.from(IMMEDIATE_ENEMIES, (_, index) => ({
          size: 24,
          id: `enemy-${index + 1}`,
          name: "golem",
          velocity: 45,
          acceleration: 2.25,
          magnetism: 0,
          visible: true,
          position: { x: expect.any(Number), y: expect.any(Number) },
          mods: [],
        })),
        players: [
          {
            size: 24,
            id: "one",
            name: "Alice",
            ready: true,
            isCursed: true,
            skin: firstSkin,
            health: 1,
            velocity: PLAYER_SPEED,
            acceleration: 0,
            magnetism: 0,
            visible: true,
            mods: [],
            respawnVersion: 0,
            stamina: 100,
            exhaustion: 0,
            movementSpeed: 0,
            position: firstPosition,
          },
          {
            size: 24,
            id: "two",
            name: secondName,
            ready: true,
            skin: secondSkin,
            isCursed: false,
            health: 1,
            velocity: PLAYER_SPEED,
            acceleration: 0,
            magnetism: 0,
            visible: true,
            mods: [],
            respawnVersion: 0,
            stamina: 100,
            exhaustion: 0,
            movementSpeed: 0,
            position: secondPosition,
          },
        ],
      });
      const afterStart = broadcast.mock.calls.length;
      room.onMessage(first, JSON.stringify({ type: "set_name", name: "Alice Again" }));
      room.onMessage(first, JSON.stringify({ type: "toggle_ready" }));
      expect(first.state?.name).toBe("Alice");
      expect(first.state?.ready).toBe(true);
      expect(first.send).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "error",
          message: "Player settings cannot be changed after the room starts.",
        }),
      );
      expect(broadcast).toHaveBeenCalledTimes(afterStart);
      expect(first.state?.position).toEqual(firstPosition);
      expect(second.state?.position).toEqual(secondPosition);

      const latePlayer = makeConnection("three");
      connections.mockReturnValue([first, second, latePlayer]);
      room.onConnect(latePlayer);
      expect(latePlayer.close).not.toHaveBeenCalled();
      expect(latePlayer.state).toMatchObject({
        ready: false,
        isCursed: false,
        health: 0,
        position: null,
      });
      const withSpectator = ServerMessageSchema.parse(
        JSON.parse(String(broadcast.mock.lastCall?.[0])),
      );
      if (withSpectator.type !== "room_state") throw new Error("Missing room state");
      expect(withSpectator.started).toBe(true);
      expect(withSpectator.players.find((player) => player.id === "three")?.health).toBe(0);
      room.onMessage(latePlayer, JSON.stringify({ type: "ping" }));
      expect(latePlayer.send).toHaveBeenLastCalledWith(
        JSON.stringify({ type: "pong", connections: 3 }),
      );
      room.onMessage(latePlayer, JSON.stringify({ type: "move", x: 1, y: 0 }));
      expect(latePlayer.send).toHaveBeenLastCalledWith(
        JSON.stringify({ type: "error", message: "Spectators cannot move." }),
      );
      room.onClose(latePlayer);
      connections.mockReturnValue([first, second]);

      room.onMessage(second, JSON.stringify({ type: "start" }));
      expect(second.send).toHaveBeenLastCalledWith(
        JSON.stringify({ type: "error", message: "Room has already started." }),
      );

      room.onClose(first);
      expect(
        ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0]))),
      ).toMatchObject({
        type: "room_state",
        gameMode: "zombies",
        started: true,
        level: 1,
        connections: 1,
        players: [{ id: "two", name: secondName, skin: secondSkin, isCursed: true, health: 1 }],
      });

      connections.mockReturnValue([second]);
      room.onClose(second);
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          gameMode: "party",
          started: false,
          connections: 0,
          arenaMods: [],
          enemies: [],
          players: [],
        }),
      );
      connections.mockReturnValue([first]);
      room.onConnect(first);
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          gameMode: "party",
          started: false,
          connections: 1,
          arenaMods: [],
          enemies: [],
          players: [
            {
              size: 24,
              id: "one",
              name: first.state?.name,
              skin: "forest-ranger-1",
              ready: false,
              isCursed: false,
              health: 1,
              velocity: PLAYER_SPEED,
              acceleration: 0,
              magnetism: 0,
              visible: true,
              mods: [],
              respawnVersion: 0,
              stamina: 100,
              exhaustion: 0,
              movementSpeed: 0,
              position: null,
            },
          ],
        }),
      );
    });

    it("times out arena preparation without starting or retaining a simulation timer", () => {
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player, { request: new Request("https://example.test/room?snapshot=3") });
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      expect(player.state?.position).toBeNull();
      const messages = broadcast.mock.calls.length;
      vi.advanceTimersByTime(4999);
      expect(broadcast).toHaveBeenCalledTimes(messages);
      vi.advanceTimersByTime(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(JSON.parse(String(broadcast.mock.lastCall?.[0]))).toMatchObject({
        type: "error",
        message: "Match start timed out waiting for players to draw the arena.",
      });
      room.onMessage(player, JSON.stringify({ type: "arena_ready", startId: 1 }));
      expect(vi.getTimerCount()).toBe(0);
    });

    it("sends sprint stamina changes even while recovering without movement", () => {
      vi.useFakeTimers();
      const createGame = gameSimulation.createGame;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) =>
        createGame(players, rng, { enemies: [], mods: [] }),
      );
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player);
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      room.onMessage(player, JSON.stringify({ type: "move", x: 1, y: 0, sprint: true }));
      vi.advanceTimersByTime(1000);
      const sprinted = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (sprinted.type !== "room_state" || !sprinted.players[0].position)
        throw new Error("Missing sprint snapshot");
      expect(sprinted.players[0].position.x).toBeCloseTo(470);
      expect(sprinted.players[0].stamina).toBeCloseTo(75);
      expect(sprinted.players[0].movementSpeed).toBe(150);
      room.onMessage(player, JSON.stringify({ type: "move", x: 0, y: 0, sprint: false }));
      vi.advanceTimersByTime(1000);
      const recovered = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (recovered.type !== "room_state") throw new Error("Missing recovery snapshot");
      expect(recovered.players[0].stamina).toBeCloseTo(95);
      expect(recovered.players[0].movementSpeed).toBe(0);
      expect(recovered.players[0].position).toEqual(sprinted.players[0].position);
      room.onClose(player);
    });

    it("broadcasts the exhausted speed and restores normal speed after recovery", () => {
      vi.useFakeTimers();
      const createGame = gameSimulation.createGame;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) => {
        const game = createGame(players, rng, { enemies: [], mods: [] });
        const player = game.activePlayers.get(players[0].id);
        if (!player) throw new Error("Missing player");
        return {
          ...game,
          activePlayers: new Map([[players[0].id, { ...player, stamina: 1 }]]),
        };
      });
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player);
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      if (!player.state) throw new Error("Missing connection state");
      player.setState({ ...player.state, velocity: 20 });
      room.onMessage(player, JSON.stringify({ type: "start" }));
      room.onMessage(player, JSON.stringify({ type: "move", x: 1, y: 0, sprint: true }));
      vi.advanceTimersByTime(100);
      const exhausted = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (exhausted.type !== "room_state" || !exhausted.players[0].position)
        throw new Error("Missing exhausted snapshot");
      expect(exhausted.players[0].position.x).toBeCloseTo(322.1);
      expect(exhausted.players[0].movementSpeed).toBe(15);
      expect(exhausted.players[0].velocity).toBe(20);
      room.onMessage(player, JSON.stringify({ type: "move", x: 1, y: 0, sprint: false }));
      vi.advanceTimersByTime(5000);
      const recovered = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (recovered.type !== "room_state") throw new Error("Missing recovery snapshot");
      expect(recovered.players[0].exhaustion).toBe(0);
      expect(recovered.players[0].movementSpeed).toBe(20);
      room.onClose(player);
    });

    it("updates mod countdowns while players and enemies are idle", () => {
      vi.useFakeTimers();
      const createGame = gameSimulation.createGame;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) => {
        const game = createGame(players, rng, { enemies: [], mods: [] });
        const player = game.activePlayers.get(players[0].id);
        if (!player) throw new Error("Missing player");
        return {
          ...game,
          activePlayers: new Map([
            [players[0].id, addCharacterMod(player, { name: "haste", velocity: 50, time: 2 })],
          ]),
        };
      });
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player, { request: new Request("https://example.test/room?snapshot=3") });
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      const opening = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (opening.type !== "room_state") throw new Error("Missing opening state");
      room.onMessage(player, JSON.stringify({ type: "arena_ready", startId: 1 }));
      vi.advanceTimersByTime(1000);
      const delta = lastMessage(player);
      if (delta.type !== "d") throw new Error("Missing idle countdown delta");
      const updated = applyRoomDelta({ ...opening, matchElapsedMs: 0, matchTick: 0 }, delta);
      expect(updated?.players[0].mods[0]).toMatchObject({ stacks: 1 });
      expect(updated?.players[0].mods[0].time).toBeCloseTo(1);
      vi.advanceTimersByTime(1000);
      const expired = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (expired.type !== "room_state") throw new Error("Missing expiration snapshot");
      expect(expired.players[0].mods).toEqual([]);
      const sends = vi.mocked(player.send).mock.calls.length;
      const broadcasts = broadcast.mock.calls.length;
      vi.advanceTimersByTime(1000);
      expect(player.send).toHaveBeenCalledTimes(sends);
      expect(broadcast).toHaveBeenCalledTimes(broadcasts);
      room.onClose(player);
    });

    it.each(["2", "3"])(
      "sends moving pickups to snapshot=%s clients without full broadcasts",
      (version) => {
        vi.useFakeTimers();
        const createGame = gameSimulation.createGame;
        vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) => {
          const game = createGame(players, rng, { enemies: [], mods: [] });
          const player = game.activePlayers.get(players[0].id);
          if (!player) throw new Error("Missing player");
          return {
            ...game,
            activePlayers: new Map([
              [
                players[0].id,
                addCharacterMod(player, { name: "magnetism", magnetism: 1, time: 10 }),
              ],
            ]),
            arenaMods: [
              {
                id: "pickup",
                name: "haste",
                velocity: 50,
                time: 10,
                position: { x: player.position.x + 50, y: player.position.y },
              },
            ],
          };
        });
        vi.spyOn(Math, "random").mockReturnValue(0.5);
        const room = new GameRoom({} as DurableObjectState, {} as Env);
        const player = makeConnection("one");
        vi.spyOn(room, "getConnections").mockReturnValue([player]);
        const broadcast = vi.spyOn(room, "broadcast");
        room.onConnect(player, {
          request: new Request(`https://example.test/room?snapshot=${version}`),
        });
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
        room.onMessage(player, JSON.stringify({ type: "start" }));
        const opening = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
        if (opening.type !== "room_state") throw new Error("Missing opening state");
        room.onMessage(player, JSON.stringify({ type: "arena_ready", startId: 1 }));
        broadcast.mockClear();
        vi.mocked(player.send).mockClear();
        vi.advanceTimersByTime(200);
        let updated: typeof opening = { ...opening, matchElapsedMs: 0, matchTick: 0 };
        let movementFrames = 0;
        for (const [raw] of vi.mocked(player.send).mock.calls) {
          const message = ServerMessageSchema.parse(JSON.parse(String(raw)));
          if (message.type !== "room_tick" && message.type !== "d") continue;
          if (message.m?.length) movementFrames++;
          const next =
            message.type === "d"
              ? applyRoomDelta(updated, message)
              : applyRoomTick(updated, message);
          if (!next) throw new Error("Could not apply pickup movement");
          updated = next;
        }
        expect(movementFrames).toBeGreaterThan(0);
        expect(updated.arenaMods[0].position.x).toBeLessThan(opening.arenaMods[0].position.x);
        expect(broadcast).not.toHaveBeenCalled();
        room.onClose(player);
      },
    );

    it("sends size-only sparse deltas for a stationary growing enemy", () => {
      vi.useFakeTimers();
      const createGame = gameSimulation.createGame;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) =>
        createGame(players, rng, {
          enemies: [{ name: "ogre", velocity: 0, acceleration: 0, growth: 4 }],
          mods: [],
        }),
      );
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player, { request: new Request("https://example.test/room?snapshot=3") });
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      const opening = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (opening.type !== "room_state") throw new Error("Missing opening state");
      room.onMessage(player, JSON.stringify({ type: "arena_ready", startId: 1 }));
      broadcast.mockClear();
      vi.mocked(player.send).mockClear();
      vi.advanceTimersByTime(100);
      let updated = { ...opening, matchElapsedMs: 0, matchTick: 0 };
      for (const [raw] of vi.mocked(player.send).mock.calls) {
        const message = ServerMessageSchema.parse(JSON.parse(String(raw)));
        if (message.type !== "d") continue;
        expect(message.es).toBeDefined();
        const next = applyRoomDelta(updated, message);
        if (!next) throw new Error("Could not apply size delta");
        updated = {
          ...next,
          matchElapsedMs: next.matchElapsedMs ?? 0,
          matchTick: next.matchTick ?? 0,
        };
      }
      expect(updated.enemies[0].size).toBeGreaterThan(opening.enemies[0].size);
      expect(broadcast).not.toHaveBeenCalled();
      room.onClose(player);
    });

    it("sends stamina-only sparse deltas while recovering in place", () => {
      vi.useFakeTimers();
      const createGame = gameSimulation.createGame;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) =>
        createGame(players, rng, { enemies: [], mods: [] }),
      );
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      room.onConnect(player, { request: new Request("https://example.test/room?snapshot=3") });
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      room.onMessage(player, JSON.stringify({ type: "arena_ready", startId: 1 }));
      room.onMessage(player, JSON.stringify({ type: "move", x: 1, y: 0, sprint: true }));
      vi.advanceTimersByTime(100);
      const sprinted = lastMessage(player);
      if (sprinted.type !== "d") throw new Error("Missing sprint delta");
      expect(sprinted.s?.[0][3]).toBe(150);
      room.onMessage(player, JSON.stringify({ type: "move", x: 0, y: 0, sprint: false }));
      vi.advanceTimersByTime(100);
      const delta = lastMessage(player);
      expect(delta.type).toBe("d");
      if (delta.type !== "d") throw new Error("Missing sparse delta");
      expect(delta.p).toBeUndefined();
      expect(delta.s?.[0][1]).toBeGreaterThan(97.5);
      expect(delta.s?.[0][3]).toBe(0);
      room.onClose(player);
    });

    it("moves only during a started match and stops its timer when the last player leaves", () => {
      useImmediateEnemies();
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      const setState = vi.spyOn(player, "setState");
      room.onConnect(player);
      expect(vi.getTimerCount()).toBe(0);
      room.onMessage(player, JSON.stringify({ type: "move", x: 1, y: 0 }));
      expect(player.send).not.toHaveBeenCalled();
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      if (!player.state) throw new Error("Missing player state");
      player.setState({ ...player.state, velocity: 60 });
      vi.spyOn(Math, "random")
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(0.75)
        .mockReturnValue(0.5);
      room.onMessage(player, JSON.stringify({ type: "start" }));
      const spawn = player.state?.position;
      expect(spawn).not.toBeNull();
      expect(vi.getTimerCount()).toBe(1);
      const writesAtStart = setState.mock.calls.length;
      vi.advanceTimersByTime(34);
      const idle = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      expect(idle.type === "room_state" && idle.players[0].position).toEqual(spawn);
      room.onMessage(player, JSON.stringify({ type: "move", x: 1, y: 0 }));
      vi.advanceTimersByTime(100);
      const moved = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (moved.type !== "room_state" || !moved.players[0].position || !spawn) {
        throw new Error("Missing movement snapshot");
      }
      expect(moved.players[0].position.x).toBeCloseTo(spawn.x + 6);
      expect(moved.players[0].position.y).toBe(spawn.y);
      expect(moved.players[0].velocity).toBe(60);
      expect(moved.enemies[0].velocity).toBeGreaterThan(DEFAULT_ENEMY_VELOCITY);
      expect(player.state?.position).toEqual(spawn);
      expect(setState).toHaveBeenCalledTimes(writesAtStart);

      room.onMessage(player, JSON.stringify({ type: "move", x: 0, y: 0 }));
      vi.advanceTimersByTime(100);
      const stopped = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      expect(stopped.type === "room_state" && stopped.players[0].position).toEqual(
        moved.players[0].position,
      );
      room.onClose(player);
      expect(vi.getTimerCount()).toBe(0);
      const broadcastsAfterClose = broadcast.mock.calls.length;
      vi.advanceTimersByTime(100);
      expect(broadcast).toHaveBeenCalledTimes(broadcastsAfterClose);
    });

    it("shares lobby character choices and preserves them through matches and rematches", () => {
      vi.useFakeTimers();
      const { createGame } = gameSimulation;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players) =>
        createGame(players, () => 0, { enemies: [], mods: [] }),
      );
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const players = [makeConnection("one"), makeConnection("two"), makeConnection("three")];
      const connections = vi.spyOn(room, "getConnections").mockReturnValue(players);
      const broadcast = vi.spyOn(room, "broadcast");
      for (const player of players) {
        room.onConnect(player);
        expect(PLAYER_SKINS).toContain(player.state?.skin);
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      }
      const skins = ["forest-ranger-1", "fallen-angel-1", "seer-3"];
      for (const [index, player] of players.entries()) {
        room.onMessage(player, JSON.stringify({ type: "set_skin", skin: skins[index], id: "two" }));
      }
      const lobby = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (lobby.type !== "room_state") throw new Error("Missing lobby state");
      expect(lobby.players.map((player) => player.skin)).toEqual(skins);
      room.onMessage(players[0], JSON.stringify({ type: "set_skin", skin: "unknown" }));
      expect(lastMessage(players[0])).toEqual({
        type: "error",
        message: "Invalid room message.",
      });
      expect(players[0].state?.skin).toBe(skins[0]);
      room.onMessage(players[0], JSON.stringify({ type: "start" }));
      expect(players.map((player) => player.state?.skin)).toEqual(skins);
      room.onMessage(players[0], JSON.stringify({ type: "set_skin", skin: "dark-oracle-3" }));
      expect(lastMessage(players[0])).toEqual({
        type: "error",
        message: "Player settings cannot be changed after the room starts.",
      });
      room.onMessage(players[0], JSON.stringify({ type: "move", x: 1, y: 0 }));
      vi.advanceTimersToNextTimer();
      const moved = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (moved.type !== "room_state") throw new Error("Missing movement state");
      expect(moved.players.map((player) => player.skin)).toEqual(skins);

      const spectator = makeConnection("late");
      const everyone = [...players, spectator];
      connections.mockReturnValue(everyone);
      room.onConnect(spectator);
      const joined = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (joined.type !== "room_state") throw new Error("Missing spectator state");
      expect(joined.players.slice(0, 3).map((player) => player.skin)).toEqual(skins);
      expect(PLAYER_SKINS).toContain(joined.players[3].skin);
      room.onMessage(players[0], JSON.stringify({ type: "leave_game" }));
      room.onMessage(players[1], JSON.stringify({ type: "leave_game" }));
      room.onMessage(players[2], JSON.stringify({ type: "leave_game" }));
      expect(vi.getTimerCount()).toBe(0);
      room.onMessage(spectator, JSON.stringify({ type: "set_skin", skin: "dark-oracle-3" }));
      for (const player of everyone) {
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      }
      room.onMessage(players[0], JSON.stringify({ type: "start" }));
      expect(everyone.map((player) => player.state?.skin)).toEqual([...skins, "dark-oracle-3"]);
      for (const player of everyone) {
        room.onMessage(player, JSON.stringify({ type: "leave_game" }));
      }
      expect(vi.getTimerCount()).toBe(0);
    });

    it("replaces a retired character saved on a hibernated connection", () => {
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      room.onConnect(player);
      Reflect.set(player.state!, "skin", "fallen-angel-3");
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const restored = new GameRoom({} as DurableObjectState, {} as Env);
      vi.spyOn(restored, "getConnections").mockReturnValue([player]);
      restored.onStart();
      expect(player.state?.skin).toBe(PLAYER_SKINS[0]);
      expect(warn).toHaveBeenCalledWith('Replacing retired player skin "fallen-angel-3".');
      restored.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({
        type: "room_state",
        gameMode: "party",
        players: [{ id: "one", skin: PLAYER_SKINS[0] }],
      });
    });

    it("restores the initially cursed survivor and player skins after a room restart", () => {
      vi.useFakeTimers();
      const restoredAt = Date.now();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const first = makeConnection("one");
      const second = makeConnection("two");
      first.setState({
        name: "One",
        skin: "valkyrie-3",
        ready: true,
        isCursed: false,
        health: 1,
        position: { x: 10, y: 10 },
      });
      second.setState({
        name: "Two",
        skin: "forest-ranger-2",
        ready: true,
        isCursed: true,
        health: 1,
        velocity: 60,
        position: { x: 600, y: 300 },
        matchStartedAt: restoredAt - 5000,
      });
      const connections = vi.spyOn(room, "getConnections").mockReturnValue([first, second]);
      const broadcast = vi.spyOn(room, "broadcast");
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      room.onStart();
      room.onMessage(first, JSON.stringify({ type: "move", x: 1, y: 0 }));
      room.onMessage(second, JSON.stringify({ type: "move", x: -1, y: 0 }));
      vi.advanceTimersByTime(100);
      const moved = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (moved.type !== "room_state") throw new Error("Missing restored movement state");
      expect(moved.matchElapsedMs).toBeGreaterThan(5000);
      expect(moved.players[0].velocity).toBe(PLAYER_SPEED);
      expect(moved.players[1].velocity).toBe(60);
      expect(moved.players[1].position?.x).toBeCloseTo(594);
      expect(moved.players.map((player) => player.skin)).toEqual(["valkyrie-3", "forest-ranger-2"]);
      room.onClose(first);
      const state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.started).toBe(true);
      expect(state.players[0].isCursed).toBe(true);
      expect(vi.getTimerCount()).toBe(1);
      connections.mockReturnValue([second]);
      room.onClose(second);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("keeps a solo game solo with late spectators, including after a room restart", () => {
      useImmediateEnemies();
      vi.useFakeTimers();
      const player = makeConnection("one");
      const spectator = makeConnection("late");
      player.setState({
        name: "One",
        ready: true,
        isCursed: true,
        health: 1,
        position: { x: 10, y: 10 },
        velocity: PLAYER_SPEED,
      });
      spectator.setState({
        name: "Late",
        ready: false,
        isCursed: false,
        health: 0,
        position: null,
        velocity: PLAYER_SPEED,
      });
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const connections = vi.spyOn(room, "getConnections").mockReturnValue([player, spectator]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onStart();
      vi.advanceTimersByTime(34);
      let state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.started).toBe(true);
      expect(state.players.find((item) => item.id === "late")?.health).toBe(0);
      room.onClose(spectator);
      expect(vi.getTimerCount()).toBe(1);
      connections.mockReturnValue([player]);
      const another = makeConnection("another");
      connections.mockReturnValue([player, another]);
      room.onConnect(another, FEED_CONTEXT);
      room.onClose(player);
      expectGameOverFeed(another, null);
      state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing lobby state");
      expect(state.started).toBe(false);
      expect(state.players).toHaveLength(1);
      expect(state.players[0]).toMatchObject({ id: "another", health: 1, ready: false });
      expect(vi.getTimerCount()).toBe(0);
    });

    it("returns an abandoned finished match to the lobby on restart", () => {
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      player.setState({
        name: "One",
        ready: true,
        isCursed: true,
        health: 0,
        position: { x: 10, y: 10 },
      });
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      room.onStart();
      expect(vi.getTimerCount()).toBe(0);
      room.onMessage(player, JSON.stringify({ type: "move", x: 1, y: 0 }));
      expect(player.send).not.toHaveBeenCalled();
      const late = makeConnection("late");
      room.onConnect(late);
      expect(late.close).not.toHaveBeenCalled();
      expect(player.state?.ready).toBe(false);
      expect(player.state?.position).toBeNull();
      room.onClose(player);
    });

    it("respawns only the player who survived a hit", () => {
      useImmediateEnemies([]);
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const first = makeConnection("one");
      const second = makeConnection("two");
      const connections = vi.spyOn(room, "getConnections").mockReturnValue([first, second]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(first, {
        request: new Request("https://example.test/room?feed=1&snapshot=2"),
      });
      room.onConnect(second, { request: new Request("https://example.test/room?feed=1") });
      for (const player of [first, second]) {
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      }
      if (!first.state) throw new Error("Missing player state");
      first.setState({ ...first.state, health: 2 });
      const random = vi
        .spyOn(Math, "random")
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(0.65)
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(0.5)
        .mockReturnValue(0);
      room.onMessage(first, JSON.stringify({ type: "start" }));
      const start = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (start.type !== "room_state") throw new Error("Missing match start");
      const enemySpawn = start.enemies[0].position;
      random.mockReturnValueOnce(0).mockReturnValueOnce(0.5).mockReturnValueOnce(0.99);
      const firstState = vi.spyOn(first, "setState");
      const secondState = vi.spyOn(second, "setState");
      const spawn = first.state?.position;
      if (!spawn) throw new Error("Missing spawn position");
      const maxTicks = ticksUntilEnemyHit(enemySpawn, spawn);
      for (let tick = 0; tick < maxTicks; tick++) {
        vi.advanceTimersToNextTimer();
        const message = lastMessage(first);
        if (message.type === "room_tick" && message.impacts) break;
      }
      let state = lastMessage(second);
      if (state.type !== "room_state") throw new Error("Missing room state");
      const tick = lastMessage(first);
      if (tick.type !== "room_tick") throw new Error("Missing compact respawn tick");
      expect(tick.impacts).toEqual([
        { playerPosition: spawn, enemyPosition: state.enemies[0].position },
      ]);
      expect(state.impacts).toEqual(tick.impacts);
      expect(state.players.map((player) => player.health)).toEqual([1, 1]);
      expect(state.players.map((player) => player.respawnVersion)).toEqual([1, 0]);
      expect(state.players.map((player) => player.skin)).toEqual(
        start.players.map((player) => player.skin),
      );
      expect(tick.players.every((player) => !("skin" in player))).toBe(true);
      expect(applyRoomTick(start, tick)).toMatchObject({
        players: start.players.map(({ id, skin }) => ({ id, skin })),
      });
      expect(state.players[0].position).toEqual({ x: ARENA_PLAY_INSET + PLAYER_RADIUS, y: 200 });
      expect(state.players[1].position).toEqual(second.state?.position);
      expect(state.enemies[0].position).not.toEqual(enemySpawn);
      expect(state.players.map((player) => player.isCursed)).toEqual([false, true]);
      expect(tick.players.map((player) => player.isCursed)).toEqual([false, true]);
      expect(firstState).not.toHaveBeenCalled();
      expect(secondState).not.toHaveBeenCalled();
      const respawn = {
        type: "match_feed",
        entries: [
          {
            id: expect.any(Number),
            type: "player_respawned",
            name: first.state.name,
          },
          {
            id: expect.any(Number),
            type: "player_cursed",
            name: second.state?.name,
          },
        ],
      };
      for (const player of [first, second]) {
        expect(
          vi
            .mocked(player.send)
            .mock.calls.map(([message]) => ServerMessageSchema.parse(JSON.parse(String(message))))
            .findLast((message) => message.type === "match_feed"),
        ).toEqual(respawn);
      }
      const fullFrames = broadcast.mock.calls.length;
      vi.advanceTimersToNextTimer();
      const next =
        fullFrames === broadcast.mock.calls.length
          ? lastMessage(first)
          : ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      expect(next).not.toHaveProperty("impacts");
      vi.advanceTimersByTime(100);
      state = lastMessage(second);
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.players.map((player) => player.health)).toEqual([1, 1]);
      room.onClose(second);
      connections.mockReturnValue([first]);
      room.onClose(first);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("broadcasts pickup collection and expiration even when the player stops", () => {
      vi.useFakeTimers();
      arrangeHastePickup("player");
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player, { request: new Request("https://example.test/room?feed=1") });
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      room.onMessage(player, JSON.stringify({ type: "move", x: 1, y: 0 }));
      vi.advanceTimersByTime(150);
      room.onMessage(player, JSON.stringify({ type: "move", x: 0, y: 0 }));
      let state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.arenaMods).toEqual([]);
      expect(state.players[0].velocity).toBe(PLAYER_SPEED + 50);
      expect(state.players[0].mods).toHaveLength(1);
      vi.advanceTimersByTime(10100);
      state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.started).toBe(true);
      expect(state.players[0].velocity).toBe(PLAYER_SPEED);
      expect(state.players[0].mods).toEqual([]);
      expect(
        vi
          .mocked(player.send)
          .mock.calls.map(([message]) => ServerMessageSchema.parse(JSON.parse(String(message)))),
      ).toEqual([
        {
          type: "match_feed",
          entries: [{ id: 1, type: "player_cursed", name: player.state?.name }],
        },
        {
          type: "match_feed",
          entries: [
            {
              id: 2,
              type: "pickup_collected",
              name: player.state?.name,
              collector: "player",
              pickup: "haste",
            },
          ],
        },
      ]);
      room.onClose(player);
    });

    it("broadcasts collection cues once without replaying them on resync", () => {
      vi.useFakeTimers();
      arrangeHastePickup("player");
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player, { request: new Request("https://example.test/room?snapshot=3") });
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      room.onMessage(player, JSON.stringify({ type: "arena_ready", startId: 1 }));
      room.onMessage(player, JSON.stringify({ type: "move", x: 1, y: 0 }));
      let collection;
      for (let tick = 0; tick < 30 && !collection; tick++) {
        vi.advanceTimersToNextTimer();
        const message = broadcast.mock.lastCall?.[0];
        if (typeof message !== "string") continue;
        const parsed = ServerMessageSchema.parse(JSON.parse(message));
        if (parsed.type === "room_state") collection = parsed.collections;
      }
      expect(collection).toEqual([
        { id: "mod-1", name: "haste", position: { x: expect.any(Number), y: expect.any(Number) } },
      ]);
      room.onMessage(player, JSON.stringify({ type: "resync" }));
      const resync = lastMessage(player);
      expect(resync.type).toBe("room_state");
      expect(resync).not.toHaveProperty("collections");
      room.onClose(player);
    });

    it("replays only the most recent match events to a late spectator", () => {
      vi.useFakeTimers();
      vi.spyOn(Math, "random").mockReturnValue(0);
      stopEnemyPursuit();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const first = makeConnection("one");
      const second = makeConnection("two");
      const late = makeConnection("late");
      const connections = vi.spyOn(room, "getConnections").mockReturnValue([first, second]);
      const context = { request: new Request("https://example.test/room?feed=1") };
      room.onConnect(first, context);
      room.onConnect(second);
      room.onMessage(first, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(second, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(first, JSON.stringify({ type: "start" }));
      room.onMessage(second, JSON.stringify({ type: "move", x: -1, y: 0 }));
      vi.advanceTimersByTime(550);
      room.onMessage(second, JSON.stringify({ type: "move", x: 0, y: 0 }));
      vi.advanceTimersByTime(17450);

      const liveEntries = vi.mocked(first.send).mock.calls.flatMap(([message]) => {
        const parsed = ServerMessageSchema.parse(JSON.parse(String(message)));
        return parsed.type === "match_feed" ? parsed.entries : [];
      });
      expect(liveEntries.length).toBeGreaterThan(MATCH_FEED_LIMIT);
      expect(second.send).not.toHaveBeenCalled();

      connections.mockReturnValue([first, second, late]);
      room.onConnect(late, context);
      expect(
        vi.mocked(late.send).mock.calls.map(([message]) => JSON.parse(String(message))),
      ).toEqual([{ type: "match_feed", entries: liveEntries.slice(-MATCH_FEED_LIMIT) }]);
    });

    it("refreshes compact clients on pickup collection and after 29 compact updates", () => {
      vi.useFakeTimers();
      arrangeHastePickup("player");
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player, { request: new Request("https://example.test/room?snapshot=2") });
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      broadcast.mockClear();
      room.onMessage(player, JSON.stringify({ type: "move", x: 1, y: 0 }));
      const ticksToPickup = Math.ceil(
        (PICKUP_OFFSET - (PLAYER_RADIUS + MOD_RADIUS - COLLISION_OVERLAP)) /
          (PLAYER_SPEED * TICK_SECONDS),
      );
      for (let tick = 1; tick < ticksToPickup; tick++) {
        vi.advanceTimersToNextTimer();
        expect(broadcast).not.toHaveBeenCalled();
      }
      vi.advanceTimersToNextTimer();
      const pickup = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (pickup.type !== "room_state") throw new Error("Missing pickup refresh");
      expect(pickup.arenaMods).toEqual([]);
      expect(pickup.players[0].mods[0].name).toBe("haste");
      const sent = vi.mocked(player.send);
      sent.mockClear();
      broadcast.mockClear();
      for (let tick = 0; tick < 29; tick++) {
        room.onMessage(player, JSON.stringify({ type: "move", x: tick % 2 === 0 ? -1 : 1, y: 0 }));
        vi.advanceTimersToNextTimer();
      }
      expect(broadcast).not.toHaveBeenCalled();
      expect(sent).toHaveBeenCalledTimes(29);
      const last = ServerMessageSchema.parse(JSON.parse(String(sent.mock.lastCall?.[0])));
      if (last.type !== "room_tick") throw new Error("Missing compact update");
      expect(applyRoomTick(pickup, last)?.players[0].mods[0].time).toBeLessThan(
        pickup.players[0].mods[0].time,
      );
      vi.advanceTimersToNextTimer();
      expect(sent).toHaveBeenCalledTimes(29);
      expect(broadcast).toHaveBeenCalledTimes(1);
      const refreshed = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      expect(refreshed.type).toBe("room_state");
      room.onClose(player);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("broadcasts monster pickups and their effective velocity", () => {
      vi.useFakeTimers();
      arrangeHastePickup("enemy");
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("enemy-1");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player, FEED_CONTEXT);
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      vi.advanceTimersByTime(650);
      const state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.arenaMods).toEqual([]);
      expect(state.enemies[0].velocity).toBe(100);
      expect(state.enemies[0].mods).toMatchObject([{ name: "haste" }]);
      expect(lastMessage(player)).toEqual({
        type: "match_feed",
        entries: [
          { id: 3, type: "pickup_collected", name: "golem", collector: "enemy", pickup: "haste" },
        ],
      });
      room.onClose(player);
    });

    it("does not spawn timed enemies or pickups before their wall-clock deadline", () => {
      vi.useFakeTimers();
      const { createGame } = gameSimulation;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) =>
        createGame(players, rng, {
          enemies: [every(3, { velocity: 0 })],
          mods: [every(3, { name: "life", health: 1, time: null })],
        }),
      );
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      room.onConnect(player);
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      vi.advanceTimersByTime(2999);
      room.onMessage(player, JSON.stringify({ type: "resync" }));
      const before = lastMessage(player);
      if (before.type !== "room_state") throw new Error("Missing room state");
      expect(before.arenaMods).toEqual([]);
      expect(before.enemies).toEqual([]);
      vi.advanceTimersByTime(1);
      room.onMessage(player, JSON.stringify({ type: "resync" }));
      const after = lastMessage(player);
      if (after.type !== "room_state") throw new Error("Missing room state");
      expect(after.arenaMods.map((mod) => mod.name)).toEqual(["life"]);
      expect(after.enemies.map((enemy) => enemy.id)).toEqual(["enemy-1"]);
      room.onClose(player);
    });

    it("broadcasts a full snapshot when a pickup is replaced in the same tick", () => {
      vi.useFakeTimers();
      const { createGame } = gameSimulation;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) => {
        const life = { name: "life", health: 1, time: null };
        const game = createGame(players, rng, {
          enemies: [],
          mods: [life, every(TICK_SECONDS, life)],
        });
        const player = game.activePlayers.get(players[0].id);
        if (!player) throw new Error("Missing player");
        return {
          ...game,
          arenaMods: [{ ...game.arenaMods[0], position: player.position }],
        };
      });
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player, { request: new Request("https://example.test/room?snapshot=2") });
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      broadcast.mockClear();
      vi.advanceTimersToNextTimer();
      const message = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (message.type !== "room_state") throw new Error("Missing pickup refresh");
      expect(message.arenaMods.map(({ id }) => id)).toEqual(["mod-2"]);
      expect(message.players[0].health).toBe(2);
      room.onClose(player);
    });

    it("broadcasts extra health without changing player speed", () => {
      vi.useFakeTimers();
      const { createGame } = gameSimulation;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) =>
        createGame(players, rng, {
          ...DEFAULT_GAME_CONFIG,
          mods: [{ name: "life", health: 1, time: null }],
        }),
      );
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player);
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      vi.spyOn(Math, "random")
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(0.5)
        .mockReturnValue(0.5);
      room.onMessage(player, JSON.stringify({ type: "start" }));
      vi.advanceTimersByTime(35);
      const state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.players[0].health).toBe(2);
      expect(state.players[0].velocity).toBe(PLAYER_SPEED);
      expect(state.players[0].mods).toEqual([]);
      expect(state.arenaMods.some((mod) => mod.name === "life")).toBe(false);
      room.onMessage(player, JSON.stringify({ type: "leave_game" }));
      const lobby = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (lobby.type !== "room_state") throw new Error("Missing lobby state");
      expect(lobby.started).toBe(false);
      expect(lobby.players[0].health).toBe(1);
      expect(lobby.players[0].mods).toEqual([]);
      room.onClose(player);
    });

    it("releases a snare on client completion but ignores completion for an old snare", () => {
      vi.useFakeTimers();
      const { createGame } = gameSimulation;
      const mods = [{ name: "snare", velocity: -50, time: 10 }];
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) =>
        createGame(players, rng, { enemies: [], mods }),
      );
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player);
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      if (!player.state) throw new Error("Missing player state");
      player.setState({ ...player.state, velocity: 30 });
      const snare = createArenaMods(mods, () => 0.5)[0];
      if (!snare) throw new Error("Missing snare pickup");
      const spawnRandom = (snare.position.x - PLAYER_RADIUS) / (ARENA_WIDTH - 2 * PLAYER_RADIUS);
      vi.spyOn(Math, "random")
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(spawnRandom)
        .mockReturnValueOnce(0.5)
        .mockReturnValue(0.5);
      room.onMessage(player, JSON.stringify({ type: "start" }));
      vi.advanceTimersByTime(35);
      const state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state" || !state.players[0].position)
        throw new Error("Missing player snapshot");
      const snapshot = { ...state.players[0], position: state.players[0].position };
      expect(snapshot.velocity).toBe(30);
      expect(snapshot.ensnared).toBe(snare.id);
      const predicted = advancePlayer(snapshot, { x: -1, y: 0 }, 10.1);
      expect(predicted.velocity).toBe(30);
      expect(predicted.position).toEqual(snapshot.position);
      room.onMessage(player, JSON.stringify({ type: "escape_snare", id: "old-snare" }));
      room.onMessage(player, JSON.stringify({ type: "move", x: 1, y: 0 }));
      vi.advanceTimersToNextTimer();
      const stuck = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (stuck.type !== "room_state") throw new Error("Missing ensnared state");
      expect(stuck.players[0].ensnared).toBe(snare.id);
      expect(stuck.players[0].position).toEqual(snapshot.position);
      room.onMessage(player, JSON.stringify({ type: "escape_snare", id: snare.id }));
      vi.advanceTimersToNextTimer();
      const escaped = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (escaped.type !== "room_state") throw new Error("Missing escaped state");
      expect(escaped.players[0].ensnared).toBeUndefined();
      expect(escaped.players[0].position?.x).toBeGreaterThan(snapshot.position.x);
      room.onClose(player);
    });

    it("selects from all players and keeps the curse when an uncursed player leaves", () => {
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const players = [makeConnection("one"), makeConnection("two"), makeConnection("three")];
      const connections = vi.spyOn(room, "getConnections").mockReturnValue(players);
      const broadcast = vi.spyOn(room, "broadcast");
      for (const player of players) {
        room.onConnect(player);
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      }
      const random = vi.spyOn(Math, "random").mockReturnValue(0.999);
      room.onMessage(players[0], JSON.stringify({ type: "start" }));
      expect(players.map((player) => player.state?.isCursed)).toEqual([false, false, true]);

      room.onClose(players[0]);
      connections.mockReturnValue(players.slice(1));
      expect(players[2].state?.isCursed).toBe(true);
      random.mockReturnValue(0);
      room.onClose(players[2]);
      const state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.started).toBe(true);
      expect(state.players.map((player) => [player.id, player.isCursed])).toEqual([["two", true]]);
      expect(vi.getTimerCount()).toBe(1);
      connections.mockReturnValue([players[1]]);
      room.onClose(players[1]);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("broadcasts a contact transfer and continues after a disconnect", () => {
      vi.useFakeTimers();
      stopEnemyPursuit();
      const { createGame } = gameSimulation;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) =>
        createGame(players, rng, { enemies: [], mods: [] }),
      );
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const first = makeConnection("one");
      const second = makeConnection("two");
      const connections = vi.spyOn(room, "getConnections").mockReturnValue([first, second]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(first);
      room.onConnect(second);
      room.onMessage(first, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(second, JSON.stringify({ type: "toggle_ready" }));
      vi.spyOn(Math, "random").mockReturnValue(0);
      room.onMessage(first, JSON.stringify({ type: "start" }));
      const initial = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (
        initial.type !== "room_state" ||
        !initial.players[0].position ||
        !initial.players[1].position
      )
        throw new Error("Missing initial player positions");
      const distance = initial.players[1].position.x - initial.players[0].position.x;
      const ticksToContact = Math.ceil(
        (distance - (2 * PLAYER_RADIUS - COLLISION_OVERLAP)) / (PLAYER_SPEED * TICK_SECONDS),
      );
      const firstState = vi.spyOn(first, "setState");
      const secondState = vi.spyOn(second, "setState");

      room.onMessage(second, JSON.stringify({ type: "move", x: -1, y: 0 }));
      vi.advanceTimersByTime(Math.ceil((ticksToContact + 1) * TICK_SECONDS * 1000));
      room.onMessage(second, JSON.stringify({ type: "move", x: 0, y: 0 }));
      const transfer = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (transfer.type !== "room_state") throw new Error("Missing transfer snapshot");
      expect(transfer.players.map((player) => [player.id, player.isCursed])).toEqual([
        ["one", false],
        ["two", true],
      ]);
      vi.advanceTimersByTime(1000);
      const duringImmunity = ServerMessageSchema.parse(
        JSON.parse(String(broadcast.mock.lastCall?.[0])),
      );
      if (duringImmunity.type !== "room_state") throw new Error("Missing room snapshot");
      expect(duringImmunity.players.find((player) => player.isCursed)?.id).toBe("two");
      expect(firstState).not.toHaveBeenCalled();
      expect(secondState).not.toHaveBeenCalled();

      room.onClose(second);
      const afterLeave = ServerMessageSchema.parse(
        JSON.parse(String(broadcast.mock.lastCall?.[0])),
      );
      if (afterLeave.type !== "room_state") throw new Error("Missing disconnect snapshot");
      expect(afterLeave.started).toBe(true);
      expect(afterLeave.players.map((player) => [player.id, player.ready])).toEqual([
        ["one", true],
      ]);
      connections.mockReturnValue([first]);
      room.onClose(first);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("forfeits immediately, keeps spectators connected, and requires everyone to ready for a rematch", () => {
      vi.useFakeTimers();
      const startedAt = Date.now();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const players = [makeConnection("one"), makeConnection("two"), makeConnection("three")];
      vi.spyOn(room, "getConnections").mockReturnValue(players);
      const broadcast = vi.spyOn(room, "broadcast");
      for (const player of players) {
        room.onConnect(player, player === players[2] ? FEED_CONTEXT : undefined);
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      }
      vi.spyOn(Math, "random").mockReturnValue(0);
      room.onMessage(players[0], JSON.stringify({ type: "start" }));
      vi.setSystemTime(startedAt + 1250);
      room.onMessage(players[0], JSON.stringify({ type: "move", x: 1, y: 0 }));
      room.onMessage(players[0], JSON.stringify({ type: "leave_game" }));
      let state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.started).toBe(true);
      expect(state.matchElapsedMs).toBe(1250);
      expect(state.players[0].health).toBe(0);
      expect(state.players[0].position).toBeNull();
      expect(state.players[1].isCursed).toBe(true);
      room.onMessage(players[0], JSON.stringify({ type: "move", x: 1, y: 0 }));
      expect(players[0].send).toHaveBeenLastCalledWith(
        JSON.stringify({ type: "error", message: "Spectators cannot move." }),
      );
      room.onMessage(players[0], JSON.stringify({ type: "leave_game" }));
      expect(players[0].send).toHaveBeenLastCalledWith(
        JSON.stringify({ type: "error", message: "You are not playing a game." }),
      );
      vi.setSystemTime(startedAt + 2800);
      room.onMessage(players[1], JSON.stringify({ type: "leave_game" }));
      state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      expect(state).toMatchObject({
        started: true,
        players: [{ health: 0 }, { health: 0 }, { health: 1, isCursed: true }],
      });
      expect(vi.getTimerCount()).toBe(1);
      room.onMessage(players[2], JSON.stringify({ type: "leave_game" }));
      const finalMessages = broadcast.mock.calls
        .slice(-2)
        .map(([message]) => ServerMessageSchema.parse(JSON.parse(String(message))));
      expect(finalMessages[0].type).toBe("room_state");
      if (finalMessages[0].type !== "room_state") throw new Error("Missing final game state");
      expect(finalMessages[0].started).toBe(true);
      expect(finalMessages[0].matchElapsedMs).toBe(2800);
      expect(finalMessages[0].players.map((player) => player.health)).toEqual([0, 0, 0]);
      expect(finalMessages[0].players.every((player) => !player.isCursed)).toBe(true);
      expect(finalMessages[0].impacts).toBeUndefined();
      expectGameOverFeed(players[2], null);
      expect(finalMessages[1].type === "room_state" && finalMessages[1].started).toBe(false);
      const [finalOrder, lobbyOrder] = broadcast.mock.invocationCallOrder.slice(-2);
      const resultOrder = vi.mocked(players[2].send).mock.invocationCallOrder.at(-1);
      expect(resultOrder).toBeGreaterThan(finalOrder);
      expect(resultOrder).toBeLessThan(lobbyOrder);
      state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing lobby state");
      expect(state.started).toBe(false);
      expect(state.matchElapsedMs).toBeUndefined();
      expect(
        state.players.every(
          (player) => !player.ready && player.health === 1 && player.position === null,
        ),
      ).toBe(true);
      expect(state.enemies).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
      room.onMessage(players[0], JSON.stringify({ type: "start" }));
      expect(players[0].send).toHaveBeenLastCalledWith(
        JSON.stringify({ type: "error", message: "All players must be ready." }),
      );
      for (const player of players)
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(players[0], JSON.stringify({ type: "start" }));
      state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing rematch state");
      expect(state.started).toBe(true);
      expect(state.matchElapsedMs).toBe(0);
      expect(state.players.every((player) => player.health === 1 && player.position !== null)).toBe(
        true,
      );
      expect(vi.getTimerCount()).toBe(1);
    });

    it("ends a solo game without declaring a winner when the player forfeits", () => {
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      room.onConnect(player, FEED_CONTEXT);
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      room.onMessage(player, JSON.stringify({ type: "leave_game" }));
      expectGameOverFeed(player, null);
      expect(player.state?.ready).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("ends zombie survival without reviving players after simultaneous eliminations", () => {
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const players = [makeConnection("one"), makeConnection("two")];
      vi.spyOn(room, "getConnections").mockReturnValue(players);
      const broadcast = vi.spyOn(room, "broadcast");
      for (const player of players) {
        room.onConnect(player, player === players[0] ? FEED_CONTEXT : undefined);
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      }
      selectZombies(room, players[0]);
      room.onMessage(players[0], JSON.stringify({ type: "start" }));
      vi.spyOn(enemySimulation, "advanceEnemies").mockImplementationOnce((enemies, players) => ({
        enemies: [...enemies],
        hits: players.map(({ id, position }) => ({ id, enemyPosition: position })),
      }));
      vi.advanceTimersToNextTimer();
      expectGameOverFeed(players[0], null);
      const state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing lobby state");
      expect(state.started).toBe(false);
      expect(state.players.every((player) => !player.ready && player.health === 1)).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("continues generating timed rounds beyond the old finite level set", () => {
      vi.useFakeTimers();
      const create = gameSimulation.createGame;
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) =>
        create(players, rng, { enemies: [], mods: [], duration: 1 }),
      );
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player, FEED_CONTEXT);
      selectZombies(room, player);
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      expect(
        ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0]))),
      ).toMatchObject({
        level: 1,
        levelDuration: 1,
      });
      vi.advanceTimersByTime(999);
      room.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({ started: true, level: 1, levelDuration: 1 });
      vi.advanceTimersByTime(1);
      room.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({
        started: true,
        level: 2,
        levelDuration: 1,
        players: [{ health: 1 }],
      });
      vi.advanceTimersByTime(8000);
      room.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({ started: true, level: 10, levelDuration: 1 });
      room.onMessage(player, JSON.stringify({ type: "leave_game" }));
      expectGameOverFeed(player, null);
      expect(vi.getTimerCount()).toBe(0);
      expect(
        ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0]))),
      ).toMatchObject({
        started: false,
      });
    });

    it("honors the original level deadline after a room restart", () => {
      vi.useFakeTimers();
      const { createGame, restoreGame } = gameSimulation;
      const config = { enemies: [], mods: [], duration: 1 };
      vi.spyOn(gameSimulation, "createGame").mockImplementation((players, rng) =>
        createGame(players, rng, config),
      );
      vi.spyOn(gameSimulation, "restoreGame").mockImplementation((players, multiplayer, rng) =>
        restoreGame(players, multiplayer, rng, config),
      );
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      room.onConnect(player);
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      vi.clearAllTimers();
      vi.setSystemTime(Date.now() + 1500);
      const restored = new GameRoom({} as DurableObjectState, {} as Env);
      vi.spyOn(restored, "getConnections").mockReturnValue([player]);
      restored.onStart();
      restored.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({ started: true, level: 2, levelDuration: 1 });
      expect(vi.getTimerCount()).toBe(1);
      restored.onMessage(player, JSON.stringify({ type: "leave_game" }));
      expect(vi.getTimerCount()).toBe(0);
    });

    it("keeps eliminated players, forfeits and late spectators out of later zombie rounds", () => {
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const players = [
        makeConnection("one"),
        makeConnection("two"),
        makeConnection("three"),
        makeConnection("four"),
      ];
      const connections = vi.spyOn(room, "getConnections").mockReturnValue(players);
      const broadcast = vi.spyOn(room, "broadcast");
      const create = vi.spyOn(gameSimulation, "createGame");
      for (const player of players) {
        room.onConnect(player);
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      }
      selectZombies(room, players[0]);
      room.onMessage(players[0], JSON.stringify({ type: "start" }));
      expect(create.mock.calls[0]?.[2]).toMatchObject({ duration: 20 });
      const spectator = makeConnection("late");
      connections.mockReturnValue([...players, spectator]);
      room.onConnect(spectator);
      room.onMessage(players[0], JSON.stringify({ type: "leave_game" }));
      vi.spyOn(enemySimulation, "advanceEnemies").mockImplementationOnce((enemies, active) => ({
        enemies: [...enemies],
        hits: active
          .filter(({ id }) => id === "two")
          .map(({ id, position }) => ({ id, enemyPosition: position })),
      }));
      vi.advanceTimersToNextTimer();
      let state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing level one state");
      expect(state.level).toBe(1);
      expect(state.players.map((player) => player.health)).toEqual([0, 0, 1, 1, 0]);
      vi.spyOn(enemySimulation, "advanceEnemies").mockImplementation((enemies) => ({
        enemies: [...enemies],
        hits: [],
      }));
      vi.advanceTimersByTime(20_000);
      state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing level two state");
      expect(state.level).toBe(2);
      expect(state.levelStartedAtMs).toBeGreaterThan(0);
      expect(state.players.map((player) => player.health)).toEqual([0, 0, 1, 1, 0]);
      expect(players[1].state?.health).toBe(0);
      expect(players[1].state?.position).toBeNull();
      expect(state.enemies).toHaveLength(4);
      expect(state.players.filter((player) => player.isCursed)).toHaveLength(1);
      expect(create.mock.calls.at(-1)?.[2]).toMatchObject({ duration: 20 });
      expect(vi.getTimerCount()).toBe(1);
      room.onMessage(players[2], JSON.stringify({ type: "leave_game" }));
      expect(vi.getTimerCount()).toBe(1);
      room.onMessage(players[3], JSON.stringify({ type: "leave_game" }));
      expect(vi.getTimerCount()).toBe(0);
    });

    it("restores the current level after a room restart", () => {
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      const connections = vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onConnect(player);
      selectZombies(room, player);
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      room.onMessage(player, JSON.stringify({ type: "start" }));
      vi.spyOn(enemySimulation, "advanceEnemies").mockImplementation((enemies) => ({
        enemies: [...enemies],
        hits: [],
      }));
      vi.advanceTimersByTime(20_000);
      const state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing level two state");
      expect(state.level).toBe(2);
      const restartedAt = Date.now();
      vi.clearAllTimers();
      vi.setSystemTime(restartedAt);
      const restored = new GameRoom({} as DurableObjectState, {} as Env);
      vi.spyOn(restored, "getConnections").mockReturnValue([player]);
      const restore = vi.spyOn(gameSimulation, "restoreGame");
      restored.onStart();
      expect(restore.mock.calls.at(-1)?.[3]).toMatchObject({ duration: 20 });
      const restoredConfig = restore.mock.calls.at(-1)?.[3];
      if (!restoredConfig) throw new Error("Missing restored level config");
      expect(Array.from(restoredConfig.enemies)).toHaveLength(4);
      restored.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({
        type: "room_state",
        gameMode: "zombies",
        started: true,
        level: 2,
        levelStartedAtMs: state.levelStartedAtMs,
      });
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(20_000 + Math.ceil(TICK_SECONDS * 1000));
      restored.onMessage(player, JSON.stringify({ type: "resync" }));
      expect(lastMessage(player)).toMatchObject({
        type: "room_state",
        gameMode: "zombies",
        started: true,
        level: 3,
      });
      restored.onMessage(player, JSON.stringify({ type: "leave_game" }));
      expect(player.state?.ready).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      connections.mockReturnValue([]);
      restored.onClose(player);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("continues after two players are eliminated and one survives", () => {
      useImmediateEnemies();
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const players = [makeConnection("one"), makeConnection("two"), makeConnection("three")];
      vi.spyOn(room, "getConnections").mockReturnValue(players);
      const broadcast = vi.spyOn(room, "broadcast");
      const request = new Request("https://example.test/room?feed=1&snapshot=2");
      for (const player of players) {
        room.onConnect(player, player === players[2] ? { request } : undefined);
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      }
      vi.spyOn(Math, "random")
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(90 / 380)
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(139 / 380)
        .mockReturnValueOnce(0.1)
        .mockReturnValueOnce(0.2)
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(0.5)
        .mockReturnValue(0);
      room.onMessage(players[0], JSON.stringify({ type: "start" }));
      const started = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (started.type !== "room_state") throw new Error("Missing match start");
      const setStates = players.map((player) => vi.spyOn(player, "setState"));
      const start = Date.now();
      if (!players[1].state?.position) throw new Error("Missing spawn position");
      advanceEnemyToHit(started.enemies[0].position, players[1].state.position);
      let state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      if (state.matchElapsedMs === undefined) throw new Error("Missing match time");
      expect(Date.now() - start - state.matchElapsedMs).toBeLessThanOrEqual(1000 * TICK_SECONDS);
      expect(state.enemies[0].position.y).toBeLessThan(168);
      expect(state.players.map((player) => [player.id, player.health, player.isCursed])).toEqual([
        ["one", 1, true],
        ["two", 0, false],
        ["three", 1, false],
      ]);
      expect(state.players[1].position).toBeNull();
      room.onMessage(players[1], JSON.stringify({ type: "move", x: 1, y: 0 }));
      expect(players[1].send).toHaveBeenLastCalledWith(
        JSON.stringify({ type: "error", message: "Spectators cannot move." }),
      );
      if (!state.players[0].position) throw new Error("Missing target position");
      vi.mocked(players[2].send).mockClear();
      advanceEnemyToHit(state.enemies[0].position, state.players[0].position);
      state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.started).toBe(true);
      expect(state.players.map((player) => player.health)).toEqual([0, 0, 1]);
      expect(state.players[2].isCursed).toBe(true);
      expect(vi.getTimerCount()).toBe(1);
      expect(setStates.every((setState) => setState.mock.calls.length === 0)).toBe(true);
      const closingFeed = vi
        .mocked(players[2].send)
        .mock.calls.map(([message]) => ServerMessageSchema.parse(JSON.parse(String(message))))
        .flatMap((message) => (message.type === "match_feed" ? message.entries : []));
      expect(closingFeed.map((entry) => entry.type)).toEqual([
        "player_eliminated",
        "player_cursed",
      ]);
      for (const player of players) room.onClose(player);
    });
  });
});
