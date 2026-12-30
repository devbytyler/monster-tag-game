import { z } from "zod";
import {
  ARENA_HEIGHT,
  ARENA_PLAY_INSET,
  ARENA_SIDE_WALL,
  ARENA_WIDTH,
  MAX_WALL_INSET,
  TICK_SECONDS,
  type Position,
} from "./arena";
import { MAX_CHARACTER_SIZE } from "./character";
import { FreePlaySettingsSchema } from "./freePlaySettings";
import { MOD_RADIUS, MOD_SIDE_EDGE } from "./mod";
import { EXHAUSTION_SECONDS, MAX_STAMINA } from "./player";
import { PLAYER_SKINS } from "./playerSkins";

const ModNameSchema = z.string().refine((value) => value.trim().length > 0);
const NumericModSchema = z.strictObject({
  name: ModNameSchema,
  hidden: z.boolean().optional(),
  blockedByShield: z.boolean().optional(),
  velocity: z.never().optional(),
  acceleration: z.never().optional(),
  health: z.never().optional(),
  magnetism: z.never().optional(),
  visible: z.never().optional(),
  allSeeing: z.never().optional(),
  reverseControls: z.never().optional(),
  shielded: z.never().optional(),
  revive: z.never().optional(),
  cleanse: z.never().optional(),
  time: z.number().finite().positive().nullable(),
});
const LockModSchema = NumericModSchema.extend({
  time: z.number().finite().positive(),
});
const numericMods = [
  NumericModSchema.extend({ velocity: z.number().finite() }),
  NumericModSchema.extend({ acceleration: z.number().finite() }),
  NumericModSchema.extend({ health: z.number().finite() }),
  NumericModSchema.extend({ magnetism: z.number().finite() }),
] as const;
const lockMods = [
  LockModSchema.extend({ velocity: z.null() }),
  LockModSchema.extend({ acceleration: z.null() }),
  LockModSchema.extend({ health: z.null() }),
  LockModSchema.extend({ magnetism: z.null() }),
] as const;
const visibilityMod = NumericModSchema.extend({
  visible: z.literal(false),
  time: z.number().finite().positive(),
});
const allSeeingMod = NumericModSchema.extend({
  allSeeing: z.literal(true),
  time: z.number().finite().positive(),
});
const reverseControlsMod = NumericModSchema.extend({
  reverseControls: z.literal(true),
  time: z.number().finite().positive(),
});
const shieldMod = NumericModSchema.extend({
  shielded: z.literal(true),
  time: z.number().finite().positive(),
});
const activeFields = {
  time: z.number().finite().positive(),
  duration: z.number().finite().positive(),
  stacks: z.number().int().positive(),
};
const ActiveModSchema = z.union([
  numericMods[0].extend(activeFields),
  numericMods[1].extend(activeFields),
  numericMods[2].extend(activeFields),
  numericMods[3].extend(activeFields),
  lockMods[0].extend(activeFields),
  lockMods[1].extend(activeFields),
  lockMods[2].extend(activeFields),
  lockMods[3].extend(activeFields),
  visibilityMod.extend(activeFields),
  allSeeingMod.extend(activeFields),
  reverseControlsMod.extend(activeFields),
  shieldMod.extend(activeFields),
]);
const arenaFields = {
  id: z.string().min(1),
  position: z.object({
    x: z
      .number()
      .min(MOD_SIDE_EDGE)
      .max(ARENA_WIDTH - MOD_SIDE_EDGE),
    y: z
      .number()
      .min(ARENA_PLAY_INSET + MOD_RADIUS)
      .max(ARENA_HEIGHT - ARENA_PLAY_INSET - MOD_RADIUS),
  }),
};
const ArenaModSchema = z
  .strictObject({
    name: ModNameSchema,
    hidden: z.boolean().optional(),
    blockedByShield: z.boolean().optional(),
    time: z.number().finite().nullable(),
    velocity: z.number().finite().nullable().optional(),
    acceleration: z.number().finite().nullable().optional(),
    health: z.number().finite().nullable().optional(),
    magnetism: z.number().finite().nullable().optional(),
    visible: z.boolean().optional(),
    allSeeing: z.boolean().optional(),
    reverseControls: z.boolean().optional(),
    shielded: z.boolean().optional(),
    revive: z.boolean().optional(),
    cleanse: z.boolean().optional(),
    ...arenaFields,
  })
  // oxlint-disable-next-line complexity -- Arena pickup validation enumerates each effect shape explicitly.
  .superRefine((mod, ctx) => {
    const stats = [
      "velocity",
      "acceleration",
      "health",
      "magnetism",
      "visible",
      "allSeeing",
      "reverseControls",
      "shielded",
      "revive",
      "cleanse",
    ].filter((stat) => Object.prototype.hasOwnProperty.call(mod, stat));
    if (stats.length !== 1) {
      ctx.addIssue({ code: "custom", message: "Arena pickup must have exactly one effect." });
      return;
    }
    const stat = stats[0];
    const amount = mod[stat as keyof typeof mod];
    if (stat === "visible" && (amount !== false || mod.time === null)) {
      ctx.addIssue({ code: "custom", message: "Invalid visible effect." });
    } else if (stat === "allSeeing" && (amount !== true || mod.time === null)) {
      ctx.addIssue({ code: "custom", message: "Invalid allSeeing effect." });
    } else if (stat === "reverseControls" && (amount !== true || mod.time === null)) {
      ctx.addIssue({ code: "custom", message: "Invalid reverseControls effect." });
    } else if (stat === "shielded" && (amount !== true || mod.time === null)) {
      ctx.addIssue({ code: "custom", message: "Invalid shielded effect." });
    } else if (stat === "revive" && (amount !== true || mod.time !== null)) {
      ctx.addIssue({ code: "custom", message: "Invalid revive effect." });
    } else if (stat === "cleanse" && (amount !== true || mod.time !== null)) {
      ctx.addIssue({ code: "custom", message: "Invalid cleanse effect." });
    } else if (
      stat === "velocity" ||
      stat === "acceleration" ||
      stat === "health" ||
      stat === "magnetism"
    ) {
      if (amount === null) {
        if (mod.time === null)
          ctx.addIssue({ code: "custom", message: "Locked effects need time." });
      } else if (mod.time === null && typeof amount === "number") {
        // Permanent numeric mods, such as life, are valid.
      } else if (mod.time !== null && (!Number.isFinite(mod.time) || mod.time <= 0)) {
        ctx.addIssue({ code: "custom", message: "Invalid mod duration." });
      }
    }
  });

