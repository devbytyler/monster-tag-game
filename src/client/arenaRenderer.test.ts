import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_GAME_CONFIG } from "../shared/game";
import { createArenaMods, prepareModDefinitions } from "../shared/mod";
import { PLAYER_SPEED } from "../shared/player";
import { PLAYER_SKINS } from "../shared/playerSkins";
import { choiceOptions } from "../shared/util/sample";
import { createArenaRenderer } from "./arenaRenderer";
import { enemySkins } from "./enemySkins";
import { HealthHearts } from "./HealthHearts";
import { ActiveMods } from "./ActiveMods";
import { getModAppearance } from "./modAppearance";
import { hasAllSeeing } from "./GameCanvas";
import { targetAcquisitions } from "./targetCues";
import { zombies } from "../shared/games";

const mocks = vi.hoisted(() => ({
  render: vi.fn(),
  initSource: vi.fn(),
  load: vi.fn(),
  loadTexture: vi.fn(async (url: string) => ({ source: { url } })),
}));

describe("active mod display", () => {
  it("shows compact stacks and countdown rings with accessible effect details", () => {
    const markup = renderToStaticMarkup(
      createElement(ActiveMods, {
        mods: [
          { name: "haste", velocity: 75, time: 16.1, duration: 20, stacks: 2 },
          { name: "snare", velocity: -50, time: 2, duration: 4, stacks: 1 },
          { name: "shield", shielded: true, time: 5, duration: 10, stacks: 2 },
          { name: "focus", acceleration: 0.5, time: 1, duration: 10, stacks: 1 },
          { name: "invisibility", visible: false, time: 5, duration: 10, stacks: 1 },
          { name: "all-seeing", allSeeing: true, time: 5, duration: 10, stacks: 1 },
          { name: "magnetism", magnetism: 2, time: 5, duration: 10, stacks: 2 },
          { name: "disorientation", reverseControls: true, time: 5, duration: 10, stacks: 1 },
        ],
        onTimerRef: () => {},
      }),
    );
    expect(markup).toContain("2×");
    expect(markup).toContain("Speed +75");
    expect(markup).toContain("Speed -50");
    expect(markup).toContain("Shielded");
    expect(markup).toContain("Acceleration +0.5%");
    expect(markup).toContain("Invisible");
    expect(markup).toContain("Reveals hidden pickups and invisible characters");
    expect(markup).toContain(getModAppearance("all-seeing").sprite);
    expect(markup).toContain("Magnetism +2");
    expect(markup).toContain(getModAppearance("magnetism").sprite);
    expect(markup).toContain("Movement controls reversed");
    expect(markup).toContain(getModAppearance("disorientation").sprite);
    expect(markup).toContain("17 seconds remaining");
    expect(markup).toContain('stroke-dashoffset="0.5"');
    expect(markup).not.toContain(">Speed ");
    expect(markup).not.toContain(">17s");
  });

  it("shows the real mod icon in the HUD even when a mod is marked hidden", () => {
    const markup = renderToStaticMarkup(
      createElement(ActiveMods, {
        mods: [{ name: "haste", velocity: 50, time: 5, duration: 10, stacks: 1, hidden: true }],
        onTimerRef: () => {},
      }),
    );
    expect(markup).toContain(getModAppearance("haste").sprite);
    expect(markup).not.toContain("mystery-box.webp");
  });
});

