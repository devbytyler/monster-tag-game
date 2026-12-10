export interface Ish {
  readonly value: number;
  readonly spread: number;
}

/**
 * Describes a uniform range around a value; spread defaults to 10% of its magnitude.
 * The range is sampled later, using the game's injected random source.
 *
 * @example
 * const velocity = ish(50); // Samples from 45 inclusive to 55 exclusive.
 * const acceleration = ish(2.5); // Samples from 2.25% inclusive to 2.75% exclusive.
 */
export function ish(value: number, spread = Math.abs(value) * 0.1): Ish {
  if (
    !Number.isFinite(value) ||
    !Number.isFinite(spread) ||
    spread < 0 ||
    !Number.isFinite(value - spread) ||
    !Number.isFinite(value + spread)
  ) {
    throw new Error("Invalid ish value or spread.");
  }
  return { value, spread };
}

/**
 * Samples an ish range with a random source returning values in [0, 1), or returns an exact number.
 *
 * @example
 * sampleIsh(ish(50), () => 0.5); // 50
 */
export function sampleIsh(value: number | Ish, random: () => number): number {
  if (typeof value === "number") return value;
  const { value: center, spread } = ish(value.value, value.spread);
  return spread === 0 ? center : center + (random() * 2 - 1) * spread;
}
