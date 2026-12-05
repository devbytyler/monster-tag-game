import { z } from "zod";
import { ARENA_HEIGHT, ARENA_WIDTH } from "./arena";
import { ENEMY_RADIUS } from "./enemy";
import { MOD_RADIUS } from "./mod";
import { PLAYER_RADIUS } from "./player";

const ModSchema = z.object({
  type: z.literal("velocity"),
  amount: z.number().finite().nonnegative(),
  remainingSeconds: z.number().finite().positive().nullable(),
});

export const PlayerNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[^\p{C}]+$/u);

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
    type: z.literal("game_over"),
    winner: PlayerNameSchema.nullable(),
  }),
  z.object({
    type: z.literal("pong"),
    connections: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("room_state"),
    started: z.boolean(),
    resetVersion: z.number().int().nonnegative(),
    connections: z.number().int().nonnegative(),
    arenaMods: z.array(
      ModSchema.extend({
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
      }),
    ),
    enemies: z.array(
      z.object({
        id: z.string().min(1),
        velocity: z.number().finite().nonnegative(),
        mods: z.array(ModSchema),
        position: z.object({
          x: z
            .number()
            .min(ENEMY_RADIUS)
            .max(ARENA_WIDTH - ENEMY_RADIUS),
          y: z
            .number()
            .min(ENEMY_RADIUS)
            .max(ARENA_HEIGHT - ENEMY_RADIUS),
        }),
      }),
    ),
    players: z.array(
      z.object({
        id: z.string().min(1),
        name: PlayerNameSchema,
        ready: z.boolean(),
        isCursed: z.boolean(),
        lives: z.number().int().nonnegative(),
        velocity: z.number().finite().nonnegative(),
        mods: z.array(ModSchema),
        position: z
          .object({
            x: z
              .number()
              .min(PLAYER_RADIUS)
              .max(ARENA_WIDTH - PLAYER_RADIUS),
            y: z
              .number()
              .min(PLAYER_RADIUS)
              .max(ARENA_HEIGHT - PLAYER_RADIUS),
          })
          .nullable(),
      }),
    ),
  }),
  z.object({
    type: z.literal("error"),
    message: z.string(),
  }),
]);

export type ClientMessage = z.infer<typeof ClientMessageSchema>;
export type ServerMessage = z.infer<typeof ServerMessageSchema>;

export function canStartRoom(players: readonly { ready: boolean }[]): boolean {
  return players.length > 0 && players.every((player) => player.ready);
}
