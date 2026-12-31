import { describe, expect, it } from "vitest";
import { createGame, gameOutcome, removeGamePlayer, restoreGame, type GameConfig } from "../game";
import { SIZE, SPEED } from "../levelStats";
import { randomMod } from "../mods";
import { every, ish } from "../util";
import { zombies } from "./index";

function nextRound(rounds: Iterator<GameConfig>): GameConfig {
  const next = rounds.next();
  if (next.done) throw new Error("Zombie rounds must not run out.");
  return next.value;
}

describe("zombies", () => {
  it("generates progressively larger timed rounds with independent, restartable iterators", () => {
    const levels = zombies();
    const firstMatch = levels[Symbol.iterator]();
    const secondMatch = levels[Symbol.iterator]();
    for (let round = 1; round <= 3; round++) {
      const config = nextRound(firstMatch);
      const enemies = Array.from(config.enemies);
      expect(config.duration).toBe(20);
      expect(config.mods).toEqual([every(ish(15), randomMod)]);
      expect(enemies).toHaveLength(round * round);
      expect(enemies).toEqual(
        Array.from({ length: round * round }, (_, index) => ({
          name: `zombie-${(index % 3) + 1}`,
          size: SIZE.normal,
          velocity: ish(SPEED.slow),
          acceleration: 0,
        })),
      );
      expect(Array.from(config.enemies)).toEqual(enemies);
      const state = createGame([{ id: "one", health: 1, velocity: 100 }], () => 0.5, config);
      expect(state.enemies).toHaveLength(round * round);
      expect(state.enemies.map((enemy) => enemy.name)).toEqual(
        Array.from({ length: round * round }, (_, index) => `zombie-${(index % 3) + 1}`),
      );
      expect(state.duration).toBe(20);
    }
    expect(Array.from(nextRound(secondMatch).enemies)).toHaveLength(1);
    expect(Array.from(nextRound(levels[Symbol.iterator]()).enemies)).toHaveLength(1);
  });

  it("reaches high rounds without building a level array or materializing their enemies", () => {
    const levels = zombies();
    expect(Array.isArray(levels)).toBe(false);
    const rounds = levels[Symbol.iterator]();
    for (let round = 1; round < 100_000; round++) nextRound(rounds);
    const config = nextRound(rounds);
    expect(Array.isArray(config.enemies)).toBe(false);
    const enemies = config.enemies[Symbol.iterator]();
    expect(enemies.next().done).toBe(false);
    expect(enemies.next().done).toBe(false);
    expect(config.duration).toBe(20);
    expect(Array.from(nextRound(levels[Symbol.iterator]()).enemies)).toHaveLength(1);
  });

  it("lets the last survivor continue until the deadline or elimination, including after restoration", () => {
    const config = nextRound(zombies()[Symbol.iterator]());
    const players = ["one", "two", "three"].map((id) => ({ id, health: 1, velocity: 100 }));
    const random = () => 0.5;
    const initial = createGame(players, random, config);
    expect(initial.enemies).toHaveLength(1);
    expect(gameOutcome(initial, 19)).toBeNull();
    expect(gameOutcome(initial, 20)).toEqual({ winnerId: null });
    const twoSurvivors = removeGamePlayer(initial, "one", "forfeit", random);
    expect(gameOutcome(twoSurvivors)).toBeNull();
    const survivor = removeGamePlayer(twoSurvivors, "two", "forfeit", random);
    expect(gameOutcome(survivor, 19)).toBeNull();
    expect(survivor.curse.cursedPlayerId).toBe("three");
    expect(gameOutcome(survivor, 20)).toEqual({ winnerId: null });
    expect(gameOutcome(removeGamePlayer(survivor, "three", "forfeit", random))).toEqual({
      winnerId: null,
    });
    const solo = createGame([players[0]], random, config);
    expect(gameOutcome(solo, 19)).toBeNull();
    expect(gameOutcome(solo, 20)).toEqual({ winnerId: null });
    const restored = restoreGame(
      [{ ...players[2], isCursed: true, position: { x: 100, y: 100 } }],
      true,
      random,
      config,
    );
    expect(gameOutcome(restored, 19)).toBeNull();
    expect(gameOutcome(restored, 20)).toEqual({ winnerId: null });
  });
});
