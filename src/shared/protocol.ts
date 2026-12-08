import { z } from "zod";
import { ARENA_HEIGHT, ARENA_WIDTH } from "./arena";
import { ENEMY_RADIUS } from "./enemy";
import { MOD_RADIUS, MOD_STATS } from "./mod";
import { PLAYER_RADIUS } from "./player";

const ModNameSchema = z.string().refine((value) => value.trim().length > 0);
const NumericModSchema = z.object({
  name: ModNameSchema,
  stat: z.enum(MOD_STATS),
  amount: z.number().finite(),
  time: z.number().finite().positive().nullable(),
});
const LockModSchema = NumericModSchema.extend({
  amount: z.null(),
  time: z.number().finite().positive(),
});
const ActiveModSchema = z.union([
  NumericModSchema.extend({ time: z.number().finite().positive() }),
  LockModSchema,
]);
const arenaFields = {
  id: z.string().min(1),
  position: z.object({
    x: z
      .number()
      .min(MOD_RADIUS)
      .max(ARENA_WIDTH - MOD_RADIUS),
    y: z
      .number()
      .min(MOD_RADIUS)
      .max(ARENA_HEIGHT - MOD_RADIUS),
  }),
};
const ArenaModSchema = z.union([
  NumericModSchema.extend(arenaFields),
  LockModSchema.extend(arenaFields),
]);

export const PlayerNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[^\p{C}]+$/u);

const EnemyPositionSchema = z.object({
  x: z
    .number()
    .min(ENEMY_RADIUS)
    .max(ARENA_WIDTH - ENEMY_RADIUS),
  y: z
    .number()
    .min(ENEMY_RADIUS)
    .max(ARENA_HEIGHT - ENEMY_RADIUS),
});
const PlayerPositionSchema = z.object({
  x: z
    .number()
    .min(PLAYER_RADIUS)
    .max(ARENA_WIDTH - PLAYER_RADIUS),
  y: z
    .number()
    .min(PLAYER_RADIUS)
    .max(ARENA_HEIGHT - PLAYER_RADIUS),
});
const SnapshotImpactsSchema = z
  .array(z.object({ playerPosition: PlayerPositionSchema, enemyPosition: EnemyPositionSchema }))
  .min(1)
  .readonly()
  .optional();
const EnemySchema = z.object({
  id: z.string().min(1),
  velocity: z.number().finite(),
  acceleration: z.number().finite().min(1),
  mods: z.array(ActiveModSchema),
  position: EnemyPositionSchema,
});
const PlayerTickSchema = z.object({
  id: z.string().min(1),
  isCursed: z.boolean(),
  health: z.number().finite().nonnegative(),
  velocity: z.number().finite(),
  acceleration: z.number().finite().min(1),
  mods: z.array(ActiveModSchema),
  respawnVersion: z.number().int().nonnegative(),
  position: PlayerPositionSchema.nullable(),
});
const RoomStateSchema = z.object({
  type: z.literal("room_state"),
  started: z.boolean(),
  matchElapsedMs: z.number().int().nonnegative().optional(),
  connections: z.number().int().nonnegative(),
  arenaMods: z.array(ArenaModSchema),
  enemies: z.array(EnemySchema),
  players: z.array(PlayerTickSchema.extend({ name: PlayerNameSchema, ready: z.boolean() })),
  impacts: SnapshotImpactsSchema,
});
const RoomTickSchema = z.object({
  type: z.literal("room_tick"),
  matchElapsedMs: RoomStateSchema.shape.matchElapsedMs,
  enemies: z.array(EnemySchema),
  players: z.array(PlayerTickSchema),
  impacts: SnapshotImpactsSchema,
});

export const SNAPSHOT_VERSION_PARAM = "snapshot";
export const COMPACT_SNAPSHOT_VERSION = "2";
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
  z.object({
    id: feedEntryFields.id,
    type: z.literal("game_over"),
    winner: PlayerNameSchema.nullable(),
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
    type: z.literal("toggle_ready"),
  }),
  z.object({
    type: z.literal("start"),
  }),
  z.object({
    type: z.literal("leave_game"),
  }),
  z.object({
    type: z.literal("move"),
    x: z.number().int().min(-1).max(1),
    y: z.number().int().min(-1).max(1),
  }),
]);

export const ServerMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("pong"),
    connections: z.number().int().nonnegative(),
  }),
  RoomStateSchema,
  RoomTickSchema,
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
export type MatchFeedEntry = z.infer<typeof MatchFeedEntrySchema>;
type RoomTick = z.infer<typeof RoomTickSchema>;

export function applyRoomTick(base: RoomState | null, tick: RoomTick): RoomState | null {
  if (!base?.started || tick.players.length !== base.players.length) return null;
  const players: RoomState["players"] = [];
  for (let index = 0; index < tick.players.length; index++) {
    const player = tick.players[index];
    const previous = base.players[index];
    if (player.id !== previous.id) return null;
    players.push({ ...player, name: previous.name, ready: previous.ready });
  }
  return {
    ...base,
    ...(tick.matchElapsedMs !== undefined && { matchElapsedMs: tick.matchElapsedMs }),
    enemies: tick.enemies,
    players,
    impacts: tick.impacts,
  };
}

export function canStartRoom(players: readonly { ready: boolean }[]): boolean {
  return players.length > 0 && players.every((player) => player.ready);
}
