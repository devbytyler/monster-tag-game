import { describe, expect, it } from "vitest";
import { ARENA_HEIGHT, ARENA_PLAY_INSET, ARENA_WIDTH } from "./arena";
import { addCharacterMod, clearCharacterMods, MAX_CHARACTER_SIZE } from "./character";
import { SPEED } from "./levelStats";
import {
  PLAYER_RADIUS,
  PLAYER_SIDE_EDGE,
  PLAYER_SPEED,
  advancePlayer,
  advanceSnareEscape,
  clampPlayerPosition,
  movePlayer,
  playerMovementSpeed,
  type Player,
} from "./player";

describe("player", () => {
  it("fills escape progress on taps, drains with time and rewards faster tapping", () => {
    expect(advanceSnareEscape(0, 0, true)).toBe(20);
    expect(advanceSnareEscape(20, 0.5)).toBe(12.5);
    expect(advanceSnareEscape(20, 2)).toBe(0);
    let fast = 0;
    let slow = 0;
    for (let tap = 0; tap < 6; tap++) {
      fast = advanceSnareEscape(fast, 0.1, true);
      slow = advanceSnareEscape(slow, 2, true);
    }
    expect(fast).toBe(100);
    expect(slow).toBe(20);
    expect(advanceSnareEscape(fast, 10)).toBe(100);
  });

  describe("player movement", () => {
    it("grows while ensnared or still and respects size-dependent wall bounds", () => {
      const player: Player = {
        size: 24,
        growth: 12,
        visible: true,
        position: { x: 17, y: 28.5 },
        velocity: 100,
        acceleration: 0,
        magnetism: 0,
        mods: [],
        respawnVersion: 0,
        stamina: 100,
        exhaustion: 0,
        ensnared: "snare",
      };
      const grown = advancePlayer(player, { x: 1, y: 0 }, 2);
      expect(grown.size).toBe(48);
      expect(grown.position).toEqual({ x: 26, y: 40 });
      expect(advancePlayer(grown, { x: 0, y: 0 }, 100).size).toBe(MAX_CHARACTER_SIZE);
      const split = advancePlayer(advancePlayer(player, { x: 0, y: 0 }, 1), { x: 0, y: 0 }, 1);
      expect(split.size).toBe(grown.size);
      expect(split.position).toEqual(grown.position);
    });

    it("blocks sprinting while ensnared and keeps other timers running", () => {
      const player: Player = {
        size: 24,
        visible: true,
        position: { x: 100, y: 100 },
        velocity: 150,
        acceleration: 0,
        magnetism: 0,
        mods: [{ name: "haste", velocity: 50, time: 1, duration: 1, stacks: 1 }],
        respawnVersion: 0,
        stamina: 50,
        exhaustion: 0,
        ensnared: "snare",
      };
      const input = { x: 1, y: 0, sprint: true };
      const whole = advancePlayer(player, input, 1);
      const stepped = advancePlayer(advancePlayer(player, input, 0.4), input, 0.6);
      expect(whole).toEqual(stepped);
      expect(whole.position).toEqual(player.position);
      expect(whole.ensnared).toBe("snare");
      expect(whole.stamina).toBe(70);
      expect(whole.mods).toEqual([]);
      expect(whole.velocity).toBe(100);
      expect(playerMovementSpeed(whole, input)).toBe(0);
    });

    it("clamps larger players to their scaled wall clearance", () => {
      const player: Player = {
        size: 48,
        visible: true,
        position: { x: 100, y: 100 },
        velocity: 100,
        acceleration: 0,
        magnetism: 0,
        mods: [],
        respawnVersion: 0,
        stamina: 100,
        exhaustion: 0,
      };
      const moved = advancePlayer(player, { x: -1, y: -1 }, 10);
      expect(moved.position).toEqual({ x: 26, y: 40 });
      expect(playerMovementSpeed(moved, { x: -1, y: 0 })).toBe(0);
    });

    it("reverses both axes while disoriented, including expiry during a tick and wall speed", () => {
      const player: Player = {
        size: 24,
        visible: true,
        position: { x: 200, y: 200 },
        velocity: 20,
        acceleration: 0,
        magnetism: 0,
        mods: [],
        respawnVersion: 0,
        stamina: 100,
        exhaustion: 0,
      };
      const effect = { name: "disorientation", reverseControls: true, time: 1 } as const;
      const disoriented = addCharacterMod(player, effect);
      const input = { x: 1, y: -1 };
      const reversed = advancePlayer(disoriented, input, 0.5);
      expect(reversed.position.x).toBeCloseTo(200 - 10 / Math.SQRT2);
      expect(reversed.position.y).toBeCloseTo(200 + 10 / Math.SQRT2);
      const whole = advancePlayer(disoriented, input, 1.5);
      const stepped = advancePlayer(advancePlayer(disoriented, input, 1), input, 0.5);
      expect(whole.position.x).toBeCloseTo(stepped.position.x);
      expect(whole.position.y).toBeCloseTo(stepped.position.y);
      expect(whole.mods).toEqual([]);
      const atWall = { ...disoriented, position: { x: PLAYER_SIDE_EDGE, y: 100 } };
      expect(playerMovementSpeed(atWall, { x: 1, y: 0 })).toBe(0);
      expect(playerMovementSpeed(atWall, { x: -1, y: 0 })).toBe(20);
      expect(advancePlayer(atWall, { x: 1, y: 0 }, 1.5).position.x).toBeCloseTo(
        PLAYER_SIDE_EDGE + 10,
      );
      const stacked = addCharacterMod(disoriented, effect);
      expect(stacked.mods[0]).toMatchObject({ time: 2, stacks: 2 });
      expect(advancePlayer(stacked, { x: 1, y: 0 }, 1.5).position.x).toBeCloseTo(170);
      expect(advancePlayer(clearCharacterMods(stacked), { x: 1, y: 0 }, 0.5).position.x).toBe(210);
    });
    it("reports the computed speed used by sprinting, stat changes, and exhaustion", () => {
      const player = {
        size: 24,
        visible: true,
        position: { x: 100, y: 100 },
        velocity: 150,
        acceleration: 0,
        magnetism: 0,
        mods: [{ name: "haste", velocity: 50, time: 10, duration: 10, stacks: 1 }],
        respawnVersion: 0,
        stamina: 100,
        exhaustion: 0,
      };
      const input = { x: 1, y: 0, sprint: true };
      const standard = { ...player, velocity: PLAYER_SPEED, mods: [] };
      expect(playerMovementSpeed(standard, { x: 1, y: 0 })).toBe(SPEED.normal);
      expect(playerMovementSpeed(standard, input)).toBe(SPEED.fast);
      const sprinted = advancePlayer(player, input, 0.1);
      expect(playerMovementSpeed(player, input)).toBe(225);
      expect((sprinted.position.x - player.position.x) / 0.1).toBeCloseTo(225);
      const exhausted = { ...player, stamina: 80, exhaustion: 1 };
      expect(playerMovementSpeed(exhausted, input)).toBe(112.5);
      expect(
        (advancePlayer(exhausted, input, 0.1).position.x - exhausted.position.x) / 0.1,
      ).toBeCloseTo(112.5);
      expect(playerMovementSpeed(exhausted, { x: 1, y: 0 })).toBe(112.5);
      expect(playerMovementSpeed({ ...player, velocity: -50 }, input)).toBe(0);
      expect(playerMovementSpeed(player, { x: 0, y: 0, sprint: true })).toBe(0);
      const atWall = {
        ...player,
        position: { x: ARENA_WIDTH - PLAYER_SIDE_EDGE, y: 100 },
      };
      expect(playerMovementSpeed(atWall, input)).toBe(0);
      expect(playerMovementSpeed(atWall, { x: 1, y: 1, sprint: true })).toBeCloseTo(
        225 / Math.SQRT2,
      );
    });

    it("prevents sprinting until exhausted stamina is completely restored", () => {
      const player = {
        size: 24,
        visible: true,
        position: { x: 100, y: 100 },
        velocity: 20,
        acceleration: 0,
        magnetism: 0,
        mods: [],
        respawnVersion: 0,
        stamina: 25,
        exhaustion: 0,
      };
      const input = { x: 1, y: 0, sprint: true };
      const exhausted = advancePlayer(player, input, 1);
      expect(exhausted.position.x).toBeCloseTo(130);
      expect(exhausted.velocity).toBe(20);
      expect(exhausted.stamina).toBe(0);
      expect(exhausted.exhaustion).toBe(5);
      const cooling = advancePlayer(exhausted, input, 1);
      expect(cooling.position.x).toBeCloseTo(145);
      expect(cooling.stamina).toBeCloseTo(20);
      expect(cooling.exhaustion).toBeCloseTo(4);
      const almostRecovered = advancePlayer(cooling, input, 3.99);
      expect(almostRecovered.position.x).toBeCloseTo(204.85);
      expect(almostRecovered.stamina).toBeCloseTo(99.8);
      expect(almostRecovered.exhaustion).toBeGreaterThan(0);
      const resumed = advancePlayer(almostRecovered, input, 0.51);
      expect(resumed.position.x).toBeCloseTo(220);
      expect(resumed.stamina).toBeCloseTo(87.5);
      expect(resumed.exhaustion).toBe(0);
      const recovered = advancePlayer(resumed, { x: 0, y: 0, sprint: true }, 10);
      expect(recovered.stamina).toBe(100);
      expect(recovered.position).toEqual(resumed.position);
    });

    it("gives the same result across sprint and cooldown boundaries at different timesteps", () => {
      const player = {
        size: 24,
        visible: true,
        position: { x: 50, y: 100 },
        velocity: 20,
        acceleration: 10,
        magnetism: 0,
        mods: [{ name: "haste", velocity: 10, time: 1.5, duration: 1.5, stacks: 1 }],
        respawnVersion: 0,
        stamina: 25,
        exhaustion: 0,
      };
      const input = { x: 1, y: 0, sprint: true };
      const whole = advancePlayer(player, input, 6.5);
      let stepped = player;
      for (let i = 0; i < 65; i++) stepped = advancePlayer(stepped, input, 0.1);
      expect(stepped.position.x).toBeCloseTo(whole.position.x);
      expect(stepped.velocity).toBeCloseTo(whole.velocity);
      expect(stepped.stamina).toBeCloseTo(whole.stamina);
      expect(stepped.exhaustion).toBeCloseTo(whole.exhaustion);
      expect(stepped.mods).toEqual(whole.mods);
    });

    it("clears exhaustion at full stamina after fixed simulation ticks", () => {
      let player = {
        size: 24,
        visible: true,
        position: { x: 100, y: 100 },
        velocity: 20,
        acceleration: 0,
        magnetism: 0,
        mods: [],
        respawnVersion: 0,
        stamina: 0,
        exhaustion: 5,
      };
      for (let tick = 0; tick < 150; tick++) {
        player = advancePlayer(player, { x: 0, y: 0 }, 1 / 30);
      }
      expect(player.stamina).toBe(100);
      expect(player.exhaustion).toBe(0);
    });

    it("uses elapsed time and normalizes diagonal movement", () => {
      const start = { x: 320, y: 200 };
      const right = movePlayer(start, { x: 1, y: 0 }, PLAYER_SPEED, 0.5);
      const diagonal = movePlayer(start, { x: 1, y: -1 }, PLAYER_SPEED, 0.5);
      expect(right).toEqual({ x: start.x + PLAYER_SPEED * 0.5, y: start.y });
      expect(Math.hypot(diagonal.x - start.x, diagonal.y - start.y)).toBeCloseTo(
        PLAYER_SPEED * 0.5,
      );
      const first = movePlayer(start, { x: -1, y: 1 }, PLAYER_SPEED, 0.2);
      const second = movePlayer(first, { x: -1, y: 1 }, PLAYER_SPEED, 0.3);
      const combined = movePlayer(start, { x: -1, y: 1 }, PLAYER_SPEED, 0.5);
      expect(second.x).toBeCloseTo(combined.x);
      expect(second.y).toBeCloseTo(combined.y);
      expect(movePlayer(start, { x: 0, y: 0 }, PLAYER_SPEED, 1)).toEqual(start);
      expect(movePlayer(start, { x: 1, y: 0 }, 0, 1)).toEqual(start);
      expect(movePlayer(start, { x: 1, y: 0 }, -20, 1)).toEqual(start);
      expect(movePlayer(start, { x: 1, y: 0 }, 40, 0.5)).toEqual({ x: 340, y: 200 });
    });

    it("keeps players inside all four walls and slides along them", () => {
      const side = PLAYER_SIDE_EDGE;
      const edge = ARENA_PLAY_INSET + PLAYER_RADIUS;
      expect(side).toBe(17);
      expect(edge - 12).toBeGreaterThanOrEqual(16);
      const start = { x: 320, y: 200 };
      for (const [input, expected] of [
        [
          { x: -1, y: 0 },
          { x: side, y: 200 },
        ],
        [
          { x: 1, y: 0 },
          { x: ARENA_WIDTH - side, y: 200 },
        ],
        [
          { x: 0, y: -1 },
          { x: 320, y: edge },
        ],
        [
          { x: 0, y: 1 },
          { x: 320, y: ARENA_HEIGHT - edge },
        ],
        [
          { x: -1, y: -1 },
          { x: side, y: edge },
        ],
        [
          { x: 1, y: -1 },
          { x: ARENA_WIDTH - side, y: edge },
        ],
        [
          { x: -1, y: 1 },
          { x: side, y: ARENA_HEIGHT - edge },
        ],
        [
          { x: 1, y: 1 },
          { x: ARENA_WIDTH - side, y: ARENA_HEIGHT - edge },
        ],
      ] as const) {
        expect(movePlayer(start, input, PLAYER_SPEED, 10)).toEqual(expected);
      }
      const slid = movePlayer({ x: side, y: 100 }, { x: -1, y: 1 }, PLAYER_SPEED, 0.1);
      expect(slid.x).toBe(side);
      expect(slid.y).toBeCloseTo(100 + (PLAYER_SPEED * 0.1) / Math.SQRT2);
      expect(clampPlayerPosition({ x: 0, y: 100 })).toEqual({ x: side, y: 100 });
      expect(clampPlayerPosition({ x: ARENA_WIDTH, y: 100 })).toEqual({
        x: ARENA_WIDTH - side,
        y: 100,
      });
    });

    it("compounds speed only while moving and retains it after stopping", () => {
      const player = {
        size: 24,
        visible: true,
        position: { x: 100, y: 100 },
        velocity: 20,
        acceleration: 10,
        magnetism: 0,
        mods: [],
        respawnVersion: 0,
        stamina: 100,
        exhaustion: 0,
      };
      const input = { x: 1, y: 0 };
      const whole = advancePlayer(player, input, 1);
      let stepped = player;
      for (let i = 0; i < 10; i++) stepped = advancePlayer(stepped, input, 0.1);
      expect(whole.velocity).toBeCloseTo(22);
      expect(whole.position.x).toBeCloseTo(100 + 2 / Math.log(1.1));
      expect(stepped.velocity).toBeCloseTo(whole.velocity);
      expect(stepped.position.x).toBeCloseTo(whole.position.x);
      const stopped = advancePlayer(whole, { x: 0, y: 0 }, 3);
      expect(stopped.velocity).toBeCloseTo(22);
      expect(advancePlayer(stopped, input, 1).velocity).toBeCloseTo(24.2);
    });

    it("treats acceleration as percentage growth per second", () => {
      const player = {
        size: 24,
        visible: true,
        position: { x: 100, y: 100 },
        velocity: 50,
        acceleration: 2.5,
        magnetism: 0,
        mods: [],
        respawnVersion: 0,
        stamina: 100,
        exhaustion: 0,
      };
      const input = { x: 1, y: 0 };
      const afterOneSecond = advancePlayer(player, input, 1);
      expect(afterOneSecond.velocity).toBeCloseTo(51.25);
      expect(advancePlayer(afterOneSecond, input, 1).velocity).toBeCloseTo(50 * 1.025 ** 2);
    });

    it("stops accelerating when blocked, including partway through a tick", () => {
      const player = {
        size: 24,
        visible: true,
        position: { x: ARENA_WIDTH - PLAYER_SIDE_EDGE - 10, y: 100 },
        velocity: 20,
        acceleration: 10,
        magnetism: 0,
        mods: [],
        respawnVersion: 0,
        stamina: 100,
        exhaustion: 0,
      };
      const result = advancePlayer(player, { x: 1, y: 0 }, 1);
      expect(result.position.x).toBe(ARENA_WIDTH - PLAYER_SIDE_EDGE);
      expect(result.velocity).toBeCloseTo(20 + 10 * Math.log(1.1));
      expect(advancePlayer(result, { x: 1, y: 0 }, 1).velocity).toBe(result.velocity);
      expect(advancePlayer(result, { x: 1, y: 1 }, 1).velocity).toBeGreaterThan(result.velocity);
    });
  });
});
