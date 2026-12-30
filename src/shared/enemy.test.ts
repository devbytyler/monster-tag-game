import { describe, expect, it } from "vitest";
import { ARENA_HEIGHT, ARENA_PLAY_INSET, ARENA_SIDE_WALL, ARENA_WIDTH } from "./arena";
import { characterBounds, MAX_CHARACTER_SIZE } from "./character";
import { advanceEnemies, ENEMY_RADIUS, ENEMY_SIDE_EDGE, enemyCollisionShape } from "./enemy";
import { PLAYER_RADIUS, PLAYER_SIDE_EDGE } from "./player";
import { ServerMessageSchema } from "./protocol";

describe("enemies", () => {
  const enemy = {
    size: 24,
    visible: true,
    id: "enemy",
    name: "golem",
    velocity: 100,
    acceleration: 0,
    magnetism: 0,
    position: { x: 100, y: 100 },
    mods: [],
  };

  it("scales collision reach and wall clearance with size", () => {
    const large = { ...enemy, size: 48, velocity: 0 };
    const target = { id: "cursed", visible: true, size: 24, position: { x: 117, y: 100 } };
    expect(advanceEnemies([enemy], [target], target.id, 0).hits).toEqual([]);
    expect(advanceEnemies([large], [target], target.id, 0).hits).toHaveLength(1);
    expect(
      advanceEnemies([large], [{ ...target, position: { x: 121.51, y: 100 } }], target.id, 0).hits,
    ).toEqual([]);
    const atCorner = { ...large, velocity: 100, position: { x: 100, y: 100 } };
    const cornerTarget = { ...target, position: { x: 0, y: 0 } };
    expect(advanceEnemies([atCorner], [cornerTarget], target.id, 10).enemies[0].position).toEqual({
      x: 24,
      y: 38,
    });
  });

  it.each([24, 48, 100, 200, MAX_CHARACTER_SIZE])(
    "can reach players against every wall and corner at size %s",
    (size) => {
      const { x, y } = characterBounds(24, PLAYER_RADIUS, 9);
      const targets = [
        { x, y: 200 },
        { x: ARENA_WIDTH - x, y: 200 },
        { x: 320, y },
        { x: 320, y: ARENA_HEIGHT - y },
        { x, y },
        { x: ARENA_WIDTH - x, y },
        { x, y: ARENA_HEIGHT - y },
        { x: ARENA_WIDTH - x, y: ARENA_HEIGHT - y },
      ];
      const { halfWidth, halfHeight } = enemyCollisionShape(size);
      const bounds = {
        x: ARENA_SIDE_WALL + halfWidth,
        y: Math.max(ARENA_PLAY_INSET + (ENEMY_RADIUS * size) / 24, 16 + halfHeight),
      };
      for (const position of targets) {
        const target = { id: "cursed", visible: true, size: 24, position };
        const result = advanceEnemies(
          [{ ...enemy, size, velocity: 100, position: { x: 320, y: 200 } }],
          [target],
          target.id,
          10,
        );
        expect(result.hits).toHaveLength(1);
        expect(result.enemies[0].position.x).toBeGreaterThanOrEqual(bounds.x);
        expect(result.enemies[0].position.x).toBeLessThanOrEqual(ARENA_WIDTH - bounds.x);
        expect(result.enemies[0].position.y).toBeGreaterThanOrEqual(bounds.y);
        expect(result.enemies[0].position.y).toBeLessThanOrEqual(ARENA_HEIGHT - bounds.y);
      }
    },
  );

  it("grows while stationary or idling, clamps to walls and increases collision reach", () => {
    const growing = { ...enemy, velocity: 0, growth: 12, position: { x: 20, y: 30 } };
    const idle = advanceEnemies([growing], [], null, 2).enemies[0];
    expect(idle.size).toBe(48);
    expect(idle.position).toEqual({ x: 24, y: 38 });
    const bounds = {
      x: ARENA_SIDE_WALL + enemyCollisionShape(MAX_CHARACTER_SIZE).halfWidth,
      y: 16 + enemyCollisionShape(MAX_CHARACTER_SIZE).halfHeight,
    };
    const capped = advanceEnemies([idle], [], null, 100).enemies[0];
    expect(capped.size).toBe(MAX_CHARACTER_SIZE);
    expect(capped.position.x).toBeGreaterThanOrEqual(bounds.x);
    expect(capped.position.y).toBeGreaterThanOrEqual(bounds.y);
    const target = { id: "target", visible: true, size: 24, position: { x: 117, y: 100 } };
    const stationary = { ...enemy, velocity: 0, growth: 12 };
    expect(advanceEnemies([stationary], [target], target.id, 0).hits).toEqual([]);
    const result = advanceEnemies([stationary], [target], target.id, 2);
    expect(result.enemies[0].size).toBe(48);
    expect(result.hits).toHaveLength(1);
  });

  it("circles instead of chasing an invisible cursed player, then resumes pursuit", () => {
    const hiddenTarget = [{ size: 24, id: "cursed", visible: false, position: { x: 200, y: 100 } }];
    const hiddenEnemy = {
      ...enemy,
      mods: [
        { name: "invisibility", visible: false as const, time: 0.5, duration: 0.5, stacks: 1 },
      ],
      visible: false,
    };
    const idle = advanceEnemies([hiddenEnemy], hiddenTarget, "cursed", 1);
    expect(idle.enemies[0]).toMatchObject({ visible: true, mods: [] });
    expect(idle.enemies[0].position.x).toBeLessThan(enemy.position.x);
    expect(idle.enemies[0].position.y).toBeGreaterThan(enemy.position.y);
    const resumed = advanceEnemies(
      idle.enemies,
      [{ ...hiddenTarget[0], visible: true }],
      "cursed",
      0.5,
    ).enemies[0];
    expect(resumed.position.x).toBeGreaterThan(idle.enemies[0].position.x);
    expect(resumed.position.y).toBeLessThan(idle.enemies[0].position.y);
    expect(resumed.idleAngle).toBeUndefined();
    const collision = advanceEnemies(
      [hiddenEnemy],
      [{ ...hiddenTarget[0], position: enemy.position }],
      "cursed",
      0.1,
    );
    expect(collision.hits).toEqual([
      { id: "cursed", enemyPosition: collision.enemies[0].position },
    ]);
  });

  it("only lets monsters with All-Seeing chase an invisible curse holder until it expires", () => {
    const target = [{ size: 24, id: "cursed", visible: false, position: { x: 400, y: 100 } }];
    const eye = {
      name: "all-seeing",
      allSeeing: true as const,
      time: 0.5,
      duration: 0.5,
      stacks: 1,
    };
    const seeing = { ...enemy, id: "seeing", mods: [eye] };
    const result = advanceEnemies([seeing, enemy], target, "cursed", 1);
    expect(result.enemies[0].position.x).toBeCloseTo(150 + 12 * (Math.cos(0.625) - 1));
    expect(result.enemies[0].position.y).toBeCloseTo(100 + 12 * Math.sin(0.625));
    expect(result.enemies[0].mods).toEqual([]);
    expect(result.enemies[1].position).not.toEqual(enemy.position);
    expect(advanceEnemies(result.enemies, target, "cursed", 1).enemies[0].position.x).toBeLessThan(
      result.enemies[0].position.x,
    );
    expect(
      advanceEnemies([seeing], [{ ...target[0], visible: true }], "cursed", 1).enemies[0].position
        .x,
    ).toBe(200);
    expect(advanceEnemies([seeing], target, null, 1).enemies[0].position).not.toEqual(
      enemy.position,
    );
  });

  it("continues pursuit while any All-Seeing effect remains", () => {
    const target = [{ size: 24, id: "cursed", visible: false, position: { x: 400, y: 100 } }];
    const eye = {
      name: "all-seeing",
      allSeeing: true as const,
      time: 0.25,
      duration: 1,
      stacks: 1,
    };
    const seeing = { ...enemy, mods: [eye, { ...eye, name: "another eye", time: 0.75 }] };
    const result = advanceEnemies([seeing], target, "cursed", 1);
    expect(result.enemies[0].position.x).toBeLessThan(175);
    expect(result.enemies[0].position.y).toBeGreaterThan(100);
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
    const distant = [{ size: 24, id: "cursed", visible: false, position: { x: 400, y: 100 } }];
    const moved = advanceEnemies([seeing], distant, "cursed", 1).enemies[0];
    expect(moved.velocity).toBeCloseTo(20 * Math.sqrt(1.1));
    expect(moved.position.x).toBeLessThan(100 + (20 * (Math.sqrt(1.1) - 1)) / Math.log(1.1));
    expect(moved.position.y).toBeGreaterThan(100);
    const nearby = [{ ...distant[0], position: { x: 119, y: 100 } }];
    expect(advanceEnemies([seeing], nearby, "cursed", 0.5).hits).toEqual([
      { id: "cursed", enemyPosition: expect.objectContaining({ y: 100 }) },
    ]);
  });

  it("idles deterministically within the arena without accelerating, including after a snare expires", () => {
    const target = [{ size: 24, id: "cursed", visible: false, position: { x: 400, y: 100 } }];
    const snared = {
      ...enemy,
      velocity: 0,
      acceleration: 10,
      position: { x: ENEMY_SIDE_EDGE, y: ARENA_PLAY_INSET + ENEMY_RADIUS },
      mods: [{ name: "snare", velocity: -100, time: 0.5, duration: 0.5, stacks: 1 }],
    };
    const whole = advanceEnemies([snared], target, "cursed", 1).enemies[0];
    const half = advanceEnemies([snared], target, "cursed", 0.5).enemies[0];
    expect(half.position).toEqual(snared.position);
    const split = advanceEnemies([half], target, "cursed", 0.5).enemies[0];
    expect(whole.position.x).toBeCloseTo(split.position.x);
    expect(whole.position.y).toBeCloseTo(split.position.y);
    expect(whole.position.y).toBeGreaterThan(snared.position.y);
    expect(whole.velocity).toBe(100);
    for (let i = 0, current = whole; i < 1000; i++) {
      current = advanceEnemies([current], target, "cursed", 1 / 30).enemies[0];
      expect(current.position.x).toBeGreaterThanOrEqual(ENEMY_SIDE_EDGE);
      expect(current.position.x).toBeLessThanOrEqual(ARENA_WIDTH - ENEMY_SIDE_EDGE);
      expect(current.position.y).toBeGreaterThanOrEqual(ARENA_PLAY_INSET + ENEMY_RADIUS);
      expect(current.position.y).toBeLessThanOrEqual(
        ARENA_HEIGHT - ARENA_PLAY_INSET - ENEMY_RADIUS,
      );
      expect(current.velocity).toBe(100);
    }
  });

  it("chases the cursed player at a fixed speed and does not overshoot", () => {
    const players = [
      { size: 24, visible: true, id: "other", position: { x: 100, y: 200 } },
      { size: 24, visible: true, id: "cursed", position: { x: 200, y: 100 } },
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
    expect(advanceEnemies([enemy], players, null, 1).enemies[0].position).not.toEqual(
      enemy.position,
    );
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
      { size: 24, visible: true, id: "cursed", position: { x: 100 + radius, y: 100 } },
      { size: 24, visible: true, id: "other", position: { x: 100, y: 100 - radius } },
      { size: 24, visible: true, id: "safe", position: { x: 100 + radius + 0.01, y: 100 } },
      { size: 24, visible: true, id: "graze", position: { x: 111, y: 100 } },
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
      [{ size: 24, visible: true, id: "cursed", position: { x: 600, y: 100 } }],
      "cursed",
      1,
    );
    expect(result.enemies[0].position).toEqual({ x: 100 + enemy.velocity + 25 + 20, y: 100 });
    expect(result.enemies[0].mods).toEqual([]);
    expect(boosted.mods).toHaveLength(1);
  });

  it("accelerates while pursuing and keeps its speed after reaching the target", () => {
    const accelerating = { ...enemy, velocity: 20, acceleration: 10 };
    const target = [{ size: 24, visible: true, id: "cursed", position: { x: 400, y: 100 } }];
    const moved = advanceEnemies([accelerating], target, "cursed", 1).enemies[0];
    expect(moved.velocity).toBeCloseTo(22);
    expect(moved.position.x).toBeCloseTo(100 + 2 / Math.log(1.1));
    const stopped = advanceEnemies([moved], target, null, 2).enemies[0];
    expect(stopped.velocity).toBe(moved.velocity);
    const reached = advanceEnemies(
      [accelerating],
      [{ size: 24, visible: true, id: "cursed", position: { x: 110, y: 100 } }],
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
      const target = [{ id: "cursed", position, visible: true, size: 24 }];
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
          gameMode: "zombies",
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
      [{ size: 24, visible: true, id: "cursed", position: { x: ENEMY_SIDE_EDGE, y: 100 } }],
      "cursed",
      0.1,
    );
    expect(result.enemies[0].position).toEqual({ x: ENEMY_SIDE_EDGE, y: 190 });
  });
});
