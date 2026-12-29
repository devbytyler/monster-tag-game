import { describe, expect, it } from "vitest";
import { ARENA_HEIGHT, ARENA_PLAY_INSET, ARENA_WIDTH } from "./arena";
import {
  addCharacterMod,
  advanceCharacterMods,
  advanceCharacterMotion,
  clearCharacterMods,
  isShielded,
  isStatLocked,
} from "./character";
import { ENEMY_RADIUS } from "./enemy";
import { mineField } from "./levels/mine-field";
import { chance, rollChance } from "./util";
import { advanceMagneticPickup } from "./magnetism";
import {
  createArenaMods,
  MOD_RADIUS,
  spawnArenaMod,
  touchesMod,
  type ArenaMod,
  type Mod,
} from "./mod";
import { PLAYER_RADIUS } from "./player";
import { repeat } from "./util/repeat";
import { every } from "./util/every";
import { sample } from "./util/sample";

describe("mods", () => {
  it("supports shield mods on characters without health and expires stacked protection", () => {
    const enemy = {
      size: 24,
      position: { x: 0, y: 0 },
      velocity: 10,
      acceleration: 0,
      magnetism: 0,
      visible: true,
      mods: [],
    };
    const shield: Mod = { name: "shield", shielded: true, time: 3 };
    const protectedEnemy = addCharacterMod(addCharacterMod(enemy, shield), shield);
    expect(isShielded(protectedEnemy)).toBe(true);
    expect(protectedEnemy.mods).toEqual([{ ...shield, time: 6, duration: 6, stacks: 2 }]);
    expect(isShielded(advanceCharacterMods(protectedEnemy, 6))).toBe(false);
    expect(isShielded(clearCharacterMods(protectedEnemy))).toBe(false);
    expect(isShielded({ ...enemy, shielded: true })).toBe(true);
    // @ts-expect-error Shield mods must be enabled.
    expect(() => createArenaMods([{ ...shield, shielded: false }], () => 0)).toThrow();
    // @ts-expect-error Shield mods must have a finite duration.
    expect(() => createArenaMods([{ ...shield, time: null }], () => 0)).toThrow();
    // @ts-expect-error Shield classification must be a boolean.
    expect(() => createArenaMods([{ ...shield, blockedByShield: "yes" }], () => 0)).toThrow();
  });
  it("validates and stacks temporary control reversal", () => {
    const character = {
      size: 24,
      position: { x: 0, y: 0 },
      velocity: 10,
      acceleration: 0,
      magnetism: 0,
      visible: true,
      mods: [],
    };
    const effect: Mod = { name: "disorientation", reverseControls: true, time: 3 };
    const stacked = addCharacterMod(addCharacterMod(character, effect), effect);
    expect(stacked.mods).toEqual([{ ...effect, time: 6, duration: 6, stacks: 2 }]);
    expect(advanceCharacterMods(stacked, 6).mods).toEqual([]);
    expect(clearCharacterMods(stacked).mods).toEqual([]);
    // @ts-expect-error Control reversal must be enabled temporarily.
    expect(() => createArenaMods([{ ...effect, reverseControls: false }], () => 0)).toThrow();
    // @ts-expect-error Control reversal cannot be permanent.
    expect(() => createArenaMods([{ ...effect, time: null }], () => 0)).toThrow();
  });
  it("stacks magnetism and restores it on expiration or clearing", () => {
    const character = {
      size: 24,
      position: { x: 100, y: 100 },
      velocity: 10,
      acceleration: 0,
      magnetism: 0,
      visible: true,
      mods: [],
    };
    const magnet: Mod = { name: "magnetism", magnetism: 1, time: 10 };
    const stacked = addCharacterMod(addCharacterMod(character, magnet), magnet);
    expect(stacked.magnetism).toBe(2);
    expect(stacked.mods).toEqual([{ ...magnet, magnetism: 2, time: 20, duration: 20, stacks: 2 }]);
    expect(advanceCharacterMods(stacked, 20).magnetism).toBe(0);
    expect(clearCharacterMods(stacked).magnetism).toBe(0);
    expect(character.magnetism).toBe(0);
  });

  it("pulls closer pickups harder and expands range with magnetism", () => {
    const source = { position: { x: 100, y: 100 }, magnetism: 1 };
    const velocity = { x: 0, y: 0 };
    const step = (x: number, magnetism = 1) =>
      advanceMagneticPickup({ x, y: 100 }, velocity, [{ ...source, magnetism }], [], 1 / 30);
    expect(step(190).position.x).toBe(190);
    expect(step(190, 2).position.x).toBeLessThan(190);
    expect(Math.abs(step(130).velocity.x)).toBeGreaterThan(Math.abs(step(170).velocity.x));
    const first = step(170);
    const second = advanceMagneticPickup(first.position, first.velocity, [source], [], 1 / 30);
    expect(Math.abs(second.velocity.x)).toBeGreaterThan(Math.abs(first.velocity.x));
    expect(step(170, 2).velocity.x).toBeLessThan(step(170).velocity.x);
  });

  it("draws a pickup gently with one magnet before accelerating it closer", () => {
    const source = { position: { x: 100, y: 100 }, magnetism: 1 };
    let motion = { position: { x: 150, y: 100 }, velocity: { x: 0, y: 0 } };
    for (let tick = 0; tick < 15; tick++) {
      motion = advanceMagneticPickup(motion.position, motion.velocity, [source], [], 1 / 30);
    }
    expect(150 - motion.position.x).toBeGreaterThan(7);
    expect(150 - motion.position.x).toBeLessThan(9);
  });

  it("combines opposing magnets, keeps pickups within walls, and detects swept collection", () => {
    const sources = [
      { position: { x: 100, y: 100 }, magnetism: 2 },
      { position: { x: 200, y: 100 }, magnetism: 2 },
    ];
    const still = advanceMagneticPickup({ x: 150, y: 100 }, { x: 0, y: 0 }, sources, [], 0.1);
    expect(still.position.x).toBe(150);
    const moving = advanceMagneticPickup(
      { x: 200, y: 100 },
      { x: 0, y: 0 },
      [{ ...sources[0], magnetism: 5 }],
      [{ position: sources[0].position, radius: PLAYER_RADIUS }],
      1,
    );
    expect(moving.position.x).toBeCloseTo(100 + PLAYER_RADIUS + MOD_RADIUS - 5);
    const wall = advanceMagneticPickup({ x: 32, y: 100 }, { x: -180, y: 0 }, [], [], 1);
    expect(wall.position.x).toBeGreaterThanOrEqual(17);
  });

  it("stacks and expires All-Seeing without changing other character stats", () => {
    const character = {
      size: 24,
      position: { x: 0, y: 0 },
      velocity: 10,
      acceleration: 0,
      magnetism: 0,
      visible: false,
      mods: [],
    };
    const eye: Mod = { name: "all-seeing", allSeeing: true, time: 3 };
    const stacked = addCharacterMod(addCharacterMod(character, eye), eye);
    expect(stacked).toMatchObject({
      visible: false,
      velocity: 10,
      mods: [{ ...eye, time: 6, duration: 6, stacks: 2 }],
    });
    expect(advanceCharacterMods(stacked, 5).mods).toHaveLength(1);
    expect(advanceCharacterMods(stacked, 6)).toMatchObject({ visible: false, mods: [] });
    expect(clearCharacterMods(stacked)).toMatchObject({ visible: false, mods: [] });
    // @ts-expect-error All-Seeing must be enabled temporarily.
    expect(() => createArenaMods([{ ...eye, allSeeing: false }], () => 0)).toThrow();
    // @ts-expect-error All-Seeing cannot be permanent.
    expect(() => createArenaMods([{ ...eye, time: null }], () => 0)).toThrow();
  });
  it("stacks invisibility durations and restores visibility only when all effects end", () => {
    const character = {
      size: 24,
      position: { x: 0, y: 0 },
      velocity: 10,
      acceleration: 0,
      magnetism: 0,
      visible: true,
      mods: [],
    };
    const cloak: Mod = { name: "invisibility", visible: false, time: 3 };
    const stacked = addCharacterMod(addCharacterMod(character, cloak), cloak);
    const overlapping = addCharacterMod(stacked, { name: "other cloak", visible: false, time: 8 });
    expect(overlapping.visible).toBe(false);
    expect(overlapping.mods[0]).toEqual({ ...cloak, time: 6, duration: 6, stacks: 2 });
    const afterSix = advanceCharacterMods(overlapping, 6);
    expect(afterSix.visible).toBe(false);
    expect(advanceCharacterMods(afterSix, 2).visible).toBe(true);
    expect(clearCharacterMods(overlapping)).toMatchObject({ visible: true, mods: [] });
    const naturallyHidden = addCharacterMod(
      { ...character, visible: false },
      { name: "haste", velocity: 5, time: 1 },
    );
    expect(advanceCharacterMods(naturallyHidden, 1).visible).toBe(false);
    expect(clearCharacterMods(naturallyHidden).visible).toBe(false);
    // @ts-expect-error Visibility effects must be temporary and set visibility to false.
    expect(() => createArenaMods([{ name: "bad", visible: true, time: 3 }], () => 0)).toThrow();
    // @ts-expect-error Permanent visibility effects are not supported.
    expect(() => createArenaMods([{ name: "bad", visible: false, time: null }], () => 0)).toThrow();
  });
  it.each([
    ["players", PLAYER_RADIUS, 10.5],
    ["enemies", ENEMY_RADIUS, 12],
  ])("requires five pixels of overlap for %s to collect a pickup", (_, radius, reach) => {
    const pickup: ArenaMod = {
      id: "life",
      name: "life",
      health: 1,
      time: null,
      position: { x: 100, y: 100 },
    };
    expect(touchesMod({ x: 100 + reach + 0.01, y: 100 }, radius, pickup)).toBe(false);
    expect(touchesMod({ x: 100 + reach, y: 100 }, radius, pickup)).toBe(true);
  });

  it("scatters the match's exact mod configurations", () => {
    const mods: Mod[] = [
      { name: "haste", velocity: 10, time: 10, hidden: true },
      { name: "haste", velocity: 11, time: 20, hidden: false },
      { name: "life", health: 1, time: null },
      { name: "life", health: 1, time: 10 },
    ];
    const scattered = createArenaMods(mods, () => 0.5);
    expect(scattered.map(({ id: _id, position: _position, ...mod }) => mod)).toEqual(mods);
    expect(createArenaMods([], () => 0.5)).toEqual([]);
    expect(() => createArenaMods([{ ...mods[0], time: 0 }], () => 0.5)).toThrow(
      "Invalid mod at index 0.",
    );
  });

  it("rolls hidden chances independently for immediate and scheduled pickups", () => {
    const definition = { name: "haste", velocity: 50, time: 10, hidden: chance(0.5) };
    expect(createArenaMods([definition], () => 0.499)[0].hidden).toBe(true);
    expect(createArenaMods([definition], () => 0.5)[0].hidden).toBe(false);
    expect(spawnArenaMod(definition, "one", () => 0).hidden).toBe(true);
    expect(spawnArenaMod(definition, "two", () => 0.99).hidden).toBe(false);
    expect(definition.hidden).toEqual(chance(0.5));
    const random = () => {
      throw new Error("A guaranteed chance must not consume randomness.");
    };
    expect(rollChance(chance(0), random)).toBe(false);
    expect(rollChance(chance(1), random)).toBe(true);
    for (const probability of [-1, 1.01, NaN, Infinity]) {
      expect(() => chance(probability)).toThrow();
      expect(() =>
        createArenaMods([{ ...definition, hidden: { kind: "chance", probability } }], () => 0),
      ).toThrow("Invalid mod at index 0.");
    }
  });

  it("scatters grouped mine field pickups across the arena regardless of definition order", () => {
    const seeded = () => {
      let state = 42;
      return () => {
        state = (state * 16807) % 2147483647;
        return (state - 1) / 2147483646;
      };
    };
    const pickups = createArenaMods(mineField.mods, seeded());
    expect(pickups).toEqual(createArenaMods(mineField.mods, seeded()));
    expect(pickups).toHaveLength(100);
    for (const [name, count] of [
      ["snare", 75],
      ["disorientation", 25],
    ] as const) {
      const positions = pickups.filter((pickup) => pickup.name === name).map((mod) => mod.position);
      expect(positions).toHaveLength(count);
      for (let quarter = 0; quarter < 4; quarter++) {
        expect(
          positions.filter(
            ({ x }) => x >= (ARENA_WIDTH * quarter) / 4 && x < (ARENA_WIDTH * (quarter + 1)) / 4,
          ).length,
        ).toBeGreaterThan(0);
      }
    }
  });

  it("keeps the larger pickups inside both side walls in dense configurations", () => {
    const life: Mod = { name: "life", health: 1, time: null };
    const mods = Array.from({ length: 20 }, () => life);
    const edge = ARENA_PLAY_INSET + MOD_RADIUS;
    const left = createArenaMods(mods, () => 0);
    expect(Math.min(...left.map(({ position }) => position.x))).toBe(edge);
    expect(left[0].position.y).toBe(edge);
    const right = createArenaMods(mods, () => 1 - Number.EPSILON);
    expect(right[right.length - 1].position.x).toBe(ARENA_WIDTH - edge);
    expect(right[0].position.y).toBeCloseTo(ARENA_HEIGHT - edge);
    expect(spawnArenaMod(life, "low", () => 0).position).toEqual({ x: edge, y: edge });
    const high = spawnArenaMod(life, "high", () => 1 - Number.EPSILON).position;
    expect(high.x).toBeCloseTo(ARENA_WIDTH - edge);
    expect(high.y).toBeCloseTo(ARENA_HEIGHT - edge);
  });

  it("validates repeated mods together with individual definitions", () => {
    const haste: Mod = { name: "haste", velocity: 50, time: 10 };
    expect(() =>
      createArenaMods([repeat(2, () => haste), { name: "haste", health: 50, time: 10 }], () => 0.5),
    ).toThrow("Invalid mod at index 2.");
    expect(createArenaMods([repeat(0, () => haste)], () => 0.5)).toEqual([]);
  });

  it("samples immediate mods and prepares every scheduled choice for rendering", () => {
    const choices = sample([
      { name: "life", health: 1, time: null },
      { name: "haste", velocity: 50, time: 10 },
    ]);
    const definitions = [repeat(2, () => choices), every(3, choices)];
    expect(createArenaMods(definitions, () => 0).map(({ name }) => name)).toEqual(["life", "life"]);
    expect(createArenaMods(definitions, () => 0.999).map(({ name }) => name)).toEqual([
      "haste",
      "haste",
    ]);
    expect(createArenaMods(definitions, () => 0.5, true).map(({ name }) => name)).toEqual([
      "life",
      "haste",
      "life",
      "haste",
      "life",
      "haste",
    ]);
  });

  it("validates all sampled alternatives against the complete mod configuration", () => {
    const life = { name: "life", health: 1, time: null } as const;
    expect(() =>
      createArenaMods([every(3, sample([life, { ...life, time: 0 }]))], () => 0),
    ).toThrow("Invalid mod at index 0.");
    expect(() =>
      createArenaMods([life, sample([{ name: "life", velocity: 1, time: 10 }])], () => 0),
    ).toThrow("Invalid mod at index 1.");
    expect(() =>
      createArenaMods([sample([life, { ...life, health: null, time: 10 }])], () => 0),
    ).toThrow("Invalid mod at index 0.");
    expect(() => createArenaMods([{ kind: "sample", choices: [] }], () => 0)).toThrow(
      "Sample choices must not be empty.",
    );
  });

  it("rejects malformed stat properties in definitions", () => {
    const invalid = [
      { name: "missing", time: 10 },
      { name: "multiple", velocity: 50, health: 1, time: 10 },
      { name: "invalid", velocity: Infinity, time: 10 },
      { name: "permanent lock", health: null, time: null },
      { name: "old shape", stat: "velocity", amount: 50, time: 10 },
      { name: "invalid hidden", velocity: 1, hidden: "yes", time: 10 },
    ];
    for (const mod of invalid) {
      // @ts-expect-error Exercise runtime validation of untyped definitions.
      expect(() => createArenaMods([mod], () => 0)).toThrow("Invalid mod at index 0.");
    }
  });

  it("applies and expires each stat independently without affecting missing stats", () => {
    const enemy = {
      size: 24,
      visible: true,
      position: { x: 0, y: 0 },
      velocity: 8,
      acceleration: 0,
      magnetism: 0,
      mods: [],
    };
    const player = { ...enemy, health: 1 };
    const health: Mod = { name: "life", health: 1, time: 10 };
    const speed: Mod = { name: "haste", velocity: 20, time: null };
    expect(addCharacterMod(enemy, health)).toBe(enemy);
    const boosted = addCharacterMod(addCharacterMod(player, health), speed);
    expect(boosted.health).toBe(2);
    expect(boosted.velocity).toBe(28);
    const expired = advanceCharacterMods(boosted, 10);
    expect(expired.health).toBe(1);
    expect(expired.velocity).toBe(28);
    expect(expired.mods).toEqual([]);
    expect(player.health).toBe(1);
  });

  it("expires an acceleration mod partway through movement", () => {
    const player = {
      size: 24,
      visible: true,
      position: { x: 0, y: 0 },
      velocity: 10,
      acceleration: 0,
      magnetism: 0,
      mods: [],
    };
    const boosted = addCharacterMod(player, {
      name: "focus",
      acceleration: 10,
      time: 0.5,
    });
    const result = advanceCharacterMotion(boosted, 1, 100);
    expect(result.character.acceleration).toBeCloseTo(0);
    expect(result.character.velocity).toBeCloseTo(10 * Math.sqrt(1.1));
    expect(result.distance).toBeCloseTo(
      (10 * (Math.sqrt(1.1) - 1)) / Math.log(1.1) + 5 * Math.sqrt(1.1),
    );
    expect(result.character.mods).toEqual([]);
  });

  it("restores neutral acceleration after stacked fractional mods expire", () => {
    const player = {
      size: 24,
      visible: true,
      position: { x: 0, y: 0 },
      velocity: 10,
      acceleration: 0,
      magnetism: 0,
      mods: [],
    };
    const boosted = addCharacterMod(
      addCharacterMod(player, { name: "focus", acceleration: 0.1, time: 1 }),
      { name: "focus", acceleration: 0.4, time: 2 },
    );
    expect(advanceCharacterMotion(boosted, 3, 0).character.acceleration).toBe(0);
  });

  it("removes a temporary velocity boost but retains speed gained while it was active", () => {
    const enemy = {
      size: 24,
      visible: true,
      position: { x: 0, y: 0 },
      velocity: 100,
      acceleration: 10,
      magnetism: 0,
      mods: [],
    };
    const boosted = addCharacterMod(enemy, {
      name: "haste",
      velocity: 50,
      time: 1,
    });
    const result = advanceCharacterMotion(boosted, 1, 1000);
    expect(result.character.velocity).toBeCloseTo(115);
    expect(result.character.mods).toEqual([]);
  });

  it("merges matching numeric mods by adding their amounts and remaining durations", () => {
    const player = {
      size: 24,
      visible: true,
      position: { x: 0, y: 0 },
      velocity: 100,
      acceleration: 0,
      magnetism: 0,
      health: 1,
      mods: [],
    };
    const first = addCharacterMod(player, {
      name: "haste",
      velocity: 50,
      time: 10,
    });
    expect(first.mods).toMatchObject([{ duration: 10, stacks: 1 }]);

    const elapsed = advanceCharacterMods(first, 3);
    expect(elapsed.mods).toMatchObject([{ time: 7, duration: 10, stacks: 1 }]);
    const stacked = addCharacterMod(elapsed, {
      name: "haste",
      velocity: 25,
      time: 10,
    });
    expect(stacked.velocity).toBe(175);
    expect(stacked.mods).toEqual([
      { name: "haste", velocity: 75, time: 17, duration: 17, stacks: 2 },
    ]);
    expect(advanceCharacterMods(stacked, 17)).toMatchObject({ velocity: 100, mods: [] });
    const slowed = addCharacterMod(player, {
      name: "slow",
      velocity: -20,
      time: 5,
    });
    expect(slowed.velocity).toBe(80);
    expect(advanceCharacterMods(slowed, 5).velocity).toBe(100);
  });

  it("applies snare and haste independently even when snare exceeds velocity", () => {
    const player = {
      size: 24,
      visible: true,
      position: { x: 0, y: 0 },
      velocity: 30,
      acceleration: 0,
      magnetism: 0,
      mods: [],
    };
    const haste: Mod = { name: "haste", velocity: 50, time: 3 };
    const snare: Mod = { name: "snare", velocity: -50, time: 6 };
    const combined = addCharacterMod(addCharacterMod(player, snare), haste);
    expect(combined.velocity).toBe(30);
    expect(combined.mods).toHaveLength(2);
    const hasteExpired = advanceCharacterMods(combined, 3);
    expect(hasteExpired).toMatchObject({
      velocity: -20,
      mods: [{ ...snare, time: 3, duration: 6, stacks: 1 }],
    });
    const boosted = addCharacterMod(hasteExpired, { ...haste, time: 1 });
    expect(boosted.velocity).toBe(30);
    const fullyExpired = advanceCharacterMods(hasteExpired, 3);
    expect(fullyExpired.velocity).toBe(30);
    const otherOrder = addCharacterMod(addCharacterMod(player, haste), { ...snare, time: 1 });
    const snareExpired = advanceCharacterMods(otherOrder, 1);
    expect(snareExpired.velocity).toBe(80);
    expect(advanceCharacterMods(snareExpired, 2).velocity).toBe(30);
  });

  it("stacks snare without moving backwards and restores speed after expiration", () => {
    const enemy = {
      size: 24,
      visible: true,
      position: { x: 0, y: 0 },
      velocity: 30,
      acceleration: 10,
      magnetism: 0,
      mods: [],
    };
    const snare: Mod = { name: "snare", velocity: -50, time: 10 };
    const stacked = addCharacterMod(addCharacterMod(enemy, snare), snare);
    expect(stacked).toMatchObject({
      velocity: -70,
      mods: [{ ...snare, velocity: -100, time: 20, duration: 20, stacks: 2 }],
    });
    const stopped = advanceCharacterMotion(stacked, 19, 1000);
    expect(stopped.distance).toBe(0);
    expect(stopped.character.velocity).toBe(-70);
    const resumed = advanceCharacterMotion(stopped.character, 2, 1000);
    expect(resumed.character.velocity).toBeCloseTo(33);
    expect(resumed.distance).toBeCloseTo(3 / Math.log(1.1));
  });

  it("stacks locks by duration and applies permanent additions without recording them", () => {
    const player = {
      size: 24,
      visible: true,
      position: { x: 0, y: 0 },
      velocity: 10,
      acceleration: 0,
      magnetism: 0,
      health: 1,
      mods: [],
    };
    const healthLock: Mod = { name: "health-lock", health: null, time: 10 };
    const locked = addCharacterMod(addCharacterMod(player, healthLock), healthLock);
    const withLife = addCharacterMod(locked, {
      name: "life",
      health: 1,
      time: null,
    });
    expect(withLife.health).toBe(2);
    expect(withLife.mods).toEqual([{ ...healthLock, time: 20, duration: 20, stacks: 2 }]);
    expect(isStatLocked(withLife, "health")).toBe(true);
    const expired = advanceCharacterMods(withLife, 20);
    expect(expired.health).toBe(2);
    expect(isStatLocked(expired, "health")).toBe(false);
    expect(addCharacterMod({ ...player, health: undefined }, healthLock).mods).toEqual([]);
  });

  it("locks any stat against gameplay changes and expires locks independently by name", () => {
    const character = {
      size: 24,
      visible: true,
      position: { x: 0, y: 0 },
      velocity: 10,
      acceleration: 10,
      magnetism: 0,
      mods: [],
    };
    const locked = addCharacterMod(character, {
      name: "freeze",
      velocity: null,
      time: 0.5,
    });
    const result = advanceCharacterMotion(locked, 1, 100);
    expect(result.character.velocity).toBeCloseTo(10 * Math.sqrt(1.1));
    expect(result.distance).toBeCloseTo(5 + (10 * (Math.sqrt(1.1) - 1)) / Math.log(1.1));
    const twice = addCharacterMod(locked, {
      name: "stasis",
      velocity: null,
      time: 1,
    });
    expect(isStatLocked(advanceCharacterMods(twice, 0.5), "velocity")).toBe(true);
  });

  it("rejects conflicting definitions with the same name and permanent locks", () => {
    const haste: Mod = { name: "haste", velocity: 10, time: 10 };
    expect(() =>
      createArenaMods([haste, { name: "haste", health: 10, time: 10 }], () => 0),
    ).toThrow("Invalid mod");
    expect(() => createArenaMods([haste, { ...haste, velocity: null, time: 10 }], () => 0)).toThrow(
      "Invalid mod",
    );
  });
});