export const PlayerNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[^\p{C}]+$/u);

const GameModeSchema = z.enum(["party", "zombies", "tutorial", "freeplay"]);

const EnemyPositionSchema = z.object({
  x: z
    .number()
    .min(ARENA_SIDE_WALL)
    .max(ARENA_WIDTH - ARENA_SIDE_WALL),
  y: z
    .number()
    .min(ARENA_PLAY_INSET)
    .max(ARENA_HEIGHT - ARENA_PLAY_INSET),
});
const PlayerPositionSchema = z.object({
  x: z
    .number()
    .min(ARENA_SIDE_WALL)
    .max(ARENA_WIDTH - ARENA_SIDE_WALL),
  y: z
    .number()
    .min(ARENA_PLAY_INSET)
    .max(ARENA_HEIGHT - ARENA_PLAY_INSET),
});
const SnapshotImpactsSchema = z
  .array(z.object({ playerPosition: PlayerPositionSchema, enemyPosition: EnemyPositionSchema }))
  .min(1)
  .readonly()
  .optional();
const SnapshotCollectionsSchema = z
  .array(z.object({ id: arenaFields.id, name: ModNameSchema, position: arenaFields.position }))
  .min(1)
  .readonly()
  .optional();
const EnemySchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  size: z.number().finite().positive().max(MAX_CHARACTER_SIZE),
  growth: z.number().finite().nonnegative().optional(),
  velocity: z.number().finite(),
  acceleration: z.number().finite().min(0),
  magnetism: z.number().finite(),
  visible: z.boolean(),
  shielded: z.boolean().optional(),
  mods: z.array(ActiveModSchema),
  position: EnemyPositionSchema,
});
const PlayerTickSchema = z.object({
  id: z.string().min(1),
  isCursed: z.boolean(),
  size: z.number().finite().positive().max(MAX_CHARACTER_SIZE),
  growth: z.number().finite().nonnegative().optional(),
  health: z.number().finite().nonnegative(),
  velocity: z.number().finite(),
  acceleration: z.number().finite().min(0),
  magnetism: z.number().finite(),
  visible: z.boolean(),
  mods: z.array(ActiveModSchema),
  respawnVersion: z.number().int().nonnegative(),
  stamina: z.number().finite().min(0).max(MAX_STAMINA),
  exhaustion: z.number().finite().min(0).max(EXHAUSTION_SECONDS),
  ensnared: z.string().min(1).optional(),
  movementSpeed: z.number().finite().nonnegative(),
  position: PlayerPositionSchema.nullable(),
  // Present for survivors on Capture the Flag levels.
  flagSeconds: z.number().finite().nonnegative().optional(),
});
const RoomStateSchema = z.object({
  type: z.literal("room_state"),
  started: z.boolean(),
  gameMode: GameModeSchema,
  // Sent only while the room is in Free Play.
  freePlay: FreePlaySettingsSchema.optional(),
  level: z.number().int().positive().optional(),
  levelName: z.string().min(1).optional(),
  levelBriefing: z.string().min(1).optional(),
  levelDuration: z
    .number()
    .finite()
    .positive()
    .max(Number.MAX_SAFE_INTEGER / 1000)
    .optional(),
  levelStartedAtMs: z.number().int().nonnegative().optional(),
  matchElapsedMs: z.number().int().nonnegative().optional(),
  matchTick: z.number().int().nonnegative().optional(),
  wallInset: z.number().min(0).max(MAX_WALL_INSET).optional(),
  arenaStartId: z.number().int().positive().optional(),
  connections: z.number().int().nonnegative(),
  arenaMods: z.array(ArenaModSchema),
  enemies: z.array(EnemySchema),
  players: z.array(
    PlayerTickSchema.extend({
      name: PlayerNameSchema,
      ready: z.boolean(),
      skin: z.enum(PLAYER_SKINS).optional(),
      // Rounds won this party; absent for spectators, forfeits, and other modes.
      crowns: z.number().int().nonnegative().optional(),
    }),
  ),
  impacts: SnapshotImpactsSchema,
  collections: SnapshotCollectionsSchema,
});
const rosterIndex = z.number().int().nonnegative();
const pickupMovesSchema = z.array(
  z.tuple([rosterIndex, arenaFields.position.shape.x, arenaFields.position.shape.y]),
);
const RoomTickSchema = z.object({
  type: z.literal("room_tick"),
  matchElapsedMs: RoomStateSchema.shape.matchElapsedMs,
  matchTick: RoomStateSchema.shape.matchTick,
  wallInset: RoomStateSchema.shape.wallInset,
  enemies: z.array(EnemySchema),
  players: z.array(PlayerTickSchema),
  m: pickupMovesSchema.optional(),
  impacts: SnapshotImpactsSchema,
});

