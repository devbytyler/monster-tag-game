import type { PlayerSkin } from "../shared/playerSkins";
import forestRanger1 from "./assets/forest-ranger-1.webp?no-inline";
import forestRanger2 from "./assets/forest-ranger-2.webp?no-inline";
import forestRanger3 from "./assets/forest-ranger-3.webp?no-inline";
import valkyrie1 from "./assets/valkyrie-1.webp?no-inline";
import valkyrie3 from "./assets/valkyrie-3.webp?no-inline";
import fallenAngel1 from "./assets/fallen-angel-1.webp?no-inline";
import darkOracle3 from "./assets/dark-oracle-3.webp?no-inline";
import seer1 from "./assets/seer-1.webp?no-inline";
import seer2 from "./assets/seer-2.webp?no-inline";
import seer3 from "./assets/seer-3.webp?no-inline";
import forestRanger1Portrait from "./assets/forest-ranger-1-portrait.webp?no-inline";
import forestRanger2Portrait from "./assets/forest-ranger-2-portrait.webp?no-inline";
import forestRanger3Portrait from "./assets/forest-ranger-3-portrait.webp?no-inline";
import valkyrie1Portrait from "./assets/valkyrie-1-portrait.webp?no-inline";
import valkyrie3Portrait from "./assets/valkyrie-3-portrait.webp?no-inline";
import fallenAngel1Portrait from "./assets/fallen-angel-1-portrait.webp?no-inline";
import darkOracle3Portrait from "./assets/dark-oracle-3-portrait.webp?no-inline";
import seer1Portrait from "./assets/seer-1-portrait.webp?no-inline";
import seer2Portrait from "./assets/seer-2-portrait.webp?no-inline";
import seer3Portrait from "./assets/seer-3-portrait.webp?no-inline";

export const playerSkins = {
  "forest-ranger-1": forestRanger1,
  "forest-ranger-2": forestRanger2,
  "forest-ranger-3": forestRanger3,
  "valkyrie-1": valkyrie1,
  "valkyrie-3": valkyrie3,
  "fallen-angel-1": fallenAngel1,
  "dark-oracle-3": darkOracle3,
  "seer-1": seer1,
  "seer-2": seer2,
  "seer-3": seer3,
} satisfies Record<PlayerSkin, string>;

export const playerPortraits = {
  "forest-ranger-1": forestRanger1Portrait,
  "forest-ranger-2": forestRanger2Portrait,
  "forest-ranger-3": forestRanger3Portrait,
  "valkyrie-1": valkyrie1Portrait,
  "valkyrie-3": valkyrie3Portrait,
  "fallen-angel-1": fallenAngel1Portrait,
  "dark-oracle-3": darkOracle3Portrait,
  "seer-1": seer1Portrait,
  "seer-2": seer2Portrait,
  "seer-3": seer3Portrait,
} satisfies Record<PlayerSkin, string>;
