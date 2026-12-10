import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_GAME_CONFIG } from "../shared/game";
import { PLAYER_SPEED } from "../shared/player";
import { choiceOptions } from "../shared/sample";
import { createArenaRenderer } from "./arenaRenderer";
import { enemySkins } from "./enemySkins";

const mocks = vi.hoisted(() => ({
  render: vi.fn(),
  initSource: vi.fn(),
  load: vi.fn(),
}));

vi.mock("pixi.js", () => {
  class Container {
    children: Container[] = [];
    parent: Container | null = null;
    position = { set: vi.fn() };
    addChild(...children: Container[]) {
      for (const child of children) child.parent = this;
      this.children.push(...children);
    }
    removeChild(child: Container) {
      this.children.splice(this.children.indexOf(child), 1);
      child.parent = null;
    }
    destroy() {
      this.parent?.removeChild(this);
    }
  }
  class Graphics extends Container {
    strokes: { from: number[]; to: number[] }[] = [];
    clearCalls = 0;
    from: number[] = [];
    to: number[] = [];
    circle() {
      return this;
    }
    fill() {
      return this;
    }
    stroke() {
      if (this.from.length && this.to.length) this.strokes.push({ from: this.from, to: this.to });
      this.from = [];
      this.to = [];
      return this;
    }
    moveTo(x: number, y: number) {
      this.from = [x, y];
      return this;
    }
    lineTo(x: number, y: number) {
      this.to = [x, y];
      return this;
    }
    clear() {
      this.clearCalls++;
      this.strokes = [];
    }
  }
  class FillGradient {
    destroy() {}
  }
  class Text extends Container {
    text = "";
    width = 8;
    height = 4;
    anchor = { y: 0 };
  }
  return {
    Container,
    Graphics,
    FillGradient,
    Text,
    autoDetectRenderer: async () => ({
      canvas: { className: "", setAttribute: vi.fn() },
      texture: { initSource: mocks.initSource },
      render: mocks.render,
      clear: vi.fn(),
      destroy: vi.fn(),
    }),
  };
});

describe("player trails", () => {
  it("draws behind moving players and clears for respawns and reduced motion", async () => {
    const preference = { matches: false };
    vi.stubGlobal("window", { matchMedia: () => preference });
    const arena = await createArenaRenderer();
    arena.prepareRoster([{ id: "1", name: "Player" }]);
    const player = {
      id: "1",
      name: "Player",
      position: { x: 50, y: 50 },
      velocity: PLAYER_SPEED,
      respawnVersion: 0,
      isLocal: true,
      isCursed: false,
      shielded: false,
    };
    arena.draw(100, [player], [], [], []);
    const stage = mocks.render.mock.lastCall?.[0];
    const trail = stage.children[1].children[0].children[0];
    expect(trail.strokes).toEqual([]);
    arena.draw(133, [{ ...player, position: { x: 55, y: 50 } }], [], [], []);
    expect(trail.strokes).toEqual([]);
    const calls = trail.clearCalls;
    arena.draw(150, [{ ...player, position: { x: 55, y: 50 } }], [], [], []);
    expect(trail.clearCalls).toBe(calls);
    arena.draw(155, [{ ...player, velocity: 300, position: { x: 55, y: 50 } }], [], [], []);
    expect(trail.clearCalls).toBe(calls + 1);
    expect(trail.strokes).toEqual([{ from: [0, 0], to: [-5, 0] }]);
    arena.draw(166, [{ ...player, position: { x: 100, y: 100 }, respawnVersion: 1 }], [], [], []);
    expect(trail.strokes).toEqual([]);
    preference.matches = true;
    arena.draw(199, [{ ...player, position: { x: 105, y: 100 }, respawnVersion: 1 }], [], [], []);
    expect(trail.strokes).toEqual([]);
    const reducedCalls = trail.clearCalls;
    arena.draw(232, [{ ...player, position: { x: 110, y: 100 }, respawnVersion: 1 }], [], [], []);
    expect(trail.clearCalls).toBe(reducedCalls);
    arena.destroy();
  });
});

vi.mock("./characterPreview", async () => {
  const { Container } = await import("pixi.js");
  return {
    loadCharacterPreview: async (name: string) => {
      mocks.load(name);
      return {
        sheets: [{ source: { name } }],
        create: () => ({
          sprite: Object.assign(new Container(), { skin: name }),
          reset: vi.fn(),
          update: vi.fn(),
        }),
        destroy: vi.fn(),
      };
    },
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("enemy skins", () => {
  it("registers a distinct skin for every default enemy choice", () => {
    const names = Array.from(DEFAULT_GAME_CONFIG.enemies).flatMap((entry) => {
      const choice = "kind" in entry && entry.kind === "every" ? entry.value : entry;
      return choiceOptions(choice).map((enemy) => enemy.name);
    });
    expect(names).toHaveLength(9);
    expect(new Set(names)).toEqual(new Set(Object.keys(enemySkins)));
    expect(new Set(Object.values(enemySkins)).size).toBe(9);
  });

  it("warms every skin and selects or replaces it by enemy name", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const arena = await createArenaRenderer();
    arena.prepareRoster([]);
    expect(mocks.load).toHaveBeenCalledTimes(10);
    expect(mocks.initSource).toHaveBeenCalledTimes(10);

    const enemy = (id: string, name: string) => ({ id, name, position: { x: 10, y: 10 } });
    arena.draw(0, [], [enemy("1", "golem-1"), enemy("2", "ogre"), enemy("3", "unknown")], [], []);
    const stage = mocks.render.mock.lastCall?.[0];
    const bodies = () =>
      stage.children[2].children.map((view: { children: { skin?: string }[] }) => view.children[0]);
    expect(bodies().map((body: { skin?: string }) => body.skin)).toEqual([
      "golem-1",
      "ogre",
      undefined,
    ]);
    expect(warn).toHaveBeenCalledOnce();

    arena.draw(1, [], [enemy("1", "goblin"), enemy("3", "unknown")], [], []);
    expect(bodies().map((body: { skin?: string }) => body.skin)).toEqual(["goblin", undefined]);
    expect(warn).toHaveBeenCalledOnce();
    arena.destroy();
  });
});