const RoomDeltaSchema = z.object({
  type: z.literal("d"),
  t: z.number().int().nonnegative(),
  n: z.number().int().positive(),
  p: z
    .array(z.tuple([rosterIndex, PlayerPositionSchema.shape.x, PlayerPositionSchema.shape.y]))
    .optional(),
  e: z
    .array(z.tuple([rosterIndex, EnemyPositionSchema.shape.x, EnemyPositionSchema.shape.y]))
    .optional(),
  ps: z.array(z.tuple([rosterIndex, PlayerTickSchema.shape.size])).optional(),
  es: z.array(z.tuple([rosterIndex, EnemySchema.shape.size])).optional(),
  w: RoomStateSchema.shape.wallInset,
  m: pickupMovesSchema.optional(),
  r: z.array(z.tuple([rosterIndex, z.string().min(1).nullable()])).optional(),
  f: z.array(z.tuple([rosterIndex, z.number().finite().nonnegative()])).optional(),
  s: z
    .array(
      z.tuple([
        rosterIndex,
        z.number().min(0).max(MAX_STAMINA),
        z.number().min(0).max(EXHAUSTION_SECONDS),
        z.number().finite().nonnegative(),
      ]),
    )
    .optional(),
});
const MatchLiveSchema = z.object({
  type: z.literal("match_live"),
  levelStartedAtMs: z.number().finite().nonnegative(),
});

