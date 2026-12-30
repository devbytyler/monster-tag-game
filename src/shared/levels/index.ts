/**
 * Due to the our excellently designed GameConfig,
 * we can be very expresive and create all types of
 * levels just by playing with the numbers and options.
 *
 * Examples:
 * - Minions: Level begins with one large, slow enemy, but spawns many small, fast enemies over time.
 * - Glutton: Level contains one enemy that grows larger over time.
 * - Squeeze: Level contains one enemy while the walls close in.
 * - Capture the Flag: Players compete to hold the curse the longest and survive.
 */

export * from "./minions";
export * from "./glutton";
export * from "./squeeze";
export * from "./capture-the-flag";
export * from "./speed-demon";
export * from "./mine-field";
export * from "./tutorial";
