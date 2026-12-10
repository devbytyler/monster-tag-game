/**
 * Lazily defines a fixed number of values. Each iteration starts again at index zero.
 *
 * @example
 * const enemies = repeat(5, (i) => ({ id: `enemy-${i + 1}` }));
 * Array.from(enemies); // Five distinct enemy definitions.
 */
export function repeat<T>(count: number, create: (index: number) => T): Iterable<T> {
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error("Repeat count must be a nonnegative safe integer.");
  }
  return {
    *[Symbol.iterator]() {
      for (let index = 0; index < count; index++) {
        yield create(index);
      }
    },
  };
}