export const SNAPSHOT_VERSION_PARAM = "snapshot";
export const COMPACT_SNAPSHOT_VERSION = "2";
export const DELTA_SNAPSHOT_VERSION = "3";
export const MATCH_FEED_PARAM = "feed";
export const MATCH_FEED_VERSION = "1";
export const MATCH_FEED_LIMIT = 8;

const feedEntryFields = { id: z.number().int().positive(), name: z.string().min(1) };
const MatchFeedEntrySchema = z.discriminatedUnion("type", [
  z.object({
    ...feedEntryFields,
    type: z.literal("pickup_collected"),
    collector: z.enum(["player", "enemy"]),
    pickup: ModNameSchema,
  }),
  z.object({ ...feedEntryFields, type: z.literal("player_cursed") }),
  z.object({ ...feedEntryFields, type: z.literal("player_eliminated") }),
  z.object({ ...feedEntryFields, type: z.literal("player_respawned") }),
  z.object({ ...feedEntryFields, type: z.literal("enemy_spawned") }),
  z.object({
    ...feedEntryFields,
    type: z.literal("round_won"),
    flagSeconds: z.number().finite().nonnegative().optional(),
  }),
  z.object({
    id: feedEntryFields.id,
    type: z.literal("game_over"),
    winner: PlayerNameSchema.nullable(),
    // Set when the winner of a party is decided by crowns.
    crowns: z.number().int().positive().optional(),
    coWinners: z.array(PlayerNameSchema).optional(),
  }),
]);

export const ClientMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ping"),
  }),
  z.object({
    type: z.literal("set_name"),
    name: PlayerNameSchema,
  }),
  z.object({
    type: z.literal("set_skin"),
    skin: z.enum(PLAYER_SKINS),
  }),
  z.object({
    type: z.literal("set_game_mode"),
    gameMode: GameModeSchema,
  }),
  z.object({ type: z.literal("set_free_play"), settings: FreePlaySettingsSchema }),
  z.object({
    type: z.literal("toggle_ready"),
  }),
  z.object({
    type: z.literal("start"),
  }),
  z.object({ type: z.literal("arena_ready"), startId: z.number().int().positive() }),
  z.object({ type: z.literal("resync") }),
  z.object({
    type: z.literal("leave_game"),
  }),
  z.object({ type: z.literal("escape_snare"), id: z.string().min(1) }),
  z.object({
    type: z.literal("move"),
    x: z.number().int().min(-1).max(1),
    y: z.number().int().min(-1).max(1),
    sprint: z.boolean().optional(),
  }),
]);

export const ServerMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("pong"),
    connections: z.number().int().nonnegative(),
  }),
  RoomStateSchema,
  RoomTickSchema,
  RoomDeltaSchema,
  MatchLiveSchema,
  z.object({
    type: z.literal("match_feed"),
    entries: z.array(MatchFeedEntrySchema).min(1).max(MATCH_FEED_LIMIT),
  }),
  z.object({
    type: z.literal("error"),
    message: z.string(),
  }),
]);

