import { TICK_SECONDS } from "./arena";
import { ish, type Ish } from "./ish";

export interface Every<T> {
  readonly kind: "every";
  readonly interval: number | Ish;
  readonly value: T;
}

/**
 * Defines an item to spawn repeatedly, starting after the given number of seconds.
 * Intervals must be at least one simulation tick, including the full ish range.
 *
 * @example
 * const enemies = [every(10, { velocity: 50 })];
 * const varied = [every(ish(10), { velocity: 50 })];
 * const mods = [every(3, { name: "life", stat: "health", amount: 1, time: null })];
 */
export function every<T>(interval: number | Ish, value: T): Every<T> {
  const minimum =
    typeof interval === "number"
      ? interval
      : ish(interval.value, interval.spread).value - interval.spread;
  if (!Number.isFinite(minimum) || minimum < TICK_SECONDS) {
    throw new Error("Every interval must be finite and at least one simulation tick.");
  }
  return { kind: "every", interval, value };
}
