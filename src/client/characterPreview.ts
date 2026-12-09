import { Assets, Rectangle, Sprite, Texture } from "pixi.js";
import type { Position } from "../shared/arena";
import golemSheet from "./assets/Golem_1.webp?no-inline";

const SHEETS = import.meta.glob<string>(
  ["./assets/Soldier_{Idle,Walk}.png", "./assets/Blood Monster_A_{Idle,Walk}.png"],
  { eager: true, import: "default", query: "?inline" },
);
const FRAME_SIZE = 100;
const GOLEM_FRAME_SIZE = 48;
const GOLEM_IDLE_FRAMES = 9;
const GOLEM_WALK_FRAMES = 8;
// Center the opaque art on the collision position, not the transparent frame.
const ANCHOR_X = { Soldier: 0.5, "Blood Monster_A": 0.52 };

function sliceFrames(sheet: Texture, size: number) {
  sheet.source.scaleMode = "nearest";
  return Array.from(
    { length: sheet.width / size },
    (_, index) =>
      new Texture({
        source: sheet.source,
        frame: new Rectangle(index * size, 0, size, size),
      }),
  );
}

function createPreview(
  sheets: Texture[],
  idleFrames: Texture[],
  walkFrames: Texture[],
  anchorX: number,
  scale = 1,
) {
  return {
    sheets,
    create() {
      const sprite = new Sprite({
        texture: idleFrames[0],
        anchor: { x: anchorX, y: 0.5 },
        scale,
      });
      let previous: Position | undefined;
      let lastMovedAt = -Infinity;
      let startedAt: number | undefined;
      let wasWalking = false;

      return {
        sprite,
        reset() {
          previous = undefined;
          lastMovedAt = -Infinity;
          startedAt = undefined;
          wasWalking = false;
          sprite.scale.x = scale;
          sprite.texture = idleFrames[0];
        },
        update(position: Position, now: number) {
          if (previous) {
            const dx = position.x - previous.x;
            const dy = position.y - previous.y;
            if (Math.abs(dx) + Math.abs(dy) > 0.025) lastMovedAt = now;
            if (Math.abs(dx) > 0.025) sprite.scale.x = Math.sign(dx) * scale;
          }
          previous = position;

          const walking = now - lastMovedAt < 85;
          if (startedAt === undefined || walking !== wasWalking) startedAt = now;
          wasWalking = walking;
          const frames = walking ? walkFrames : idleFrames;
          const frame = Math.floor((now - startedAt) / (walking ? 85 : 140)) % frames.length;
          sprite.texture = frames[frame];
        },
      };
    },
    destroy() {
      for (const frame of [...idleFrames, ...walkFrames]) frame.destroy();
    },
  };
}

export async function loadCharacterPreview(name: keyof typeof ANCHOR_X | "Golem_1") {
  if (name === "Golem_1") {
    const sheet = await Assets.load<Texture>(golemSheet);
    if (
      sheet.height !== GOLEM_FRAME_SIZE ||
      sheet.width !== GOLEM_FRAME_SIZE * (GOLEM_IDLE_FRAMES + GOLEM_WALK_FRAMES)
    ) {
      throw new Error("Golem_1 sheet must contain 9 idle and 8 walking frames of 48×48 pixels.");
    }
    const frames = sliceFrames(sheet, GOLEM_FRAME_SIZE);
    return createPreview(
      [sheet],
      frames.slice(0, GOLEM_IDLE_FRAMES),
      frames.slice(GOLEM_IDLE_FRAMES),
      0.5,
      0.5,
    );
  }

  const idleSheet = SHEETS[`./assets/${name}_Idle.png`];
  const walkSheet = SHEETS[`./assets/${name}_Walk.png`];
  if (!idleSheet && !walkSheet) return null;
  if (!idleSheet || !walkSheet) throw new Error(`The ${name} preview needs both sprite sheets.`);

  const textures = await Promise.all(
    [idleSheet, walkSheet].map((url) => Assets.load<Texture>(url)),
  );
  if (
    textures.some(
      (sheet) =>
        sheet.height !== FRAME_SIZE || sheet.width < FRAME_SIZE || sheet.width % FRAME_SIZE !== 0,
    )
  ) {
    throw new Error(`${name} sheets must contain one row of 100×100 frames.`);
  }
  const [idleFrames, walkFrames] = textures.map((sheet) => sliceFrames(sheet, FRAME_SIZE));
  return createPreview(textures, idleFrames, walkFrames, ANCHOR_X[name]);
}
