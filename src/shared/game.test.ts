import { describe, expect, it, vi } from "vitest";
import { ENEMY_RADIUS } from "./enemy";
import { addCharacterMod, DEFAULT_CHARACTER_SIZE } from "./character";
import { chance } from "./util";
import {
  advanceGame,
  createGame,
  DEFAULT_GAME_CONFIG,
  gameOutcome,
  removeGamePlayer,
  restoreGame,
  roundWinners,
  type GameState,
} from "./game";
import { ARENA_HEIGHT, ARENA_PLAY_INSET, ARENA_WIDTH, TICK_SECONDS, trySafeSpawn } from "./arena";
import {
  advancePlayer,
  PLAYER_ACCELERATION,
  PLAYER_RADIUS,
  PLAYER_SIDE_EDGE,
  PLAYER_SPEED,
} from "./player";
import { ish, sampleIsh } from "./util/ish";
import { every } from "./util/every";
import { createArenaMods, MOD_RADIUS, prepareModDefinitions } from "./mod";
import { repeat } from "./util/repeat";
import { choiceOptions, resolveSample, sample } from "./util/sample";
import { captureTheFlag, glutton, mineField, minions, speedDemon, squeeze } from "./levels";
import { cleanse, disorientation, haste, life, randomMod, revive, shield, snare } from "./mods";
import { freePlay, party, tutorial } from "./games";

const random = () => 0;

function playersAt(positions: Array<[string, number, number]>): GameState {
  const game = createGame(
    positions.map(([id]) => ({ id, health: 1, velocity: 10 })),
    random,
    { enemies: [], mods: [] },
  );
  return {
    ...game,
    activePlayers: new Map(
      positions.map(([id, x, y]) => [
        id,
        {
          size: 24,
          visible: true,
          position: { x, y },
          velocity: 10,
          acceleration: 0,
          magnetism: 0,
          mods: [],
          respawnVersion: 0,
          stamina: 100,
          exhaustion: 0,
        },
      ]),
    ),
    enemies: [
      {
        size: 24,
        visible: true,
        id: "enemy-1",
        name: "golem",
        position: { x: 300, y: 300 },
        velocity: 0,
        acceleration: 0,
        magnetism: 0,
        mods: [],
      },
    ],
    arenaMods: [],
  };
}

