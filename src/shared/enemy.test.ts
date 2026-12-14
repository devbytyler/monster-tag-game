import { describe, expect, it } from "vitest";
import { ARENA_HEIGHT, ARENA_PLAY_INSET, ARENA_WIDTH } from "./arena";
import { advanceEnemies, ENEMY_RADIUS, ENEMY_SIDE_EDGE } from "./enemy";
import { PLAYER_RADIUS, PLAYER_SIDE_EDGE } from "./player";
import { ServerMessageSchema } from "./protocol";

describe("enemies", () => {
  const enemy = {
    visible: true,
    id: "enemy",
    name: "golem",
    velocity: 100,
    acceleration: 0,
    magnetism: 0,
    position: { x: 100, y: 100 },
    mods: [],
  };

  it("stops chasing an invisible cursed player without disabling collisions or effect timers", () => {
    const hiddenTarget = [{ id: "cursed", visible: false, position: { x: 200, y: 100 } }];
    const hiddenEnemy = {
      ...enemy,
      mods: [
        { name: "invisibility", visible: false as const, time: 0.5, duration: 0.5, stacks: 1 },
      ],
      visible: false,
    };
    const stopped = advanceEnemies([hiddenEnemy], hiddenTarget, "cursed", 1);
    expect(stopped.enemies[0]).toMatchObject({ position: enemy.position, visible: true, mods: [] });
    expect(
      advanceEnemies(stopped.enemies, [{ ...hiddenTarget[0], visible: true }], "cursed", 0.5)
        .enemies[0].position.x,
    ).toBe(150);
    expect(
      advanceEnemies(
        [hiddenEnemy],
        [{ ...hiddenTarget[0], position: enemy.position }],
        "cursed",
        0.1,
      ).hits,
    ).toEqual([{ id: "cursed", enemyPosition: enemy.position }]);
  });

  it("only lets monsters with All-Seeing chase an invisible curse holder until it expires", () => {
    const target = [{ id: "cursed", visible: false, position: { x: 400, y: 100 } }];
    const eye = {
      name: "all-seeing",
      allSeeing: true as const,
      time: 0.5,
      duration: 0.5,
      stacks: 1,
    };
    const seeing = { ...enemy, id: "seeing", mods: [eye] };
    const result = advanceEnemies([seeing, enemy], target, "cursed", 1);
    expect(result.enemies[0].position).toEqual({ x: 150, y: 100 });
    expect(result.enemies[0].mods).toEqual([]);
    expect(result.enemies[1].position).toEqual(enemy.position);
    expect(advanceEnemies(result.enemies, target, "cursed", 1).enemies[0].position.x).toBe(150);
    expect(
      advanceEnemies([seeing], [{ ...target[0], visible: true }], "cursed", 1).enemies[0].position
        .x,
    ).toBe(200);
    expect(advanceEnemies([seeing], target, null, 1).enemies[0].position).toEqual(enemy.position);
  });

  it("continues pursuit while any All-Seeing effect remains", () => {
    const target = [{ id: "cursed", visible: false, position: { x: 400, y: 100 } }];
    const eye = {
      name: "all-seeing",
      allSeeing: true as const,
      time: 0.25,
      duration: 1,
      stacks: 1,
    };
    const seeing = { ...enemy, mods: [eye, { ...eye, name: "another eye", time: 0.75 }] };
    const result = advanceEnemies([seeing], target, "cursed", 1);
    expect(result.enemies[0].position.x).toBe(175);
    expect(result.enemies[0].mods).toEqual([]);
  });

  it("only accelerates while sight remains and can hit an invisible target", () => {
    const eye = {
      name: "all-seeing",
      allSeeing: true as const,
      time: 0.5,
      duration: 0.5,
      stacks: 1,
    };
    const seeing = { ...enemy, velocity: 20, acceleration: 10, mods: [eye] };
    const distant = [{ id: "cursed", visible: false, position: { x: 400, y: 100 } }];
    const moved = advanceEnemies([seeing], distant, "cursed", 1).enemies[0];
    expect(moved.velocity).toBeCloseTo(20 * Math.sqrt(1.1));
    expect(moved.position.x).toBeCloseTo(100 + (20 * (Math.sqrt(1.1) - 1)) / Math.log(1.1));
    const nearby = [{ ...distant[0], position: { x: 119, y: 100 } }];
    expect(advanceEnemies([seeing], nearby, "cursed", 0.5).hits).toEqual([
      { id: "cursed", enemyPosition: expect.objectContaining({ y: 100 }) },
    ]);
  });

  it("chases the cursed player at a fixed speed and does not overshoot", () => {
    const players = [
      { visible: true, id: "other", position: { x: 100, y: 200 } },
      { visible: true, id: "cursed", position: { x: 200, y: 100 } },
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

  it("requires five pixels of overlap to hit a player, regardless of curse", () => {
    const radius = PLAYER_RADIUS + ENEMY_RADIUS - 5;
    const players = [
      { visible: true, id: "cursed", position: { x: 100 + radius, y: 100 } },
      { visible: true, id: "other", position: { x: 100, y: 100 - radius } },
      { visible: true, id: "safe", position: { x: 100 + radius + 0.01, y: 100 } },
      { visible: true, id: "graze", position: { x: 111, y: 100 } },
    ];
    const hits = [
      { id: "cursed", enemyPosition: enemy.position },
      { id: "other", enemyPosition: enemy.position },
    ];
    expect(advanceEnemies([enemy], players, "cursed", 0).hits).toEqual(hits);
    const overlapping = { ...enemy, id: "second", position: { x: 100, y: 101 } };
    expect(advanceEnemies([enemy, overlapping], players, "cursed", 0).hits).toEqual(hits);
  });

  it("uses each mod only for its remaining duration without changing the pursuit target", () => {
    const boosted = {
      ...enemy,
      velocity: enemy.velocity + 70,
      mods: [{ name: "haste", velocity: 50, time: 0.5, duration: 0.5, stacks: 1 }],
    };
    const result = advanceEnemies(
      [boosted],
      [{ visible: true, id: "cursed", position: { x: 600, y: 100 } }],
      "cursed",
      1,
    );
    expect(result.enemies[0].position).toEqual({ x: 100 + enemy.velocity + 25 + 20, y: 100 });
    expect(result.enemies[0].mods).toEqual([]);
    expect(boosted.mods).toHaveLength(1);
  });

  it("accelerates while pursuing and keeps its speed after reaching the target", () => {
    const accelerating = { ...enemy, velocity: 20, acceleration: 10 };
    const target = [{ visible: true, id: "cursed", position: { x: 400, y: 100 } }];
    const moved = advanceEnemies([accelerating], target, "cursed", 1).enemies[0];
    expect(moved.velocity).toBeCloseTo(22);
    expect(moved.position.x).toBeCloseTo(100 + 2 / Math.log(1.1));
    const stopped = advanceEnemies([moved], target, null, 2).enemies[0];
    expect(stopped.velocity).toBe(moved.velocity);
    const reached = advanceEnemies(
      [accelerating],
      [{ visible: true, id: "cursed", position: { x: 110, y: 100 } }],
      "cursed",
      2,
    ).enemies[0];
    expect(reached.position.x).toBe(110);
    expect(reached.velocity).toBeCloseTo(20 + 10 * Math.log(1.1));
  });

  it("stays inside every wall and corner while pursuing a player at the edge", () => {
    const playerEdge = ARENA_PLAY_INSET + PLAYER_RADIUS;
    const enemyEdge = ARENA_PLAY_INSET + ENEMY_RADIUS;
    const positions = [
      { x: PLAYER_SIDE_EDGE, y: 200 },
      { x: ARENA_WIDTH - PLAYER_SIDE_EDGE, y: 200 },
      { x: 320, y: playerEdge },
      { x: 320, y: ARENA_HEIGHT - playerEdge },
      { x: PLAYER_SIDE_EDGE, y: playerEdge },
      { x: ARENA_WIDTH - PLAYER_SIDE_EDGE, y: playerEdge },
      { x: PLAYER_SIDE_EDGE, y: ARENA_HEIGHT - playerEdge },
      { x: ARENA_WIDTH - PLAYER_SIDE_EDGE, y: ARENA_HEIGHT - playerEdge },
    ];
    for (const position of positions) {
      const target = [{ id: "cursed", position, visible: true }];
      const start = { ...enemy, acceleration: 10, position: { x: 320, y: 200 } };
      const arrived = advanceEnemies([start], target, "cursed", 100);
      const bounded = {
        x: Math.max(ENEMY_SIDE_EDGE, Math.min(ARENA_WIDTH - ENEMY_SIDE_EDGE, position.x)),
        y: Math.max(enemyEdge, Math.min(ARENA_HEIGHT - enemyEdge, position.y)),
      };
      expect(arrived.enemies[0].position.x).toBeCloseTo(bounded.x);
      expect(arrived.enemies[0].position.y).toBeCloseTo(bounded.y);
      expect(arrived.hits).toEqual([{ id: "cursed", enemyPosition: arrived.enemies[0].position }]);
      const stopped = advanceEnemies(arrived.enemies, target, "cursed", 1);
      expect(stopped.enemies[0].velocity).toBeCloseTo(arrived.enemies[0].velocity);
      expect(
        ServerMessageSchema.safeParse({
          type: "room_state",
          started: true,
          connections: 0,
          arenaMods: [],
          players: [],
          enemies: stopped.enemies,
        }).success,
      ).toBe(true);
    }
  });

  it("resumes pursuit along a wall after reaching its boundary", () => {
    const atWall = { ...enemy, position: { x: ENEMY_SIDE_EDGE, y: 200 } };
    const result = advanceEnemies(
      [atWall],
      [{ visible: true, id: "cursed", position: { x: PLAYER_SIDE_EDGE, y: 100 } }],
      "cursed",
      0.1,
    );
    expect(result.enemies[0].position).toEqual({ x: ENEMY_SIDE_EDGE, y: 190 });
  });
});
