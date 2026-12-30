import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadCharacterPreview } from "./characterPreview";

const mocks = vi.hoisted(() => ({ load: vi.fn() }));

vi.mock("pixi.js", () => {
  class ImageSource {
    scaleMode = "nearest";
    destroyed = false;
    constructor(
      public options: { resource: object; width: number; height: number; alphaMode: string },
    ) {}
    destroy() {
      this.destroyed = true;
    }
  }
  class Rectangle {
    constructor(
      public x: number,
      public y: number,
      public width: number,
      public height: number,
    ) {}
  }
  class Texture {
    source: ImageSource;
    frame?: Rectangle;
    width: number;
    constructor(options: { source: ImageSource; frame?: Rectangle }) {
      this.source = options.source;
      this.frame = options.frame;
      this.width = options.frame?.width ?? options.source.options.width;
    }
    destroy(source = false) {
      if (source) this.source.destroy();
    }
  }
  class Sprite {
    texture: Texture;
    scale: { x: number; y: number };
    constructor(options: { texture: Texture; scale: number }) {
      this.texture = options.texture;
      this.scale = { x: options.scale, y: options.scale };
    }
  }
  return { Assets: { load: mocks.load }, ImageSource, Rectangle, Sprite, Texture };
});

beforeEach(() => {
  mocks.load.mockReset();
  mocks.load.mockResolvedValue({
    width: 816,
    height: 48,
    source: { resource: {}, alphaMode: "premultiply-alpha-on-upload", scaleMode: "linear" },
  });
});

describe("character previews", () => {
  it("smooths only enlarged enemies without changing another instance or its animation", async () => {
    const preview = await loadCharacterPreview("ogre");
    if (!preview) throw new Error("Missing enemy preview");
    const small = preview.create();
    const large = preview.create();
    const nearest = preview.sheets[0].source;
    const smooth = preview.sheets[1].source;
    expect(nearest.scaleMode).toBe("nearest");
    expect(smooth.scaleMode).toBe("linear");

    small.update({ x: 100, y: 100 }, 0, 24);
    large.update({ x: 100, y: 100 }, 0, 100);
    expect(small.sprite.texture.source).toBe(nearest);
    expect(large.sprite.texture.source).toBe(smooth);
    large.update({ x: 101, y: 100 }, 100, 100);
    expect(large.sprite.texture.source).toBe(smooth);
    expect(large.sprite.texture.frame.x).toBe(9 * 48);
    large.update({ x: 101, y: 100 }, 200, 24);
    expect(large.sprite.texture.source).toBe(nearest);
    expect(small.sprite.texture.source).toBe(nearest);
    large.reset();
    expect(large.sprite.texture.source).toBe(nearest);
    preview.destroy();
    expect(smooth.destroyed).toBe(true);
  });

  it("keeps player artwork using the existing pixel filter", async () => {
    const preview = await loadCharacterPreview("fallen-angel-1");
    if (!preview) throw new Error("Missing player preview");
    const character = preview.create();
    character.update({ x: 100, y: 100 }, 0, 100);
    expect(preview.sheets).toHaveLength(1);
    expect(character.sprite.texture.source.scaleMode).toBe("nearest");
    preview.destroy();
  });
});
