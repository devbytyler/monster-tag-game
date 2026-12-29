import { afterEach, expect, it, vi } from "vitest";
import type { RoomState } from "../shared/protocol";
import { GameCanvas } from "./GameCanvas";
import { createSnapshotBuffer } from "./snapshotBuffer";

const hooks = vi.hoisted(() => ({
  effects: [] as (() => void | (() => void))[],
  refs: [] as { current: unknown }[],
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useEffect: (effect: () => void | (() => void)) => hooks.effects.push(effect),
  useRef: () => hooks.refs.shift(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  hooks.effects.length = 0;
  hooks.refs.length = 0;
});

it("fills immediately on distinct taps, drains locally and sends only a completed escape", () => {
  const listeners = new Map<string, EventListener>();
  const snare = { hidden: true };
  const meter = { value: 0 };
  hooks.refs.push(
    { current: null },
    { current: snare },
    { current: meter },
    { current: { progress: 0, updatedAt: 0, notified: false } },
  );
  let now = 0;
  vi.stubGlobal("performance", { now: () => now });
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("window", {
    addEventListener: (name: string, listener: EventListener) => listeners.set(name, listener),
    removeEventListener: (name: string) => listeners.delete(name),
  });
  vi.stubGlobal("document", {
    hidden: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const snapshot = createSnapshotBuffer<RoomState>(false);
  const room: RoomState = {
    type: "room_state",
    gameMode: "zombies",
    started: true,
    connections: 1,
    enemies: [],
    arenaMods: [],
    players: [
      {
        id: "one",
        name: "One",
        ready: true,
        isCursed: true,
        size: 24,
        health: 1,
        velocity: 100,
        acceleration: 0,
        magnetism: 0,
        visible: true,
        mods: [],
        respawnVersion: 0,
        stamina: 100,
        exhaustion: 0,
        movementSpeed: 0,
        position: { x: 100, y: 100 },
        ensnared: "snare-1",
      },
    ],
  };
  snapshot.push(room, 0);
  const escape = vi.fn().mockReturnValue(true);
  const input = vi.fn();
  GameCanvas({
    renderer: null,
    renderFailed: false,
    impactCues: { current: [] },
    collectionCues: { current: [] },
    targetCues: { current: new Map() },
    snapshot,
    currentPlayerId: "one",
    enabled: true,
    smoothing: false,
    arenaStartId: undefined,
    onArenaDrawn: vi.fn(),
    onInputChange: input,
    onEscapeSnare: escape,
  });
  const cleanups = hooks.effects.map((effect) => effect());
  const key = (type: string, repeat = false) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { code: "Space", repeat });
    listeners.get(type)?.(event);
    return event;
  };
  expect(key("keydown").defaultPrevented).toBe(true);
  expect(meter.value).toBe(20);
  key("keydown", true);
  key("keydown");
  expect(meter.value).toBe(20);
  expect(escape).not.toHaveBeenCalled();
  key("keyup");
  key("keydown");
  expect(meter.value).toBe(40);
  expect(input).not.toHaveBeenCalled();
  frame?.(0);
  expect(snare.hidden).toBe(false);
  expect(meter.value).toBe(40);
  now = 500;
  frame?.(now);
  expect(meter.value).toBe(32.5);
  // Repeated snapshots and React effect restarts must not overwrite local progress.
  snapshot.push({ ...room }, 500);
  cleanups[1]?.();
  cleanups[1] = hooks.effects[1]();
  now = 600;
  frame?.(now);
  expect(meter.value).toBe(31);
  for (let tap = 0; tap < 4; tap++) {
    key("keyup");
    key("keydown");
  }
  expect(meter.value).toBe(100);
  expect(snare.hidden).toBe(true);
  expect(escape).toHaveBeenCalledExactlyOnceWith("snare-1");
  cleanups[1]?.();
  cleanups[1] = hooks.effects[1]();
  now = 700;
  frame?.(now);
  key("keyup");
  key("keydown");
  expect(meter.value).toBe(100);
  expect(snare.hidden).toBe(true);
  expect(escape).toHaveBeenCalledTimes(1);
  snapshot.push({ ...room, players: [{ ...room.players[0], ensnared: "snare-2" }] }, 800);
  now = 800;
  frame?.(now);
  expect(meter.value).toBe(0);
  expect(snare.hidden).toBe(false);
  for (let tap = 0; tap < 6; tap++) {
    now += 2000;
    key("keyup");
    key("keydown");
    expect(meter.value).toBe(20);
  }
  expect(escape).toHaveBeenCalledTimes(1);
  now += 2000;
  frame?.(now);
  expect(meter.value).toBe(0);
  snapshot.push({ ...room, players: [{ ...room.players[0], ensnared: undefined }] }, now);
  frame?.(now);
  expect(snare.hidden).toBe(true);
  key("keyup");
  key("keydown");
  expect(escape).toHaveBeenCalledTimes(1);
  snapshot.push({ ...room, players: [{ ...room.players[0], health: 0 }] }, now);
  key("keydown");
  expect(escape).toHaveBeenCalledTimes(1);
  for (const cleanup of cleanups) cleanup?.();
  expect(listeners.size).toBe(0);
});
