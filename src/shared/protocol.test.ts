import { describe, expect, it } from "vitest";
import { ARENA_HEIGHT, ARENA_PLAY_INSET, ARENA_SIDE_WALL, ARENA_WIDTH } from "./arena";
import { ENEMY_RADIUS, ENEMY_SIDE_EDGE } from "./enemy";
import { MOD_RADIUS, MOD_SIDE_EDGE } from "./mod";
import { PLAYER_RADIUS, PLAYER_SIDE_EDGE } from "./player";
import { PLAYER_SKINS } from "./playerSkins";
import {
  applyRoomTick,
  applyRoomDelta,
  canStartRoom,
  ClientMessageSchema,
  createRoomDelta,
  ServerMessageSchema,
  type RoomState,
} from "./protocol";

describe("protocol schemas", () => {
  it("accepts only supported game mode selections", () => {
    for (const gameMode of ["party", "zombies", "tutorial"]) {
      expect(ClientMessageSchema.parse({ type: "set_game_mode", gameMode })).toEqual({
        type: "set_game_mode",
        gameMode,
      });
    }
    for (const gameMode of ["other", "", null, undefined]) {
      expect(ClientMessageSchema.safeParse({ type: "set_game_mode", gameMode }).success).toBe(
        false,
      );
    }
  });
  it("round-trips snare identity and escape through sparse deltas", () => {
    const base: RoomState = {
      type: "room_state",
      gameMode: "zombies",
      started: true,
      matchTick: 1,
      matchElapsedMs: 33,
      connections: 1,
      enemies: [],
      arenaMods: [],
      players: [
        {
          id: "one",
          name: "One",
          ready: true,
          isCursed: true,
          size: 24,
          health: 1,
          velocity: 100,
          acceleration: 0,
          magnetism: 0,
          visible: true,
          mods: [],
          respawnVersion: 0,
          stamina: 100,
          exhaustion: 0,
          movementSpeed: 0,
          position: { x: 100, y: 100 },
        },
      ],
    };
    let previous = base;
    for (const snare of ["snare-1", "snare-2", undefined]) {
      const next = {
        ...previous,
        matchTick: (previous.matchTick ?? 0) + 1,
        matchElapsedMs: (previous.matchElapsedMs ?? 0) + 33,
        players: [{ ...previous.players[0], ensnared: snare }],
      };
      expect(ServerMessageSchema.parse(next)).toEqual(next);
      const delta = createRoomDelta(previous, next);
      expect(delta?.r).toEqual([[0, snare ?? null]]);
      const parsed = ServerMessageSchema.parse(delta);
      if (parsed.type !== "d") throw new Error("Missing snare delta");
      const applied = applyRoomDelta(previous, parsed);
      expect(applied?.players[0].ensnared).toBe(snare);
      expect(previous.players[0].ensnared).not.toBe(snare);
      expect(applyRoomDelta(previous, { ...parsed, r: [[1, "snare"]] })).toBeNull();
      expect(
        applyRoomDelta(previous, {
          ...parsed,
          r: [
            [0, "snare-1"],
            [0, "snare-2"],
          ],
        }),
      ).toBeNull();
      previous = next;
    }
    for (const snare of ["", 100, Infinity, NaN]) {
      expect(
        ServerMessageSchema.safeParse({
          ...base,
          players: [{ ...base.players[0], ensnared: snare }],
        }).success,
      ).toBe(false);
      expect(
        ServerMessageSchema.safeParse({
          type: "d",
          n: 2,
          t: 66,
          r: [[0, snare]],
        }).success,
      ).toBe(false);
    }
    expect(ClientMessageSchema.parse({ type: "escape_snare", id: "snare" })).toEqual({
      type: "escape_snare",
      id: "snare",
    });
    expect(ClientMessageSchema.safeParse({ type: "escape_snare" }).success).toBe(false);
  });
  it("accepts registered character selections and rejects invalid ones", () => {
    for (const skin of PLAYER_SKINS) {
      expect(ClientMessageSchema.parse({ type: "set_skin", skin })).toEqual({
        type: "set_skin",
        skin,
      });
    }
    for (const skin of [
      "unknown",
      "",
      null,
      1,
      undefined,
      "fallen-angel-3",
      "dark-oracle-1",
      "valkyrie-2",
      "fallen-angel-2",
      "dark-oracle-2",
    ]) {
      expect(ClientMessageSchema.safeParse({ type: "set_skin", skin }).success).toBe(false);
    }
  });
  it("transmits hidden disorientation pickups and active control reversal", () => {
    const effect = {
      name: "disorientation",
      reverseControls: true,
      time: 10,
      blockedByShield: true,
    } as const;
    const player = {
      size: 24,
      id: "one",
      name: "One",
      ready: true,
      isCursed: false,
      health: 1,
      velocity: 100,
      acceleration: 0,
      magnetism: 0,
      visible: true,
      mods: [{ ...effect, duration: 10, stacks: 1 }],
      respawnVersion: 0,
      stamina: 100,
      exhaustion: 0,
      movementSpeed: 0,
      position: { x: 100, y: 100 },
    };
    const state = {
      type: "room_state",
      gameMode: "zombies",
      started: true,
      connections: 1,
      players: [player],
      enemies: [],
      arenaMods: [{ ...effect, id: "box", hidden: true, position: { x: 200, y: 100 } }],
    } as const;
    expect(ServerMessageSchema.parse(state)).toEqual(state);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        arenaMods: [{ ...state.arenaMods[0], blockedByShield: "yes" }],
      }).success,
    ).toBe(false);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        arenaMods: [{ ...state.arenaMods[0], reverseControls: false }],
      }).success,
    ).toBe(false);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        players: [{ ...player, mods: [{ ...player.mods[0], velocity: 10 }] }],
      }).success,
    ).toBe(false);
  });
  it("validates the floor bounds for delta positions and pickups", () => {
    const playerEdge = ARENA_PLAY_INSET + PLAYER_RADIUS;
    const enemyEdge = ARENA_PLAY_INSET + ENEMY_RADIUS;
    const delta = {
      type: "d",
      t: 1,
      n: 1,
      p: [[0, PLAYER_SIDE_EDGE, ARENA_HEIGHT - playerEdge]],
      e: [[0, ARENA_WIDTH - ENEMY_SIDE_EDGE, enemyEdge]],
    };
    expect(ServerMessageSchema.safeParse(delta).success).toBe(true);
    expect(
      ServerMessageSchema.safeParse({ ...delta, p: [[0, ARENA_SIDE_WALL - 0.1, 100]] }).success,
    ).toBe(false);
    expect(
      ServerMessageSchema.safeParse({
        ...delta,
        e: [[0, 100, ARENA_HEIGHT - ARENA_PLAY_INSET + 0.1]],
      }).success,
    ).toBe(false);
    const state = {
      type: "room_state",
      gameMode: "zombies",
      started: true,
      connections: 0,
      players: [],
      enemies: [],
      arenaMods: [
        {
          id: "life",
          name: "life",
          health: 1,
          time: null,
          position: { x: ARENA_PLAY_INSET + MOD_RADIUS, y: 100 },
        },
      ],
    };
    expect(ServerMessageSchema.safeParse(state).success).toBe(true);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        arenaMods: [{ ...state.arenaMods[0], position: { x: MOD_SIDE_EDGE - 0.1, y: 100 } }],
      }).success,
    ).toBe(false);
  });

  it("sends and applies sparse pickup movement for compact and delta snapshots", () => {
    const base: RoomState = {
      type: "room_state",
      gameMode: "zombies",
      started: true,
      connections: 0,
      matchTick: 1,
      matchElapsedMs: 33,
      players: [],
      enemies: [],
      arenaMods: [
        {
          id: "box",
          name: "magnetism",
          magnetism: 1,
          time: 10,
          hidden: true,
          position: { x: 50, y: 50 },
        },
      ],
    };
    expect(ServerMessageSchema.parse(base)).toEqual(base);
    const next = {
      ...base,
      matchTick: 2,
      matchElapsedMs: 66,
      arenaMods: [{ ...base.arenaMods[0], position: { x: 49.54, y: 50 } }],
    };
    const delta = createRoomDelta(base, next);
    expect(delta).toMatchObject({ m: [[0, 49.5, 50]] });
    if (!delta) throw new Error("Missing pickup delta");
    const parsed = ServerMessageSchema.parse(delta);
    if (parsed.type !== "d") throw new Error("Expected pickup delta");
    expect(applyRoomDelta(base, parsed)?.arenaMods[0].position).toEqual({ x: 49.5, y: 50 });
    const tick = ServerMessageSchema.parse({
      type: "room_tick",
      players: [],
      enemies: [],
      m: [[0, 49.5, 50]],
    });
    if (tick.type !== "room_tick") throw new Error("Expected pickup tick");
    expect(applyRoomTick(base, tick)?.arenaMods[0].position).toEqual({ x: 49.5, y: 50 });
    expect(applyRoomTick(base, { ...tick, m: [[1, 50, 50]] })).toBeNull();
    expect(
      applyRoomDelta(base, {
        ...delta,
        m: [
          [0, 50, 50],
          [0, 51, 50],
        ],
      }),
    ).toBeNull();
    expect(
      ServerMessageSchema.safeParse({ ...delta, m: [[0, MOD_SIDE_EDGE - 1, 50]] }).success,
    ).toBe(false);
    expect(createRoomDelta(base, { ...next, arenaMods: [] })).toBeNull();

    const closing = createRoomDelta(base, { ...next, wallInset: 12.34 });
    if (!closing) throw new Error("Missing wall delta");
    const walls = ServerMessageSchema.parse(closing);
    if (walls.type !== "d") throw new Error("Expected wall delta");
    expect(applyRoomDelta(base, walls)?.wallInset).toBe(12.3);
  });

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

  it("rebuilds complete snapshots from compact ticks only against a matching active roster", () => {
    const player = {
      size: 24,
      visible: true,
      id: "one",
      isCursed: false,
      health: 1,
      velocity: 150,
      acceleration: 0,
      magnetism: 0,
      mods: [],
      respawnVersion: 0,
      stamina: 100,
      exhaustion: 0,
      movementSpeed: 0,
      position: { x: 50, y: 50 },
    };
    const base: RoomState = {
      type: "room_state",
      gameMode: "zombies",
      started: true,
      connections: 2,
      arenaMods: [
        {
          id: "pickup",
          name: "haste",
          velocity: 50,
          time: 10,
          position: { x: 50, y: 50 },
        },
      ],
      enemies: [],
      players: [
        { ...player, name: "One", ready: true, skin: "valkyrie-1" },
        { ...player, id: "two", name: "Two", ready: false },
      ],
    };
    const moved = {
      ...player,
      isCursed: true,
      velocity: -20,
      position: { x: 51.123456789, y: 50 },
    };
    const activeMod = { name: "snare", velocity: -50, time: 10, duration: 10, stacks: 1 } as const;
    const tick = ServerMessageSchema.parse({
      type: "room_tick",
      enemies: [],
      players: [
        { ...moved, mods: [activeMod] },
        { ...player, id: "two", position: null, health: 0 },
      ],
    });

    if (tick.type !== "room_tick") throw new Error("Missing compact snapshot");
    expect(tick.players[0]).not.toHaveProperty("skin");
    expect(
      ServerMessageSchema.safeParse({
        ...base,
        players: [{ ...base.players[0], skin: "unknown" }],
      }).success,
    ).toBe(false);
    const merged = applyRoomTick(base, tick);
    expect(merged).toEqual({
      ...base,
      players: [
        { ...moved, name: "One", ready: true, skin: "valkyrie-1", mods: [activeMod] },
        { ...player, id: "two", name: "Two", ready: false, position: null, health: 0 },
      ],
    });
    expect(merged?.arenaMods).toBe(base.arenaMods);
    expect(base.players[0].position).toEqual({ x: 50, y: 50 });
    expect(applyRoomTick(null, tick)).toBeNull();
    expect(applyRoomTick({ ...base, started: false }, tick)).toBeNull();
    expect(applyRoomTick(base, { ...tick, players: [...tick.players].reverse() })).toBeNull();
    expect(applyRoomTick(base, { ...tick, players: [moved] })).toBeNull();
    expect(
      ServerMessageSchema.safeParse({
        ...tick,
        players: [{ ...moved, position: { x: 0, y: 50 } }],
      }).success,
    ).toBe(false);
  });

  it("validates impact positions and does not carry them forward to a later tick", () => {
    const impacts = [
      {
        playerPosition: { x: PLAYER_SIDE_EDGE, y: 50 },
        enemyPosition: { x: ENEMY_SIDE_EDGE, y: 51 },
      },
    ];
    const base: RoomState = {
      type: "room_state",
      gameMode: "zombies",
      started: true,
      connections: 0,
      players: [],
      enemies: [],
      arenaMods: [],
    };
    expect(ServerMessageSchema.parse({ ...base, impacts })).toEqual({ ...base, impacts });
    const tick = { type: "room_tick" as const, players: [], enemies: [] };
    const hit = ServerMessageSchema.parse({ ...tick, impacts });
    if (hit.type !== "room_tick") throw new Error("Missing impact tick");
    const merged = applyRoomTick(base, hit);
    expect(merged?.impacts).toEqual(impacts);
    expect(applyRoomTick(merged, tick)?.impacts).toBeUndefined();
    expect(
      ServerMessageSchema.safeParse({
        ...tick,
        impacts: [{ ...impacts[0], enemyPosition: { x: ARENA_SIDE_WALL - 0.1, y: 51 } }],
      }).success,
    ).toBe(false);
  });

  it("validates collection cues and does not replay them on later snapshots", () => {
    const collections = [{ id: "box", name: "haste", position: { x: 40, y: 50 } }];
    const base = ServerMessageSchema.parse({
      type: "room_state",
      gameMode: "zombies",
      started: true,
      matchTick: 1,
      matchElapsedMs: 33,
      connections: 0,
      players: [],
      enemies: [],
      arenaMods: [],
      collections,
    });
    if (base.type !== "room_state") throw new Error("Missing room state");
    expect(base.collections).toEqual(collections);
    expect(
      applyRoomTick(base, { type: "room_tick", players: [], enemies: [] })?.collections,
    ).toBeUndefined();
    expect(applyRoomDelta(base, { type: "d", n: 2, t: 66 })?.collections).toBeUndefined();
    expect(
      ServerMessageSchema.safeParse({
        ...base,
        collections: [{ ...collections[0], position: { x: -1, y: 50 } }],
      }).success,
    ).toBe(false);
  });

  it("sends only changed render positions and advances mod time by simulation ticks", () => {
    const player = {
      size: 24,
      visible: true,
      id: "one",
      name: "One",
      skin: "fallen-angel-1" as const,
      ready: true,
      isCursed: true,
      health: 1,
      velocity: 150,
      acceleration: 0,
      magnetism: 0,
      mods: [{ name: "shield", shielded: true as const, time: 5, duration: 5, stacks: 1 }],
      respawnVersion: 0,
      stamina: 100,
      exhaustion: 0,
      movementSpeed: 0,
      position: { x: 50, y: 50 },
    };
    const enemy = {
      size: 24,
      visible: true,
      id: "monster",
      name: "golem",
      velocity: 50,
      acceleration: 5,
      magnetism: 0,
      mods: [],
      position: { x: 320, y: 200 },
    };
    const before: RoomState = {
      type: "room_state",
      gameMode: "zombies",
      started: true,
      matchElapsedMs: 100,
      matchTick: 3,
      connections: 2,
      players: [player, { ...player, id: "two", isCursed: false }],
      enemies: [enemy],
      arenaMods: [],
    };
    const current: RoomState = {
      ...before,
      matchElapsedMs: 450,
      matchTick: 6,
      players: [player, { ...before.players[1], position: { x: 56.45678, y: 52.434 } }],
      enemies: [{ ...enemy, velocity: 50.321, position: { x: 317, y: 197.95 } }],
    };
    const delta = createRoomDelta(before, current);
    expect(createRoomDelta({ ...before, level: 1 }, { ...current, level: 2 })).toBeNull();
    expect(
      createRoomDelta(before, {
        ...current,
        players: [{ ...player, skin: "forest-ranger-3" }, current.players[1]],
      }),
    ).toBeNull();
    expect(
      createRoomDelta(before, {
        ...current,
        players: [{ ...player, skin: undefined }, current.players[1]],
      }),
    ).toBeNull();
    const invisibility = {
      name: "invisibility",
      visible: false as const,
      time: 10,
      duration: 10,
      stacks: 1,
    };
    const hidden: RoomState = {
      ...current,
      players: [{ ...player, visible: false, mods: [invisibility] }, current.players[1]],
      enemies: [{ ...enemy, visible: false, mods: [invisibility] }],
      arenaMods: [
        { id: "cloak", name: "invisibility", visible: false, time: 10, position: { x: 50, y: 50 } },
      ],
    };
    expect(ServerMessageSchema.parse(hidden)).toEqual(hidden);
    const mystery: RoomState = {
      ...before,
      arenaMods: [
        {
          id: "mystery",
          name: "haste",
          velocity: 50,
          time: 10,
          hidden: true,
          position: { x: 50, y: 50 },
        },
        {
          id: "known",
          name: "life",
          health: 1,
          time: null,
          hidden: false,
          position: { x: 80, y: 50 },
        },
      ],
    };
    expect(ServerMessageSchema.parse(mystery)).toEqual(mystery);
    expect(
      ServerMessageSchema.safeParse({
        ...mystery,
        arenaMods: [{ ...mystery.arenaMods[0], hidden: "yes" }],
      }).success,
    ).toBe(false);
    expect(createRoomDelta(before, hidden)).toBeNull();
    expect(
      createRoomDelta(before, { ...current, enemies: [{ ...enemy, visible: false }] }),
    ).toBeNull();
    expect(
      createRoomDelta(before, { ...current, enemies: [{ ...enemy, name: "ogre" }] }),
    ).toBeNull();
    const resized = {
      ...before,
      players: [{ ...player, size: 36 }, before.players[1]],
      enemies: [{ ...enemy, size: 48 }],
    };
    expect(ServerMessageSchema.parse(resized)).toEqual(resized);
    const sizeDelta = createRoomDelta(before, {
      ...current,
      players: [{ ...player, size: 36 }, current.players[1]],
      enemies: [{ ...enemy, size: 48 }],
    });
    expect(sizeDelta).toMatchObject({ ps: [[0, 36]], es: [[0, 48]] });
    const parsedSize = ServerMessageSchema.parse(sizeDelta);
    if (parsedSize.type !== "d") throw new Error("Missing size delta");
    const appliedSize = applyRoomDelta(before, parsedSize);
    expect(appliedSize?.players[0].size).toBe(36);
    expect(appliedSize?.enemies[0].size).toBe(48);
    expect(before.players[0].size).toBe(24);
    expect(applyRoomDelta(before, { ...parsedSize, es: [[1, 48]] })).toBeNull();
    expect(
      applyRoomDelta(before, {
        ...parsedSize,
        ps: [
          [0, 36],
          [0, 48],
        ],
      }),
    ).toBeNull();
    expect(ServerMessageSchema.safeParse({ ...parsedSize, es: [[0, 0]] }).success).toBe(false);
    expect(ServerMessageSchema.safeParse({ ...parsedSize, ps: [[0, 357]] }).success).toBe(false);
    const growing = {
      ...before,
      players: [{ ...player, growth: 2 }, before.players[1]],
      enemies: [{ ...enemy, growth: 4 }],
    };
    expect(ServerMessageSchema.parse(growing)).toEqual(growing);
    expect(createRoomDelta(before, { ...current, enemies: growing.enemies })).toBeNull();
    expect(
      ServerMessageSchema.safeParse({ ...growing, enemies: [{ ...enemy, growth: -1 }] }).success,
    ).toBe(false);
    expect(
      ServerMessageSchema.safeParse({ ...resized, enemies: [{ ...enemy, size: 0 }] }).success,
    ).toBe(false);
    expect(ServerMessageSchema.parse(before)).toEqual(before);
    expect(
      ServerMessageSchema.safeParse({ ...before, enemies: [{ ...enemy, name: "" }] }).success,
    ).toBe(false);
    expect(delta).toEqual({ type: "d", t: 450, n: 6, p: [[1, 56.5, 52.4]], e: [[0, 317, 198]] });
    const parsed = ServerMessageSchema.parse(delta);
    if (parsed.type !== "d") throw new Error("Missing movement delta");
    const merged = applyRoomDelta(before, parsed);
    expect(merged?.players.map(({ skin }) => skin)).toEqual(["fallen-angel-1", "fallen-angel-1"]);
    expect(merged?.players.map(({ position }) => position)).toEqual([
      { x: 50, y: 50 },
      { x: 56.5, y: 52.4 },
    ]);
    expect(merged?.players[1].mods[0].time).toBeCloseTo(4.9);
    expect(applyRoomDelta(merged, parsed)).toBeNull();
    expect(applyRoomDelta(before, { ...parsed, p: [[2, 50, 50]] })).toBeNull();
    expect(
      applyRoomDelta(before, {
        ...parsed,
        p: [
          [1, 50, 50],
          [1, 55, 55],
        ],
      }),
    ).toBeNull();
    expect(ServerMessageSchema.safeParse({ ...parsed, e: [[0, 0, 200]] }).success).toBe(false);
    expect(
      createRoomDelta(before, {
        ...current,
        players: [player, { ...player, id: "two", mods: [] }],
      }),
    ).toBeNull();
    expect(
      createRoomDelta(before, {
        ...current,
        players: [player, { ...before.players[1], mods: [{ ...player.mods[0], stacks: 2 }] }],
      }),
    ).toBeNull();
    const staminaState = {
      ...current,
      players: [player, { ...current.players[1], stamina: 0, exhaustion: 1.5, movementSpeed: 150 }],
    };
    const staminaDelta = createRoomDelta(current, staminaState);
    expect(staminaDelta?.s).toEqual([[1, 0, 1.5, 150]]);
    if (!staminaDelta) throw new Error("Missing stamina delta");
    const staminaMerged = applyRoomDelta(before, staminaDelta);
    expect(staminaMerged?.players[1]).toMatchObject({
      stamina: 0,
      exhaustion: 1.5,
      movementSpeed: 150,
    });
    expect(applyRoomDelta(before, { ...staminaDelta, s: [[2, 0, 1, 0]] })).toBeNull();
    expect(
      applyRoomDelta(before, {
        ...staminaDelta,
        s: [
          [0, 0, 1, 0],
          [0, 0, 1, 0],
        ],
      }),
    ).toBeNull();
    expect(ServerMessageSchema.safeParse({ ...staminaDelta, s: [[0, 101, 0, 0]] }).success).toBe(
      false,
    );
    expect(ServerMessageSchema.safeParse({ ...staminaDelta, s: [[0, 50, 0, -1]] }).success).toBe(
      false,
    );
    const speedOnly = createRoomDelta(current, {
      ...current,
      players: [player, { ...current.players[1], movementSpeed: 225 }],
    });
    expect(speedOnly?.s).toEqual([[1, 100, 0, 225]]);
    if (!speedOnly) throw new Error("Missing speed delta");
    expect(applyRoomDelta(before, speedOnly)?.players[1].movementSpeed).toBe(225);

    const flag = (flagSeconds: number) => ({
      ...current,
      players: [player, { ...current.players[1], flagSeconds }],
    });
    const flagDelta = createRoomDelta(flag(1), flag(1.1));
    expect(flagDelta?.f).toEqual([[1, 1.1]]);
    expect(
      applyRoomDelta(flag(1), { ...flagDelta!, n: flagDelta!.n + 1 })?.players[1].flagSeconds,
    ).toBe(1.1);
    expect(createRoomDelta(current, flag(1))).toBeNull();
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
    expect(ClientMessageSchema.safeParse({ type: "move", x: 0, y: 1, sprint: true }).success).toBe(
      true,
    );
    expect(ClientMessageSchema.safeParse({ type: "move", x: 0, y: 1, sprint: 1 }).success).toBe(
      false,
    );
  });

  it("parses named players in room state and rejects invalid players", () => {
    const state = {
      type: "room_state",
      gameMode: "zombies",
      started: false,
      connections: 2,
      arenaMods: [],
      enemies: [],
      players: [
        {
          size: 24,
          visible: true,
          id: "one",
          name: "brave-otter",
          ready: false,
          isCursed: false,
          health: 1,
          velocity: 150,
          acceleration: 0,
          magnetism: 0,
          mods: [],
          respawnVersion: 0,
          stamina: 100,
          exhaustion: 0,
          movementSpeed: 0,
          position: null,
        },
        {
          size: 24,
          visible: true,
          id: "two",
          name: "calm-fox",
          ready: true,
          isCursed: false,
          health: 1,
          velocity: 150,
          acceleration: 0,
          magnetism: 0,
          mods: [],
          respawnVersion: 0,
          stamina: 100,
          exhaustion: 0,
          movementSpeed: 0,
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
            size: 24,
            visible: true,
            id: "one",
            name: "",
            ready: false,
            isCursed: false,
            health: 1,
            velocity: 150,
            acceleration: 0,
            magnetism: 0,
            mods: [],
            respawnVersion: 0,
            stamina: 100,
            exhaustion: 0,
            movementSpeed: 0,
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
            size: 24,
            visible: true,
            id: "one",
            name: "Alice",
            ready: true,
            isCursed: true,
            health: 1,
            velocity: 150,
            acceleration: 0,
            magnetism: 0,
            mods: [],
            respawnVersion: 0,
            stamina: 100,
            exhaustion: 0,
            movementSpeed: 0,
            position: { x: -1, y: 20 },
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("accepts signed finite velocity for players and enemies", () => {
    const player = {
      size: 24,
      visible: true,
      id: "one",
      name: "Alice",
      ready: true,
      isCursed: true,
      health: 1,
      velocity: 0,
      acceleration: 0,
      magnetism: 0,
      mods: [],
      respawnVersion: 0,
      stamina: 100,
      exhaustion: 0,
      movementSpeed: 0,
      position: { x: 50, y: 50 },
    };
    const enemy = {
      size: 24,
      visible: true,
      id: "enemy",
      name: "golem",
      velocity: 80,
      acceleration: 10,
      magnetism: 0,
      position: { x: 100, y: 100 },
      mods: [],
    };
    const state = {
      type: "room_state",
      gameMode: "zombies",
      started: true,
      connections: 1,
      arenaMods: [],
      players: [player],
      enemies: [enemy],
    };
    expect(ServerMessageSchema.safeParse(state).success).toBe(true);
    const slowed = {
      ...state,
      players: [{ ...player, velocity: -25 }],
      enemies: [{ ...enemy, velocity: -10 }],
    };
    expect(ServerMessageSchema.parse(slowed)).toEqual(slowed);
    for (const velocity of [Infinity, NaN]) {
      expect(
        ServerMessageSchema.safeParse({ ...state, players: [{ ...player, velocity }] }).success,
      ).toBe(false);
      expect(
        ServerMessageSchema.safeParse({ ...state, enemies: [{ ...enemy, velocity }] }).success,
      ).toBe(false);
    }
    for (const acceleration of [-0.1, Infinity, NaN, undefined]) {
      expect(
        ServerMessageSchema.safeParse({ ...state, players: [{ ...player, acceleration }] }).success,
      ).toBe(false);
      expect(
        ServerMessageSchema.safeParse({ ...state, enemies: [{ ...enemy, acceleration }] }).success,
      ).toBe(false);
    }
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        enemies: [{ id: "enemy", position: enemy.position }],
      }).success,
    ).toBe(false);
  });

  it("requires nonnegative finite health", () => {
    const player = {
      size: 24,
      visible: true,
      id: "one",
      name: "Alice",
      ready: true,
      isCursed: false,
      health: 1,
      velocity: 150,
      acceleration: 0,
      magnetism: 0,
      mods: [],
      respawnVersion: 0,
      stamina: 100,
      exhaustion: 0,
      movementSpeed: 0,
      position: { x: 50, y: 50 },
    };
    const state = {
      type: "room_state",
      gameMode: "zombies",
      started: true,
      connections: 1,
      arenaMods: [],
      players: [player],
      enemies: [],
    };
    for (const health of [0, 0.5, 1, 2]) {
      expect(
        ServerMessageSchema.safeParse({ ...state, players: [{ ...player, health }] }).success,
      ).toBe(true);
    }
    for (const health of [-1, Infinity, NaN, undefined]) {
      expect(
        ServerMessageSchema.safeParse({ ...state, players: [{ ...player, health }] }).success,
      ).toBe(false);
    }
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        players: [{ ...player, respawnVersion: -1 }],
      }).success,
    ).toBe(false);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        players: [{ ...player, health: undefined, lives: 1 }],
      }).success,
    ).toBe(false);
  });

  it("validates arena pickups and temporary or permanent player mods", () => {
    const stats = { velocity: 50, time: 10 };
    const mod = { name: "haste", ...stats };
    const position = { x: 100, y: 100 };
    const enemy = {
      size: 24,
      visible: true,
      id: "enemy",
      name: "golem",
      velocity: 100,
      acceleration: 10,
      magnetism: 0,
      position,
      mods: [{ ...mod, duration: 10, stacks: 1 }],
    };
    const state = {
      type: "room_state",
      gameMode: "zombies",
      started: true,
      connections: 1,
      arenaMods: [{ id: "mod-1", position, ...mod }],
      enemies: [enemy],
      players: [
        {
          size: 24,
          visible: true,
          id: "one",
          name: "Alice",
          ready: true,
          isCursed: true,
          health: 1,
          velocity: 200,
          acceleration: 0,
          magnetism: 0,
          position: { x: 50, y: 50 },
          mods: [{ ...mod, duration: 10, stacks: 1 }],
          respawnVersion: 0,
          stamina: 100,
          exhaustion: 0,
          movementSpeed: 0,
        },
      ],
    };
    expect(ServerMessageSchema.parse(state)).toEqual(state);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        arenaMods: [{ id: "mod-1", position, type: "haste", ...stats }],
      }).success,
    ).toBe(false);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        arenaMods: [{ ...state.arenaMods[0], time: -1 }],
      }).success,
    ).toBe(false);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        arenaMods: [{ id: "mod-1", position: { x: 100, y: 100 }, mod }],
      }).success,
    ).toBe(false);
    const health = { name: "life", health: 1, time: null };
    const healthState = {
      ...state,
      arenaMods: [{ id: "health", position, ...health }],
      players: [{ ...state.players[0], mods: [] }],
    };
    expect(ServerMessageSchema.parse(healthState)).toEqual(healthState);
    const acceleration = { name: "focus", acceleration: 0.1, time: 10 };
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        arenaMods: [{ id: "acceleration", position: { x: 100, y: 100 }, ...acceleration }],
        players: [{ ...state.players[0], mods: [{ ...acceleration, duration: 10, stacks: 1 }] }],
      }).success,
    ).toBe(true);
    const shield = { name: "shield", shielded: true, time: 10 } as const;
    const shieldedState = {
      ...state,
      matchTick: 1,
      matchElapsedMs: 100,
      enemies: [{ ...enemy, shielded: true }],
      arenaMods: [{ id: "shield", position, ...shield }],
      players: [{ ...state.players[0], mods: [{ ...shield, duration: 10, stacks: 1 }] }],
    };
    const parsedShielded = ServerMessageSchema.parse(shieldedState);
    expect(parsedShielded).toEqual(shieldedState);
    if (parsedShielded.type !== "room_state") throw new Error("Missing room state");
    expect(
      createRoomDelta(parsedShielded, {
        ...parsedShielded,
        matchTick: 2,
        matchElapsedMs: 200,
        enemies: [{ ...parsedShielded.enemies[0], shielded: false }],
      }),
    ).toBeNull();
    expect(
      createRoomDelta(parsedShielded, {
        ...parsedShielded,
        matchTick: 2,
        matchElapsedMs: 200,
        players: [
          {
            ...parsedShielded.players[0],
            mods: [{ ...parsedShielded.players[0].mods[0], blockedByShield: true }],
          },
        ],
      }),
    ).toBeNull();
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        arenaMods: [{ id: "shield", position: { x: 100, y: 100 }, ...shield }],
        players: [{ ...state.players[0], mods: [{ ...shield, duration: 10, stacks: 1 }] }],
      }).success,
    ).toBe(true);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        arenaMods: [{ id: "shield", position, ...shield, shielded: false }],
      }).success,
    ).toBe(false);
    const eye = { name: "all-seeing", allSeeing: true, time: 10 };
    const eyeState = {
      ...state,
      arenaMods: [{ id: "eye", position, ...eye }],
      players: [{ ...state.players[0], mods: [{ ...eye, duration: 10, stacks: 1 }] }],
    };
    expect(ServerMessageSchema.parse(eyeState)).toEqual(eyeState);
    for (const invalid of [
      { ...eye, allSeeing: false },
      { ...eye, time: null },
    ]) {
      expect(
        ServerMessageSchema.safeParse({
          ...eyeState,
          arenaMods: [{ id: "eye", position, ...invalid }],
        }).success,
      ).toBe(false);
    }
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        arenaMods: [{ id: "shield", position: { x: 100, y: 100 }, ...shield, time: null }],
      }).success,
    ).toBe(false);
    expect(
      ServerMessageSchema.safeParse({
        ...state,
        players: [{ ...state.players[0], mods: [{ ...mod, time: null }] }],
      }).success,
    ).toBe(false);
    expect(
      ServerMessageSchema.safeParse({
        ...healthState,
        arenaMods: [{ ...healthState.arenaMods[0], stat: "lives" }],
      }).success,
    ).toBe(false);
    for (const invalid of [
      { name: "missing", time: 10 },
      { name: "multiple", health: 1, velocity: 50, time: 10 },
      { name: "invalid", velocity: Infinity, time: 10 },
      { name: "old shape", stat: "velocity", amount: 50, time: 10 },
    ]) {
      expect(
        ServerMessageSchema.safeParse({
          ...state,
          arenaMods: [{ id: "invalid", position, ...invalid }],
        }).success,
      ).toBe(false);
      expect(
        ServerMessageSchema.safeParse({
          ...state,
          players: [{ ...state.players[0], mods: [invalid] }],
        }).success,
      ).toBe(false);
    }
    for (const valid of [
      { ...health, time: 10 },
      { ...health, health: 2 },
    ]) {
      expect(
        ServerMessageSchema.safeParse({
          ...healthState,
          arenaMods: [{ ...healthState.arenaMods[0], ...valid }],
        }).success,
      ).toBe(true);
    }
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
