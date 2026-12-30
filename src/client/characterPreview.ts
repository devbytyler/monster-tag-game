import { Assets, ImageSource, Rectangle, Sprite, Texture } from "pixi.js";
import type { Position } from "../shared/arena";
import { DEFAULT_CHARACTER_SIZE } from "../shared/character";
import { enemySkins } from "./enemySkins";
import { playerSkins } from "./playerSkins";

const SHEETS = import.meta.glob<string>("./assets/Soldier_{Idle,Walk}.png", {
  eager: true,
  import: "default",
  query: "?inline",
});
const FRAME_SIZE = 100;
const CHIBI_FRAME_SIZE = 48;
const CHIBI_IDLE_FRAMES = 9;
const CHIBI_WALK_FRAMES = 8;
const skins = { ...enemySkins, ...playerSkins };

function sliceFrames(sheet: Texture, size: number, smooth = false) {
  sheet.source.scaleMode = smooth ? "linear" : "nearest";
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
  smoothSheet?: Texture,
  smoothFrames?: Texture[],
) {
  const smoothIdleFrames = smoothFrames?.slice(0, CHIBI_IDLE_FRAMES);
  const smoothWalkFrames = smoothFrames?.slice(CHIBI_IDLE_FRAMES);
  return {
    sheets: smoothSheet ? [...sheets, smoothSheet] : sheets,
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
        update(position: Position, now: number, size = DEFAULT_CHARACTER_SIZE) {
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
          const frames = walking
            ? size > CHIBI_FRAME_SIZE && smoothWalkFrames
              ? smoothWalkFrames
              : walkFrames
            : size > CHIBI_FRAME_SIZE && smoothIdleFrames
              ? smoothIdleFrames
              : idleFrames;
          const frame = Math.floor((now - startedAt) / (walking ? 85 : 140)) % frames.length;
          sprite.texture = frames[frame];
        },
      };
    },
    destroy() {
      for (const frame of [...idleFrames, ...walkFrames]) frame.destroy();
      for (const frame of smoothFrames ?? []) frame.destroy();
      smoothSheet?.destroy(true);
    },
  };
}

export async function loadCharacterPreview(name: "Soldier" | keyof typeof skins) {
  if (name !== "Soldier") {
    const sheet = await Assets.load<Texture>(skins[name]);
    if (
      sheet.height !== CHIBI_FRAME_SIZE ||
      sheet.width !== CHIBI_FRAME_SIZE * (CHIBI_IDLE_FRAMES + CHIBI_WALK_FRAMES)
    ) {
      throw new Error(`${name} sheet must contain 9 idle and 8 walking frames of 48×48 pixels.`);
    }
    const frames = sliceFrames(sheet, CHIBI_FRAME_SIZE);
    const smoothSheet =
      name in enemySkins
        ? new Texture({
            source: new ImageSource({
              resource: sheet.source.resource,
              width: sheet.width,
              height: sheet.height,
              alphaMode: sheet.source.alphaMode,
            }),
          })
        : undefined;
    const smoothFrames = smoothSheet ? sliceFrames(smoothSheet, CHIBI_FRAME_SIZE, true) : undefined;
    return createPreview(
      [sheet],
      frames.slice(0, CHIBI_IDLE_FRAMES),
      frames.slice(CHIBI_IDLE_FRAMES),
      0.5,
      0.5,
      smoothSheet,
      smoothFrames,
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
  return createPreview(textures, idleFrames, walkFrames, 0.5);
}
