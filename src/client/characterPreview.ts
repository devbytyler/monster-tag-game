import { Assets, Rectangle, Sprite, Texture } from "pixi.js";
import type { Position } from "../shared/arena";

const SHEETS = import.meta.glob<string>(
  ["./assets/Soldier_{Idle,Walk}.png", "./assets/Blood Monster_A_{Idle,Walk}.png"],
  { eager: true, import: "default", query: "?inline" },
);
const FRAME_SIZE = 100;
// Center the opaque art on the collision position, not the transparent frame.
const ANCHOR_X = { Soldier: 0.5, "Blood Monster_A": 0.52 };

function sliceFrames(sheet: Texture) {
  sheet.source.scaleMode = "nearest";
  return Array.from(
    { length: sheet.width / FRAME_SIZE },
    (_, index) =>
      new Texture({
        source: sheet.source,
        frame: new Rectangle(index * FRAME_SIZE, 0, FRAME_SIZE, FRAME_SIZE),
      }),
  );
}

export async function loadCharacterPreview(name: keyof typeof ANCHOR_X) {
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
  const [idleFrames, walkFrames] = textures.map(sliceFrames);

  return {
    sheets: textures,
    create() {
      const sprite = new Sprite({
        texture: idleFrames[0],
        anchor: { x: ANCHOR_X[name], y: 0.5 },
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
          sprite.scale.x = 1;
          sprite.texture = idleFrames[0];
        },
        update(position: Position, now: number) {
          if (previous) {
            const dx = position.x - previous.x;
            const dy = position.y - previous.y;
            if (Math.abs(dx) + Math.abs(dy) > 0.025) lastMovedAt = now;
            if (Math.abs(dx) > 0.025) sprite.scale.x = Math.sign(dx);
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
