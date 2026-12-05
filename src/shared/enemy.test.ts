import { describe, expect, it } from "vitest";
import { advanceEnemies, ENEMY_RADIUS } from "./enemy";
import { PLAYER_RADIUS } from "./player";

describe("enemies", () => {
  const enemy = {
    id: "enemy",
    velocity: 100,
    acceleration: 1,
    position: { x: 100, y: 100 },
    mods: [],
  };

  it("chases the cursed player at a fixed speed and does not overshoot", () => {
    const players = [
      { id: "other", position: { x: 100, y: 200 } },
      { id: "cursed", position: { x: 200, y: 100 } },
    ];
    expect(advanceEnemies([enemy], players, "cursed", 0.5).enemies[0].position).toEqual({
      x: 100 + enemy.velocity * 0.5,
      y: 100,
    });
    expect(
      advanceEnemies([enemy], players, "cursed", 100 / enemy.velocity + 1).enemies[0].position,
    ).toEqual({
      x: 200,
      y: 100,
    });
    expect(advanceEnemies([enemy], players, null, 1).enemies[0]).toEqual(enemy);
    expect(
      advanceEnemies([{ ...enemy, velocity: 20 }], players, "cursed", 0.5).enemies[0].position,
    ).toEqual({ x: 110, y: 100 });
    expect(
      advanceEnemies([{ ...enemy, velocity: 0 }], players, "cursed", 1).enemies[0].position,
    ).toEqual(enemy.position);
  });

  it("hits players only after two pixels of overlap, regardless of curse", () => {
    const radius = PLAYER_RADIUS + ENEMY_RADIUS - 2;
    const players = [
      { id: "cursed", position: { x: 100 + radius, y: 100 } },
      { id: "other", position: { x: 100, y: 100 - radius } },
      { id: "safe", position: { x: 100 + radius + 0.01, y: 100 } },
    ];
    expect(advanceEnemies([enemy], players, "cursed", 0).hitIds).toEqual(["cursed", "other"]);
    expect(advanceEnemies([enemy, enemy], players, "cursed", 0).hitIds).toEqual([
      "cursed",
      "other",
    ]);
  });

  it("uses each mod only for its remaining duration without changing the pursuit target", () => {
    const boosted = {
      ...enemy,
      velocity: enemy.velocity + 70,
      mods: [
        { type: "velocity" as const, amount: 50, time: 0.5 },
        { type: "velocity" as const, amount: 20, time: null },
      ],
    };
    const result = advanceEnemies(
      [boosted],
      [{ id: "cursed", position: { x: 600, y: 100 } }],
      "cursed",
      1,
    );
    expect(result.enemies[0].position).toEqual({ x: 100 + enemy.velocity + 25 + 20, y: 100 });
    expect(result.enemies[0].mods).toEqual([{ type: "velocity", amount: 20, time: null }]);
    expect(boosted.mods).toHaveLength(2);
  });

  it("accelerates while pursuing and keeps its speed after reaching the target", () => {
    const accelerating = { ...enemy, velocity: 20, acceleration: 1.1 };
    const target = [{ id: "cursed", position: { x: 400, y: 100 } }];
    const moved = advanceEnemies([accelerating], target, "cursed", 1).enemies[0];
    expect(moved.velocity).toBeCloseTo(22);
    expect(moved.position.x).toBeCloseTo(100 + 2 / Math.log(1.1));
    const stopped = advanceEnemies([moved], target, null, 2).enemies[0];
    expect(stopped.velocity).toBe(moved.velocity);
    const reached = advanceEnemies(
      [accelerating],
      [{ id: "cursed", position: { x: 110, y: 100 } }],
      "cursed",
      2,
    ).enemies[0];
    expect(reached.position.x).toBe(110);
    expect(reached.velocity).toBeCloseTo(20 + 10 * Math.log(1.1));
  });
});