vi.mock("pixi.js", () => {
  class Container {
    children: Container[] = [];
    parent: Container | null = null;
    scale = {
      x: 1,
      y: 1,
      set(value: number) {
        this.x = value;
        this.y = value;
      },
    };
    position = {
      x: 0,
      y: 0,
      set(x: number, y: number) {
        this.x = x;
        this.y = y;
      },
    };
    alpha = 1;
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
    rectangles: number[][] = [];
    circles: number[][] = [];
    clearCalls = 0;
    from: number[] = [];
    to: number[] = [];
    circle(...coordinates: number[]) {
      this.circles.push(coordinates);
      return this;
    }
    roundRect(...coordinates: number[]) {
      this.rectangles.push(coordinates);
      return this;
    }
    ellipse() {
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
      this.rectangles = [];
      this.circles = [];
      return this;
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
    style: { fill: number | string } = { fill: 0xffffff };
    constructor(options: { text?: string; style?: object }) {
      super();
      this.text = options.text ?? "";
      this.style = { ...this.style, ...options.style };
    }
  }
  class Sprite extends Container {
    constructor(public options: { texture: unknown; tint?: string }) {
      super();
    }
  }
  return {
    Assets: { load: mocks.loadTexture },
    Container,
    Graphics,
    FillGradient,
    Sprite,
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

describe("enemy target cues", () => {
  const player = { id: "one", isCursed: true, visible: true, health: 1 };
  const enemy = { id: "enemy", mods: [] };
  const live = { started: true, matchElapsedMs: 1, players: [player], enemies: [enemy] };
  const eye = { name: "all-seeing", allSeeing: true as const, time: 1, duration: 1, stacks: 1 };

  it("alerts on match start, a new enemy, and a different cursed player", () => {
    expect(targetAcquisitions(null, live)).toEqual([]);
    expect(targetAcquisitions({ ...live, matchElapsedMs: undefined }, live)).toEqual(["enemy"]);
    expect(targetAcquisitions(live, live)).toEqual([]);
    expect(targetAcquisitions({ ...live, level: 1 }, { ...live, level: 2 })).toEqual(["enemy"]);
    expect(
      targetAcquisitions(live, { ...live, enemies: [enemy, { ...enemy, id: "new" }] }),
    ).toEqual(["new"]);
    expect(targetAcquisitions(live, { ...live, players: [{ ...player, id: "two" }] })).toEqual([
      "enemy",
    ]);
  });

  it("alerts only enemies that regain or retain sight of a newly cursed target", () => {
    const hidden = { ...live, players: [{ ...player, visible: false }] };
    const seeing = { ...enemy, id: "seer", mods: [eye] };
    const withSeer = { ...hidden, enemies: [enemy, seeing] };
    expect(targetAcquisitions(live, hidden)).toEqual([]);
    expect(targetAcquisitions(hidden, { ...hidden, enemies: [enemy, seeing] })).toEqual(["seer"]);
    expect(targetAcquisitions(withSeer, { ...live, enemies: [enemy, seeing] })).toEqual(["enemy"]);
    expect(
      targetAcquisitions(withSeer, {
        ...withSeer,
        players: [{ ...player, id: "two", visible: false }],
      }),
    ).toEqual(["seer"]);
    expect(
      targetAcquisitions(withSeer, {
        ...withSeer,
        enemies: [enemy, seeing, { ...enemy, id: "new" }],
      }),
    ).toEqual([]);
    expect(targetAcquisitions(withSeer, { ...withSeer, matchElapsedMs: undefined })).toEqual([]);
  });

  it("draws a brief cue above the visible monster and honors reduced motion", async () => {
    const preference = { matches: false };
    vi.stubGlobal("window", { matchMedia: () => preference });
    const arena = await createArenaRenderer();
    const monster = {
      ...enemy,
      size: 24,
      name: "golem-1",
      visible: true,
      position: { x: 100, y: 100 },
    };
    const cues = new Map([["enemy", 100]]);
    const draw = (time: number, monsters = [monster]) =>
      arena.draw(time, [], monsters, [], [], false, Infinity, cues);
    draw(100);
    const marker = mocks.render.mock.lastCall?.[0].children[3].children[0];
    expect(marker.alert.text).toBe("!!");
    expect(marker.alert.visible).toBe(true);
    const firstY = marker.alert.position.y;
    draw(100, [{ ...monster, size: 48 }]);
    expect(marker.children[0].scale.x).toBe(2);
    expect(marker.alert.position.y).toBe(firstY - 12);
    draw(550);
    expect(marker.alert.position.y).toBeLessThan(firstY);
    preference.matches = true;
    draw(550);
    expect(marker.alert.position.y).toBe(firstY);
    expect(marker.alert.alpha).toBe(1);
    draw(1000);
    expect(marker.alert.visible).toBe(false);
    draw(200, [{ ...monster, visible: false }]);
    expect(mocks.render.mock.lastCall?.[0].children[3].children).toHaveLength(0);
    arena.destroy();
  });
});

describe("collision outlines", () => {
  it("draws the shared enemy footprint and local player radius, updating as they grow", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const arena = await createArenaRenderer();
    const player = {
      id: "local",
      name: "Local",
      isLocal: true,
      isCursed: false,
      shielded: false,
      visible: true,
      size: 24,
      velocity: 100,
      respawnVersion: 0,
      position: { x: 100, y: 120 },
    };
    const enemy = {
      id: "enemy",
      name: "ogre",
      visible: true,
      size: 24,
      position: { x: 200, y: 120 },
    };
    arena.draw(0, [player], [enemy], [], []);
    const stage = mocks.render.mock.lastCall?.[0];
    const enemyBoundary = stage.children[3].children[0].boundary;
    const playerBoundary = stage.children.at(-2);
    expect(enemyBoundary.rectangles).toEqual([
      [-8, -10, 16, 20, 8],
      [-8, -10, 16, 20, 8],
    ]);
    expect(playerBoundary.circles).toEqual([
      [0, 0, 6.5],
      [0, 0, 6.5],
    ]);
    expect(playerBoundary.position).toMatchObject(player.position);
    expect(playerBoundary.visible).toBe(true);

    arena.draw(1, [{ ...player, size: 48 }], [{ ...enemy, size: 96 }], [], []);
    expect(enemyBoundary.rectangles).toEqual([
      [-32, -40, 64, 80, 8],
      [-32, -40, 64, 80, 8],
    ]);
    expect(playerBoundary.circles).toEqual([
      [0, 0, 13],
      [0, 0, 13],
    ]);
    const clearCalls = enemyBoundary.clearCalls;
    arena.draw(2, [{ ...player, size: 48 }], [{ ...enemy, size: 96 }], [], []);
    expect(enemyBoundary.clearCalls).toBe(clearCalls);
    arena.draw(3, [], [{ ...enemy, visible: false }], [], []);
    expect(playerBoundary.visible).toBe(false);
    expect(stage.children[3].children).toHaveLength(0);
    arena.destroy();
  });
});

describe("player trails", () => {
  it("restricts All-Seeing to the living player with the active mod", () => {
    const players = [
      {
        id: "seer",
        health: 1,
        mods: [{ name: "all-seeing", allSeeing: true as const, time: 1, duration: 10, stacks: 1 }],
      },
      { id: "other", health: 1, mods: [] },
    ];
    expect(hasAllSeeing(players, "seer")).toBe(true);
    expect(hasAllSeeing(players, "other")).toBe(false);
    expect(hasAllSeeing(players, "spectator")).toBe(false);
    expect(hasAllSeeing([{ ...players[0], health: 0 }], "seer")).toBe(false);
    expect(hasAllSeeing([{ ...players[0], mods: [] }], "seer")).toBe(false);
  });
  it("reveals hidden pickups and invisible characters only while All-Seeing is active", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const arena = await createArenaRenderer();
    const player = {
      size: 24,
      id: "other",
      name: "Other",
      position: { x: 50, y: 50 },
      velocity: 100,
      respawnVersion: 0,
      isLocal: false,
      isCursed: false,
      shielded: false,
      visible: false,
    };
    const enemy = {
      size: 24,
      id: "enemy",
      name: "golem-1",
      position: { x: 70, y: 70 },
      visible: false,
    };
    const pickup = {
      id: "box",
      name: "life",
      health: 1,
      time: null,
      hidden: true,
      position: { x: 100, y: 100 },
    };
    const draw = (allSeeing: boolean) => arena.draw(0, [player], [enemy], [pickup], [], allSeeing);
    draw(false);
    const stage = mocks.render.mock.lastCall?.[0];
    const icon = () => stage.children[1].children[0].children[1].children[0].options;
    expect(stage.children[2].children).toHaveLength(0);
    expect(stage.children[3].children).toHaveLength(0);
    expect(icon().texture.source.url).toContain("mystery-box.webp");
    draw(true);
    expect(stage.children[2].children).toHaveLength(1);
    expect(stage.children[2].children[0].alpha).toBe(0.45);
    expect(stage.children[3].children).toHaveLength(1);
    expect(stage.children[3].children[0].alpha).toBe(0.45);
    expect(icon().texture.source.url).toBe(getModAppearance("life").sprite);
    expect(icon().width).toBe(15);
    expect(stage.children[1].children[0].children[1].children[1].options).toMatchObject({
      texture: { source: { url: expect.stringContaining("mystery-box.webp") } },
      width: 21,
      height: 21,
      alpha: 0.2,
    });
    arena.draw(1, [player], [{ ...enemy, visible: true }], [pickup], [], true);
    expect(stage.children[3].children[0].alpha).toBe(1);
    draw(false);
    expect(stage.children[2].children).toHaveLength(0);
    expect(stage.children[3].children).toHaveLength(0);
    expect(icon().texture.source.url).toContain("mystery-box.webp");
    expect(icon().width).toBe(21);
    expect(stage.children[1].children[0].children[1].children).toHaveLength(1);
    arena.destroy();
  });
  it("shows only the translucent local player when characters are invisible", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const arena = await createArenaRenderer();
    const player = {
      size: 24,
      id: "local",
      name: "Local",
      position: { x: 50, y: 50 },
      velocity: 100,
      respawnVersion: 0,
      isLocal: true,
      isCursed: true,
      shielded: false,
      visible: false,
    };
    const enemy = {
      size: 24,
      id: "enemy",
      name: "golem-1",
      position: { x: 70, y: 70 },
      visible: false,
    };
    arena.draw(0, [player, { ...player, id: "other", isLocal: false }], [enemy], [], []);
    const stage = mocks.render.mock.lastCall?.[0];
    expect(stage.children[2].children).toHaveLength(1);
    expect(stage.children[2].children[0].alpha).toBe(0.45);
    expect(stage.children[3].children).toHaveLength(0);
    arena.draw(1, [{ ...player, visible: true }], [{ ...enemy, visible: true }], [], []);
    expect(stage.children[2].children[0].alpha).toBe(1);
    expect(stage.children[3].children).toHaveLength(1);
    arena.draw(2, [{ ...player, size: 48 }], [], [], []);
    expect(stage.children[2].children[0].character.scale.x).toBe(2);
    expect(stage.children[2].children[0].shield.scale.x).toBe(2);
    arena.destroy();
  });
  it("colors only the local player's name green", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const arena = await createArenaRenderer();
    const player = {
      size: 24,
      id: "local",
      name: "Local",
      position: { x: 50, y: 50 },
      velocity: 100,
      respawnVersion: 0,
      isLocal: true,
      isCursed: false,
      shielded: false,
      visible: true,
    };
    arena.draw(0, [player, { ...player, id: "other", name: "Other", isLocal: false }], [], [], []);
    const markers = mocks.render.mock.lastCall?.[0].children[2].children;
    expect(markers[0].children.at(-1).style.fill).toBe(0x4ade80);
    expect(markers[1].children.at(-1).style.fill).toBe(0xffffff);
    arena.destroy();
  });
  it("tightens the arena boundary as an enemy approaches the cursed local player", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const arena = await createArenaRenderer();
    const player = {
      size: 24,
      id: "local",
      name: "Local",
      position: { x: 50, y: 50 },
      velocity: 100,
      respawnVersion: 0,
      isLocal: true,
      isCursed: true,
      shielded: false,
      visible: true,
    };
    const draw = (isCursed: boolean, distance: number) =>
      arena.draw(0, [{ ...player, isCursed }], [], [], [], false, distance);
    draw(true, 300);
    const boundary = mocks.render.mock.lastCall?.[0].children.at(-1);
    expect(boundary?.rectangles).toHaveLength(3);
    const farInset = boundary?.rectangles[1][0];
    draw(true, 0);
    const nearInset = boundary?.rectangles[1][0];
    expect(nearInset).toBeGreaterThan(farInset);
    draw(false, 0);
    expect(boundary?.rectangles).toHaveLength(0);
    arena.destroy();
  });
  it("draws behind moving players and clears for respawns and reduced motion", async () => {
    const preference = { matches: false };
    vi.stubGlobal("window", { matchMedia: () => preference });
    const arena = await createArenaRenderer();
    arena.prepareRoster([{ id: "1", name: "Player" }]);
    const player = {
      size: 24,
      visible: true,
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
    const trail = stage.children[2].children[0].children[0];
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
        create: () => {
          const update = vi.fn();
          return {
            sprite: Object.assign(new Container(), { skin: name, update }),
            reset: vi.fn(),
            update,
          };
        },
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

describe("arena background", () => {
  it("warms and draws the catacomb floor and walls beneath gameplay", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const arena = await createArenaRenderer();
    arena.prepareRoster([]);
    const stage = mocks.render.mock.lastCall?.[0];
    expect(stage.children[0].children[0].options).toMatchObject({
      texture: { source: { url: expect.stringContaining("catacomb-arena.webp") } },
      width: 640,
      height: 400,
    });
    arena.destroy();
  });

  it("keeps the arena usable if the background cannot load", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    for (let index = 0; index < 11; index++) {
      mocks.loadTexture.mockImplementationOnce(async (url) => ({ source: { url } }));
    }
    mocks.loadTexture.mockRejectedValueOnce(new Error("load failed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const arena = await createArenaRenderer();
    arena.draw(0, [], [], [], []);
    expect(mocks.render.mock.lastCall?.[0].children[0].children).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(
      "Could not load the arena background; using the plain background.",
      expect.any(Error),
    );
    arena.destroy();
  });
});

describe("enemy skins", () => {
  it("registers distinct skins for default enemies and all zombie variants", () => {
    const names = Array.from(DEFAULT_GAME_CONFIG.enemies).flatMap((entry) => {
      const choice = "kind" in entry && entry.kind === "every" ? entry.value : entry;
      return choiceOptions(choice).map((enemy) => enemy.name);
    });
    expect(names).toHaveLength(9);
    const rounds = zombies()[Symbol.iterator]();
    rounds.next();
    const second = rounds.next();
    if (second.done) throw new Error("Missing zombie round");
    const zombieNames = Array.from(second.value.enemies).flatMap((choice) => {
      const definition = "kind" in choice && choice.kind === "every" ? choice.value : choice;
      return choiceOptions(definition).map((enemy) => enemy.name);
    });
    names.push(...zombieNames);
    expect(new Set(names)).toEqual(new Set(Object.keys(enemySkins)));
    expect(new Set(Object.values(enemySkins)).size).toBe(12);
  });

  it("warms every skin and selects or replaces it by enemy name", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const arena = await createArenaRenderer();
    arena.prepareRoster([]);
    expect(mocks.load).toHaveBeenCalledTimes(23);
    expect(mocks.initSource).toHaveBeenCalledTimes(35);

    const enemy = (id: string, name: string) => ({
      id,
      name,
      size: 24,
      visible: true,
      position: { x: 10, y: 10 },
    });
    arena.draw(0, [], [enemy("1", "golem-1"), enemy("2", "ogre"), enemy("3", "unknown")], [], []);
    const stage = mocks.render.mock.lastCall?.[0];
    const bodies = () =>
      stage.children[3].children.map(
        (view: { children: { children: { skin?: string }[] }[] }) => view.children[0].children[0],
      );
    expect(bodies().map((body: { skin?: string }) => body.skin)).toEqual([
      "golem-1",
      "ogre",
      undefined,
    ]);
    expect(warn).toHaveBeenCalledOnce();

    arena.draw(0, [], [{ ...enemy("1", "golem-1"), shielded: true }], [], []);
    const shieldedMarker = stage.children[3].children[0];
    expect(shieldedMarker.shield.visible).toBe(true);
    arena.draw(0, [], [enemy("1", "golem-1")], [], []);
    expect(shieldedMarker.shield.visible).toBe(false);
    arena.draw(2, [], [{ ...enemy("1", "golem-1"), size: 100 }], [], []);
    expect(shieldedMarker.children[0].children[0].update).toHaveBeenLastCalledWith(
      { x: 10, y: 10 },
      2,
      100,
    );

    arena.draw(
      1,
      [],
      [enemy("1", "zombie-1"), enemy("2", "zombie-2"), enemy("3", "zombie-3")],
      [],
      [],
    );
    expect(bodies().map((body: { skin?: string }) => body.skin)).toEqual([
      "zombie-1",
      "zombie-2",
      "zombie-3",
    ]);
    expect(warn).toHaveBeenCalledOnce();

    arena.draw(2, [], [enemy("1", "goblin"), enemy("3", "unknown")], [], []);
    expect(bodies().map((body: { skin?: string }) => body.skin)).toEqual(["goblin", undefined]);
    expect(warn).toHaveBeenCalledOnce();
    arena.destroy();
  });
});

describe("player skins", () => {
  it("preloads every skin and replaces a player's sprite for the next match", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const arena = await createArenaRenderer();
    for (const skin of PLAYER_SKINS) {
      expect(mocks.load).toHaveBeenCalledWith(skin);
      expect(mocks.initSource).toHaveBeenCalledWith({ name: skin });
    }
    arena.prepareRoster([{ id: "one", name: "One" }]);
    const player = {
      size: 24,
      id: "one",
      name: "One",
      skin: "valkyrie-3" as const,
      isLocal: true,
      isCursed: true,
      shielded: true,
      visible: true,
      position: { x: 50, y: 50 },
      velocity: PLAYER_SPEED,
      respawnVersion: 0,
    };
    arena.draw(0, [player], [], [], []);
    const marker = mocks.render.mock.lastCall?.[0].children[2].children[0];
    const firstSprite = marker.preview.sprite;
    expect(firstSprite.skin).toBe("valkyrie-3");
    expect(marker.body.visible).toBe(false);
    expect(marker.shield.visible).toBe(true);
    expect(marker.curse.container.visible).toBe(true);
    arena.draw(33, [{ ...player, respawnVersion: 1 }], [], [], []);
    expect(marker.preview.sprite).toBe(firstSprite);
    arena.draw(66, [{ ...player, skin: "dark-oracle-3" }], [], [], []);
    expect(marker.preview.sprite.skin).toBe("dark-oracle-3");
    expect(firstSprite.parent).toBeNull();
    expect(marker.preview.sprite.parent.children).toHaveLength(2);
    expect(marker.label.text).toBe("One");
    arena.destroy();
  });
});

describe("potion pickups", () => {
  it("reveals collected mystery pickups and fades the icon and name", async () => {
    const preference = { matches: false };
    vi.stubGlobal("window", { matchMedia: () => preference });
    const arena = await createArenaRenderer();
    const cue = {
      id: "box",
      name: "haste",
      position: { x: 100, y: 100 },
      startedAt: 0,
      expiresAt: 1000,
    };
    const player = {
      size: 24,
      id: "player",
      name: "Player",
      position: { x: 120, y: 100 },
      velocity: 100,
      respawnVersion: 0,
      isLocal: false,
      isCursed: false,
      shielded: false,
      visible: true,
    };
    const draw = (time: number) =>
      arena.draw(time, [player], [], [], [], false, Infinity, undefined, [cue]);
    draw(0);
    const marker = mocks.render.mock.lastCall?.[0].children[4].children[0];
    expect(marker.children[0].children[0].options.texture.source.url).toBe(
      getModAppearance("haste").sprite,
    );
    expect(marker.label.text).toBe("haste");
    expect(marker.label.style).toEqual(
      mocks.render.mock.lastCall?.[0].children[2].children[0].label.style,
    );
    expect(marker.position.y).toBe(100);
    draw(500);
    expect(marker.position.y).toBe(100);
    expect(marker.alpha).toBe(0.5);
    preference.matches = true;
    draw(500);
    expect(marker.position.y).toBe(100);
    expect(marker.alpha).toBe(1);
    draw(1000);
    expect(mocks.render.mock.lastCall?.[0].children[4].children).toHaveLength(0);
    arena.destroy();
  });

  it("warms both hidden and visible appearances for chance-based pickups", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const arena = await createArenaRenderer();
    arena.prepareRoster([]);
    const markers = mocks.render.mock.lastCall?.[0].children[1].children;
    const sprites = markers.map(
      (marker: {
        children: { children: { options?: { texture?: { source?: { url?: string } } } }[] }[];
      }) => marker.children[1].children[0].options?.texture?.source?.url,
    );
    expect(sprites).toContain(getModAppearance("disorientation").sprite);
    expect(sprites).toContain(getModAppearance("disorientation", true).sprite);
    expect(sprites).toContain(getModAppearance("all-seeing").sprite);
    arena.destroy();
  });

  it("adds a soft shadow without bobbing every pickup", async () => {
    const motionPreference = { matches: false };
    vi.stubGlobal("window", { matchMedia: () => motionPreference });
    const arena = await createArenaRenderer();
    const pickups = createArenaMods(DEFAULT_GAME_CONFIG.mods, () => 0.5, true).map((mod, index) =>
      Object.assign({}, mod, {
        id: `pickup-${index}`,
        position: { x: 20 + index, y: 30 },
      }),
    );

    arena.draw(540, [], [], pickups, []);
    let markers = mocks.render.mock.lastCall?.[0].children[1].children;
    expect(markers).toHaveLength(pickups.length);
    for (const marker of markers) {
      expect(marker.children[0].alpha).toBe(0.24);
      expect(marker.children[1].position.y).toBe(0);
    }

    motionPreference.matches = true;
    arena.draw(800, [], [], pickups, []);
    markers = mocks.render.mock.lastCall?.[0].children[1].children;
    for (const marker of markers) {
      expect(marker.children[1].position.y).toBeCloseTo(0);
      expect(marker.children[0].alpha).toBe(0.24);
    }
    arena.destroy();
  });

  it("shows a translucent box over revealed contents, including potion fallbacks", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const arena = await createArenaRenderer();
    const pickup = {
      id: "pickup",
      name: "unknown",
      velocity: 50,
      time: 10,
      position: { x: 100, y: 100 },
    };
    const marker = () => mocks.render.mock.lastCall?.[0].children[1].children[0].children[1];
    arena.draw(0, [], [], [pickup], [], true);
    expect(marker().children).toHaveLength(2);
    arena.draw(1, [], [], [{ ...pickup, hidden: true }], [], true);
    expect(marker().children).toHaveLength(3);
    expect(marker().children[0].options.texture.source.url).toContain("potion-tint");
    expect(marker().children[1].options.texture.source.url).toContain("potion-base");
    expect(marker().children[2].options).toMatchObject({
      texture: { source: { url: expect.stringContaining("mystery-box.webp") } },
      alpha: 0.2,
    });
    arena.draw(2, [], [], [pickup], [], true);
    expect(marker().children).toHaveLength(2);
    arena.draw(3, [], [], [{ ...pickup, hidden: true }], [], false);
    expect(marker().children).toHaveLength(1);
    expect(marker().children[0].options.texture.source.url).toContain("mystery-box.webp");
    arena.destroy();
  });

  it("keeps a box-shaped cue if mystery box artwork cannot load", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    for (let index = 0; index < 9; index++) {
      mocks.loadTexture.mockImplementationOnce(async (url) => ({ source: { url } }));
    }
    mocks.loadTexture.mockRejectedValueOnce(new Error("load failed"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const arena = await createArenaRenderer();
    arena.draw(
      0,
      [],
      [],
      [
        {
          id: "box",
          name: "life",
          health: 1,
          time: null,
          hidden: true,
          position: { x: 100, y: 100 },
        },
      ],
      [],
      true,
    );
    const marker = mocks.render.mock.lastCall?.[0].children[1].children[0].children[1];
    expect(marker.children[0].options.texture.source.url).toBe(getModAppearance("life").sprite);
    expect(marker.children[1].rectangles).toEqual([[-10.5, -10.5, 21, 21, 3]]);
    arena.destroy();
  });

  it("renders magnetism artwork for current and already-spawned pickups", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const definition = prepareModDefinitions(DEFAULT_GAME_CONFIG.mods).all.find(
      (mod) => mod.name === "magnetism",
    );
    if (!definition) throw new Error("Missing magnetism pickup definition");
    const arena = await createArenaRenderer();
    const pickup = { ...definition, hidden: false, id: "pickup", position: { x: 100, y: 100 } };
    const icon = () =>
      mocks.render.mock.lastCall?.[0].children[1].children[0].children[1].children[0].options;
    arena.draw(0, [], [], [pickup], []);
    expect(icon().texture.source.url).toContain("magnet.webp");
    arena.draw(1, [], [], [{ ...pickup, name: "magnet" }], []);
    expect(icon().texture.source.url).toContain("magnet.webp");
    arena.draw(2, [], [], [{ ...pickup, name: "magnet", hidden: true }], []);
    expect(icon().texture.source.url).toContain("mystery-box.webp");
    arena.destroy();
  });

  it("warms pickup artwork and uses sprites or tinted potions by mod name", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const arena = await createArenaRenderer();
    arena.prepareRoster([]);
    expect(mocks.loadTexture).toHaveBeenCalledTimes(12);
    const mods = ["haste", "snare", "life", "shield", "other"].map((name) => ({
      id: name,
      name,
      position: { x: 10, y: 10 },
      velocity: 50,
      time: 10,
    }));
    arena.draw(
      0,
      [],
      [],
      [
        ...mods,
        {
          id: "invisibility",
          name: "invisibility",
          visible: false,
          time: 10,
          position: { x: 10, y: 10 },
        },
        { ...mods[0], id: "mystery-haste", hidden: true },
        {
          id: "mystery-life",
          name: "life",
          health: 1,
          time: null,
          hidden: true,
          position: { x: 10, y: 10 },
        },
        { ...mods[0], id: "visible-haste", hidden: false },
        { id: "magnet", name: "magnetism", magnetism: 1, time: 10, position: { x: 10, y: 10 } },
        {
          id: "mushroom",
          name: "disorientation",
          reverseControls: true,
          time: 10,
          position: { x: 10, y: 10 },
        },
      ],
      [],
    );
    const stage = mocks.render.mock.lastCall?.[0];
    const markers = stage.children[1].children;
    expect(markers[4].children[1].children).toHaveLength(2);
    expect(markers[4].children[1].children[0].options).toMatchObject({
      tint: getModAppearance("other").color,
      texture: { source: { url: expect.stringContaining("potion-tint") } },
    });
    expect(markers[4].children[1].children[1].options).toMatchObject({
      texture: { source: { url: expect.stringContaining("potion-base") } },
    });
    for (const [index, name] of [
      [0, "haste"],
      [1, "snare"],
      [2, "life"],
      [3, "shield"],
      [5, "invisibility"],
    ] as const) {
      expect(markers[index].children[1].children).toHaveLength(1);
      expect(markers[index].children[1].children[0].options).toMatchObject({
        texture: { source: { url: getModAppearance(name).sprite } },
      });
      expect(markers[index].children[1].children[0].options.tint).toBeUndefined();
    }
    expect(getModAppearance("haste").sprite).toContain("haste.webp");
    expect(getModAppearance("snare").sprite).toContain("snare.webp");
    expect(markers[2].children[1].children[0].options.width).toBeLessThan(
      markers[3].children[1].children[0].options.width,
    );
    expect(markers[5].children[1].children[0].options.width).toBe(
      markers[0].children[1].children[0].options.width,
    );
    expect(markers[5].children[1].children[0].options.height).toBe(
      markers[0].children[1].children[0].options.height,
    );
    for (const index of [6, 7]) {
      expect(markers[index].children[1].children[0].options).toMatchObject({
        texture: { source: { url: expect.stringContaining("mystery-box.webp") } },
        width: 21,
        height: 21,
      });
    }
    expect(markers[8].children[1].children[0].options.texture.source.url).toBe(
      getModAppearance("haste").sprite,
    );
    expect(markers[9].children[1].children[0].options.texture.source.url).toBe(
      getModAppearance("magnetism").sprite,
    );
    expect(markers[10].children[1].children[0].options.texture.source.url).toBe(
      getModAppearance("disorientation").sprite,
    );
    arena.destroy();
  });

  describe("health hearts", () => {
    it("shows a single heart and a badge for multiple health points", () => {
      const markup = renderToStaticMarkup(createElement(HealthHearts, { health: 2 }));
      expect(markup.match(/<img /g)).toHaveLength(1);
      expect(markup).toContain('aria-label="Health: 2"');
      expect(markup).toContain("2×");
      expect(renderToStaticMarkup(createElement(HealthHearts, { health: 1 }))).not.toContain("×");
    });

    it("shows exact fractional health in the badge", () => {
      const markup = renderToStaticMarkup(createElement(HealthHearts, { health: 2.5 }));
      expect(markup.match(/<img /g)).toHaveLength(1);
      expect(markup).toContain('aria-label="Health: 2.5"');
      expect(markup).toContain("2.5×");
      const partial = renderToStaticMarkup(createElement(HealthHearts, { health: 0.5 }));
      expect(partial).toContain("clip-path:inset(0 50% 0 0)");
      expect(partial).toContain("0.5×");
    });

    it("keeps very large health values visible without rendering an unbounded number of hearts", () => {
      const markup = renderToStaticMarkup(createElement(HealthHearts, { health: 1000 }));
      expect(markup.match(/<img /g)).toHaveLength(1);
      expect(markup).toContain("1000×");
      expect(markup).toContain('aria-label="Health: 1000"');
    });
  });

  it("falls back to colored markers when artwork cannot load", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    mocks.loadTexture.mockRejectedValueOnce(new Error("load failed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const arena = await createArenaRenderer();
    arena.draw(
      0,
      [],
      [],
      [{ id: "1", name: "other", position: { x: 10, y: 10 }, velocity: 50, time: 10 }],
      [],
    );
    const stage = mocks.render.mock.lastCall?.[0];
    expect(stage.children[1].children[0].children[1].children).toHaveLength(2);
    expect(warn).toHaveBeenCalledWith(
      "Could not load potion artwork; using pickup markers.",
      expect.any(Error),
    );
    arena.destroy();
  });

  it("falls back to the potion when a pickup sprite cannot load", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    mocks.loadTexture
      .mockImplementationOnce(async (url) => ({ source: { url } }))
      .mockImplementationOnce(async (url) => ({ source: { url } }))
      .mockRejectedValueOnce(new Error("load failed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const arena = await createArenaRenderer();
    arena.draw(
      0,
      [],
      [],
      [{ id: "1", name: "life", position: { x: 10, y: 10 }, health: 1, time: null }],
      [],
    );
    const marker = mocks.render.mock.lastCall?.[0].children[1].children[0].children[1];
    expect(marker.children).toHaveLength(2);
    expect(marker.children[0].options.tint).toBe(getModAppearance("life").color);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("Could not load pickup artwork"),
      expect.any(Error),
    );
    arena.destroy();
  });

  it("uses a generic fallback when mystery box artwork cannot load", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    for (let index = 0; index < 9; index++) {
      mocks.loadTexture.mockImplementationOnce(async (url) => ({ source: { url } }));
    }
    mocks.loadTexture.mockRejectedValueOnce(new Error("load failed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const arena = await createArenaRenderer();
    arena.draw(
      0,
      [],
      [],
      [
        {
          id: "1",
          name: "haste",
          velocity: 50,
          time: 10,
          hidden: true,
          position: { x: 10, y: 10 },
        },
      ],
      [],
    );
    const marker = mocks.render.mock.lastCall?.[0].children[1].children[0].children[1];
    expect(marker.children).toHaveLength(2);
    expect(marker.children[0].options.tint).toBe(getModAppearance("unknown").color);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("mystery-box.webp"),
      expect.any(Error),
    );
    arena.destroy();
  });
});
