import { describe, expect, it, vi } from "vitest";
import { ENEMY_RADIUS } from "./enemy";
import {
  advanceGame,
  createGame,
  DEFAULT_GAME_CONFIG,
  gameOutcome,
  removeGamePlayer,
  restoreGame,
  type GameState,
} from "./game";
import { ARENA_HEIGHT, ARENA_WIDTH, TICK_SECONDS } from "./arena";
import { advancePlayer, PLAYER_RADIUS } from "./player";
import { ish, sampleIsh } from "./ish";
import { repeat } from "./repeat";

const random = () => 0;

function playersAt(positions: Array<[string, number, number]>): GameState {
  const game = createGame(
    positions.map(([id]) => ({ id, health: 1, velocity: 10 })),
    random,
  );
  return {
    ...game,
    activePlayers: new Map(
      positions.map(([id, x, y]) => [
        id,
        { position: { x, y }, velocity: 10, acceleration: 0, mods: [], respawnVersion: 0 },
      ]),
    ),
    enemies: [
      { id: "enemy-1", position: { x: 300, y: 300 }, velocity: 0, acceleration: 0, mods: [] },
    ],
    arenaMods: [],
  };
}

describe("game simulation", () => {
  it("generates repeat entries only as they are requested", () => {
    const define = vi.fn((index: number) => index);
    const entries = repeat(3, define);
    const first = entries[Symbol.iterator]();
    expect(define).not.toHaveBeenCalled();
    expect(first.next().value).toBe(0);
    expect(define).toHaveBeenCalledTimes(1);
    expect(Array.from(entries)).toEqual([0, 1, 2]);
    expect(first.next().value).toBe(1);
  });

  it("lazily defines enemies and reuses the definition for previews, matches, and restoration", () => {
    const define = vi.fn((index: number) => ({
      id: `enemy-${index + 1}`,
      velocity: ish(50),
      acceleration: ish(2.5),
    }));
    const enemies = repeat(5, define);
    const config = { enemies, mods: [] };
    const player = { id: "one", health: 1, velocity: 150 };
    expect(define).not.toHaveBeenCalled();

    const previewIds = Array.from(enemies, ({ id }) => id);
    expect(previewIds).toEqual(["enemy-1", "enemy-2", "enemy-3", "enemy-4", "enemy-5"]);
    expect(define).toHaveBeenCalledTimes(5);

    const game = createGame([player], random, config);
    const rematch = createGame([player], random, config);
    const restored = restoreGame(
      [{ ...player, position: { x: 100, y: 100 }, isCursed: true }],
      false,
      random,
      config,
    );
    for (const state of [game, rematch, restored]) {
      expect(state.enemies.map(({ id }) => id)).toEqual(previewIds);
      expect(
        state.enemies.every(
          ({ velocity, acceleration }) => velocity === 45 && acceleration === 2.25,
        ),
      ).toBe(true);
    }
    expect(define).toHaveBeenCalledTimes(20);
    expect(Array.from(repeat(0, define))).toEqual([]);
    for (const count of [-1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => repeat(count, define)).toThrow("Repeat count");
    }
  });

  it("uses injected randomness for deterministic initial state", () => {
    const players = [
      { id: "one", health: 1, velocity: 150 },
      { id: "two", health: 1, velocity: 150 },
    ];
    const seeded = (value = 42) => {
      return () => {
        value = (value * 16807) % 2147483647;
        return value / 2147483647;
      };
    };
    const game = createGame(players, seeded());
    expect(game).toEqual(createGame(players, seeded()));
    expect(game.enemies.map(({ position }) => position)).not.toEqual(
      createGame(players, seeded(43)).enemies.map(({ position }) => position),
    );
    expect(game.arenaMods).toHaveLength(DEFAULT_GAME_CONFIG.mods.length);
    expect(new Set(game.arenaMods.map((mod) => mod.id)).size).toBe(DEFAULT_GAME_CONFIG.mods.length);
    expect(game.arenaMods.filter((mod) => mod.name === "life")).toHaveLength(1);
    expect(game.activePlayers.get("one")?.acceleration).toBe(0);
    expect(game.enemies.every((enemy) => enemy.velocity >= 45 && enemy.velocity < 55)).toBe(true);
    expect(
      game.enemies.every((enemy) => enemy.acceleration >= 2.25 && enemy.acceleration < 2.75),
    ).toBe(true);
    expect(new Set(game.enemies.map((enemy) => enemy.velocity)).size).toBeGreaterThan(1);
  });

  it("samples ish values once per enemy when creating or restoring a game", () => {
    const player = { id: "one", health: 1, velocity: 150 };
    const config = {
      enemies: [{ id: "enemy", velocity: ish(50), acceleration: ish(2.5) }],
      mods: [],
    };
    for (const [sample, velocity, acceleration] of [
      [0, 45, 2.25],
      [0.5, 50, 2.5],
      [0.999999, 54.99999, 2.7499995],
    ]) {
      const create = createGame([player], () => sample, config);
      const restore = restoreGame(
        [{ ...player, position: { x: 100, y: 100 }, isCursed: true }],
        false,
        () => sample,
        config,
      );
      for (const game of [create, restore]) {
        expect(game.enemies[0].velocity).toBeCloseTo(velocity);
        expect(game.enemies[0].acceleration).toBeCloseTo(acceleration);
      }
    }
    expect(sampleIsh(ish(-50), () => 0)).toBe(-55);
    expect(sampleIsh(ish(0), () => 0)).toBe(0);
    expect(sampleIsh(ish(50, 0), () => 0)).toBe(50);
    expect(() => ish(50, -1)).toThrow("Invalid ish");
    expect(() => ish(Infinity)).toThrow("Invalid ish");
    expect(() =>
      createGame([player], random, {
        enemies: [{ id: "bad", velocity: ish(1, 2) }],
        mods: [],
      }),
    ).toThrow("Invalid enemy configuration");
    expect(() =>
      createGame([player], random, {
        enemies: [{ id: "bad", velocity: 50, acceleration: ish(0.1, 0.2) }],
        mods: [],
      }),
    ).toThrow("Invalid enemy configuration");
  });

  it("places every character inside the arena and apart even when random candidates keep colliding", () => {
    const game = createGame(
      [
        { id: "one", health: 1, velocity: 150 },
        { id: "two", health: 1, velocity: 150 },
      ],
      () => 0.999999,
    );
    const characters = [
      ...Array.from(game.activePlayers.values(), ({ position }) => ({
        position,
        radius: PLAYER_RADIUS,
      })),
      ...game.enemies.map(({ position }) => ({ position, radius: ENEMY_RADIUS })),
    ];
    for (const [index, { position, radius }] of characters.entries()) {
      expect(position.x).toBeGreaterThanOrEqual(radius);
      expect(position.x).toBeLessThanOrEqual(ARENA_WIDTH - radius);
      expect(position.y).toBeGreaterThanOrEqual(radius);
      expect(position.y).toBeLessThanOrEqual(ARENA_HEIGHT - radius);
      for (const other of characters.slice(0, index)) {
        expect(
          Math.hypot(position.x - other.position.x, position.y - other.position.y),
        ).toBeGreaterThanOrEqual(radius + other.radius + 30);
      }
    }
  });

  it("accepts a match-specific array of different mods", () => {
    const mods = [
      { name: "haste", stat: "velocity" as const, amount: 10, time: 10 },
      { name: "haste", stat: "velocity" as const, amount: 11, time: 20 },
      { name: "life", stat: "health" as const, amount: 1, time: null },
      { name: "life", stat: "health" as const, amount: 1, time: 10 },
    ];
    const game = createGame([{ id: "one", health: 1, velocity: 150 }], random, {
      ...DEFAULT_GAME_CONFIG,
      mods,
    });

    expect(
      game.arenaMods.map(({ name, stat, amount, time }) => ({ name, stat, amount, time })),
    ).toEqual(mods);
  });

  it("collects drag and haste as independent mods and restores velocity as each expires", () => {
    const initial = playersAt([["one", 100, 100]]);
    const pickup = (id: string, name: string, amount: number, time: number) => ({
      id,
      name,
      stat: "velocity" as const,
      amount,
      time,
      position: { x: 100, y: 100 },
    });
    const collected = advanceGame(
      { ...initial, arenaMods: [pickup("drag", "drag", -50, 10), pickup("haste", "haste", 50, 5)] },
      new Map(),
      0,
      random,
    ).state;
    expect(collected.activePlayers.get("one")?.velocity).toBe(10);
    expect(collected.activePlayers.get("one")?.mods).toHaveLength(2);
    const slower = advanceGame(collected, new Map(), 5, random).state;
    expect(slower.activePlayers.get("one")?.velocity).toBe(-40);
    const restored = advanceGame(slower, new Map(), 5, random).state;
    expect(restored.activePlayers.get("one")?.velocity).toBe(10);
    expect(restored.activePlayers.get("one")?.mods).toEqual([]);
  });

  it("uses each configured enemy's velocity in new and restored games", () => {
    const config = {
      enemies: [
        { id: "slow", velocity: 20, acceleration: 0 },
        { id: "fast", velocity: 70, acceleration: 0 },
      ],
      mods: [],
    };
    const player = { id: "one", health: 1, velocity: 150 };
    const game = createGame([player], random, config);
    expect(
      game.enemies.map(({ id, velocity, acceleration }) => ({ id, velocity, acceleration })),
    ).toEqual(config.enemies);
    const moved = advanceGame(game, new Map(), 0.1, random).state;
    for (const [index, enemy] of moved.enemies.entries()) {
      expect(
        Math.hypot(
          enemy.position.x - game.enemies[index].position.x,
          enemy.position.y - game.enemies[index].position.y,
        ),
      ).toBeCloseTo(config.enemies[index].velocity * 0.1);
    }
    const savedPosition = { x: 8, y: 8 };
    const restored = restoreGame(
      [{ ...player, position: savedPosition, isCursed: true }],
      false,
      random,
      config,
    );
    expect(
      restored.enemies.map(({ id, velocity, acceleration }) => ({ id, velocity, acceleration })),
    ).toEqual(config.enemies);
    expect(restored.activePlayers.get("one")?.position).toEqual(savedPosition);
    for (const { position } of restored.enemies) {
      expect(
        Math.hypot(position.x - savedPosition.x, position.y - savedPosition.y),
      ).toBeGreaterThanOrEqual(ENEMY_RADIUS + PLAYER_RADIUS + 30);
    }
  });

  it("rejects invalid configured enemy velocities and duplicate ids", () => {
    const players = [{ id: "one", health: 1, velocity: 150 }];
    for (const velocity of [-1, Infinity, NaN]) {
      expect(() =>
        createGame(players, random, { enemies: [{ id: "enemy", velocity }], mods: [] }),
      ).toThrow("Invalid enemy configuration");
    }
    expect(() =>
      createGame(players, random, {
        enemies: [
          { id: "enemy", velocity: 1 },
          { id: "enemy", velocity: 2 },
        ],
        mods: [],
      }),
    ).toThrow("Invalid enemy configuration");
  });

  it("preserves configured player acceleration through movement and restoration", () => {
    const player = { id: "one", health: 1, velocity: 10, acceleration: 10 };
    const config = { enemies: [], mods: [] };
    const game = createGame([player], random, config);
    const initial = game.activePlayers.get("one");
    if (!initial) throw new Error("Missing player");
    const moved = advanceGame(game, new Map([["one", { x: 1, y: 0 }]]), 1, random).state;
    expect(moved.activePlayers.get("one")?.velocity).toBeCloseTo(11);
    expect(moved.activePlayers.get("one")).toEqual(advancePlayer(initial, { x: 1, y: 0 }, 1));
    const restored = restoreGame(
      [{ ...player, position: { x: 100, y: 100 }, isCursed: true }],
      false,
      random,
      config,
    );
    expect(restored.activePlayers.get("one")?.acceleration).toBe(10);
    expect(() => createGame([{ ...player, acceleration: -1 }], random, config)).toThrow(
      "Invalid player acceleration",
    );
    expect(() =>
      createGame([player], random, {
        enemies: [{ id: "bad", velocity: 1, acceleration: Infinity }],
        mods: [],
      }),
    ).toThrow("Invalid enemy configuration");
  });

  it("collects a pickup once, applies its boost, and expires it after ten seconds", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 100, 100],
    ]);
    const mod = {
      id: "pickup",
      position: { x: 100, y: 100 },
      name: "haste",
      stat: "velocity" as const,
      amount: 50,
      time: 10,
    };
    const collected = advanceGame({ ...initial, arenaMods: [mod] }, new Map(), 0, random);
    expect(collected.changed).toBe(true);
    expect(collected.events).toEqual([
      { type: "pickup_collected", collector: "player", id: "one", pickup: "haste" },
      { type: "player_cursed", id: "two" },
    ]);
    expect(collected.state.arenaMods).toEqual([]);
    expect(collected.state.activePlayers.get("one")?.mods).toEqual([
      { name: "haste", stat: "velocity", amount: 50, time: 10 },
    ]);
    expect(collected.state.activePlayers.get("two")?.mods).toEqual([]);
    expect(initial.activePlayers.get("one")?.mods).toEqual([]);

    let state = collected.state;
    for (let tick = 0; tick < 10 / TICK_SECONDS - 1; tick++) {
      state = advanceGame(state, new Map(), TICK_SECONDS, random).state;
    }
    expect(state.activePlayers.get("one")?.mods).toHaveLength(1);
    const expired = advanceGame(state, new Map(), TICK_SECONDS, random);
    expect(expired.changed).toBe(true);
    expect(expired.events).toEqual([]);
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
            velocity: 80,
            mods: [{ name: "haste", stat: "velocity" as const, amount: 50, time: 0.5 }],
          },
        ],
      ]),
    };
    const result = advanceGame(state, new Map([["one", { x: 1, y: 0 }]]), 1, random);
    expect(result.state.activePlayers.get("one")?.position).toEqual({ x: 155, y: 100 });
    expect(result.state.activePlayers.get("one")?.mods).toEqual([]);
  });

  it("lets monsters collect pickups while pursuing, then applies and expires the boost", () => {
    const initial = playersAt([["one", 400, 100]]);
    const mod = {
      id: "pickup",
      position: { x: 118, y: 100 },
      name: "haste",
      stat: "velocity" as const,
      amount: 50,
      time: 10,
    };
    const state = {
      ...initial,
      enemies: [
        { id: "enemy-1", position: { x: 100, y: 100 }, velocity: 8, acceleration: 0, mods: [] },
      ],
      arenaMods: [mod],
    };
    const collected = advanceGame(state, new Map(), 1, random);
    expect(collected.events).toEqual([
      { type: "pickup_collected", collector: "enemy", id: "enemy-1", pickup: "haste" },
    ]);
    expect(collected.state.enemies[0].position).toEqual({ x: 108, y: 100 });
    expect(collected.state.enemies[0].mods).toEqual([
      { name: "haste", stat: "velocity", amount: 50, time: 10 },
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
        { id: "enemy-1", position: { x: 118, y: 100 }, velocity: 0, acceleration: 0, mods: [] },
        { id: "enemy-2", position: { x: 118, y: 100 }, velocity: 0, acceleration: 0, mods: [] },
      ],
      arenaMods: [
        {
          id: "pickup",
          position: { x: 108, y: 100 },
          name: "haste",
          stat: "velocity" as const,
          amount: 50,
          time: 10,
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

  it("uses the remaining players for later pickups after a same-tick elimination", () => {
    const position = { x: 100, y: 100 };
    const initial: GameState = {
      ...playersAt([
        ["one", 100, 100],
        ["two", 100, 100],
      ]),
      arenaMods: [
        {
          id: "untouched",
          name: "life",
          stat: "health",
          amount: 1,
          time: null,
          position: { x: 80, y: 100 },
        },
        { id: "damage", name: "damage", stat: "health", amount: -1, time: null, position },
        { id: "life", name: "life", stat: "health", amount: 1, time: null, position },
      ],
    };
    const result = advanceGame(initial, new Map(), TICK_SECONDS, random);
    expect(result.events).toEqual([
      { type: "pickup_collected", collector: "player", id: "one", pickup: "damage" },
      { type: "player_eliminated", id: "one" },
      { type: "pickup_collected", collector: "player", id: "two", pickup: "life" },
      { type: "player_cursed", id: "two" },
    ]);
    expect(result.impacts).toEqual([]);
    expect(result.state.activePlayers.has("one")).toBe(false);
    expect(result.state.health.get("two")).toBe(2);
    expect(result.state.curse.cursedPlayerId).toBe("two");
    expect(result.state.arenaMods.map((mod) => mod.id)).toEqual(["untouched"]);
    expect(initial.arenaMods).toHaveLength(3);
    expect(initial.health.get("one")).toBe(1);
  });

  it("adds permanent health once and consumes it on a hit", () => {
    const initial = playersAt([["one", 100, 100]]);
    const health = {
      id: "health",
      position: { x: 100, y: 100 },
      name: "life",
      stat: "health" as const,
      amount: 1 as const,
      time: null,
    };
    const collected = advanceGame({ ...initial, arenaMods: [health] }, new Map(), 0, random);
    expect(collected.state.health.get("one")).toBe(2);
    expect(collected.state.activePlayers.get("one")?.mods).toEqual([]);
    expect(collected.state.arenaMods).toEqual([]);
    const moved = advanceGame(collected.state, new Map([["one", { x: 1, y: 0 }]]), 20, random);
    expect(moved.state.activePlayers.get("one")?.position).toEqual({ x: 300, y: 100 });
    expect(moved.state.health.get("one")).toBe(2);
    const withEnemy = {
      ...moved.state,
      activePlayers: new Map(
        [...moved.state.activePlayers].map(([id, player]) => [
          id,
          { ...player, velocity: 42, acceleration: 10 },
        ]),
      ),
      enemies: [
        { id: "enemy-1", position: { x: 300, y: 100 }, velocity: 0, acceleration: 0, mods: [] },
      ],
    };
    const hit = advanceGame(withEnemy, new Map(), 0, random);
    expect(hit.state.health.get("one")).toBe(1);
    expect(hit.state.activePlayers.get("one")?.mods).toEqual([]);
    expect(hit.state.activePlayers.get("one")?.respawnVersion).toBe(1);
    expect(hit.state.activePlayers.get("one")?.velocity).toBe(42);
    expect(gameOutcome(hit.state)).toBeNull();
    const survivor = hit.state.activePlayers.get("one");
    if (!survivor) throw new Error("Missing survivor");
    const finalHit = advanceGame(
      {
        ...hit.state,
        enemies: [
          { id: "enemy-1", position: survivor.position, velocity: 0, acceleration: 0, mods: [] },
        ],
      },
      new Map(),
      0,
      random,
    );
    expect(finalHit.state.health.get("one")).toBe(0);
    expect(finalHit.impacts).toEqual([
      { playerPosition: survivor.position, enemyPosition: finalHit.state.enemies[0].position },
    ]);
    expect(gameOutcome(finalHit.state)).toEqual({ winnerId: null });
  });

  it("wastes health pickups collected by monsters", () => {
    const initial = playersAt([["one", 100, 100]]);
    const state = {
      ...initial,
      arenaMods: [
        {
          id: "health",
          position: { x: 300, y: 300 },
          name: "life",
          stat: "health" as const,
          amount: 1 as const,
          time: null,
        },
        {
          id: "shield",
          position: { x: 300, y: 300 },
          name: "shield",
          stat: "health" as const,
          amount: null,
          time: 10,
        },
      ],
    };
    const result = advanceGame(state, new Map(), 0, random);
    expect(result.changed).toBe(true);
    expect(result.state.arenaMods).toEqual([]);
    expect(result.state.enemies[0].mods).toEqual([]);
    expect(result.state.health.get("one")).toBe(1);
  });

  it("stacks shields, ignores hits, and keeps collected lives after protection expires", () => {
    const initial = playersAt([["one", 100, 100]]);
    const shield = { name: "shield", stat: "health" as const, amount: null, time: 10 };
    const life = { name: "life", stat: "health" as const, amount: 1, time: null };
    const pickups = [
      { ...shield, id: "shield-1", position: { x: 100, y: 100 } },
      { ...shield, id: "shield-2", position: { x: 100, y: 100 } },
    ];
    const collected = advanceGame({ ...initial, arenaMods: pickups }, new Map(), 0, random).state;
    expect(collected.activePlayers.get("one")?.mods).toEqual([{ ...shield, time: 20 }]);
    const contact = {
      ...collected,
      enemies: [
        { id: "enemy", position: { x: 100, y: 100 }, velocity: 0, acceleration: 0, mods: [] },
      ],
      arenaMods: [{ ...life, id: "life", position: { x: 100, y: 100 } }],
    };
    const protectedState = advanceGame(contact, new Map(), 0, random).state;
    expect(protectedState.health.get("one")).toBe(2);
    expect(protectedState.activePlayers.get("one")?.position).toEqual({ x: 100, y: 100 });
    expect(protectedState.activePlayers.get("one")?.mods).toEqual([{ ...shield, time: 20 }]);
    const stillProtected = advanceGame(protectedState, new Map(), 19, random);
    expect(stillProtected.events).toEqual([]);
    expect(stillProtected.impacts).toEqual([]);
    expect(stillProtected.state.health.get("one")).toBe(2);
    const hit = advanceGame(stillProtected.state, new Map(), 1, random).state;
    expect(hit.health.get("one")).toBe(1);
    expect(hit.activePlayers.get("one")?.respawnVersion).toBe(1);
    expect(hit.activePlayers.get("one")?.mods).toEqual([]);
  });

  it("removes temporary health on expiry and eliminates a player left with none", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 400, 300],
    ]);
    const state = {
      ...initial,
      arenaMods: [
        {
          id: "temporary-health",
          position: { x: 100, y: 100 },
          name: "life",
          stat: "health" as const,
          amount: 1,
          time: 10,
        },
      ],
    };
    const collected = advanceGame(state, new Map(), 0, random).state;
    expect(collected.health.get("one")).toBe(2);
    const hit = advanceGame(
      {
        ...collected,
        enemies: [
          { id: "enemy-1", position: { x: 100, y: 100 }, velocity: 0, acceleration: 0, mods: [] },
        ],
      },
      new Map(),
      0,
      random,
    ).state;
    expect(hit.health.get("one")).toBe(1);
    const waiting = {
      ...hit,
      activePlayers: new Map(
        [...hit.activePlayers].map(([id, player]) => [
          id,
          id === "one"
            ? {
                ...player,
                mods: [
                  ...player.mods,
                  { name: "shield", stat: "health" as const, amount: null, time: 20 },
                ],
              }
            : player,
        ]),
      ),
      curse: { cursedPlayerId: "one", immunity: new Map<string, number>() },
      enemies: [
        { id: "enemy-1", position: { x: 300, y: 300 }, velocity: 0, acceleration: 0, mods: [] },
      ],
    };
    const result = advanceGame(waiting, new Map(), 10, random);
    expect(result.events).toEqual([
      { type: "player_eliminated", id: "one" },
      { type: "player_cursed", id: "two" },
    ]);
    expect(result.state.health.get("one")).toBe(0);
    expect(result.state.curse.cursedPlayerId).toBe("two");
    expect(gameOutcome(result.state)).toEqual({ winnerId: "two" });
  });

  it("eliminates and retargets the curse when a negative health mod reaches zero", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 400, 300],
    ]);
    const result = advanceGame(
      {
        ...initial,
        arenaMods: [
          {
            id: "harm",
            position: { x: 100, y: 100 },
            name: "harm",
            stat: "health",
            amount: -1,
            time: null,
          },
        ],
      },
      new Map(),
      0,
      random,
    );
    expect(result.events).toEqual([
      { type: "pickup_collected", collector: "player", id: "one", pickup: "harm" },
      { type: "player_eliminated", id: "one" },
      { type: "player_cursed", id: "two" },
    ]);
    expect(result.state.health.get("one")).toBe(0);
    expect(result.state.curse.cursedPlayerId).toBe("two");
  });

  it("expires temporary health without eliminating a player who still has health", () => {
    const initial = playersAt([["one", 100, 100]]);
    const state = {
      ...initial,
      arenaMods: [
        {
          id: "health",
          position: { x: 100, y: 100 },
          name: "life",
          stat: "health" as const,
          amount: 1,
          time: 10,
        },
      ],
    };
    const collected = advanceGame(state, new Map(), 0, random).state;
    const result = advanceGame(collected, new Map(), 10, random);
    expect(result.state.health.get("one")).toBe(1);
    expect(result.state.activePlayers.get("one")?.mods).toEqual([]);
    expect(gameOutcome(result.state)).toBeNull();
  });

  it("moves, passes the curse, eliminates a player, and ends with a survivor", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 118, 100],
      ["three", 400, 300],
    ]);
    const moved = advanceGame(initial, new Map([["one", { x: 1, y: 0 }]]), 1, random);
    expect(moved.state.curse.cursedPlayerId).toBe("two");
    expect(moved.events).toEqual([{ type: "player_cursed", id: "two" }]);
    expect(moved.state.curse.immunity.has("one")).toBe(true);
    expect(initial.activePlayers.get("one")?.position).toEqual({ x: 100, y: 100 });
    expect(initial.curse.cursedPlayerId).toBe("one");

    const separated = advanceGame(moved.state, new Map([["two", { x: 1, y: 0 }]]), 2, random).state;
    const withEnemy = {
      ...separated,
      enemies: [
        { id: "enemy-1", position: { x: 140, y: 100 }, velocity: 0, acceleration: 0, mods: [] },
      ],
    };
    const hit = advanceGame(withEnemy, new Map(), 0, random);
    expect(hit.events).toEqual([
      { type: "player_eliminated", id: "two" },
      { type: "player_cursed", id: "one" },
    ]);
    expect(hit.state.health.get("two")).toBe(0);
    expect(hit.state.curse.cursedPlayerId).toBe("one");
    expect(gameOutcome(hit.state)).toBeNull();
    const forfeited = removeGamePlayer(hit.state, "one", "forfeit", random);
    expect(forfeited.health.get("one")).toBe(0);
    expect(gameOutcome(forfeited)).toEqual({ winnerId: "three" });
    expect(hit.state.activePlayers.has("one")).toBe(true);
  });

  it("ignores a graze and respawns only the player who survives a direct hit", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 400, 300],
    ]);
    const state = {
      ...initial,
      health: new Map([
        ["one", 2],
        ["two", 1],
      ]),
      enemies: [
        { id: "enemy-1", position: { x: 123, y: 100 }, velocity: 2, acceleration: 0, mods: [] },
      ],
    };
    const inputs = new Map([["one", { x: 1, y: 0 }]]);
    const graze = advanceGame(state, inputs, 1, random);
    expect(graze.state.health.get("one")).toBe(2);
    expect(graze.state.activePlayers.get("one")?.respawnVersion).toBe(0);
    expect(graze.events).toEqual([]);
    expect(graze.impacts).toEqual([]);

    const result = advanceGame(graze.state, inputs, 0.25, random);
    expect(result.events).toEqual([{ type: "player_respawned", id: "one" }]);
    expect(result.impacts).toEqual([
      { playerPosition: { x: 112.5, y: 100 }, enemyPosition: { x: 120.5, y: 100 } },
    ]);
    expect(result.state.health.get("one")).toBe(1);
    expect(result.state.activePlayers.get("one")?.respawnVersion).toBe(1);
    expect(result.state.activePlayers.get("two")?.respawnVersion).toBe(0);
    expect(result.state.enemies[0].position).toEqual({ x: 120.5, y: 100 });
    expect(result.state.activePlayers.get("one")?.position).not.toEqual({ x: 100, y: 100 });
    expect(result.state.activePlayers.get("two")?.position).toEqual({ x: 400, y: 300 });
    expect(state.health.get("one")).toBe(2);
  });

  it("respawns every hit survivor without moving the enemy or other players", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 101, 100],
      ["three", 400, 300],
    ]);
    const state = {
      ...initial,
      health: new Map([
        ["one", 2],
        ["two", 2],
        ["three", 1],
      ]),
      enemies: [
        { id: "enemy-1", position: { x: 100, y: 100 }, velocity: 0, acceleration: 0, mods: [] },
      ],
    };
    const result = advanceGame(state, new Map(), 0, random);
    expect(result.state.activePlayers.get("one")?.respawnVersion).toBe(1);
    expect(result.state.activePlayers.get("two")?.respawnVersion).toBe(1);
    const one = result.state.activePlayers.get("one")?.position;
    const two = result.state.activePlayers.get("two")?.position;
    if (!one || !two) throw new Error("Missing respawn positions");
    expect(Math.hypot(one.x - two.x, one.y - two.y)).toBeGreaterThanOrEqual(2 * PLAYER_RADIUS + 30);
    expect(result.state.activePlayers.get("three")?.position).toEqual({ x: 400, y: 300 });
    expect(result.state.enemies[0].position).toEqual({ x: 100, y: 100 });
  });

  it("falls back to a safe respawn away from enemies and other players", () => {
    const bystander = { x: 66.5, y: 6.5 };
    const initial = playersAt([
      ["one", 10, 10],
      ["two", bystander.x, bystander.y],
    ]);
    const state = {
      ...initial,
      health: new Map([
        ["one", 2],
        ["two", 1],
      ]),
      enemies: [
        { id: "enemy-1", position: { x: 8, y: 8 }, velocity: 0, acceleration: 0, mods: [] },
      ],
    };
    const result = advanceGame(state, new Map(), 0, random);
    const position = result.state.activePlayers.get("one")?.position;
    expect(position).toBeDefined();
    if (!position) throw new Error("Missing respawn position");
    expect(Math.hypot(position.x - 8, position.y - 8)).toBeGreaterThanOrEqual(
      PLAYER_RADIUS + ENEMY_RADIUS + 30,
    );
    expect(Math.hypot(position.x - bystander.x, position.y - bystander.y)).toBeGreaterThanOrEqual(
      2 * PLAYER_RADIUS + 30,
    );
    expect(result.state.enemies[0].position).toEqual({ x: 8, y: 8 });
    expect(advanceGame(result.state, new Map(), 0, random).state.health.get("one")).toBe(1);
  });

  it("handles simultaneous eliminations and solo games without a winner", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 100, 100],
    ]);
    const state = {
      ...initial,
      enemies: [
        { id: "enemy-1", position: { x: 100, y: 100 }, velocity: 0, acceleration: 0, mods: [] },
      ],
    };
    const result = advanceGame(state, new Map(), 0, random);
    expect(result.events).toEqual([
      { type: "player_eliminated", id: "one" },
      { type: "player_eliminated", id: "two" },
    ]);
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
    expect(result.health.has("one")).toBe(false);
    expect(result.curse.cursedPlayerId).toBe("two");
    expect(result.curse.immunity.has("one")).toBe(false);
    expect(gameOutcome(result)).toBeNull();
    expect(state.curse.immunity.has("one")).toBe(true);
  });
});
