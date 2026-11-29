// Every item the campaign knows: the GH2E items (scripts/games/gh2_items.js, incl. the GH2E solo items 153 to 170), the solo
// items of the Frosthaven and Mercenary Pack classes (scripts/games/solo_items.js, with ed and cls) and the Frosthaven crossover
// items a GH2E campaign can unlock (scripts/games/fh_crossover_items.js, ids FH158 and so on). Ids do not overlap: GH2E uses
// 1 to 170 and QM1 to QM9, Frosthaven solo 248 to 264, the Mercenary Pack AN, SA, CSA, CSB, HL, the crossover items FH<number>.
import { ITEMS as GH2_ITEMS } from '../games/gh2_items.js';
import { SOLO_ITEMS } from '../games/solo_items.js';
import { FH_CROSSOVER_ITEMS, FH_CROSSOVER_COSTS, FH_CROSSOVER_PROSPERITY } from '../games/fh_crossover_items.js';
import { ITEM_COSTS as GH2_COSTS } from '../games/gh2_item_costs.js';

export const ITEMS = [...GH2_ITEMS, ...SOLO_ITEMS, ...FH_CROSSOVER_ITEMS];
export const ITEM_COSTS = { ...GH2_COSTS, ...FH_CROSSOVER_COSTS };
export { FH_CROSSOVER_PROSPERITY };
