import { describe, expect, it } from "vitest";
import { ENEMY_SPAWN } from "./enemy";
import { advanceGame, createGame, gameOutcome, removeGamePlayer, type GameState } from "./game";
import { VELOCITY_MOD_BONUS, VELOCITY_MOD_SECONDS } from "./mod";
import { TICK_SECONDS } from "./arena";

const random = () => 0;

function playersAt(positions: Array<[string, number, number]>): GameState {
  const game = createGame(
    positions.map(([id]) => ({ id, lives: 1, velocity: 10 })),
    random,
  );
  return {
    ...game,
    activePlayers: new Map(
      positions.map(([id, x, y]) => [id, { position: { x, y }, velocity: 10, mods: [] }]),
    ),
    enemies: [{ id: "enemy-1", position: { x: 300, y: 300 }, velocity: 0, mods: [] }],
    arenaMods: [],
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
    const game = createGame(players, seeded());
    expect(game).toEqual(createGame(players, seeded()));
    expect(game.arenaMods).toHaveLength(5);
    expect(new Set(game.arenaMods.map((mod) => mod.id)).size).toBe(5);
  });

  it("collects a pickup once, applies its boost, and expires it after ten seconds", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 100, 100],
    ]);
    const mod = {
      id: "pickup",
      position: { x: 100, y: 100 },
      type: "velocity" as const,
      amount: VELOCITY_MOD_BONUS,
      remainingSeconds: 10,
    };
    const collected = advanceGame({ ...initial, arenaMods: [mod] }, new Map(), 0, random);
    expect(collected.changed).toBe(true);
    expect(collected.state.arenaMods).toEqual([]);
    expect(collected.state.activePlayers.get("one")?.mods).toEqual([
      { type: "velocity", amount: VELOCITY_MOD_BONUS, remainingSeconds: 10 },
    ]);
    expect(collected.state.activePlayers.get("two")?.mods).toEqual([]);
    expect(initial.activePlayers.get("one")?.mods).toEqual([]);

    let state = collected.state;
    for (let tick = 0; tick < VELOCITY_MOD_SECONDS / TICK_SECONDS - 1; tick++) {
      state = advanceGame(state, new Map(), TICK_SECONDS, random).state;
    }
    expect(state.activePlayers.get("one")?.mods).toHaveLength(1);
    const expired = advanceGame(state, new Map(), TICK_SECONDS, random);
    expect(expired.changed).toBe(true);
    expect(expired.state.activePlayers.get("one")?.mods).toEqual([]);
  });

  it("moves with stacked boosts and uses only the remaining duration within a tick", () => {
    const initial = playersAt([["one", 100, 100]]);
    const player = initial.activePlayers.get("one");
    if (!player) throw new Error("Missing player");
    const state = {
      ...initial,
      activePlayers: new Map([
        [
          "one",
          {
            ...player,
            mods: [
              { type: "velocity" as const, amount: 50, remainingSeconds: 0.5 },
              { type: "velocity" as const, amount: 20, remainingSeconds: null },
            ],
          },
        ],
      ]),
    };
    const result = advanceGame(state, new Map([["one", { x: 1, y: 0 }]]), 1, random);
    expect(result.state.activePlayers.get("one")?.position).toEqual({ x: 155, y: 100 });
    expect(result.state.activePlayers.get("one")?.mods).toEqual([
      { type: "velocity", amount: 20, remainingSeconds: null },
    ]);
  });

  it("lets monsters collect pickups while pursuing, then applies and expires the boost", () => {
    const initial = playersAt([["one", 400, 100]]);
    const mod = {
      id: "pickup",
      position: { x: 120, y: 100 },
      type: "velocity" as const,
      amount: 50,
      remainingSeconds: 10,
    };
    const state = {
      ...initial,
      enemies: [{ id: "enemy-1", position: { x: 100, y: 100 }, velocity: 8, mods: [] }],
      arenaMods: [mod],
    };
    const collected = advanceGame(state, new Map(), 1, random);
    expect(collected.state.enemies[0].position).toEqual({ x: 108, y: 100 });
    expect(collected.state.enemies[0].mods).toEqual([
      { type: "velocity", amount: 50, remainingSeconds: 10 },
    ]);
    expect(collected.state.arenaMods).toEqual([]);
    expect(state.enemies[0].mods).toEqual([]);
    const boosted = advanceGame(collected.state, new Map(), 1, random);
    expect(boosted.state.enemies[0].position).toEqual({ x: 166, y: 100 });

    const stationary = {
      ...boosted.state,
      curse: { cursedPlayerId: null, immunity: new Map<string, number>() },
    };
    const expired = advanceGame(stationary, new Map(), 9, random);
    expect(expired.state.enemies[0].mods).toEqual([]);
    expect(expired.state.enemies[0].position).toEqual({ x: 166, y: 100 });
    expect(expired.changed).toBe(true);
    const resumed = advanceGame(
      { ...expired.state, curse: { cursedPlayerId: "one", immunity: new Map() } },
      new Map(),
      1,
      random,
    );
    expect(resumed.state.enemies[0].position).toEqual({ x: 174, y: 100 });
  });

  it("gives a contested pickup to one collector, prioritizing players", () => {
    const initial = playersAt([["one", 100, 100]]);
    const state = {
      ...initial,
      enemies: [
        { id: "enemy-1", position: { x: 122, y: 100 }, velocity: 0, mods: [] },
        { id: "enemy-2", position: { x: 122, y: 100 }, velocity: 0, mods: [] },
      ],
      arenaMods: [
        {
          id: "pickup",
          position: { x: 111, y: 100 },
          type: "velocity" as const,
          amount: 50,
          remainingSeconds: 10,
        },
      ],
    };
    const result = advanceGame(state, new Map(), 0, random);
    expect(result.state.activePlayers.get("one")?.mods).toHaveLength(1);
    expect(result.state.enemies.every((enemy) => enemy.mods.length === 0)).toBe(true);
    expect(result.state.arenaMods).toEqual([]);
    const noPlayer = {
      ...state,
      activePlayers: new Map(),
      curse: { ...state.curse, cursedPlayerId: null },
    };
    const monsters = advanceGame(noPlayer, new Map(), 0, random);
    expect(monsters.state.enemies.map((enemy) => enemy.mods.length)).toEqual([1, 0]);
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
      enemies: [{ id: "enemy-1", position: { x: 140, y: 100 }, velocity: 0, mods: [] }],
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
      enemies: [{ id: "enemy-1", position: { x: 100, y: 100 }, velocity: 0, mods: [] }],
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
      enemies: [{ id: "enemy-1", position: { x: 100, y: 100 }, velocity: 0, mods: [] }],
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
