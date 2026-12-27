export interface Chance {
  readonly kind: "chance";
  readonly probability: number;
}

/**
 * Describes a probability to roll later with the game's random source.
 *
 * @example
 * const hidden = chance(0.5); // A 50% chance.
 */
export function chance(probability: number): Chance {
  if (!Number.isFinite(probability) || probability < 0 || probability > 1) {
    throw new Error("Chance probability must be between 0 and 1.");
  }
  return { kind: "chance", probability };
}

/**
 * Rolls a chance using a random source returning values in [0, 1).
 *
 * @example
 * rollChance(chance(0.5), () => 0.25); // true
 */
export function rollChance(value: Chance, random: () => number): boolean {
  if (value.kind !== "chance") throw new Error("Invalid chance.");
  const { probability } = chance(value.probability);
  return probability === 1 || (probability > 0 && random() < probability);
}
