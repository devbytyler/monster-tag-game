import { DEFAULT_CHARACTER_SIZE } from "./character";

export const SPEED = {
  verySlow: 10,
  slow: 30,
  normal: 100,
  fast: 150,
  veryFast: 200,
} as const;

export const SIZE = {
  verySmall: 12,
  small: 16,
  normal: DEFAULT_CHARACTER_SIZE,
  large: 36,
  veryLarge: 48,
} as const;
