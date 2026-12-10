import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_GAME_CONFIG } from "../shared/game";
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
    circle() {
      return this;
    }
    fill() {
      return this;
    }
    stroke() {
      return this;
    }
    clear() {}
  }
  class FillGradient {
    destroy() {}
  }
  class Text extends Container {}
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
