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
import { GameRoom } from "./room";

describe("worker", () => {
  it("returns Cloudflare from /api/", async () => {
    const res = await app.request("/api/");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: "Cloudflare" });
  });

  describe("room players", () => {
    it("broadcasts players joining and excludes a closing connection", () => {
      const room: GameRoom = Object.create(GameRoom.prototype);
      const makeConnection = (id: string) => {
        let state: { name: string } | null = null;
        return {
          id,
          get state() {
            return state;
          },
          setState(value: { name: string }) {
            state = value;
          },
        } as Connection<{ name: string }>;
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
          connections: 1,
          players: [{ id: "one", name: firstName }],
        }),
      );

      connections.mockReturnValue([first, second]);
      room.onConnect(second);
      const secondName = second.state?.name;
      expect(secondName).toMatch(/^[a-z]+-[a-z]+$/);
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          connections: 2,
          players: [
            { id: "one", name: firstName },
            { id: "two", name: secondName },
          ],
        }),
      );

      room.onClose(first);
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({
          type: "room_state",
          connections: 1,
          players: [{ id: "two", name: secondName }],
        }),
      );

      connections.mockReturnValue([second]);
      room.onClose(second);
      expect(broadcast).toHaveBeenLastCalledWith(
        JSON.stringify({ type: "room_state", connections: 0, players: [] }),
      );
    });
  });
});