export type ClientMessage = z.infer<typeof ClientMessageSchema>;
export type ServerMessage = z.infer<typeof ServerMessageSchema>;
export type RoomState = z.infer<typeof RoomStateSchema>;
export type GameMode = z.infer<typeof GameModeSchema>;
export type MatchFeedEntry = z.infer<typeof MatchFeedEntrySchema>;
type RoomTick = z.infer<typeof RoomTickSchema>;
type RoomDelta = z.infer<typeof RoomDeltaSchema>;

export function applyRoomTick(base: RoomState | null, tick: RoomTick): RoomState | null {
  if (!base?.started || tick.players.length !== base.players.length) return null;
  const arenaMods = applyPickupMoves(base.arenaMods, tick.m);
  if (!arenaMods) return null;
  const players: RoomState["players"] = [];
  for (let index = 0; index < tick.players.length; index++) {
    const player = tick.players[index];
    const previous = base.players[index];
    if (player.id !== previous.id) return null;
    players.push({
      ...player,
      name: previous.name,
      ready: previous.ready,
      skin: previous.skin,
      crowns: previous.crowns,
    });
  }
  return {
    ...base,
    ...(tick.matchElapsedMs !== undefined && { matchElapsedMs: tick.matchElapsedMs }),
    ...(tick.matchTick !== undefined && { matchTick: tick.matchTick }),
    ...(tick.wallInset !== undefined && { wallInset: tick.wallInset }),
    enemies: tick.enemies,
    arenaMods,
    players,
    impacts: tick.impacts,
    collections: undefined,
  };
}

// Subpixel precision for display and prediction only; collisions use the full-precision server state.
const wireCoordinate = (value: number) => Math.round(value * 10) / 10;
const wireExhaustion = (value: number) => Math.ceil(value * 10) / 10;

type MovingEntity = RoomState["enemies"][number] | RoomState["players"][number];
type Move = [index: number, x: number, y: number];

function modsChanged(previous: MovingEntity["mods"], current: MovingEntity["mods"]): boolean {
  return (
    current.length !== previous.length ||
    current.some((mod, index) => {
      const old = previous[index];
      return (
        mod.name !== old.name ||
        mod.stacks !== old.stacks ||
        mod.duration !== old.duration ||
        mod.velocity !== old.velocity ||
        mod.acceleration !== old.acceleration ||
        mod.health !== old.health ||
        mod.magnetism !== old.magnetism ||
        mod.visible !== old.visible ||
        mod.allSeeing !== old.allSeeing ||
        mod.reverseControls !== old.reverseControls ||
        mod.shielded !== old.shielded ||
        mod.blockedByShield !== old.blockedByShield ||
        mod.hidden !== old.hidden
      );
    })
  );
}

function innateShieldChanged(previous: MovingEntity, current: MovingEntity): boolean {
  return (
    ("shielded" in previous ? previous.shielded : undefined) !==
    ("shielded" in current ? current.shielded : undefined)
  );
}

function entityMoves(
  previous: MovingEntity[],
  current: MovingEntity[],
  trackStats: boolean,
): Move[] | null {
  if (previous.length !== current.length) return null;
  const moves: Move[] = [];
  for (const [index, entity] of current.entries()) {
    const old = previous[index];
    if (
      entity.id !== old.id ||
      entity.growth !== old.growth ||
      entity.visible !== old.visible ||
      innateShieldChanged(old, entity) ||
      entity.magnetism !== old.magnetism ||
      ("name" in entity && "name" in old && entity.name !== old.name) ||
      (trackStats &&
        (entity.velocity !== old.velocity || entity.acceleration !== old.acceleration)) ||
      modsChanged(old.mods, entity.mods) ||
      !!entity.position !== !!old.position
    )
      return null;
    if (!old.position || !entity.position) continue;
    const x = wireCoordinate(entity.position.x);
    const y = wireCoordinate(entity.position.y);
    if (x !== wireCoordinate(old.position.x) || y !== wireCoordinate(old.position.y)) {
      moves.push([index, x, y]);
    }
  }
  return moves;
}

