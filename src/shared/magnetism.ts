import {
  ARENA_HEIGHT,
  ARENA_PLAY_INSET,
  ARENA_WIDTH,
  COLLISION_OVERLAP,
  type Position,
} from "./arena";
import { MOD_RADIUS, MOD_SIDE_EDGE } from "./mod";

const RANGE = 80;
const ACCELERATION = 300;
const DRAG = 5;
const MAX_SPEED = 180;
const MOD_EDGE = ARENA_PLAY_INSET + MOD_RADIUS;

type MagneticSource = { position: Position; magnetism: number; fraction?: number };
type Collector = { position: Position; radius: number };

/**
 * Advances one pickup under magnetic attraction and stops it at the first collector it crosses.
 *
 * @example
 * const motion = advanceMagneticPickup(position, velocity, sources, collectors, 1 / 30);
 */
export function advanceMagneticPickup(
  position: Position,
  velocity: Position,
  sources: readonly MagneticSource[],
  collectors: readonly Collector[],
  dt: number,
): { position: Position; velocity: Position } {
  if (!(dt > 0) || !Number.isFinite(dt)) throw new Error("Invalid magnetic elapsed time.");
  let ax = 0;
  let ay = 0;
  for (const source of sources) {
    if (source.magnetism <= 0) continue;
    const dx = source.position.x - position.x;
    const dy = source.position.y - position.y;
    const distance = Math.hypot(dx, dy);
    const range = RANGE * Math.sqrt(source.magnetism);
    if (distance === 0 || distance >= range) continue;
    const force =
      ACCELERATION *
      Math.min(source.magnetism, 1_000_000) *
      (source.fraction ?? 1) *
      (1 - distance / range);
    ax += (dx / distance) * force;
    ay += (dy / distance) * force;
  }
  const decay = Math.exp(-DRAG * dt);
  const drift = -Math.expm1(-DRAG * dt) / DRAG;
  const nextVelocity = {
    x: velocity.x * decay + (ax / DRAG) * (1 - decay),
    y: velocity.y * decay + (ay / DRAG) * (1 - decay),
  };
  const speed = Math.hypot(nextVelocity.x, nextVelocity.y);
  if (speed > MAX_SPEED) {
    nextVelocity.x *= MAX_SPEED / speed;
    nextVelocity.y *= MAX_SPEED / speed;
  }
  let dx = velocity.x * drift + (ax / DRAG) * (dt - drift);
  let dy = velocity.y * drift + (ay / DRAG) * (dt - drift);
  const distance = Math.hypot(dx, dy);
  if (distance > MAX_SPEED * dt) {
    dx *= (MAX_SPEED * dt) / distance;
    dy *= (MAX_SPEED * dt) / distance;
  }
  const next = {
    x: Math.max(MOD_SIDE_EDGE, Math.min(ARENA_WIDTH - MOD_SIDE_EDGE, position.x + dx)),
    y: Math.max(MOD_EDGE, Math.min(ARENA_HEIGHT - MOD_EDGE, position.y + dy)),
  };
  if (next.x === MOD_SIDE_EDGE || next.x === ARENA_WIDTH - MOD_SIDE_EDGE) nextVelocity.x = 0;
  if (next.y === MOD_EDGE || next.y === ARENA_HEIGHT - MOD_EDGE) nextVelocity.y = 0;

  dx = next.x - position.x;
  dy = next.y - position.y;
  const lengthSquared = dx * dx + dy * dy;
  let first = 1;
  if (lengthSquared > 0) {
    for (const collector of collectors) {
      const x = position.x - collector.position.x;
      const y = position.y - collector.position.y;
      const radius = Math.max(0, collector.radius + MOD_RADIUS - COLLISION_OVERLAP);
      const b = x * dx + y * dy;
      const discriminant = b * b - lengthSquared * (x * x + y * y - radius * radius);
      if (discriminant < 0) continue;
      const entry = (-b - Math.sqrt(discriminant)) / lengthSquared;
      if (entry >= 0 && entry < first) first = Math.min(1, entry + 1e-8);
    }
  }
  return {
    position: { x: position.x + dx * first, y: position.y + dy * first },
    velocity: nextVelocity,
  };
}
