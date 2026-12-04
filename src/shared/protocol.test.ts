import { describe, expect, it } from "vitest";
import { ClientMessageSchema, ServerMessageSchema } from "./protocol";

describe("protocol schemas", () => {
  it("parses valid client ping message", () => {
    expect(ClientMessageSchema.parse({ type: "ping" })).toEqual({ type: "ping" });
  });

  it("rejects unknown client message types", () => {
    expect(ClientMessageSchema.safeParse({ type: "unknown" }).success).toBe(false);
  });

  it("parses valid server pong message", () => {
    expect(ServerMessageSchema.parse({ type: "pong", connections: 2 })).toEqual({
      type: "pong",
      connections: 2,
    });
  });

  it("parses named players in room state and rejects invalid players", () => {
    const state = {
      type: "room_state",
      connections: 2,
      players: [
        { id: "one", name: "brave-otter" },
        { id: "two", name: "calm-fox" },
      ],
    };
    expect(ServerMessageSchema.parse(state)).toEqual(state);
    expect(
      ServerMessageSchema.safeParse({ ...state, players: [{ id: "one", name: "" }] }).success,
    ).toBe(false);
  });
});