describe("game simulation", () => {
  it("includes revive in the Free Play random pickup schedule", () => {
    const rounds = freePlay()[Symbol.iterator]();
    const round = rounds.next();
    if (round.done) throw new Error("Missing Free Play round");
    expect(round.value.mods).toContainEqual({
      kind: "every",
      interval: expect.anything(),
      value: randomMod,
    });
  });

  it("revives one eliminated player at random when the revive pickup is collected", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 400, 300],
      ["three", 500, 300],
    ]);
    const state: GameState = {
      ...initial,
      enemies: [],
      health: new Map([
        ["one", 1],
        ["two", 0],
        ["three", 0],
      ]),
      // The collector's boosts must not carry over to the revived player.
      activePlayers: new Map([
        [
          "one",
          {
            ...addCharacterMod(initial.activePlayers.get("one")!, { ...haste, hidden: false }),
            size: 48,
            growth: 5,
            acceleration: 3,
          },
        ],
      ]),
      arenaMods: [{ ...revive, hidden: false, id: "revive", position: { x: 100, y: 100 } }],
    };

    const result = advanceGame(state, new Map(), 0, () => 0);

    expect(result.events).toEqual([
      { type: "pickup_collected", collector: "player", id: "one", pickup: "revive" },
      { type: "player_respawned", id: "two" },
    ]);
    expect(result.state.health.get("two")).toBe(1);
    expect(result.state.activePlayers.has("two")).toBe(true);
    expect(result.state.activePlayers.get("two")).toMatchObject({
      size: DEFAULT_CHARACTER_SIZE,
      velocity: PLAYER_SPEED,
      acceleration: PLAYER_ACCELERATION,
      mods: [],
      respawnVersion: 1,
    });
    expect(result.state.activePlayers.get("two")?.growth).toBeUndefined();
    expect(result.state.health.get("three")).toBe(0);
  });

  it.each([
    ["one", "two"],
    ["two", "two"],
  ])("cleanse collected while %s is cursed leaves %s cursed", (cursed, expected) => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 400, 300],
    ]);
    const state: GameState = {
      ...initial,
      enemies: [],
      curse: { cursedPlayerId: cursed, immunity: new Map() },
      arenaMods: [{ ...cleanse, id: "cleanse", position: { x: 100, y: 100 } }],
    };

    const result = advanceGame(state, new Map(), 0, () => 0);

    expect(result.state.curse.cursedPlayerId).toBe(expected);
    expect(result.state.curse.immunity.has("one")).toBe(cursed === "one");
    expect(result.state.arenaMods).toEqual([]);
  });

  it("cleanse skips shielded players", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 400, 300],
      ["three", 500, 300],
    ]);
    const two = initial.activePlayers.get("two")!;
    const state: GameState = {
      ...initial,
      enemies: [],
      curse: { cursedPlayerId: "one", immunity: new Map() },
      activePlayers: new Map(initial.activePlayers).set("two", { ...two, shielded: true }),
      arenaMods: [{ ...cleanse, id: "cleanse", position: { x: 100, y: 100 } }],
    };

    const result = advanceGame(state, new Map(), 0, () => 0);

    expect(result.state.curse.cursedPlayerId).toBe("three");
    expect(result.events).toContainEqual({ type: "player_cursed", id: "three" });
  });

  it.each([cleanse, revive])("lets a monster consume $name without effect", (mod) => {
    const initial = playersAt([["one", 100, 100]]);
    const enemy = initial.enemies[0];
    const state: GameState = {
      ...initial,
      arenaMods: [{ ...mod, id: "pickup", position: enemy.position }],
    };

    const result = advanceGame(state, new Map(), 0, () => 0);

    expect(result.state.arenaMods).toEqual([]);
    expect(result.state.enemies[0].mods).toEqual([]);
  });

  it.each([undefined, "existing"])(
    "blocks classified pickups with existing snare %s",
    (existingSnare) => {
      const initial = playersAt([["one", 100, 100]]);
      const player = initial.activePlayers.get("one");
      if (!player) throw new Error("Missing player");
      const disoriented = addCharacterMod(
        { ...player, ensnared: existingSnare },
        { ...disorientation, hidden: false },
      );
      const protectedPlayer = addCharacterMod(disoriented, { ...shield, hidden: false });
      const position = player.position;
      const arenaMods = [
        { ...snare, hidden: false, id: "snare", position },
        { ...disorientation, hidden: false, id: "confusion", position },
        {
          name: "harm",
          health: -1 as const,
          time: null,
          blockedByShield: true,
          id: "harm",
          position,
        },
        { ...haste, hidden: false, id: "haste", position },
        { ...life, hidden: false, id: "life", position },
      ];
      const result = advanceGame(
        { ...initial, enemies: [], activePlayers: new Map([["one", protectedPlayer]]), arenaMods },
        new Map(),
        0,
        random,
      );
      const next = result.state.activePlayers.get("one");
      expect(result.state.arenaMods).toEqual([]);
      expect(result.collections).toHaveLength(5);
      expect(result.state.health.get("one")).toBe(2);
      expect(next?.ensnared).toBe(existingSnare);
      expect(next?.mods.find((mod) => mod.reverseControls)).toMatchObject({ stacks: 1 });
      expect(next?.mods.find((mod) => mod.velocity === 50)).toBeDefined();
      expect(next?.mods.find((mod) => mod.shielded)).toBeDefined();

      const expired = advanceGame(
        {
          ...result.state,
          arenaMods: [{ ...snare, hidden: false, id: "later", position }],
        },
        new Map(),
        10,
        random,
      ).state;
      expect(expired.activePlayers.get("one")?.ensnared).toBe("later");
    },
  );

  it("uses pickup order when a shield and snare are collected together", () => {
    const initial = playersAt([["one", 100, 100]]);
    const position = { x: 100, y: 100 };
    const protection = { ...shield, hidden: false, id: "shield", position };
    const trap = { ...snare, hidden: false, id: "snare", position };
    const collect = (arenaMods: typeof initial.arenaMods) =>
      advanceGame(
        { ...initial, enemies: [], arenaMods },
        new Map(),
        0,
        random,
      ).state.activePlayers.get("one");
    expect(collect([protection, trap])?.ensnared).toBeUndefined();
    expect(collect([trap, protection])?.ensnared).toBe("snare");
  });

  it("blocks incoming curse tags but permits outgoing tags and forced reassignment", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 100, 100],
      ["three", 100, 100],
    ]);
    const second = initial.activePlayers.get("two");
    const first = initial.activePlayers.get("one");
    if (!first || !second) throw new Error("Missing players");
    const protectedSecond = addCharacterMod(second, { ...shield, hidden: false });
    const protectedPlayers = new Map(initial.activePlayers).set("two", protectedSecond);
    const state = { ...initial, enemies: [], activePlayers: protectedPlayers };
    const tagged = advanceGame(state, new Map(), 0, random).state;
    expect(tagged.curse.cursedPlayerId).toBe("three");
    const onlyProtectedTarget = {
      ...state,
      activePlayers: new Map([
        ["one", first],
        ["two", protectedSecond],
      ]),
    };
    expect(advanceGame(onlyProtectedTarget, new Map(), 0, random).state.curse.cursedPlayerId).toBe(
      "one",
    );
    expect(advanceGame(onlyProtectedTarget, new Map(), 10, random).state.curse.cursedPlayerId).toBe(
      "two",
    );
    const forced = removeGamePlayer(state, "one", "disconnect", random);
    expect(forced.curse.cursedPlayerId).toBe("two");
    const outgoing = advanceGame(
      { ...state, curse: { cursedPlayerId: "two", immunity: new Map() } },
      new Map(),
      0,
      random,
    ).state;
    expect(outgoing.curse.cursedPlayerId).toBe("one");
    const alone = advanceGame(
      {
        ...state,
        activePlayers: new Map([["two", addCharacterMod(second, { ...shield, hidden: false })]]),
        curse: { cursedPlayerId: "two", immunity: new Map() },
      },
      new Map(),
      0,
      random,
    ).state;
    expect(alone.curse.cursedPlayerId).toBe("two");
  });

  it("protects the Mine Field enemy permanently and allows temporary enemy shields", () => {
    const initial = createGame([{ id: "one", health: 1, velocity: 10 }], random, mineField);
    const enemy = initial.enemies[0];
    expect(enemy.shielded).toBe(true);
    const mine = { ...initial.arenaMods[0], position: enemy.position };
    const player = initial.activePlayers.get("one");
    if (!player) throw new Error("Missing player");
    const state = {
      ...initial,
      activePlayers: new Map([["one", { ...player, position: { x: 700, y: 300 } }]]),
      arenaMods: [mine],
    };
    const permanent = advanceGame(state, new Map(), 0, random).state;
    expect(permanent.arenaMods).toEqual([]);
    expect(permanent.enemies[0].velocity).toBe(enemy.velocity);
    expect(permanent.enemies[0].mods).toEqual([]);
    const temporary = advanceGame(
      {
        ...state,
        enemies: [{ ...enemy, shielded: false }],
        arenaMods: [{ ...shield, hidden: false, id: "shield", position: enemy.position }, mine],
      },
      new Map(),
      0,
      random,
    ).state;
    expect(temporary.enemies[0].mods).toMatchObject([{ shielded: true }]);
    expect(temporary.enemies[0].velocity).toBe(enemy.velocity);
    expect(temporary.arenaMods).toEqual([]);
  });

  it("provides a finite, restartable tutorial with playable ten-second pickup levels", () => {
    const levels = Array.from(tutorial());
    const names = [
      "haste",
      "shield",
      "life",
      "invisibility",
      "all-seeing",
      "magnetism",
      "snare",
      "disorientation",
      "revive",
      "cleanse",
    ];
    expect(levels).toHaveLength(names.length);
    expect(names).toEqual(expect.arrayContaining(choiceOptions(randomMod).map((mod) => mod.name)));
    for (const [index, level] of levels.entries()) {
      const state = createGame([{ id: "one", health: 1, velocity: 100 }], () => 0.5, level);
      expect(state.duration).toBe(10);
      // Scheduled pickups only appear once time passes.
      const later = advanceGame(state, new Map(), 2, () => 0.5).state;
      expect(
        [...state.arenaMods, ...later.arenaMods].filter(
          (mod) => mod.name === names[index] && !mod.hidden,
        ).length,
      ).toBeGreaterThan(0);
      expect(gameOutcome(state, 9.999)).toBeNull();
      expect(gameOutcome(state, 10)).toEqual({ winnerId: null });
    }
    expect(
      createGame([{ id: "one", health: 1, velocity: 100 }], () => 0.5, levels[4]).arenaMods,
    ).toContainEqual(expect.objectContaining({ name: "life", hidden: true }));
    expect(Array.from(tutorial())).toEqual(levels);
  });

  it("lets different players collect All-Seeing and invisibility in the same tutorial level", () => {
    const level = Array.from(tutorial())[4];
    const game = createGame(
      [
        { id: "viewer", health: 1, velocity: 100 },
        { id: "hidden", health: 1, velocity: 100 },
      ],
      () => 0.5,
      level,
    );
    const eye = game.arenaMods.find((mod) => mod.name === "all-seeing");
    const cloak = game.arenaMods.find((mod) => mod.name === "invisibility");
    const viewer = game.activePlayers.get("viewer");
    const hidden = game.activePlayers.get("hidden");
    if (!eye || !cloak || !viewer || !hidden) throw new Error("Missing tutorial pickup or player");
    expect(eye.hidden).toBe(false);
    expect(cloak.hidden).toBe(false);
    const collected = advanceGame(
      {
        ...game,
        activePlayers: new Map([
          ["viewer", { ...viewer, position: eye.position }],
          ["hidden", { ...hidden, position: cloak.position }],
        ]),
      },
      new Map(),
      0,
      () => 0.5,
    ).state;
    expect(collected.activePlayers.get("viewer")?.mods).toContainEqual(
      expect.objectContaining({ name: "all-seeing", allSeeing: true }),
    );
    expect(collected.activePlayers.get("hidden")?.visible).toBe(false);
  });

  it("ends the party with Capture the Flag", () => {
    const levels = [...party()];
    expect(levels.map((level) => level.duration)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      45,
    ]);
    expect(levels.map((level) => level.mods)).toEqual([
      mineField.mods,
      speedDemon.mods,
      minions.mods,
      glutton.mods,
      squeeze.mods,
      captureTheFlag.mods,
    ]);
  });

  it("awards Capture the Flag to the longest-holding survivor", () => {
    const game = createGame(
      ["one", "two"].map((id) => ({ id, health: 1, velocity: 0 })),
      random,
      { enemies: [], mods: [], duration: 10, captureTheFlag: true },
    );
    const holder = game.curse.cursedPlayerId!;
    const other = holder === "one" ? "two" : "one";
    const held = advanceGame(game, new Map(), 2, random).state;
    expect(held.flagHeld).toEqual(new Map([[holder, 2]]));
    expect(gameOutcome(held, 9)).toBeNull();
    expect(gameOutcome(held, 10)).toEqual({ winnerId: holder });

    const longest = {
      ...held,
      flagHeld: new Map([
        [holder, 2],
        [other, 3],
      ]),
    };
    expect(gameOutcome(longest, 10)).toEqual({ winnerId: other });
    // Dying forfeits the lead.
    expect(gameOutcome(removeGamePlayer(longest, other, "forfeit", random), 10)).toEqual({
      winnerId: holder,
    });
    const tied = {
      ...held,
      flagHeld: new Map([
        [holder, 2],
        [other, 2],
      ]),
    };
    expect(gameOutcome(tied, 10)).toEqual({ winnerId: null });
    expect(gameOutcome({ ...longest, activePlayers: new Map() })).toEqual({ winnerId: null });
  });

  it("ends a competitive round at one survivor and crowns the last ones standing", () => {
    const players = ["one", "two"].map((id) => ({ id, health: 1, velocity: 0 }));
    const config = { enemies: [], mods: [], competitive: true };
    const game = createGame(players, random, config);
    expect(party()).toSatisfy((levels: Iterable<{ competitive?: boolean }>) =>
      [...levels].every((level) => level.competitive),
    );
    expect(gameOutcome(game)).toBeNull();
    expect(gameOutcome(createGame([players[0]], random, config))).toBeNull();

    const survivor = removeGamePlayer(game, "one", "forfeit", random);
    expect(gameOutcome(survivor)).not.toBeNull();
    expect(roundWinners(survivor)).toEqual(["two"]);

    // Both die on the same tick, so they share the round.
    const arenaMods = [...game.activePlayers.values()].map(({ position }, index) => ({
      id: `poison-${index}`,
      name: "poison",
      health: -1,
      time: null,
      position,
    }));
    const wiped = advanceGame({ ...game, arenaMods }, new Map(), TICK_SECONDS, random).state;
    expect(wiped.activePlayers.size).toBe(0);
    expect(roundWinners(wiped)).toEqual(["one", "two"]);
  });

  it("closes the Squeeze walls, pushing characters but not pickups, up to the limit", () => {
    // Set the limit here so tuning the level does not change this test.
    const config = { ...squeeze, squeeze: { speed: 2, limit: 150 } };
    const game = createGame([{ id: "one", health: 1, velocity: 0 }], () => 0.5, config);
    const corner = {
      ...game,
      enemies: [{ ...game.enemies[0], velocity: 0, position: { x: 620, y: 370 } }],
      activePlayers: new Map([
        ["one", { ...game.activePlayers.get("one")!, position: { x: 17, y: 28 } }],
      ]),
      arenaMods: [{ ...haste, id: "mod-1", position: { x: 620, y: 30 } }],
    };

    const first = advanceGame(corner, new Map(), 10, random);
    expect(first.changed).toBe(true);
    expect(first.state.wallInset).toBe(20);
    expect(first.state.activePlayers.get("one")?.position).toEqual({ x: 37, y: 48.5 });
    expect(first.state.enemies[0].position.x).toBeLessThanOrEqual(600);
    expect(first.state.enemies[0].position.y).toBeLessThanOrEqual(350);
    expect(first.state.arenaMods[0].position).toEqual({ x: 620, y: 30 });

    const closed = advanceGame(first.state, new Map(), 100, random).state;
    expect(closed.wallInset).toBe(150);
    // Earlier pickups stay put, covered or not; later ones spawn inside the walls.
    const earlier = first.state.arenaMods;
    expect(closed.arenaMods.slice(0, earlier.length)).toEqual(earlier);
    const spawned = closed.arenaMods.slice(earlier.length);
    expect(spawned.length).toBeGreaterThan(0);
    for (const { position } of spawned) {
      expect(position.x).toBeGreaterThan(158);
      expect(position.x).toBeLessThan(482);
      expect(position.y).toBeGreaterThan(166);
      expect(position.y).toBeLessThan(234);
    }
    expect(() =>
      createGame([{ id: "one", health: 1, velocity: 0 }], random, {
        ...squeeze,
        squeeze: { speed: 2, limit: 200 },
      }),
    ).toThrow("squeeze");
  });

  it("grows the Glutton over time and validates character growth rates", () => {
    const player = { id: "one", health: 1, velocity: 0 };
    const game = createGame([player], () => 0.5, glutton);
    expect(game.enemies).toHaveLength(1);
    expect(game.enemies[0]).toMatchObject({ name: "ogre", size: 24, growth: 5 });
    expect(game.enemySchedules).toHaveLength(0);
    const isolated = {
      ...game,
      enemies: [{ ...game.enemies[0], velocity: 0 }],
      activePlayers: new Map(
        [...game.activePlayers].map(([id, value]) => [
          id,
          { ...value, position: { x: 600, y: 200 } },
        ]),
      ),
    };
    const first = advanceGame(isolated, new Map(), 2, random);
    expect(first.changed).toBe(true);
    expect(first.state.enemies[0].size).toBe(34);
    expect(advanceGame(first.state, new Map(), 2, random).state.enemies[0].size).toBe(44);
    const withGrowth = createGame([{ ...player, growth: 3 }], random, { enemies: [], mods: [] });
    expect(advanceGame(withGrowth, new Map(), 2, random).state.activePlayers.get("one")?.size).toBe(
      30,
    );
    const restored = restoreGame(
      [{ ...player, growth: 3, position: { x: 100, y: 100 }, isCursed: true }],
      false,
      random,
      { enemies: [], mods: [] },
    );
    expect(advanceGame(restored, new Map(), 2, random).state.activePlayers.get("one")?.size).toBe(
      30,
    );
    const scheduled = createGame([player], random, {
      enemies: [every(1, { velocity: 0, growth: 5 })],
      mods: [],
    });
    const spawned = advanceGame(scheduled, new Map(), 1, random).state;
    expect(spawned.enemies[0].growth).toBe(5);
    expect(advanceGame(spawned, new Map(), 1, random).state.enemies[0].size).toBe(29);
    for (const growth of [-1, NaN, Infinity]) {
      expect(() => createGame([{ ...player, growth }], random, glutton)).toThrow(
        "Invalid player growth",
      );
      expect(() =>
        restoreGame(
          [{ ...player, growth, position: { x: 100, y: 100 }, isCursed: true }],
          false,
          random,
          glutton,
        ),
      ).toThrow("Invalid player growth");
      expect(() =>
        createGame([player], random, { enemies: [every(1, { velocity: 0, growth })], mods: [] }),
      ).toThrow("Invalid enemy configuration");
    }
  });

  it("ends timed levels at their deadline or when everyone is out", () => {
    const players = [{ id: "one", health: 1, velocity: 0 }];
    const config = { enemies: [], mods: [], duration: 10 };
    const game = createGame(players, random, config);
    expect(gameOutcome(game, 9.999)).toBeNull();
    expect(gameOutcome(game, 10)).toEqual({ winnerId: null });
    expect(gameOutcome(removeGamePlayer(game, "one", "forfeit", random), 1)).toEqual({
      winnerId: null,
    });
    expect(gameOutcome(createGame(players, random, { enemies: [], mods: [] }), 100)).toBeNull();
    for (const duration of [0, -1, NaN, Infinity, Number.MAX_VALUE]) {
      expect(() => createGame(players, random, { ...config, duration })).toThrow(
        "Invalid level duration",
      );
      expect(() =>
        restoreGame(
          [{ ...players[0], position: { x: 100, y: 100 }, isCursed: true }],
          false,
          random,
          { ...config, duration },
        ),
      ).toThrow("Invalid level duration");
    }
  });

  it("uses the configured size and speed buckets for immediate and scheduled enemies", () => {
    const player = [{ id: "one", health: 1, velocity: 100 }];
    const center = () => 0.5;
    const minionGame = createGame(player, center, minions);
    expect(minionGame.enemies[0]).toMatchObject({ name: "skeleton-1", size: 48, velocity: 10 });
    const spawned = advanceGame({ ...minionGame, enemies: [] }, new Map(), 3, center);
    expect(spawned.state.enemies[0]).toMatchObject({
      name: "skeleton-2",
      size: 16,
      velocity: 30,
    });
    expect(createGame(player, center, speedDemon).enemies[0]).toMatchObject({
      size: 24,
      velocity: 30,
    });
    const defaultGame = createGame(player, center, DEFAULT_GAME_CONFIG);
    const defaultSpawn = advanceGame(defaultGame, new Map(), 12, center);
    expect(defaultSpawn.state.enemies[0].velocity).toBe(75);
  });

  it("includes disorientation and reverses movement after collection", () => {
    const definition = prepareModDefinitions(DEFAULT_GAME_CONFIG.mods).all.find(
      (mod) => mod.name === "disorientation",
    );
    expect(definition).toEqual({
      name: "disorientation",
      reverseControls: true,
      blockedByShield: true,
      time: 5,
    });
    if (!definition) throw new Error("Missing disorientation pickup.");
    const base = playersAt([
      ["one", 100, 100],
      ["two", 400, 100],
    ]);
    const pickup = {
      id: "mushroom",
      ...definition,
      hidden: true,
      position: { x: 100, y: 100 },
    };
    const collected = advanceGame({ ...base, arenaMods: [pickup] }, new Map(), 0.1, random).state;
    expect(collected.arenaMods).toEqual([]);
    expect(collected.activePlayers.get("one")?.mods).toMatchObject([
      { name: "disorientation", reverseControls: true, blockedByShield: true },
    ]);
    const moved = advanceGame(collected, new Map([["one", { x: 1, y: 0 }]]), 1, random).state;
    expect(moved.activePlayers.get("one")?.position.x).toBeCloseTo(90);
  });
  it.each(["player", "enemy"] as const)(
    "lets a %s collect magnetism and draw in another pickup",
    (collector) => {
      expect(prepareModDefinitions(DEFAULT_GAME_CONFIG.mods).all).toContainEqual(
        expect.objectContaining({ name: "magnetism", magnetism: 1, time: 10 }),
      );
      const base = playersAt([
        ["one", 100, 100],
        ["two", 400, 100],
      ]);
      const position = collector === "player" ? { x: 100, y: 100 } : base.enemies[0].position;
      const state = {
        ...base,
        arenaMods: [
          { id: "magnet", name: "magnetism", magnetism: 1, time: 10, position },
          {
            id: "haste",
            name: "haste",
            velocity: 50,
            time: 10,
            hidden: true,
            position: { x: position.x + 50, y: position.y },
          },
        ],
      };
      let next = advanceGame(state, new Map(), TICK_SECONDS, random).state;
      expect(next.arenaMods).toHaveLength(1);
      expect(next.arenaMods[0].position.x).toBeLessThan(position.x + 50);
      expect(
        collector === "player"
          ? next.activePlayers.get("one")?.magnetism
          : next.enemies[0].magnetism,
      ).toBe(1);
      expect(state.arenaMods[1].position.x).toBe(position.x + 50);
      for (let tick = 0; tick < 300 && next.arenaMods.length; tick++) {
        next = advanceGame(next, new Map(), TICK_SECONDS, random).state;
      }
      expect(next.arenaMods).toEqual([]);
      expect(next.pickupVelocities.size).toBe(0);
      const character = collector === "player" ? next.activePlayers.get("one") : next.enemies[0];
      expect(character?.mods.some((mod) => mod.name === "haste")).toBe(true);
    },
  );

  it("only attracts while magnetism is active and does not teleport pickups after fast movement", () => {
    const base = playersAt([
      ["one", 100, 100],
      ["two", 400, 100],
    ]);
    const player = base.activePlayers.get("one")!;
    const boosted = addCharacterMod(player, { name: "magnetism", magnetism: 1, time: 0.05 });
    const state = {
      ...base,
      activePlayers: new Map(base.activePlayers).set("one", boosted),
      arenaMods: [
        { id: "life", name: "life", health: 1, time: null, position: { x: 175, y: 100 } },
      ],
    };
    const expired = advanceGame(state, new Map(), 0.1, random).state;
    expect(expired.activePlayers.get("one")?.magnetism).toBe(0);
    expect(expired.arenaMods[0].position.x).toBeLessThan(175);
    const fast = {
      ...state,
      activePlayers: new Map(state.activePlayers).set("one", { ...boosted, velocity: 500 }),
    };
    const escaped = advanceGame(fast, new Map([["one", { x: -1, y: 0 }]]), 0.2, random).state;
    expect(escaped.arenaMods[0].position.x).toBe(175);
  });

  it("pulls pickups close enough to collect at the side wall", () => {
    const base = playersAt([
      ["one", PLAYER_SIDE_EDGE, 100],
      ["two", 400, 100],
    ]);
    const player = base.activePlayers.get("one")!;
    let state: GameState = {
      ...base,
      activePlayers: new Map(base.activePlayers).set(
        "one",
        addCharacterMod(player, { name: "magnetism", magnetism: 1, time: 10 }),
      ),
      arenaMods: [{ id: "life", name: "life", health: 1, time: null, position: { x: 65, y: 100 } }],
    };
    for (let tick = 0; tick < 300 && state.arenaMods.length; tick++) {
      state = advanceGame(state, new Map(), TICK_SECONDS, random).state;
    }
    expect(state.arenaMods).toHaveLength(0);
    expect(state.health.get("one")).toBe(2);
  });

  it("reports the actual collection position of a magnetically moved pickup", () => {
    const base = playersAt([
      ["one", 100, 100],
      ["two", 400, 100],
    ]);
    const player = base.activePlayers.get("one")!;
    const result = advanceGame(
      {
        ...base,
        activePlayers: new Map(base.activePlayers).set(
          "one",
          addCharacterMod(player, { name: "magnetism", magnetism: 5, time: 10 }),
        ),
        arenaMods: [
          {
            id: "box",
            name: "life",
            health: 1,
            time: null,
            hidden: true,
            position: { x: 150, y: 100 },
          },
        ],
      },
      new Map(),
      1,
      random,
    );
    expect(result.collections).toHaveLength(1);
    expect(result.collections[0]).toMatchObject({ id: "box", name: "life", position: { y: 100 } });
    expect(result.collections[0].position.x).toBeGreaterThan(100);
    expect(result.collections[0].position.x).toBeLessThan(150);
  });

  it("keeps random and fallback spawns inside the walls", () => {
    const edge = ARENA_PLAY_INSET + PLAYER_RADIUS;
    expect(trySafeSpawn(PLAYER_RADIUS, [], () => 0)).toEqual({ x: edge, y: edge });
    const high = trySafeSpawn(PLAYER_RADIUS, [], () => 1 - Number.EPSILON);
    expect(high?.x).toBeCloseTo(ARENA_WIDTH - edge);
    expect(high?.y).toBeCloseTo(ARENA_HEIGHT - edge);
    const fallback = trySafeSpawn(
      PLAYER_RADIUS,
      [{ position: { x: edge, y: edge }, radius: PLAYER_RADIUS }],
      () => 0,
    );
    expect(fallback?.x).toBeGreaterThanOrEqual(edge);
    expect(fallback?.y).toBeGreaterThanOrEqual(edge);
    expect(fallback?.x).toBeLessThanOrEqual(ARENA_WIDTH - edge);
    expect(fallback?.y).toBeLessThanOrEqual(ARENA_HEIGHT - edge);
    expect(fallback).not.toEqual({ x: edge, y: edge });
  });

  it("immobilizes players until a snare is escaped instead of expiring on the server", () => {
    const mods = prepareModDefinitions(DEFAULT_GAME_CONFIG.mods).all;
    const snare = mods.find((mod) => mod.name === "snare");
    expect(snare).toEqual({
      name: "snare",
      velocity: -999,
      time: 3,
      blockedByShield: true,
    });
    if (!snare) throw new Error("Missing snare pickup.");
    expect(mods.some((mod) => mod.name === "drag")).toBe(false);
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 400, 100],
    ]);
    const collected = advanceGame(
      {
        ...initial,
        arenaMods: [{ ...snare, id: "snare", hidden: true, position: { x: 100, y: 100 } }],
      },
      new Map(),
      0,
      random,
    ).state;
    const input = new Map([["one", { x: 1, y: 0 }]]);
    const slowed = advanceGame(collected, input, 1, random).state;
    expect(slowed.activePlayers.get("one")?.position.x).toBe(100);
    expect(slowed.activePlayers.get("one")?.ensnared).toBe("snare");
    const waiting = advanceGame(slowed, input, 30, random).state;
    expect(waiting.activePlayers.get("one")?.position.x).toBe(100);
    expect(waiting.activePlayers.get("one")?.ensnared).toBe("snare");
    const retrapped = advanceGame(
      {
        ...collected,
        arenaMods: [{ ...snare, id: "another", hidden: false, position: { x: 100, y: 100 } }],
      },
      new Map(),
      0,
      random,
    ).state;
    expect(retrapped.activePlayers.get("one")?.ensnared).toBe("another");
  });
  it("applies All-Seeing on collection", () => {
    const game = playersAt([
      ["one", 100, 100],
      ["two", 200, 100],
    ]);
    const pickup = {
      id: "eye",
      name: "all-seeing",
      allSeeing: true as const,
      time: 10,
      position: { x: 100, y: 100 },
    };
    const result = advanceGame({ ...game, arenaMods: [pickup] }, new Map(), 0.1, random);
    expect(result.state.activePlayers.get("one")?.mods).toMatchObject([
      { name: "all-seeing", allSeeing: true, time: 10 },
    ]);
    expect(result.state.activePlayers.get("two")?.mods).toEqual([]);
    expect(result.state.arenaMods).toEqual([]);
  });
  it("lets a monster that collects All-Seeing pursue an invisible cursed player", () => {
    const game = playersAt([
      ["one", 100, 100],
      ["two", 200, 100],
    ]);
    const targetId = game.curse.cursedPlayerId!;
    const target = game.activePlayers.get(targetId)!;
    const state = {
      ...game,
      activePlayers: new Map(game.activePlayers).set(targetId, {
        ...target,
        visible: false,
        mods: [
          { name: "invisibility", visible: false as const, time: 10, duration: 10, stacks: 1 },
        ],
      }),
      enemies: [{ ...game.enemies[0], velocity: 10 }],
      arenaMods: [
        {
          id: "eye",
          name: "all-seeing",
          allSeeing: true as const,
          time: 10,
          position: game.enemies[0].position,
        },
      ],
    };
    const collected = advanceGame(state, new Map(), 0.1, random);
    expect(collected.state.enemies[0].mods).toMatchObject([{ allSeeing: true }]);
    expect(collected.state.enemies[0].position.y).toBeGreaterThan(game.enemies[0].position.y);
    const next = advanceGame(collected.state, new Map(), 0.1, random);
    expect(next.state.enemies[0].position.x).toBeLessThan(collected.state.enemies[0].position.x);
    expect(next.state.enemies[0].position.y).toBeLessThan(collected.state.enemies[0].position.y);
    expect(next.state.activePlayers.get(targetId)?.visible).toBe(false);
  });
  it("lets players and enemies collect invisibility, pass the curse, and take hits", () => {
    const base = playersAt([
      ["one", 100, 100],
      ["two", 200, 100],
    ]);
    const pickup = {
      id: "cloak",
      name: "invisibility",
      visible: false as const,
      time: 10,
      position: { x: 100, y: 100 },
    };
    const collected = advanceGame({ ...base, arenaMods: [pickup] }, new Map(), 0.1, random);
    expect(collected.state.activePlayers.get("one")?.visible).toBe(false);
    expect(collected.events).toContainEqual({
      type: "pickup_collected",
      collector: "player",
      id: "one",
      pickup: "invisibility",
    });
    const hidden = collected.state.activePlayers.get("one")!;
    const other = collected.state.activePlayers.get("two")!;
    const tag = advanceGame(
      {
        ...collected.state,
        activePlayers: new Map([
          ["one", hidden],
          ["two", { ...other, position: hidden.position }],
        ]),
      },
      new Map(),
      0.1,
      random,
    );
    expect(tag.state.curse.cursedPlayerId).toBe("two");
    const reverse = advanceGame(
      {
        ...collected.state,
        curse: { cursedPlayerId: "two", immunity: new Map() },
        activePlayers: new Map([
          ["one", hidden],
          ["two", { ...other, position: hidden.position }],
        ]),
      },
      new Map(),
      0.1,
      random,
    );
    expect(reverse.state.curse.cursedPlayerId).toBe("one");
    const hit = advanceGame(
      {
        ...collected.state,
        enemies: [{ ...base.enemies[0], position: hidden.position }],
      },
      new Map(),
      0.1,
      random,
    );
    expect(hit.state.health.get("one")).toBe(0);

    const enemyPickup = advanceGame(
      {
        ...base,
        arenaMods: [{ ...pickup, position: base.enemies[0].position }],
      },
      new Map(),
      0.1,
      random,
    );
    expect(enemyPickup.state.enemies[0].visible).toBe(false);
    expect(enemyPickup.events).toContainEqual({
      type: "pickup_collected",
      collector: "enemy",
      id: "enemy-1",
      pickup: "invisibility",
    });
  });
  it("samples nonempty choices using the injected random source", () => {
    const choices = ["golem", "ghost"];
    const selection = sample(choices);
    choices.push("vampire");
    expect(resolveSample(selection, () => 0)).toBe("golem");
    expect(resolveSample(selection, () => 0.499)).toBe("golem");
    expect(resolveSample(selection, () => 0.5)).toBe("ghost");
    expect(resolveSample(selection, () => 0.999)).toBe("ghost");
    const rng = vi.fn(() => 0.5);
    expect(resolveSample(sample(["golem"]), rng)).toBe("golem");
    expect(rng).not.toHaveBeenCalled();
    expect(() => sample([])).toThrow("Sample choices must not be empty.");
  });

  it("chooses immediate and scheduled enemy definitions independently at spawn time", () => {
    const choices = sample([
      { name: "golem", velocity: 0, acceleration: 0 },
      { name: "ghost", velocity: 0, acceleration: 0 },
    ]);
    const config = { enemies: [choices, every(10, choices)], mods: [] };
    const player = { id: "one", health: 1, velocity: 0 };
    const game = createGame([player], () => 0, config);
    expect(game.enemies.map(({ name }) => name)).toEqual(["golem"]);
    const first = advanceGame(game, new Map(), 10, () => 0.999);
    expect(first.state.enemies.map(({ name }) => name)).toEqual(["golem", "ghost"]);
    const second = advanceGame(first.state, new Map(), 10, () => 0);
    expect(second.state.enemies.map(({ name }) => name)).toEqual(["golem", "ghost", "golem"]);
    const restored = restoreGame(
      [{ ...player, position: { x: 100, y: 100 }, isCursed: true }],
      false,
      () => 0.999,
      config,
    );
    expect(restored.enemies[0].name).toBe("ghost");
    const invalid = sample([{ velocity: 0 }, { velocity: -1 }]);
    expect(() => createGame([player], random, { enemies: [every(10, invalid)], mods: [] })).toThrow(
      "Invalid enemy configuration.",
    );
  });

  it("spawns timed mods at tick deadlines, catches up, and never reuses IDs", () => {
    const life = { name: "life", health: 1, time: null };
    const config = { enemies: [], mods: [life, every(3, life)] };
    const player = { id: "one", health: 1, velocity: 0 };
    const initial = createGame([player], () => 0.5, config);
    expect(initial.arenaMods.map(({ id }) => id)).toEqual(["mod-1"]);
    const cleared = {
      ...initial,
      arenaMods: [],
      activePlayers: new Map(
        Array.from(initial.activePlayers, ([id, player]) => [
          id,
          { ...player, position: { x: 20, y: 20 } },
        ]),
      ),
    };
    const waiting = advanceGame(cleared, new Map(), 2.99, () => 0.5);
    expect(waiting.state.arenaMods).toEqual([]);
    const spawned = advanceGame(waiting.state, new Map(), 0.01, () => 0.5);
    expect(spawned.changed).toBe(true);
    expect(spawned.state.arenaMods.map(({ id }) => id)).toEqual(["mod-2"]);
    expect(initial.arenaMods).toHaveLength(1);
    const caughtUp = advanceGame(spawned.state, new Map(), 6, () => 0.25);
    expect(caughtUp.state.arenaMods.map(({ id }) => id)).toEqual(["mod-2", "mod-3", "mod-4"]);
    const restored = restoreGame(
      [{ ...player, position: { x: 100, y: 100 }, isCursed: true }],
      false,
      () => 0.5,
      config,
    );
    expect(restored.arenaMods).toHaveLength(1);
    expect(restored.modSchedules[0].remaining).toBe(3);
  });

  it("resamples scheduled mods on each spawn and after restoration", () => {
    const choices = sample([
      { name: "life", health: 1, time: null },
      { name: "haste", velocity: 50, time: 10 },
    ]);
    const config = { enemies: [], mods: [choices, every(3, choices)] };
    const player = { id: "one", health: 1, velocity: 0 };
    const initial = createGame([player], () => 0, config);
    expect(initial.arenaMods.map(({ name }) => name)).toEqual(["life"]);
    const state = {
      ...initial,
      activePlayers: new Map(
        Array.from(initial.activePlayers, ([id, value]) => [
          id,
          { ...value, position: { x: 320, y: 200 } },
        ]),
      ),
    };
    const first = advanceGame(state, new Map(), 3, () => 0.999);
    expect(first.state.arenaMods.map(({ name }) => name)).toEqual(["life", "haste"]);
    const second = advanceGame(first.state, new Map(), 3, () => 0);
    expect(second.state.arenaMods.map(({ name }) => name)).toEqual(["life", "haste", "life"]);
    expect(second.state.arenaMods.map(({ id }) => id)).toEqual(["mod-1", "mod-2", "mod-3"]);
    const restored = restoreGame(
      [{ ...player, position: { x: 320, y: 200 }, isCursed: true }],
      false,
      () => 0.999,
      config,
    );
    expect(restored.arenaMods.map(({ name }) => name)).toEqual(["haste"]);
    expect(restored.modSchedules[0].remaining).toBe(3);

    const scheduledOnly = createGame([player], () => 0.5, {
      enemies: [],
      mods: [every(3, choices)],
    });
    const catchUpRandom = vi
      .fn(() => 0.5)
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0.5)
      .mockReturnValueOnce(0.5)
      .mockReturnValueOnce(0.999);
    const caughtUp = advanceGame(scheduledOnly, new Map(), 6, catchUpRandom);
    expect(caughtUp.state.arenaMods.map(({ name }) => name)).toEqual(["life", "haste"]);
  });

  it("resamples ish mod intervals, stops after game over, and validates schedules", () => {
    const life = { name: "life", health: 1, time: null };
    const config = { enemies: [], mods: [every(ish(10), life)] };
    const game = createGame([{ id: "one", health: 1, velocity: 0 }], () => 0, config);
    expect(game.modSchedules[0].remaining).toBe(9);
    const spawned = advanceGame(game, new Map(), 9, () => 0.999);
    expect(spawned.state.arenaMods).toHaveLength(1);
    expect(spawned.state.modSchedules[0].remaining).toBeCloseTo(10.998);
    const ended = removeGamePlayer(game, "one", "forfeit", random);
    expect(advanceGame(ended, new Map(), 30, random).state.arenaMods).toEqual([]);
    expect(() => advanceGame(game, new Map(), NaN, random)).toThrow("Invalid elapsed time");
    expect(() =>
      createGame([{ id: "one", health: 1, velocity: 0 }], random, {
        enemies: [],
        mods: [life, every(3, { name: "life", velocity: 1, time: 10 })],
      }),
    ).toThrow("Invalid mod at index 1");
  });

  it("rolls a fresh hidden chance for each scheduled spawn", () => {
    const game = createGame([{ id: "one", health: 1, velocity: 0 }], () => 0.5, {
      enemies: [],
      mods: [every(3, { name: "life", health: 1, time: null, hidden: chance(0.5) })],
    });
    const first = advanceGame(game, new Map(), 3, () => 0).state;
    const second = advanceGame(first, new Map(), 3, () => 0.99).state;
    expect(second.arenaMods.map((mod) => mod.hidden)).toEqual([true, false]);
  });

  it("samples each ish interval when the schedule starts and after each spawn", () => {
    const rng = vi.fn(() => 0);
    const game = createGame([{ id: "one", health: 1, velocity: 0 }], rng, {
      enemies: [every(ish(10), { velocity: 0, acceleration: 0 })],
      mods: [],
    });
    expect(game.enemySchedules[0].remaining).toBe(9);
    expect(rng).toHaveBeenCalledTimes(4);
    rng.mockReturnValue(0.999);
    const waiting = advanceGame(game, new Map(), 8.999, rng);
    expect(waiting.state.enemies).toHaveLength(0);
    expect(rng).toHaveBeenCalledTimes(4);
    const first = advanceGame(waiting.state, new Map(), 0.001, rng);
    expect(first.state.enemies).toHaveLength(1);
    expect(first.state.enemySchedules[0].remaining).toBeCloseTo(10.998);
    const beforeSecond = advanceGame(first.state, new Map(), 10.997, rng);
    expect(beforeSecond.state.enemies).toHaveLength(1);
    const second = advanceGame(beforeSecond.state, new Map(), 0.001, rng);
    expect(second.state.enemies.map(({ id }) => id)).toEqual(["enemy-1", "enemy-2"]);
  });

  it("spawns scheduled enemies on fixed ticks with unique IDs and safe positions", () => {
    const config = {
      enemies: [
        { name: "  ogre  ", velocity: 0 },
        every(10, { name: "golem", velocity: ish(50), acceleration: 0 }),
      ],
      mods: [],
    };
    const player = { id: "one", health: 1, velocity: 150 };
    const initial = createGame([player], () => 0.5, config);
    expect(initial.enemies[0].name).toBe("ogre");
    let state = initial;
    for (let tick = 0; tick < 299; tick++) {
      state = advanceGame(state, new Map(), TICK_SECONDS, () => 0.5).state;
    }
    expect(state.enemies.map(({ id }) => id)).toEqual(["enemy-1"]);
    const first = advanceGame(state, new Map(), TICK_SECONDS, () => 0.5);
    expect(first.changed).toBe(true);
    expect(first.events).toContainEqual({ type: "enemy_spawned", id: "enemy-2" });
    expect(first.state.enemies.map(({ id }) => id)).toEqual(["enemy-1", "enemy-2"]);
    expect(first.state.enemies.map(({ name }) => name)).toEqual(["ogre", "golem"]);
    expect(first.state.enemies[1].velocity).toBe(50);
    expect(initial.enemies).toHaveLength(1);
    state = {
      ...first.state,
      enemies: first.state.enemies.map((enemy) => Object.assign({}, enemy, { velocity: 0 })),
    };
    for (let tick = 0; tick < 300; tick++) {
      state = advanceGame(state, new Map(), TICK_SECONDS, () => 0.5).state;
    }
    expect(state.enemies.map(({ id }) => id)).toEqual(["enemy-1", "enemy-2", "enemy-3"]);
    const characters = [
      ...Array.from(state.activePlayers.values(), ({ position }) => ({
        position,
        radius: PLAYER_RADIUS,
      })),
      ...state.enemies.map(({ position }) => ({ position, radius: ENEMY_RADIUS })),
    ];
    const last = characters[characters.length - 1];
    if (!last) throw new Error("Missing scheduled enemy");
    for (const other of characters.slice(0, -1)) {
      expect(
        Math.hypot(last.position.x - other.position.x, last.position.y - other.position.y),
      ).toBeGreaterThanOrEqual(last.radius + other.radius + 30);
    }
    const restored = restoreGame(
      [{ ...player, position: { x: 100, y: 100 }, isCursed: true }],
      false,
      () => 0.5,
      config,
    );
    expect(restored.enemies).toHaveLength(1);
    expect(restored.enemies[0].name).toBe("ogre");
    expect(
      advanceGame(restored, new Map(), 10, () => 0.5).state.enemies.map(({ id }) => id),
    ).toEqual(["enemy-1", "enemy-2"]);
  });

  it("defaults unnamed enemies to enemy and rejects blank names", () => {
    const player = { id: "one", health: 1, velocity: 0 };
    expect(
      createGame([player], random, { enemies: [{ velocity: 0 }], mods: [] }).enemies[0].name,
    ).toBe("enemy");
    for (const definition of [{ name: "  ", velocity: 0 }, every(10, { name: "", velocity: 0 })]) {
      expect(() => createGame([player], random, { enemies: [definition], mods: [] })).toThrow(
        "Invalid enemy configuration.",
      );
    }
  });

  it("rejects unsafe intervals and stops scheduled spawns after a match ends", () => {
    for (const interval of [0, -1, TICK_SECONDS / 2, NaN, Infinity]) {
      expect(() => every(interval, { velocity: 0 })).toThrow("Every interval");
    }
    expect(() => every(ish(1, 1), { velocity: 0 })).toThrow("Every interval");
    expect(() => every(ish(TICK_SECONDS, TICK_SECONDS / 2), { velocity: 0 })).toThrow(
      "Every interval",
    );
    const game = createGame([{ id: "one", health: 1, velocity: 0 }], random, {
      enemies: [every(10, { velocity: 0 })],
      mods: [],
    });
    expect(game.enemies).toEqual([]);
    const ended = removeGamePlayer(game, "one", "forfeit", random);
    expect(advanceGame(ended, new Map(), 10, random).state.enemies).toEqual([]);
    expect(() => advanceGame(game, new Map(), NaN, random)).toThrow("Invalid elapsed time");
  });

  it("catches up multiple schedules without reusing IDs", () => {
    const game = createGame([{ id: "one", health: 1, velocity: 0 }], random, {
      enemies: [every(10, { velocity: 0 }), every(10, { velocity: 0 })],
      mods: [],
    });
    const result = advanceGame(game, new Map(), 20, random);
    expect(result.state.enemies.map(({ id }) => id)).toEqual([
      "enemy-1",
      "enemy-2",
      "enemy-3",
      "enemy-4",
    ]);
  });

  it("reports blocked scheduled spawns and retries without accumulating a backlog", () => {
    const game = createGame([{ id: "one", health: 1, velocity: 0 }], random, {
      enemies: [every(10, { velocity: 0 })],
      mods: [],
    });
    const blocked = {
      ...game,
      activePlayers: new Map(
        Array.from(game.activePlayers, ([id, player]) => [
          id,
          { ...player, position: { x: 320, y: 200 } },
        ]),
      ),
      enemies: Array.from({ length: 32 * 20 }, (_, i) => ({
        size: 24,
        visible: true,
        id: `block-${i}`,
        name: "golem",
        position: { x: 8 + (i % 32) * 20, y: 8 + Math.floor(i / 32) * 20 },
        velocity: 0,
        acceleration: 0,
        magnetism: 0,
        mods: [],
      })).filter(({ position }) => Math.hypot(position.x - 320, position.y - 200) > 20),
    };
    const result = advanceGame(blocked, new Map(), 10, random);
    expect(result.events).toContainEqual({ type: "enemy_spawn_blocked", schedule: 1 });
    expect(result.events.some(({ type }) => type === "enemy_spawned")).toBe(false);
    expect(result.state.enemies).toHaveLength(blocked.enemies.length);
    const cleared = { ...result.state, enemies: [] };
    expect(advanceGame(cleared, new Map(), 9, random).state.enemies).toHaveLength(0);
    expect(advanceGame(cleared, new Map(), 10, random).state.enemies.map(({ id }) => id)).toEqual([
      "enemy-1",
    ]);
  });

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
    const define = vi.fn(() => ({
      velocity: ish(50),
      acceleration: ish(2.5),
    }));
    const enemies = repeat(5, define);
    const config = { enemies, mods: [] };
    const player = { id: "one", health: 1, velocity: 150 };
    expect(define).not.toHaveBeenCalled();

    const previewIds = Array.from(enemies, (_, index) => `enemy-${index + 1}`);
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

  it("lazily defines mixed mods for previews, matches, and restoration", () => {
    const define = vi.fn(() => ({
      name: "haste",
      velocity: 50,
      time: 10,
    }));
    const mods = [repeat(2, define), { name: "life", health: 1, time: null }];
    const config = { enemies: [], mods };
    const player = { id: "one", health: 1, velocity: 150 };
    expect(define).not.toHaveBeenCalled();

    const preview = createArenaMods(mods, random);
    const game = createGame([player], random, config);
    const rematch = createGame([player], random, config);
    const restored = restoreGame(
      [{ ...player, position: { x: 100, y: 100 }, isCursed: true }],
      false,
      random,
      config,
    );
    for (const pickups of [preview, game.arenaMods, rematch.arenaMods, restored.arenaMods]) {
      expect(pickups.map(({ id, name }) => [id, name])).toEqual([
        ["mod-1", "haste"],
        ["mod-2", "haste"],
        ["mod-3", "life"],
      ]);
    }
    expect(define).toHaveBeenCalledTimes(8);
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
    const config = {
      enemies: repeat(5, () => ({
        velocity: ish(50),
        acceleration: ish(2.5),
      })),
      mods: [
        repeat(2, () => ({ name: "haste", velocity: 50, time: 10 })),
        every(3, { name: "life", health: 1, time: null }),
      ],
    };
    const game = createGame(players, seeded(), config);
    expect(game).toEqual(createGame(players, seeded(), config));
    expect(game.enemies.map(({ position }) => position)).not.toEqual(
      createGame(players, seeded(43), config).enemies.map(({ position }) => position),
    );
    expect(game.arenaMods).toHaveLength(2);
    expect(new Set(game.arenaMods.map((mod) => mod.id)).size).toBe(2);
    expect(game.arenaMods.filter((mod) => mod.name === "life")).toHaveLength(0);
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
      enemies: [{ velocity: ish(50), acceleration: ish(2.5) }],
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
        enemies: [{ velocity: ish(1, 2) }],
        mods: [],
      }),
    ).toThrow("Invalid enemy configuration");
    expect(() =>
      createGame([player], random, {
        enemies: [{ velocity: 50, acceleration: ish(0.1, 0.2) }],
        mods: [],
      }),
    ).toThrow("Invalid enemy configuration");
  });

  it("samples configured sizes for initial and scheduled enemies and uses them for safe spawns", () => {
    const player = { id: "one", health: 1, velocity: 0, size: 36 };
    const config = {
      enemies: [
        { name: "large", velocity: 0, size: ish(48, 4) },
        every(1, { name: "small", velocity: 0, size: 12 }),
      ],
      mods: [],
    };
    const initial = createGame([player], () => 0.5, config);
    expect(initial.activePlayers.get("one")?.size).toBe(36);
    expect(initial.enemies[0].size).toBe(48);
    const spawned = advanceGame(initial, new Map(), 1, () => 0.5).state;
    expect(spawned.enemies.map((enemy) => enemy.size)).toEqual([48, 12]);
    const large = spawned.enemies[0];
    const small = spawned.enemies[1];
    expect(
      Math.hypot(large.position.x - small.position.x, large.position.y - small.position.y),
    ).toBeGreaterThanOrEqual(16 + 4 + 30);
    const restored = restoreGame(
      [{ ...player, position: { x: 0, y: 0 }, isCursed: true }],
      false,
      () => 0.5,
      config,
    );
    expect(restored.activePlayers.get("one")).toMatchObject({
      size: 36,
      position: { x: 21.5, y: 34 },
    });
    for (const size of [0, -1, Infinity, ish(1, 1), 357]) {
      expect(() =>
        createGame([player], random, { enemies: [{ velocity: 0, size }], mods: [] }),
      ).toThrow("Invalid enemy configuration");
    }
    expect(() => createGame([{ ...player, size: 0 }], random, config)).toThrow(
      "Invalid player size",
    );
  });

  it("uses character size for pickup collection", () => {
    const base = playersAt([
      ["one", 100, 100],
      ["two", 400, 100],
    ]);
    const player = base.activePlayers.get("one");
    if (!player) throw new Error("Missing test player");
    const pickup = {
      id: "haste",
      name: "haste",
      velocity: 50,
      time: 10,
      position: { x: 115, y: 100 },
    };
    const state = { ...base, arenaMods: [pickup] };
    expect(advanceGame(state, new Map(), 0, random).state.arenaMods).toHaveLength(1);
    const larger = {
      ...state,
      activePlayers: new Map(state.activePlayers).set("one", { ...player, size: 48 }),
    };
    expect(advanceGame(larger, new Map(), 0, random).state.arenaMods).toHaveLength(0);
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
      { name: "haste", velocity: 10, time: 10 },
      { name: "haste", velocity: 11, time: 20 },
      { name: "life", health: 1, time: null },
      { name: "life", health: 1, time: 10 },
    ];
    const game = createGame([{ id: "one", health: 1, velocity: 150 }], random, {
      enemies: [],
      mods,
    });

    expect(game.arenaMods.map(({ id: _id, position: _position, ...mod }) => mod)).toEqual(mods);
  });

  it.each(["player", "enemy"] as const)(
    "reveals a hidden pickup when collected by a %s",
    (collector) => {
      const initial = playersAt([["one", 100, 100]]);
      const position = collector === "player" ? { x: 100, y: 100 } : initial.enemies[0].position;
      const pickup = {
        id: "mystery",
        name: "haste",
        velocity: 50,
        time: 10,
        hidden: true,
        position,
      };
      const result = advanceGame({ ...initial, arenaMods: [pickup] }, new Map(), 0, random);
      const character =
        collector === "player" ? result.state.activePlayers.get("one") : result.state.enemies[0];
      expect(character?.velocity).toBe(collector === "player" ? 60 : 50);
      expect(character?.mods).toEqual([
        { name: "haste", velocity: 50, time: 10, duration: 10, stacks: 1 },
      ]);
      expect(result.events).toContainEqual({
        type: "pickup_collected",
        collector,
        id: collector === "player" ? "one" : "enemy-1",
        pickup: "haste",
      });
    },
  );

  it("keeps haste timers independent of ensnarement", () => {
    const initial = playersAt([["one", 100, 100]]);
    const pickup = (id: string, name: string, amount: number, time: number) => ({
      id,
      name,
      velocity: amount,
      time,
      position: { x: 100, y: 100 },
    });
    const collected = advanceGame(
      {
        ...initial,
        arenaMods: [pickup("snare", "snare", -50, 10), pickup("haste", "haste", 50, 5)],
      },
      new Map(),
      0,
      random,
    ).state;
    expect(collected.activePlayers.get("one")?.velocity).toBe(60);
    expect(collected.activePlayers.get("one")?.mods).toHaveLength(1);
    expect(collected.activePlayers.get("one")?.ensnared).toBe("snare");
    const restored = advanceGame(collected, new Map([["one", { x: 1, y: 0 }]]), 5, random).state;
    expect(restored.activePlayers.get("one")?.position.x).toBe(100);
    expect(restored.activePlayers.get("one")?.ensnared).toBe("snare");
    expect(restored.activePlayers.get("one")?.velocity).toBe(10);
    expect(restored.activePlayers.get("one")?.mods).toEqual([]);
  });

  it("uses each configured enemy's velocity in new and restored games", () => {
    const config = {
      enemies: [
        { velocity: 20, acceleration: 0 },
        { velocity: 70, acceleration: 0 },
      ],
      mods: [],
    };
    const player = { id: "one", health: 1, velocity: 150 };
    const game = createGame([player], random, config);
    expect(game.enemies.map(({ velocity, acceleration }) => ({ velocity, acceleration }))).toEqual(
      config.enemies,
    );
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
      restored.enemies.map(({ velocity, acceleration }) => ({ velocity, acceleration })),
    ).toEqual(config.enemies);
    const restoredPosition = {
      x: PLAYER_SIDE_EDGE,
      y: ARENA_PLAY_INSET + PLAYER_RADIUS,
    };
    expect(restored.activePlayers.get("one")?.position).toEqual(restoredPosition);
    for (const { position } of restored.enemies) {
      expect(
        Math.hypot(position.x - restoredPosition.x, position.y - restoredPosition.y),
      ).toBeGreaterThanOrEqual(ENEMY_RADIUS + PLAYER_RADIUS + 30);
    }
  });

  it("rejects invalid configured enemy velocities", () => {
    const players = [{ id: "one", health: 1, velocity: 150 }];
    for (const velocity of [-1, Infinity, NaN]) {
      expect(() => createGame(players, random, { enemies: [{ velocity }], mods: [] })).toThrow(
        "Invalid enemy configuration",
      );
    }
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
        enemies: [{ velocity: 1, acceleration: Infinity }],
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
      velocity: 50,
      time: 10,
      hidden: true,
    };
    const collected = advanceGame({ ...initial, arenaMods: [mod] }, new Map(), 0, random);
    expect(collected.changed).toBe(true);
    expect(collected.events).toEqual([
      { type: "pickup_collected", collector: "player", id: "one", pickup: "haste" },
      { type: "player_cursed", id: "two" },
    ]);
    expect(collected.state.arenaMods).toEqual([]);
    expect(collected.collections).toEqual([
      { id: "pickup", name: "haste", position: { x: 100, y: 100 } },
    ]);
    expect(collected.state.activePlayers.get("one")?.mods).toEqual([
      { name: "haste", velocity: 50, time: 10, duration: 10, stacks: 1 },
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
            mods: [{ name: "haste", velocity: 50, time: 0.5, duration: 0.5, stacks: 1 }],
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
      velocity: 50,
      time: 10,
    };
    const state = {
      ...initial,
      enemies: [
        {
          size: 24,
          visible: true,
          id: "enemy-1",
          name: "golem",
          position: { x: 100, y: 100 },
          velocity: 8,
          acceleration: 0,
          magnetism: 0,
          mods: [],
        },
      ],
      arenaMods: [mod],
    };
    const collected = advanceGame(state, new Map(), 1, random);
    expect(collected.events).toEqual([
      { type: "pickup_collected", collector: "enemy", id: "enemy-1", pickup: "haste" },
    ]);
    expect(collected.state.enemies[0].position).toEqual({ x: 108, y: 100 });
    expect(collected.collections).toEqual([
      { id: "pickup", name: "haste", position: { x: 118, y: 100 } },
    ]);
    expect(collected.state.enemies[0].mods).toEqual([
      { name: "haste", velocity: 50, time: 10, duration: 10, stacks: 1 },
    ]);
    expect(collected.state.arenaMods).toEqual([]);
    expect(state.enemies[0].mods).toEqual([]);
    const boosted = advanceGame(collected.state, new Map(), 1, random);
    expect(boosted.state.enemies[0].position).toEqual({ x: 166, y: 100 });

    const idle = {
      ...boosted.state,
      curse: { cursedPlayerId: null, immunity: new Map<string, number>() },
    };
    const expired = advanceGame(idle, new Map(), 9, random);
    expect(expired.state.enemies[0].mods).toEqual([]);
    expect(expired.state.enemies[0].position).not.toEqual({ x: 166, y: 100 });
    expect(expired.state.enemies[0].velocity).toBe(8);
    expect(expired.changed).toBe(true);
    const resumed = advanceGame(
      { ...expired.state, curse: { cursedPlayerId: "one", immunity: new Map() } },
      new Map(),
      1,
      random,
    );
    expect(resumed.state.enemies[0].position.x).toBeGreaterThan(
      expired.state.enemies[0].position.x,
    );
    expect(resumed.state.enemies[0].position.y).toBeGreaterThan(
      expired.state.enemies[0].position.y,
    );
  });

  it("gives a contested pickup to one collector, prioritizing players", () => {
    const initial = playersAt([["one", 100, 100]]);
    const state = {
      ...initial,
      enemies: [
        {
          size: 24,
          visible: true,
          id: "enemy-1",
          name: "golem",
          position: { x: 118, y: 100 },
          velocity: 0,
          acceleration: 0,
          magnetism: 0,
          mods: [],
        },
        {
          size: 24,
          visible: true,
          id: "enemy-2",
          name: "golem",
          position: { x: 118, y: 100 },
          velocity: 0,
          acceleration: 0,
          magnetism: 0,
          mods: [],
        },
      ],
      arenaMods: [
        {
          id: "pickup",
          position: { x: 108, y: 100 },
          name: "haste",
          velocity: 50,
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
          health: 1,
          time: null,
          position: { x: 80, y: 100 },
        },
        { id: "damage", name: "damage", health: -1, time: null, position },
        { id: "life", name: "life", health: 1, time: null, position },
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
    expect(result.collections).toEqual([
      { id: "damage", name: "damage", position },
      { id: "life", name: "life", position },
    ]);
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
      health: 1 as const,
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
        {
          size: 24,
          visible: true,
          id: "enemy-1",
          name: "golem",
          position: { x: 300, y: 100 },
          velocity: 0,
          acceleration: 0,
          magnetism: 0,
          mods: [],
        },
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
          {
            size: 24,
            visible: true,
            id: "enemy-1",
            name: "golem",
            position: survivor.position,
            velocity: 0,
            acceleration: 0,
            magnetism: 0,
            mods: [],
          },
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

  it("clears a hit survivor's temporary mods while preserving permanent stats and other players", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 400, 300],
    ]);
    const player = initial.activePlayers.get("one");
    const other = initial.activePlayers.get("two");
    if (!player || !other) throw new Error("Missing players");
    let boosted = { ...player, velocity: 175, health: 4 };
    for (const mod of [
      { name: "haste", velocity: 50, time: 10 },
      { name: "haste", velocity: 50, time: 10 },
      { name: "snare", velocity: -25, time: 10 },
      { name: "focus", acceleration: 10, time: 10 },
      { name: "slow-focus", acceleration: -10, time: 10 },
      { name: "lock", velocity: null, time: 10 },
      { name: "extra-health", health: 2, time: 10 },
      { name: "harm", health: -1, time: 10 },
    ] as const) {
      boosted = addCharacterMod(boosted, mod);
    }
    const { health, ...active } = boosted;
    const bystander = addCharacterMod(other, { name: "haste", velocity: 50, time: 10 });
    const state = {
      ...initial,
      activePlayers: new Map([
        ["one", { ...active, ensnared: "snare" }],
        ["two", bystander],
      ]),
      health: new Map([
        ["one", health],
        ["two", 1],
      ]),
      enemies: [{ ...initial.enemies[0], position: { x: 100, y: 100 } }],
    };

    const hit = advanceGame(state, new Map(), 0, random);
    expect(hit.events).toEqual([
      { type: "player_respawned", id: "one" },
      { type: "player_cursed", id: "two" },
    ]);
    expect(hit.state.health.get("one")).toBe(3);
    expect(hit.state.activePlayers.get("one")?.ensnared).toBeUndefined();
    expect(hit.state.activePlayers.get("one")).toMatchObject({
      visible: true,
      velocity: 175,
      acceleration: 0,
      mods: [],
      respawnVersion: 1,
    });
    expect(hit.state.activePlayers.get("two")).toEqual(bystander);
    expect(state.activePlayers.get("one")?.mods).toHaveLength(7);
  });

  it("eliminates rather than respawns when clearing temporary health leaves none", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 400, 300],
    ]);
    const player = initial.activePlayers.get("one");
    if (!player) throw new Error("Missing player");
    const { health, ...boosted } = addCharacterMod(
      { ...player, health: 1 },
      { name: "life", health: 1, time: 10 },
    );
    const hit = advanceGame(
      {
        ...initial,
        activePlayers: new Map(initial.activePlayers).set("one", boosted),
        health: new Map(initial.health).set("one", health),
        enemies: [{ ...initial.enemies[0], position: player.position }],
      },
      new Map(),
      0,
      random,
    );
    expect(hit.state.health.get("one")).toBe(0);
    expect(hit.state.activePlayers.has("one")).toBe(false);
    expect(hit.events).toEqual([
      { type: "player_eliminated", id: "one" },
      { type: "player_cursed", id: "two" },
    ]);
    expect(hit.state.curse.cursedPlayerId).toBe("two");
  });

  it("keeps mods on a blocked hit and applies pickups collected after respawning", () => {
    const initial = playersAt([["one", 100, 100]]);
    const player = initial.activePlayers.get("one");
    if (!player) throw new Error("Missing player");
    const haste = { name: "haste", velocity: 50, time: 10 } as const;
    const boosted = addCharacterMod(player, haste);
    const shielded = addCharacterMod(
      { ...boosted, health: 2 },
      { name: "shield", shielded: true, time: 10 },
    );
    const { health, ...active } = shielded;
    const state = {
      ...initial,
      activePlayers: new Map([["one", active]]),
      health: new Map([["one", health]]),
      enemies: [{ ...initial.enemies[0], position: player.position }],
    };
    const blocked = advanceGame(state, new Map(), 0, random);
    expect(blocked.state.health.get("one")).toBe(2);
    expect(blocked.state.activePlayers.get("one")?.mods).toEqual(shielded.mods);
    expect(blocked.impacts).toEqual([]);

    const hit = advanceGame(
      {
        ...state,
        activePlayers: new Map([["one", boosted]]),
        arenaMods: [
          {
            id: "snare",
            name: "snare",
            velocity: -5,
            time: 10,
            position: { x: ARENA_PLAY_INSET + MOD_RADIUS, y: ARENA_PLAY_INSET + MOD_RADIUS },
          },
        ],
      },
      new Map(),
      0,
      random,
    );
    expect(hit.events).toEqual([
      { type: "player_respawned", id: "one" },
      { type: "pickup_collected", collector: "player", id: "one", pickup: "snare" },
    ]);
    expect(hit.state.activePlayers.get("one")).toMatchObject({
      velocity: 10,
      mods: [],
      ensnared: "snare",
    });
  });

  it("clears other effects when temporary health expires or a damage pickup removes health", () => {
    const initial = playersAt([["one", 100, 100]]);
    const player = initial.activePlayers.get("one");
    if (!player) throw new Error("Missing player");
    let boosted = addCharacterMod(
      { ...player, health: 2 },
      { name: "haste", velocity: 50, time: 20 },
    );
    boosted = addCharacterMod(boosted, { name: "shield", shielded: true, time: 20 });
    boosted = addCharacterMod(boosted, { name: "life", health: 1, time: 10 });
    const { health, ...active } = boosted;
    const state = {
      ...initial,
      activePlayers: new Map([["one", active]]),
      health: new Map([["one", health]]),
    };
    const expired = advanceGame(state, new Map(), 10, random).state;
    expect(expired.health.get("one")).toBe(2);
    expect(expired.activePlayers.get("one")).toMatchObject({ velocity: 10, mods: [] });

    const damaged = advanceGame(
      {
        ...state,
        arenaMods: [
          { id: "damage", name: "damage", health: -1, time: null, position: player.position },
        ],
      },
      new Map(),
      0,
      random,
    ).state;
    expect(damaged.health.get("one")).toBe(1);
    expect(damaged.activePlayers.get("one")).toMatchObject({ velocity: 10, mods: [] });
  });

  it("applies shields to monsters while health pickups have no effect", () => {
    const initial = playersAt([["one", 100, 100]]);
    const state = {
      ...initial,
      arenaMods: [
        {
          id: "health",
          position: { x: 300, y: 300 },
          name: "life",
          health: 1 as const,
          time: null,
        },
        {
          id: "shield",
          position: { x: 300, y: 300 },
          name: "shield",
          shielded: true as const,
          time: 10,
        },
      ],
    };
    const result = advanceGame(state, new Map(), 0, random);
    expect(result.changed).toBe(true);
    expect(result.state.arenaMods).toEqual([]);
    expect(result.state.enemies[0].mods).toMatchObject([{ shielded: true }]);
    expect(result.state.health.get("one")).toBe(1);
  });

  it("stacks shields, ignores hits, and keeps collected lives after protection expires", () => {
    const initial = playersAt([["one", 100, 100]]);
    const shield = { name: "shield", shielded: true, time: 10 } as const;
    const life = { name: "life", health: 1, time: null };
    const pickups = [
      { ...shield, id: "shield-1", position: { x: 100, y: 100 } },
      { ...shield, id: "shield-2", position: { x: 100, y: 100 } },
    ];
    const collected = advanceGame({ ...initial, arenaMods: pickups }, new Map(), 0, random).state;
    expect(collected.activePlayers.get("one")?.mods).toEqual([
      { ...shield, time: 20, duration: 20, stacks: 2 },
    ]);
    const contact = {
      ...collected,
      enemies: [
        {
          size: 24,
          visible: true,
          id: "enemy",
          name: "golem",
          position: { x: 100, y: 100 },
          velocity: 0,
          acceleration: 0,
          magnetism: 0,
          mods: [],
        },
      ],
      arenaMods: [{ ...life, id: "life", position: { x: 100, y: 100 } }],
    };
    const protectedState = advanceGame(contact, new Map(), 0, random).state;
    expect(protectedState.health.get("one")).toBe(2);
    expect(protectedState.activePlayers.get("one")?.position).toEqual({ x: 100, y: 100 });
    expect(protectedState.activePlayers.get("one")?.mods).toEqual([
      { ...shield, time: 20, duration: 20, stacks: 2 },
    ]);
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
          health: 1,
          time: 10,
        },
      ],
    };
    const collected = advanceGame(state, new Map(), 0, random).state;
    expect(collected.health.get("one")).toBe(2);
    const waiting = {
      ...collected,
      health: new Map(collected.health).set("one", 1),
      activePlayers: new Map(
        [...collected.activePlayers].map(([id, player]) => [
          id,
          id === "one"
            ? {
                ...player,
                mods: [
                  ...player.mods,
                  { name: "shield", shielded: true as const, time: 20, duration: 20, stacks: 1 },
                ],
              }
            : player,
        ]),
      ),
      curse: { cursedPlayerId: "one", immunity: new Map<string, number>() },
      enemies: [
        {
          size: 24,
          visible: true,
          id: "enemy-1",
          name: "golem",
          position: { x: 300, y: 300 },
          velocity: 0,
          acceleration: 0,
          magnetism: 0,
          mods: [],
        },
      ],
    };
    const result = advanceGame(waiting, new Map(), 10, random);
    expect(result.events).toEqual([
      { type: "player_eliminated", id: "one" },
      { type: "player_cursed", id: "two" },
    ]);
    expect(result.state.health.get("one")).toBe(0);
    expect(result.state.curse.cursedPlayerId).toBe("two");
    expect(gameOutcome(result.state)).toBeNull();
  });

  it("reassigns the curse when a negative health mod eliminates its holder", () => {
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
            health: -1,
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
          health: 1,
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

  it("moves, passes the curse, and continues with one survivor", () => {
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
        {
          size: 24,
          visible: true,
          id: "enemy-1",
          name: "golem",
          position: { x: 140, y: 100 },
          velocity: 0,
          acceleration: 0,
          magnetism: 0,
          mods: [],
        },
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
    expect(gameOutcome(forfeited)).toBeNull();
    expect(hit.state.activePlayers.has("one")).toBe(true);
  });

  it.each([
    [0, "two"],
    [0.49, "two"],
    [0.5, "three"],
    [0.99, "three"],
  ])("reassigns the curse to another survivor with roll %s", (roll, selected) => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 300, 100],
      ["three", 500, 100],
    ]);
    const state = {
      ...initial,
      health: new Map(initial.health).set("one", 2),
      enemies: [{ ...initial.enemies[0], position: { x: 100, y: 100 } }],
    };
    const rng = vi.fn().mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(roll);
    const result = advanceGame(state, new Map(), 0, rng);
    expect(result.state.curse.cursedPlayerId).toBe(selected);
    expect(result.events).toEqual([
      { type: "player_respawned", id: "one" },
      { type: "player_cursed", id: selected },
    ]);
    expect(rng).toHaveBeenCalledTimes(3);
    expect(result.state.activePlayers.get("one")?.respawnVersion).toBe(1);
    expect(state.curse.cursedPlayerId).toBe("one");
  });

  it("keeps the curse when an uncursed player respawns and samples a lone survivor", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 400, 300],
    ]);
    const otherHit = advanceGame(
      {
        ...initial,
        health: new Map(initial.health).set("two", 2),
        enemies: [{ ...initial.enemies[0], position: { x: 400, y: 300 } }],
      },
      new Map(),
      0,
      random,
    );
    expect(otherHit.state.curse.cursedPlayerId).toBe("one");
    expect(otherHit.events).toEqual([{ type: "player_respawned", id: "two" }]);

    const solo = playersAt([["one", 100, 100]]);
    const soloRng = vi.fn(() => 0);
    const soloHit = advanceGame(
      {
        ...solo,
        health: new Map([["one", 2]]),
        enemies: [{ ...solo.enemies[0], position: { x: 100, y: 100 } }],
      },
      new Map(),
      0,
      soloRng,
    );
    expect(soloHit.state.curse.cursedPlayerId).toBe("one");
    expect(soloHit.events).toEqual([{ type: "player_respawned", id: "one" }]);
    expect(soloRng).toHaveBeenCalledTimes(3);
  });

  it("chooses only survivors after simultaneous hits", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 101, 100],
      ["three", 400, 300],
    ]);
    const result = advanceGame(
      {
        ...initial,
        health: new Map(initial.health).set("one", 2),
        enemies: [{ ...initial.enemies[0], position: { x: 100, y: 100 } }],
      },
      new Map(),
      0,
      () => 0.75,
    );
    expect(result.state.activePlayers.has("two")).toBe(false);
    expect(result.state.curse.cursedPlayerId).toBe("three");
    expect(result.events).toEqual([
      { type: "player_respawned", id: "one" },
      { type: "player_eliminated", id: "two" },
      { type: "player_cursed", id: "three" },
    ]);
  });

  it("keeps the curse on a respawning player when everyone else is eliminated", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 101, 100],
    ]);
    const result = advanceGame(
      {
        ...initial,
        health: new Map(initial.health).set("one", 2),
        enemies: [{ ...initial.enemies[0], position: { x: 100, y: 100 } }],
      },
      new Map(),
      0,
      random,
    );
    expect(result.state.curse.cursedPlayerId).toBe("one");
    expect(result.events).toEqual([
      { type: "player_respawned", id: "one" },
      { type: "player_eliminated", id: "two" },
    ]);
  });

  it.each(["one", "two"])("keeps the survivor cursed when %s is eliminated", (eliminated) => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 400, 300],
    ]);
    const result = advanceGame(
      {
        ...initial,
        curse: { ...initial.curse, immunity: new Map([["two", 1]]) },
        enemies: [
          { ...initial.enemies[0], position: initial.activePlayers.get(eliminated)!.position },
        ],
      },
      new Map(),
      0,
      random,
    );
    expect(gameOutcome(result.state)).toBeNull();
    expect(result.state.curse.cursedPlayerId).toBe(eliminated === "one" ? "two" : "one");
    expect(result.events).toContainEqual({ type: "player_eliminated", id: eliminated });
  });

  it("uses elimination reassignment if the respawning holder dies later in the same tick", () => {
    const initial = playersAt([
      ["one", 100, 100],
      ["two", 400, 100],
      ["three", 500, 100],
    ]);
    const result = advanceGame(
      {
        ...initial,
        health: new Map(initial.health).set("one", 2),
        enemies: [{ ...initial.enemies[0], position: { x: 100, y: 100 } }],
        arenaMods: [
          {
            id: "damage",
            name: "damage",
            health: -1,
            time: null,
            position: { x: ARENA_PLAY_INSET + MOD_RADIUS, y: ARENA_PLAY_INSET + MOD_RADIUS },
          },
        ],
      },
      new Map(),
      0,
      random,
    );
    expect(result.state.activePlayers.has("one")).toBe(false);
    expect(result.state.curse.cursedPlayerId).toBe("two");
    expect(result.events).toEqual([
      { type: "player_respawned", id: "one" },
      { type: "pickup_collected", collector: "player", id: "one", pickup: "damage" },
      { type: "player_eliminated", id: "one" },
      { type: "player_cursed", id: "two" },
    ]);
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
        {
          size: 24,
          visible: true,
          id: "enemy-1",
          name: "golem",
          position: { x: 123, y: 100 },
          velocity: 2,
          acceleration: 0,
          magnetism: 0,
          mods: [],
        },
      ],
    };
    const inputs = new Map([["one", { x: 1, y: 0 }]]);
    const graze = advanceGame(state, inputs, 1, random);
    expect(graze.state.health.get("one")).toBe(2);
    expect(graze.state.activePlayers.get("one")?.respawnVersion).toBe(0);
    expect(graze.events).toEqual([]);
    expect(graze.impacts).toEqual([]);

    const result = advanceGame(graze.state, inputs, 0.25, random);
    expect(result.events).toEqual([
      { type: "player_respawned", id: "one" },
      { type: "player_cursed", id: "two" },
    ]);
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
        {
          size: 24,
          visible: true,
          id: "enemy-1",
          name: "golem",
          position: { x: 100, y: 100 },
          velocity: 0,
          acceleration: 0,
          magnetism: 0,
          mods: [],
        },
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
    const bystander = { x: 88.5, y: 28.5 };
    const initial = playersAt([
      ["one", 32, 32],
      ["two", bystander.x, bystander.y],
    ]);
    const state = {
      ...initial,
      health: new Map([
        ["one", 2],
        ["two", 1],
      ]),
      enemies: [
        {
          size: 24,
          visible: true,
          id: "enemy-1",
          name: "golem",
          position: { x: 30, y: 30 },
          velocity: 0,
          acceleration: 0,
          magnetism: 0,
          mods: [],
        },
      ],
    };
    const result = advanceGame(state, new Map(), 0, random);
    const position = result.state.activePlayers.get("one")?.position;
    expect(position).toBeDefined();
    if (!position) throw new Error("Missing respawn position");
    expect(Math.hypot(position.x - 30, position.y - 30)).toBeGreaterThanOrEqual(
      PLAYER_RADIUS + ENEMY_RADIUS + 30,
    );
    expect(Math.hypot(position.x - bystander.x, position.y - bystander.y)).toBeGreaterThanOrEqual(
      2 * PLAYER_RADIUS + 30,
    );
    expect(result.state.enemies[0].position).toEqual({ x: 30, y: 30 });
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
        {
          size: 24,
          visible: true,
          id: "enemy-1",
          name: "golem",
          position: { x: 100, y: 100 },
          velocity: 0,
          acceleration: 0,
          magnetism: 0,
          mods: [],
        },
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

  it.each(["forfeit", "disconnect"] as const)(
    "keeps the remaining player cursed after a %s regardless of who leaves",
    (reason) => {
      for (const id of ["one", "two"]) {
        const initial = playersAt([
          ["one", 100, 100],
          ["two", 400, 300],
        ]);
        const state = {
          ...initial,
          curse: { ...initial.curse, immunity: new Map([["two", 1]]) },
        };
        const result = removeGamePlayer(state, id, reason, random);
        expect(gameOutcome(result)).toBeNull();
        expect(result.curse.cursedPlayerId).toBe(id === "one" ? "two" : "one");
      }
    },
  );
});
