import type { Graphics } from "pixi.js";
import { ARENA_HEIGHT, ARENA_SIDE_WALL, ARENA_TILE_WALL, ARENA_WIDTH } from "../shared/arena";

const CORNER_RADIUS = 12;
const CORNER_STEPS = 6;
const DASH = 8;
const GAP = 5;

function roundedOutline(x: number, y: number, width: number, height: number) {
  const right = x + width - CORNER_RADIUS;
  const bottom = y + height - CORNER_RADIUS;
  const left = x + CORNER_RADIUS;
  const top = y + CORNER_RADIUS;
  const points = [
    [right, top],
    [right, bottom],
    [left, bottom],
    [left, top],
  ].flatMap(([cx, cy], corner) =>
    Array.from({ length: CORNER_STEPS + 1 }, (_, step) => {
      const angle = (corner - 1 + step / CORNER_STEPS) * (Math.PI / 2);
      return { x: cx + CORNER_RADIUS * Math.cos(angle), y: cy + CORNER_RADIUS * Math.sin(angle) };
    }),
  );
  return [...points, points[0]];
}

function traceDashes(graphics: Graphics, points: { x: number; y: number }[]) {
  let travelled = 0;
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1];
    const to = points[index];
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const at = (distance: number) => ({
      x: from.x + ((to.x - from.x) * distance) / length,
      y: from.y + ((to.y - from.y) * distance) / length,
    });
    // Dashes carry across segments so the pattern flows around the corners.
    for (
      let start = -(travelled % (DASH + GAP));
      length > 0 && start < length;
      start += DASH + GAP
    ) {
      const end = Math.min(length, start + DASH);
      if (end <= 0) continue;
      const a = at(Math.max(0, start));
      const b = at(end);
      graphics.moveTo(a.x, a.y).lineTo(b.x, b.y);
    }
    travelled += length;
  }
}

/**
 * Redraws the closing walls: a translucent overlay with a dashed edge around the playable area.
 *
 * @example
 * drawWalls(graphics, 40); // walls have closed in by 40 arena units
 */
export function drawWalls(graphics: Graphics, inset: number) {
  graphics.clear();
  if (inset <= 0) return;
  const x = ARENA_SIDE_WALL + inset;
  const y = ARENA_TILE_WALL + inset;
  const width = ARENA_WIDTH - 2 * x;
  const height = ARENA_HEIGHT - 2 * y;
  graphics
    .rect(0, 0, ARENA_WIDTH, ARENA_HEIGHT)
    .fill({ color: 0x09090b, alpha: 0.65 })
    .roundRect(x, y, width, height, CORNER_RADIUS)
    .cut();
  traceDashes(graphics, roundedOutline(x, y, width, height));
  graphics.stroke({ color: 0xef4444, width: 2 });
}
