import { z } from "zod";

export const ClientMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ping"),
  }),
]);

export const ServerMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("pong"),
    connections: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("room_state"),
    connections: z.number().int().nonnegative(),
    players: z.array(z.object({ id: z.string().min(1), name: z.string().min(1) })),
  }),
]);

export type ClientMessage = z.infer<typeof ClientMessageSchema>;
export type ServerMessage = z.infer<typeof ServerMessageSchema>;
