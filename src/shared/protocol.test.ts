import { describe, expect, it } from "vitest";
import { canStartRoom, ClientMessageSchema, ServerMessageSchema } from "./protocol";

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

  it("parses an explicit join rejection", () => {
    const rejection = { type: "join_rejected", message: "Room has started." };
    expect(ServerMessageSchema.parse(rejection)).toEqual(rejection);
  });

  it("parses named players in room state and rejects invalid players", () => {
    const state = {
      type: "room_state",
      started: false,
      connections: 2,
      players: [
        { id: "one", name: "brave-otter", ready: false, position: null },
        { id: "two", name: "calm-fox", ready: true, position: null },
      ],
    };
    expect(ServerMessageSchema.parse(state)).toEqual(state);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        players: [{ id: "one", name: "", ready: false, position: null }],
      }).success,
    ).toBe(false);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        started: true,
        players: [{ id: "one", name: "Alice", ready: true, position: { x: -1, y: 20 } }],
      }).success,
    ).toBe(false);
  });

  it("allows starting only with at least one player and everyone ready", () => {
    expect(canStartRoom([])).toBe(false);
    expect(canStartRoom([{ ready: true }, { ready: false }])).toBe(false);
    expect(canStartRoom([{ ready: true }, { ready: true }])).toBe(true);
    expect(ClientMessageSchema.parse({ type: "start" })).toEqual({ type: "start" });
  });

  it("normalizes names and rejects invalid names", () => {
    expect(ClientMessageSchema.parse({ type: "set_name", name: "  Alice  " })).toEqual({
      type: "set_name",
      name: "Alice",
    });
    for (const name of ["   ", "a".repeat(33), "Alice\nBob"]) {
      expect(ClientMessageSchema.safeParse({ type: "set_name", name }).success).toBe(false);
    }
    expect(ClientMessageSchema.parse({ type: "toggle_ready" })).toEqual({ type: "toggle_ready" });
  });
});