function sizeUpdates(previous: RoomState, current: RoomState) {
  const ps: [number, number][] = [];
  const es: [number, number][] = [];
  for (const [index, player] of current.players.entries())
    if (player.size !== previous.players[index].size) ps.push([index, player.size]);
  for (const [index, enemy] of current.enemies.entries())
    if (enemy.size !== previous.enemies[index].size) es.push([index, enemy.size]);
  return { ...(ps.length && { ps }), ...(es.length && { es }) };
}

function wallUpdate(previous: RoomState, current: RoomState) {
  const w = wireCoordinate(current.wallInset ?? 0);
  return w === wireCoordinate(previous.wallInset ?? 0) ? {} : { w };
}

function playerUpdates(previous: RoomState["players"], current: RoomState["players"]) {
  const s: [number, number, number, number][] = [];
  const r: [number, string | null][] = [];
  const f: [number, number][] = [];
  for (const [index, player] of current.entries()) {
    const old = previous[index];
    if (player.skin !== old.skin || player.crowns !== old.crowns) return null;
    if (player.flagSeconds !== old.flagSeconds) {
      // Gaining or losing the field is a roster change that needs a full update.
      if (player.flagSeconds === undefined || old.flagSeconds === undefined) return null;
      f.push([index, player.flagSeconds]);
    }
    if (player.ensnared !== old.ensnared) r.push([index, player.ensnared ?? null]);
    const stamina = wireCoordinate(player.stamina);
    const exhaustion = wireExhaustion(player.exhaustion);
    const movementSpeed = player.movementSpeed;
    if (
      stamina !== wireCoordinate(old.stamina) ||
      exhaustion !== wireExhaustion(old.exhaustion) ||
      movementSpeed !== old.movementSpeed
    ) {
      s.push([index, stamina, exhaustion, movementSpeed]);
    }
  }
  return { ...(s.length && { s }), ...(r.length && { r }), ...(f.length && { f }) };
}

export function createRoomDelta(previous: RoomState, current: RoomState): RoomDelta | null {
  const { matchTick: n, matchElapsedMs: t } = current;
  if (n === undefined || t === undefined || previous.level !== current.level) return null;
  const p = entityMoves(previous.players, current.players, true);
  // Enemy movement is never predicted on the client; only keyframes carry its stats.
  const e = entityMoves(previous.enemies, current.enemies, false);
  const m = pickupMoves(previous.arenaMods, current.arenaMods);
  if (!p || !e || !m) return null;
  const updates = playerUpdates(previous.players, current.players);
  if (!updates) return null;
  return {
    type: "d",
    t,
    n,
    ...wallUpdate(previous, current),
    ...(p.length && { p }),
    ...(e.length && { e }),
    ...sizeUpdates(previous, current),
    ...(m.length && { m }),
    ...updates,
  };
}

/**
 * Returns changed pickup positions, or null if the pickup roster changed.
 *
 * @example
 * const moves = pickupMoves(previous.arenaMods, current.arenaMods);
 */
export function pickupMoves(
  previous: readonly RoomState["arenaMods"][number][],
  current: readonly RoomState["arenaMods"][number][],
): Move[] | null {
  if (previous.length !== current.length) return null;
  const moves: Move[] = [];
  for (const [index, mod] of current.entries()) {
    const old = previous[index];
    if (mod.id !== old.id) return null;
    const x = wireCoordinate(mod.position.x);
    const y = wireCoordinate(mod.position.y);
    if (x !== wireCoordinate(old.position.x) || y !== wireCoordinate(old.position.y))
      moves.push([index, x, y]);
  }
  return moves;
}

function applyPickupMoves(mods: RoomState["arenaMods"], moves: Move[] | undefined) {
  let next = mods;
  let previousIndex = -1;
  for (const [index, x, y] of moves ?? []) {
    const mod = mods[index];
    if (!mod || index <= previousIndex) return null;
    if (next === mods) next = mods.slice();
    next[index] = { ...mod, position: { x, y } };
    previousIndex = index;
  }
  return next;
}

