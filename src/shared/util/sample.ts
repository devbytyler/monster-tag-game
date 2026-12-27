export interface Sample<T> {
  readonly kind: "sample";
  readonly choices: readonly T[];
}

export type Choice<T> = T | Sample<T>;

function isSample<T extends object>(choice: Choice<T>): choice is Sample<T> {
  return "kind" in choice && choice.kind === "sample";
}

/**
 * Describes a nonempty set of choices to sample later.
 *
 * @example
 * const enemies = sample([{ name: "golem" }, { name: "ghost" }]);
 * resolveSample(enemies, () => 0.75); // { name: "ghost" }
 */
export function sample<const T>(choices: readonly T[]): Sample<T> {
  if (choices.length === 0) throw new Error("Sample choices must not be empty.");
  return { kind: "sample", choices: [...choices] };
}

/**
 * Selects a choice using an injected random source returning values in [0, 1).
 *
 * @example
 * resolveSample(sample(["golem", "ghost"]), () => 0); // "golem"
 */
export function resolveSample<T>(choice: Sample<T>, random: () => number): T {
  if (choice.choices.length === 0) throw new Error("Sample choices must not be empty.");
  return choice.choices.length === 1
    ? choice.choices[0]
    : choice.choices[Math.floor(random() * choice.choices.length)];
}

/**
 * Lists every possible value of a choice, for validation or asset preparation.
 *
 * @example
 * choiceOptions(sample(["golem", "ghost"])); // ["golem", "ghost"]
 */
export function choiceOptions<T extends object>(choice: Choice<T>): readonly T[] {
  if (isSample(choice)) {
    if (choice.choices.length === 0) throw new Error("Sample choices must not be empty.");
    return choice.choices;
  }
  return [choice];
}

/**
 * Resolves a plain value or samples a choice with the supplied random source.
 *
 * @example
 * resolveChoice(sample(["golem", "ghost"]), () => 0.75); // "ghost"
 */
export function resolveChoice<T extends object>(choice: Choice<T>, random: () => number): T {
  return isSample(choice) ? resolveSample(choice, random) : choice;
}
