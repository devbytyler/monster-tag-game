import { z } from "zod";

// Spawn intervals are seconds between spawns; null turns them off.
export const FreePlaySettingsSchema = z.object({
  rounds: z.number().int().min(1).max(20),
  // Seconds per round; null plays until only one player is left.
  duration: z.number().int().min(5).max(600).nullable(),
  modInterval: z.number().min(0.5).max(60).nullable(),
  enemyInterval: z.number().min(1).max(60).nullable(),
  enemyVelocity: z.number().min(0).max(300),
  // Percent speed gained per second while chasing.
  enemyAcceleration: z.number().min(0).max(20),
});

export type FreePlaySettings = z.infer<typeof FreePlaySettingsSchema>;

export const DEFAULT_FREE_PLAY_SETTINGS: FreePlaySettings = {
  rounds: 3,
  duration: 30,
  modInterval: 4,
  enemyInterval: 12,
  enemyVelocity: 75,
  enemyAcceleration: 2,
};
