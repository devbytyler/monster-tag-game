import type { Position } from "../shared/arena";
import { PLAYER_SPEED } from "../shared/player";

const MAX_LENGTH = 64;
const MAX_POINTS = 64;
const STOP_DELAY_MS = 120;
const MAX_FRAME_GAP_MS = 250;
const EMPTY_PATH: readonly Position[] = [];

function createTrailPath(points: readonly Position[], length: number): readonly Position[] {
  const nextPath: Position[] = [];
  let remaining = length;
  for (let index = points.length - 1; index > 0 && remaining > 0; index--) {
    const from = points[index];
    const to = points[index - 1];
    const segment = Math.hypot(to.x - from.x, to.y - from.y);
    if (segment === 0) continue;
    if (nextPath.length === 0) nextPath.push(from);
    const fraction = Math.min(1, remaining / segment);
    nextPath.push(
      fraction === 1
        ? to
        : { x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction },
    );
    remaining -= segment * fraction;
  }
  return nextPath.length ? nextPath : EMPTY_PATH;
}

/**
 * Tracks a short visual path, resetting across respawns and pauses.
 *
 * @example
 * const trail = createVelocityTrail();
 * trail.update({ x: 0, y: 0 }, 150, 0, 0);
 * trail.update({ x: 5, y: 0 }, 150, 0, 50); // [{ x: 5, y: 0 }, { x: 0, y: 0 }]
 */
export function createVelocityTrail() {
  let points: Position[] = [];
  let previous: Position | undefined;
  let version: number | undefined;
  let lastFrame = 0;
  let lastMoved = -Infinity;
  let lastVelocity = 0;
  let path: readonly Position[] = EMPTY_PATH;

  function reset() {
    points.length = 0;
    previous = undefined;
    version = undefined;
    lastMoved = -Infinity;
    path = EMPTY_PATH;
  }

  return {
    reset,
    update(
      position: Position,
      velocity: number,
      respawnVersion: number,
      now: number,
    ): readonly Position[] {
      if (
        !previous ||
        version !== respawnVersion ||
        now < lastFrame ||
        now - lastFrame > MAX_FRAME_GAP_MS
      ) {
        reset();
        previous = { ...position };
        version = respawnVersion;
        lastFrame = now;
        return EMPTY_PATH;
      }

      const dx = position.x - previous.x;
      const dy = position.y - previous.y;
      const moved = dx * dx + dy * dy > 0.025 ** 2;
      if (velocity <= 0 || (!moved && now - lastMoved > STOP_DELAY_MS)) {
        points.length = 0;
        if (dx !== 0 || dy !== 0) previous = { ...position };
        lastMoved = -Infinity;
        lastFrame = now;
        path = EMPTY_PATH;
        return path;
      }
      if (moved) {
        if (now - lastMoved > STOP_DELAY_MS) points = [previous];
        points.push({ ...position });
        if (points.length > MAX_POINTS) points.shift();
        previous = { ...position };
        lastMoved = now;
      }
      lastFrame = now;
      if (!moved && velocity === lastVelocity) return path;
      lastVelocity = velocity;

      const length = Math.min(MAX_LENGTH, Math.max(0, velocity - PLAYER_SPEED) * 0.28);
      path = length === 0 ? EMPTY_PATH : createTrailPath(points, length);
      return path;
    },
  };
}