function applyMoves<T extends MovingEntity>(entities: T[], moves: Move[] | undefined, dt: number) {
  let next = entities;
  let previousIndex = -1;
  const update = (index: number, entity: T, position: Position | null) => {
    if (next === entities) next = entities.slice();
    next[index] = { ...entity, position };
  };
  for (const [index, x, y] of moves ?? []) {
    const entity = entities[index];
    if (!entity?.position || index <= previousIndex) return null;
    update(index, entity, { x, y });
    previousIndex = index;
  }
  for (const [index, entity] of next.entries()) {
    if (!entity.mods.length) continue;
    const mods = entity.mods.map((mod) => ({ ...mod, time: mod.time - dt }));
    // A mod expiring or changing stats is sent in a full update, not a movement delta.
    if (mods.some((mod) => mod.time <= 0)) return null;
    if (next === entities) next = entities.slice();
    next[index] = { ...entity, mods };
  }
  return next;
}

function applySnares(players: RoomState["players"], updates: RoomDelta["r"]) {
  let next = players;
  let previousIndex = -1;
  for (const [index, snare] of updates ?? []) {
    const player = players[index];
    if (!player?.position || player.health <= 0 || index <= previousIndex) return null;
    if (next === players) next = players.slice();
    next[index] = { ...player, ensnared: snare ?? undefined };
    previousIndex = index;
  }
  return next;
}

function applySizes<T extends MovingEntity>(entities: T[], sizes: RoomDelta["ps"]) {
  let next = entities;
  let previousIndex = -1;
  for (const [index, size] of sizes ?? []) {
    const entity = entities[index];
    if (!entity || index <= previousIndex) return null;
    if (next === entities) next = entities.slice();
    next[index] = { ...entity, size };
    previousIndex = index;
  }
  return next;
}

function applyFlagTimes(players: RoomState["players"], updates: RoomDelta["f"]) {
  let next = players;
  let previousIndex = -1;
  for (const [index, flagSeconds] of updates ?? []) {
    const player = players[index];
    if (player?.flagSeconds === undefined || index <= previousIndex) return null;
    if (next === players) next = players.slice();
    next[index] = { ...player, flagSeconds };
    previousIndex = index;
  }
  return next;
}

export function applyRoomDelta(base: RoomState | null, delta: RoomDelta): RoomState | null {
  if (
    !base?.started ||
    base.matchTick === undefined ||
    base.matchElapsedMs === undefined ||
    delta.n <= base.matchTick ||
    delta.t < base.matchElapsedMs
  )
    return null;
  const dt = (delta.n - base.matchTick) * TICK_SECONDS;
  let players = applyMoves(base.players, delta.p, dt);
  let enemies = applyMoves(base.enemies, delta.e, dt);
  const arenaMods = applyPickupMoves(base.arenaMods, delta.m);
  if (!players || !enemies || !arenaMods) return null;
  players = applySizes(players, delta.ps);
  enemies = applySizes(enemies, delta.es);
  if (!players || !enemies) return null;
  players = applySnares(players, delta.r);
  if (!players) return null;
  players = applyFlagTimes(players, delta.f);
  if (!players) return null;
  let previousIndex = -1;
  for (const [index, stamina, exhaustion, movementSpeed] of delta.s ?? []) {
    const player = players[index];
    if (!player || index <= previousIndex) return null;
    if (players === base.players) players = players.slice();
    players[index] = { ...player, stamina, exhaustion, movementSpeed };
    previousIndex = index;
  }
  return {
    ...base,
    matchElapsedMs: delta.t,
    matchTick: delta.n,
    ...(delta.w !== undefined && { wallInset: delta.w }),
    players,
    enemies,
    arenaMods,
    impacts: undefined,
    collections: undefined,
  };
}

export function canStartRoom(players: readonly { ready: boolean }[]): boolean {
  return players.length > 0 && players.every((player) => player.ready);
}
