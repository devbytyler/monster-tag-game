export const PLAYER_SKINS = [
  "forest-ranger-1",
  "forest-ranger-2",
  "forest-ranger-3",
  "valkyrie-1",
  "valkyrie-3",
  "fallen-angel-1",
  "dark-oracle-3",
  "seer-1",
  "seer-2",
  "seer-3",
] as const;

export type PlayerSkin = (typeof PLAYER_SKINS)[number];
