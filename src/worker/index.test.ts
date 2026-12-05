import { afterEach, describe, expect, it, vi } from "vitest";
import type { Connection } from "partyserver";

vi.mock("partyserver", () => ({
  Server: class {
    getConnections() {
      return [];
    }
    broadcast() {}
  },
  routePartykitRequest: vi.fn().mockResolvedValue(null),
}));

import app from "./index";
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  PLAYER_RADIUS,
  PLAYER_SPEED,
  type PlayerPosition,
} from "../shared/arena";
import { ENEMY_SPAWN, ENEMY_SPEED } from "../shared/enemy";
import {
  ROOM_STARTED_CLOSE_CODE,
  ROOM_STARTED_MESSAGE,
  ServerMessageSchema,
} from "../shared/protocol";
import { GameRoom } from "./room";

type State = {
  name: string;
  ready: boolean;
  isCursed: boolean;
  position: PlayerPosition | null;
  velocity?: number;
  lives: number;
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

describe("worker", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("returns Cloudflare from /api/", async () => {
    const res = await app.request("/api/");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: "Cloudflare" });
  });

  describe("room players", () => {
    it("broadcasts players joining and excludes a closing connection", () => {
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const first = makeConnection("one");
      const second = makeConnection("two");
      const connections = vi.spyOn(room, "getConnections").mockReturnValue([first]);
      const broadcast = vi.spyOn(room, "broadcast");

      room.onConnect(first);
      const firstName = first.state?.name;
      expect(firstName).toMatch(/^[a-z]+-[a-z]+$/);
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          started: false,
          resetVersion: 0,
          connections: 1,
          enemies: [],
          players: [
            {
              id: "one",
              name: firstName,
              ready: false,
              isCursed: false,
              lives: 1,
              velocity: PLAYER_SPEED,
              position: null,
            },
          ],
        }),
      );

      connections.mockReturnValue([first, second]);
      room.onConnect(second);
      const secondName = second.state?.name;
      expect(secondName).toMatch(/^[a-z]+-[a-z]+$/);
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          started: false,
          resetVersion: 0,
          connections: 2,
          enemies: [],
          players: [
            {
              id: "one",
              name: firstName,
              ready: false,
              isCursed: false,
              lives: 1,
              velocity: PLAYER_SPEED,
              position: null,
            },
            {
              id: "two",
              name: secondName,
              ready: false,
              isCursed: false,
              lives: 1,
              velocity: PLAYER_SPEED,
              position: null,
            },
          ],
        }),
      );

      room.onMessage(first, JSON.stringify({ type: "set_name", name: "  Alice  ", id: "two" }));
      expect(first.state).toEqual({
        name: "Alice",
        ready: false,
        isCursed: false,
        position: null,
        velocity: PLAYER_SPEED,
        lives: 1,
      });
      expect(second.state).toEqual({
        name: secondName,
        ready: false,
        isCursed: false,
        position: null,
        velocity: PLAYER_SPEED,
        lives: 1,
      });
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          started: false,
          resetVersion: 0,
          connections: 2,
          enemies: [],
          players: [
            {
              id: "one",
              name: "Alice",
              ready: false,
              isCursed: false,
              lives: 1,
              velocity: PLAYER_SPEED,
              position: null,
            },
            {
              id: "two",
              name: secondName,
              ready: false,
              isCursed: false,
              lives: 1,
              velocity: PLAYER_SPEED,
              position: null,
            },
          ],
        }),
      );
      room.onMessage(first, JSON.stringify({ type: "toggle_ready" }));
      expect(first.state).toEqual({
        name: "Alice",
        ready: true,
        isCursed: false,
        position: null,
        velocity: PLAYER_SPEED,
        lives: 1,
      });
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          started: false,
          resetVersion: 0,
          connections: 2,
          enemies: [],
          players: [
            {
              id: "one",
              name: "Alice",
              ready: true,
              isCursed: false,
              lives: 1,
              velocity: PLAYER_SPEED,
              position: null,
            },
            {
              id: "two",
              name: secondName,
              ready: false,
              isCursed: false,
              lives: 1,
              velocity: PLAYER_SPEED,
              position: null,
            },
          ],
        }),
      );
      room.onMessage(first, JSON.stringify({ type: "toggle_ready" }));
      expect(first.state).toEqual({
        name: "Alice",
        ready: false,
        isCursed: false,
        position: null,
        velocity: PLAYER_SPEED,
        lives: 1,
      });
      const broadcastCount = broadcast.mock.calls.length;
      room.onMessage(first, JSON.stringify({ type: "set_name", name: "  " }));
      expect(first.state).toEqual({
        name: "Alice",
        ready: false,
        isCursed: false,
        position: null,
        velocity: PLAYER_SPEED,
        lives: 1,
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
      vi.spyOn(Math, "random").mockReturnValue(0);
      room.onMessage(first, JSON.stringify({ type: "start" }));
      const firstPosition = first.state?.position;
      const secondPosition = second.state?.position;
      for (const position of [firstPosition, secondPosition]) {
        expect(position?.x).toBeGreaterThanOrEqual(PLAYER_RADIUS);
        expect(position?.x).toBeLessThanOrEqual(ARENA_WIDTH - PLAYER_RADIUS);
        expect(position?.y).toBeGreaterThanOrEqual(PLAYER_RADIUS);
        expect(position?.y).toBeLessThanOrEqual(ARENA_HEIGHT - PLAYER_RADIUS);
      }
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          started: true,
          resetVersion: 0,
          connections: 2,
          enemies: [{ id: "enemy-1", velocity: ENEMY_SPEED, position: ENEMY_SPAWN }],
          players: [
            {
              id: "one",
              name: "Alice",
              ready: true,
              isCursed: true,
              lives: 1,
              velocity: PLAYER_SPEED,
              position: firstPosition,
            },
            {
              id: "two",
              name: secondName,
              ready: true,
              isCursed: false,
              lives: 1,
              velocity: PLAYER_SPEED,
              position: secondPosition,
            },
          ],
        }),
      );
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

      const restoredRoom = new GameRoom({} as DurableObjectState, {} as Env);
      vi.spyOn(restoredRoom, "getConnections").mockReturnValue([first, second]);
      restoredRoom.onStart();
      const restoredLatePlayer = makeConnection("restored-late");
      restoredRoom.onConnect(restoredLatePlayer);
      expect(restoredLatePlayer.close).toHaveBeenCalledWith(
        ROOM_STARTED_CLOSE_CODE,
        ROOM_STARTED_MESSAGE,
      );

      const latePlayer = makeConnection("three");
      connections.mockReturnValue([first, second, latePlayer]);
      const beforeRejectedJoin = broadcast.mock.calls.length;
      room.onConnect(latePlayer);
      expect(latePlayer.close).toHaveBeenCalledWith(ROOM_STARTED_CLOSE_CODE, ROOM_STARTED_MESSAGE);
      expect(latePlayer.send).toHaveBeenCalledWith(
        JSON.stringify({ type: "join_rejected", message: ROOM_STARTED_MESSAGE }),
      );
      expect(latePlayer.state).toBeNull();
      expect(broadcast).toHaveBeenCalledTimes(beforeRejectedJoin);
      vi.mocked(latePlayer.send).mockClear();
      room.onMessage(latePlayer, JSON.stringify({ type: "ping" }));
      expect(latePlayer.send).not.toHaveBeenCalled();
      room.onClose(latePlayer);
      expect(broadcast).toHaveBeenCalledTimes(beforeRejectedJoin);

      room.onMessage(second, JSON.stringify({ type: "start" }));
      expect(second.send).toHaveBeenLastCalledWith(
        JSON.stringify({ type: "error", message: "Room has already started." }),
      );

      room.onClose(first);
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          started: true,
          resetVersion: 0,
          connections: 1,
          enemies: [{ id: "enemy-1", velocity: ENEMY_SPEED, position: ENEMY_SPAWN }],
          players: [
            {
              id: "two",
              name: secondName,
              ready: true,
              isCursed: true,
              lives: 1,
              velocity: PLAYER_SPEED,
              position: secondPosition,
            },
          ],
        }),
      );

      connections.mockReturnValue([second, latePlayer]);
      room.onClose(second);
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          started: false,
          resetVersion: 0,
          connections: 0,
          enemies: [],
          players: [],
        }),
      );
      connections.mockReturnValue([first]);
      room.onConnect(first);
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          started: false,
          resetVersion: 0,
          connections: 1,
          enemies: [],
          players: [
            {
              id: "one",
              name: first.state?.name,
              ready: false,
              isCursed: false,
              lives: 1,
              velocity: PLAYER_SPEED,
              position: null,
            },
          ],
        }),
      );
    });

    it("moves only during a started match and stops its timer when the last player leaves", () => {
      vi.useFakeTimers();
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      const broadcast = vi.spyOn(room, "broadcast");
      const setState = vi.spyOn(player, "setState");
      room.onConnect(player);
      expect(vi.getTimerCount()).toBe(0);
      room.onMessage(player, JSON.stringify({ type: "move", x: 1, y: 0 }));
      expect(player.send).toHaveBeenLastCalledWith(
        JSON.stringify({ type: "error", message: "The game has not started." }),
      );
      room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      if (!player.state) throw new Error("Missing player state");
      player.setState({ ...player.state, velocity: 60 });
      room.onMessage(player, JSON.stringify({ type: "start" }));
      const spawn = player.state?.position;
      expect(spawn).not.toBeNull();
      expect(vi.getTimerCount()).toBe(1);
      const writesAtStart = setState.mock.calls.length;
      room.onMessage(player, JSON.stringify({ type: "move", x: 1, y: 0 }));
      vi.advanceTimersByTime(100);
      const moved = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (moved.type !== "room_state" || !moved.players[0].position || !spawn) {
        throw new Error("Missing movement snapshot");
      }
      expect(moved.players[0].position.x).toBeCloseTo(spawn.x + 6);
      expect(moved.players[0].position.y).toBe(spawn.y);
      expect(moved.players[0].velocity).toBe(60);
      expect(moved.enemies[0].velocity).toBe(ENEMY_SPEED);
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

    it("restores the initially cursed survivor after a room restart", () => {
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const first = makeConnection("one");
      const second = makeConnection("two");
      first.setState({
        name: "One",
        ready: true,
        isCursed: false,
        lives: 1,
        position: { x: 10, y: 10 },
      });
      second.setState({
        name: "Two",
        ready: true,
        isCursed: true,
        lives: 1,
        velocity: 60,
        position: { x: 600, y: 300 },
      });
      const connections = vi.spyOn(room, "getConnections").mockReturnValue([first, second]);
      const broadcast = vi.spyOn(room, "broadcast");
      room.onStart();
      room.onMessage(first, JSON.stringify({ type: "move", x: 1, y: 0 }));
      room.onMessage(second, JSON.stringify({ type: "move", x: -1, y: 0 }));
      vi.advanceTimersByTime(100);
      const moved = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (moved.type !== "room_state") throw new Error("Missing restored movement state");
      expect(moved.players[0].velocity).toBe(PLAYER_SPEED);
      expect(moved.players[1].velocity).toBe(60);
      expect(moved.players[1].position?.x).toBeCloseTo(594);
      room.onClose(first);
      const state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.players.find((player) => player.isCursed)?.id).toBe("two");
      connections.mockReturnValue([second]);
      room.onClose(second);
    });

    it("restores a finished room when no lives remain", () => {
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const player = makeConnection("one");
      player.setState({
        name: "One",
        ready: true,
        isCursed: true,
        lives: 0,
        position: { x: 10, y: 10 },
      });
      vi.spyOn(room, "getConnections").mockReturnValue([player]);
      room.onStart();
      expect(vi.getTimerCount()).toBe(0);
      room.onMessage(player, JSON.stringify({ type: "move", x: 1, y: 0 }));
      expect(player.send).toHaveBeenLastCalledWith(
        JSON.stringify({ type: "error", message: "Eliminated players cannot move." }),
      );
      const late = makeConnection("late");
      room.onConnect(late);
      expect(late.close).toHaveBeenCalledWith(ROOM_STARTED_CLOSE_CODE, ROOM_STARTED_MESSAGE);
      room.onClose(player);
    });

    it("costs one life and resets all surviving positions when a player survives a hit", () => {
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const first = makeConnection("one");
      const second = makeConnection("two");
      const connections = vi.spyOn(room, "getConnections").mockReturnValue([first, second]);
      const broadcast = vi.spyOn(room, "broadcast");
      for (const player of [first, second]) {
        room.onConnect(player);
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      }
      if (!first.state) throw new Error("Missing player state");
      first.setState({ ...first.state, lives: 2 });
      vi.spyOn(Math, "random")
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(0.9)
        .mockReturnValueOnce(0.9)
        .mockReturnValue(0);
      room.onMessage(first, JSON.stringify({ type: "start" }));
      const firstState = vi.spyOn(first, "setState");
      const secondState = vi.spyOn(second, "setState");
      vi.advanceTimersByTime(600);
      let state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.resetVersion).toBe(1);
      expect(state.players.map((player) => player.lives)).toEqual([1, 1]);
      expect(state.players[0].position).toEqual({ x: PLAYER_RADIUS, y: 200 });
      expect(state.players[1].position).toEqual({
        x: PLAYER_RADIUS + 0.9 * (ARENA_WIDTH - PLAYER_RADIUS * 2),
        y: PLAYER_RADIUS + 0.9 * (ARENA_HEIGHT - PLAYER_RADIUS * 2),
      });
      expect(state.enemies[0].position).toEqual(ENEMY_SPAWN);
      expect(state.players[0].isCursed).toBe(true);
      expect(firstState).not.toHaveBeenCalled();
      expect(secondState).not.toHaveBeenCalled();
      vi.advanceTimersByTime(100);
      state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.players.map((player) => player.lives)).toEqual([1, 1]);
      vi.advanceTimersByTime(4000);
      state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.players.map((player) => player.lives)).toEqual([0, 1]);
      expect(state.players[0].position).toBeNull();
      expect(state.players[1].isCursed).toBe(true);
      expect(state.resetVersion).toBe(1);
      room.onClose(second);
      connections.mockReturnValue([first]);
      room.onClose(first);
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
      expect(state.players.map((player) => [player.id, player.isCursed])).toEqual([["two", true]]);
      connections.mockReturnValue([players[1]]);
      room.onClose(players[1]);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("broadcasts a contact transfer, prevents immediate tag-back, and reassigns on disconnect", () => {
      vi.useFakeTimers();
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
      const firstState = vi.spyOn(first, "setState");
      const secondState = vi.spyOn(second, "setState");

      vi.advanceTimersByTime(34);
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
      expect(afterLeave.players.map((player) => [player.id, player.isCursed])).toEqual([
        ["one", true],
      ]);
      connections.mockReturnValue([first]);
      room.onClose(first);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("eliminates any touched player, reassigns the curse, and stops when no players survive", () => {
      vi.useFakeTimers();
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const players = [makeConnection("one"), makeConnection("two"), makeConnection("three")];
      vi.spyOn(room, "getConnections").mockReturnValue(players);
      const broadcast = vi.spyOn(room, "broadcast");
      for (const player of players) {
        room.onConnect(player);
        room.onMessage(player, JSON.stringify({ type: "toggle_ready" }));
      }
      vi.spyOn(Math, "random")
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(90 / 380)
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(135 / 380)
        .mockReturnValueOnce(0.1)
        .mockReturnValueOnce(0.2)
        .mockReturnValue(0);
      room.onMessage(players[0], JSON.stringify({ type: "start" }));
      const setStates = players.map((player) => vi.spyOn(player, "setState"));
      vi.advanceTimersByTime(600);
      let state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.enemies[0].position.y).toBeLessThan(168);
      expect(state.players.map((player) => [player.id, player.lives, player.isCursed])).toEqual([
        ["one", 1, true],
        ["two", 0, false],
        ["three", 1, false],
      ]);
      expect(state.players[1].position).toBeNull();
      room.onMessage(players[1], JSON.stringify({ type: "move", x: 1, y: 0 }));
      expect(players[1].send).toHaveBeenLastCalledWith(
        JSON.stringify({ type: "error", message: "Eliminated players cannot move." }),
      );
      vi.advanceTimersByTime(600);
      state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.players.find((player) => player.isCursed)?.id).toBe("three");
      expect(state.players[0].lives).toBe(0);
      expect(setStates.every((setState) => setState.mock.calls.length === 0)).toBe(true);
      vi.advanceTimersByTime(10000);
      state = ServerMessageSchema.parse(JSON.parse(String(broadcast.mock.lastCall?.[0])));
      if (state.type !== "room_state") throw new Error("Missing room state");
      expect(state.players.every((player) => player.lives === 0)).toBe(true);
      expect(state.players.some((player) => player.isCursed)).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      expect(setStates.every((setState) => setState.mock.calls.length === 1)).toBe(true);
      const restored = new GameRoom({} as DurableObjectState, {} as Env);
      vi.spyOn(restored, "getConnections").mockReturnValue(players);
      restored.onStart();
      expect(vi.getTimerCount()).toBe(0);
      const late = makeConnection("late");
      restored.onConnect(late);
      expect(late.close).toHaveBeenCalledWith(ROOM_STARTED_CLOSE_CODE, ROOM_STARTED_MESSAGE);
    });
  });
});
