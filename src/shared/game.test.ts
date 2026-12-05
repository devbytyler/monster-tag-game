import { describe, expect, it } from "vitest";
import { ENEMY_SPAWN } from "./enemy";
import { advanceGame, createGame, gameOutcome, removeGamePlayer, type GameState } from "./game";

const random = () => 0;

function playersAt(positions: Array<[string, number, number]>): GameState {
  const game = createGame(
    positions.map(([id]) => ({ id, lives: 1, velocity: 10 })),
    random,
  );
  return {
    ...game,
    activePlayers: new Map(
      positions.map(([id, x, y]) => [id, { position: { x, y }, velocity: 10 }]),
    ),
    enemies: [{ id: "enemy-1", position: { x: 300, y: 300 }, velocity: 0 }],
  };
}

describe("game simulation", () => {
  it("uses injected randomness for deterministic initial state", () => {
    const players = [
      { id: "one", lives: 1, velocity: 150 },
      { id: "two", lives: 1, velocity: 150 },
    ];
    const seeded = () => {
      let value = 42;
      return () => {
        value = (value * 16807) % 2147483647;
        return value / 2147483647;
      };
    };
    expect(createGame(players, seeded())).toEqual(createGame(players, seeded()));
  });

  it("moves, passes the curse, eliminates a player, and ends with a survivor", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 120, 100],
      ["three", 400, 300],
    ]);
    const moved = advanceGame(initial, new Map([["one", { x: 1, y: 0 }]]), 1, random);
    expect(moved.state.curse.cursedPlayerId).toBe("two");
    expect(moved.state.curse.immunity.has("one")).toBe(true);
    expect(initial.activePlayers.get("one")?.position).toEqual({ x: 100, y: 100 });
    expect(initial.curse.cursedPlayerId).toBe("one");

    const separated = advanceGame(moved.state, new Map([["two", { x: 1, y: 0 }]]), 2, random).state;
    const withEnemy = {
      ...separated,
      enemies: [{ id: "enemy-1", position: { x: 140, y: 100 }, velocity: 0 }],
    };
    const hit = advanceGame(withEnemy, new Map(), 0, random);
    expect(hit.eliminatedIds).toEqual(["two"]);
    expect(hit.state.lives.get("two")).toBe(0);
    expect(hit.state.curse.cursedPlayerId).toBe("one");
    expect(gameOutcome(hit.state)).toBeNull();
    const forfeited = removeGamePlayer(hit.state, "one", "forfeit", random);
    expect(forfeited.lives.get("one")).toBe(0);
    expect(gameOutcome(forfeited)).toEqual({ winnerId: "three" });
    expect(hit.state.activePlayers.has("one")).toBe(true);
  });

  it("resets surviving players and enemies when a hit costs a life", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 400, 300],
    ]);
    const state = {
      ...initial,
      lives: new Map([
        ["one", 2],
        ["two", 1],
      ]),
      enemies: [{ id: "enemy-1", position: { x: 100, y: 100 }, velocity: 0 }],
    };
    const result = advanceGame(state, new Map(), 0, random);
    expect(result.eliminatedIds).toEqual([]);
    expect(result.state.lives.get("one")).toBe(1);
    expect(result.state.resetVersion).toBe(1);
    expect(result.state.enemies[0].position).toEqual(ENEMY_SPAWN);
    expect(result.state.activePlayers.get("one")?.position).not.toEqual({ x: 100, y: 100 });
    expect(state.lives.get("one")).toBe(2);
  });

  it("handles simultaneous eliminations and solo games without a winner", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 100, 100],
    ]);
    const state = {
      ...initial,
      enemies: [{ id: "enemy-1", position: { x: 100, y: 100 }, velocity: 0 }],
    };
    const result = advanceGame(state, new Map(), 0, random);
    expect(result.eliminatedIds).toEqual(["one", "two"]);
    expect(gameOutcome(result.state)).toEqual({ winnerId: null });
    const solo = playersAt([["one", 100, 100]]);
    expect(gameOutcome(solo)).toBeNull();
    expect(gameOutcome(removeGamePlayer(solo, "one", "disconnect", random))).toEqual({
      winnerId: null,
    });
  });

  it("reassigns the curse and clears immunity when a player disconnects", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 200, 200],
      ["three", 400, 300],
    ]);
    const state = {
      ...initial,
      curse: { ...initial.curse, immunity: new Map([["one", 1]]) },
    };
    const result = removeGamePlayer(state, "one", "disconnect", random);
    expect(result.lives.has("one")).toBe(false);
    expect(result.curse.cursedPlayerId).toBe("two");
    expect(result.curse.immunity.has("one")).toBe(false);
    expect(gameOutcome(result)).toBeNull();
    expect(state.curse.immunity.has("one")).toBe(true);
  });
});
