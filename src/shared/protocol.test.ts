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

  it("accepts only bounded whole-number movement directions", () => {
    expect(ClientMessageSchema.parse({ type: "move", x: -1, y: 1 })).toEqual({
      type: "move",
      x: -1,
      y: 1,
    });
    for (const x of [-2, 2, 0.5]) {
      expect(ClientMessageSchema.safeParse({ type: "move", x, y: 0 }).success).toBe(false);
    }
    expect(ClientMessageSchema.safeParse({ type: "move", x: 0 }).success).toBe(false);
  });

  it("parses named players in room state and rejects invalid players", () => {
    const state = {
      type: "room_state",
      started: false,
      resetVersion: 0,
      connections: 2,
      arenaMods: [],
      enemies: [],
      players: [
        {
          id: "one",
          name: "brave-otter",
          ready: false,
          isCursed: false,
          lives: 1,
          velocity: 150,
          mods: [],
          position: null,
        },
        {
          id: "two",
          name: "calm-fox",
          ready: true,
          isCursed: false,
          lives: 1,
          velocity: 150,
          mods: [],
          position: null,
        },
      ],
    };
    expect(ServerMessageSchema.parse(state)).toEqual(state);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        players: [{ id: "one", name: "Alice", ready: false, position: null }],
      }).success,
    ).toBe(false);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        players: [
          {
            id: "one",
            name: "",
            ready: false,
            isCursed: false,
            lives: 1,
            velocity: 150,
            mods: [],
            position: null,
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        started: true,
        players: [
          {
            id: "one",
            name: "Alice",
            ready: true,
            isCursed: true,
            lives: 1,
            velocity: 150,
            mods: [],
            position: { x: -1, y: 20 },
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("requires nonnegative finite velocity for players and enemies", () => {
    const player = {
      id: "one",
      name: "Alice",
      ready: true,
      isCursed: true,
      lives: 1,
      velocity: 0,
      mods: [],
      position: { x: 50, y: 50 },
    };
    const enemy = { id: "enemy", velocity: 80, position: { x: 100, y: 100 }, mods: [] };
    const state = {
      type: "room_state",
      started: true,
      resetVersion: 0,
      connections: 1,
      arenaMods: [],
      players: [player],
      enemies: [enemy],
    };
    expect(ServerMessageSchema.safeParse(state).success).toBe(true);
    for (const velocity of [-1, Infinity, NaN]) {
      expect(
        ServerMessageSchema.safeParse({ ...state, players: [{ ...player, velocity }] }).success,
      ).toBe(false);
      expect(
        ServerMessageSchema.safeParse({ ...state, enemies: [{ ...enemy, velocity }] }).success,
      ).toBe(false);
    }
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        enemies: [{ id: "enemy", position: enemy.position }],
      }).success,
    ).toBe(false);
  });

  it("requires a nonnegative integer life count", () => {
    const player = {
      id: "one",
      name: "Alice",
      ready: true,
      isCursed: false,
      lives: 1,
      velocity: 150,
      mods: [],
      position: { x: 50, y: 50 },
    };
    const state = {
      type: "room_state",
      started: true,
      resetVersion: 0,
      connections: 1,
      arenaMods: [],
      players: [player],
      enemies: [],
    };
    for (const lives of [0, 1, 2]) {
      expect(
        ServerMessageSchema.safeParse({ ...state, players: [{ ...player, lives }] }).success,
      ).toBe(true);
    }
    for (const lives of [-1, 0.5, Infinity, NaN, undefined]) {
      expect(
        ServerMessageSchema.safeParse({ ...state, players: [{ ...player, lives }] }).success,
      ).toBe(false);
    }
  });

  it("validates arena pickups and temporary or permanent player mods", () => {
    const mod = { type: "velocity", amount: 50, remainingSeconds: 10 };
    const state = {
      type: "room_state",
      started: true,
      resetVersion: 0,
      connections: 1,
      arenaMods: [{ id: "mod-1", position: { x: 100, y: 100 }, ...mod }],
      enemies: [],
      players: [
        {
          id: "one",
          name: "Alice",
          ready: true,
          isCursed: true,
          lives: 1,
          velocity: 200,
          position: { x: 50, y: 50 },
          mods: [mod, { ...mod, remainingSeconds: null }],
        },
      ],
    };
    expect(ServerMessageSchema.parse(state)).toEqual(state);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        arenaMods: [{ ...state.arenaMods[0], remainingSeconds: -1 }],
      }).success,
    ).toBe(false);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        arenaMods: [{ id: "mod-1", position: { x: 100, y: 100 }, mod }],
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
