import type { PlayerSkin } from "../shared/playerSkins";
import forestRanger1 from "./assets/forest-ranger-1.webp?no-inline";
import forestRanger2 from "./assets/forest-ranger-2.webp?no-inline";
import forestRanger3 from "./assets/forest-ranger-3.webp?no-inline";
import valkyrie1 from "./assets/valkyrie-1.webp?no-inline";
import valkyrie2 from "./assets/valkyrie-2.webp?no-inline";
import valkyrie3 from "./assets/valkyrie-3.webp?no-inline";
import fallenAngel1 from "./assets/fallen-angel-1.webp?no-inline";
import fallenAngel2 from "./assets/fallen-angel-2.webp?no-inline";
import fallenAngel3 from "./assets/fallen-angel-3.webp?no-inline";
import darkOracle1 from "./assets/dark-oracle-1.webp?no-inline";
import darkOracle2 from "./assets/dark-oracle-2.webp?no-inline";
import darkOracle3 from "./assets/dark-oracle-3.webp?no-inline";
import seer1 from "./assets/seer-1.webp?no-inline";
import seer2 from "./assets/seer-2.webp?no-inline";
import seer3 from "./assets/seer-3.webp?no-inline";

export const playerSkins = {
  "forest-ranger-1": forestRanger1,
  "forest-ranger-2": forestRanger2,
  "forest-ranger-3": forestRanger3,
  "valkyrie-1": valkyrie1,
  "valkyrie-2": valkyrie2,
  "valkyrie-3": valkyrie3,
  "fallen-angel-1": fallenAngel1,
  "fallen-angel-2": fallenAngel2,
  "fallen-angel-3": fallenAngel3,
  "dark-oracle-1": darkOracle1,
  "dark-oracle-2": darkOracle2,
  "dark-oracle-3": darkOracle3,
  "seer-1": seer1,
  "seer-2": seer2,
  "seer-3": seer3,
} satisfies Record<PlayerSkin, string>;
