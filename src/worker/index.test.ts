import { describe, expect, it, vi } from "vitest";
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
import { ARENA_HEIGHT, ARENA_WIDTH, PLAYER_RADIUS, type PlayerPosition } from "../shared/arena";
import { ROOM_STARTED_CLOSE_CODE, ROOM_STARTED_MESSAGE } from "../shared/protocol";
import { GameRoom } from "./room";

describe("worker", () => {
  it("returns Cloudflare from /api/", async () => {
    const res = await app.request("/api/");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: "Cloudflare" });
  });

  describe("room players", () => {
    it("broadcasts players joining and excludes a closing connection", () => {
      const room = new GameRoom({} as DurableObjectState, {} as Env);
      const makeConnection = (id: string) => {
        type State = { name: string; ready: boolean; position: PlayerPosition | null };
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
      };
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
          connections: 1,
          players: [{ id: "one", name: firstName, ready: false, position: null }],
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
          connections: 2,
          players: [
            { id: "one", name: firstName, ready: false, position: null },
            { id: "two", name: secondName, ready: false, position: null },
          ],
        }),
      );

      room.onMessage(first, JSON.stringify({ type: "set_name", name: "  Alice  ", id: "two" }));
      expect(first.state).toEqual({ name: "Alice", ready: false, position: null });
      expect(second.state).toEqual({ name: secondName, ready: false, position: null });
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          started: false,
          connections: 2,
          players: [
            { id: "one", name: "Alice", ready: false, position: null },
            { id: "two", name: secondName, ready: false, position: null },
          ],
        }),
      );
      room.onMessage(first, JSON.stringify({ type: "toggle_ready" }));
      expect(first.state).toEqual({ name: "Alice", ready: true, position: null });
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          started: false,
          connections: 2,
          players: [
            { id: "one", name: "Alice", ready: true, position: null },
            { id: "two", name: secondName, ready: false, position: null },
          ],
        }),
      );
      room.onMessage(first, JSON.stringify({ type: "toggle_ready" }));
      expect(first.state).toEqual({ name: "Alice", ready: false, position: null });
      const broadcastCount = broadcast.mock.calls.length;
      room.onMessage(first, JSON.stringify({ type: "set_name", name: "  " }));
      expect(first.state).toEqual({ name: "Alice", ready: false, position: null });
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
          connections: 2,
          players: [
            { id: "one", name: "Alice", ready: true, position: firstPosition },
            { id: "two", name: secondName, ready: true, position: secondPosition },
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
          connections: 1,
          players: [{ id: "two", name: secondName, ready: true, position: secondPosition }],
        }),
      );

      connections.mockReturnValue([second, latePlayer]);
      room.onClose(second);
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({ type: "room_state", started: false, connections: 0, players: [] }),
      );
      connections.mockReturnValue([first]);
      room.onConnect(first);
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          started: false,
          connections: 1,
          players: [{ id: "one", name: first.state?.name, ready: false, position: null }],
        }),
      );
    });
  });
});
