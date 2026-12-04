export const ARENA_WIDTH = 640;
export const ARENA_HEIGHT = 400;
export const PLAYER_RADIUS = 10;

export interface PlayerPosition {
  x: number;
  y: number;
}

export function randomPlayerPosition(random: () => number): PlayerPosition {
  return {
    x: PLAYER_RADIUS + random() * (ARENA_WIDTH - PLAYER_RADIUS * 2),
    y: PLAYER_RADIUS + random() * (ARENA_HEIGHT - PLAYER_RADIUS * 2),
  };
}
