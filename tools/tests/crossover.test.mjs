import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { ITEMS, ITEM_COSTS } from '../../scripts/campaign/itemList.js';
import { FH_CROSSOVER_ITEMS, FH_CROSSOVER_PROSPERITY } from '../../scripts/games/fh_crossover_items.js';
import { itemCost, setProsperity, setItemUnlocked } from '../../scripts/campaign/edit.js';
import { PROSPERITY_ITEMS } from '../../scripts/games/gh2_prosperity.js';
import { withChars } from './helpers.mjs';

const list = JSON.parse(readFileSync(new URL('../fh-crossover-items.json', import.meta.url), 'utf8'));

export const tests = {
  'crossover: all 78 numbers of the owner list, GH2 prosperity 3, 5, 7, 9 (20, 25, 19, 14)'() {
    assert.equal(FH_CROSSOVER_ITEMS.length, 78);
    assert.deepEqual(Object.keys(list).map(k => list[k].length), [20, 25, 19, 14]);
    for (const lv of Object.keys(list)) assert.deepEqual(FH_CROSSOVER_PROSPERITY[lv], list[lv].map(n => `FH${n}`));
  },
  'crossover: ids are unique across all items (FH151 to FH170 do not clash with GH2E 151 to 170)'() {
    const ids = ITEMS.map(i => String(i.id));
    assert.equal(new Set(ids).size, ids.length);
  },
  'crossover: every item has a cost, a slot, a picture, and a back only where flagged'() {
    for (const i of FH_CROSSOVER_ITEMS) {
      assert.ok(Number.isInteger(ITEM_COSTS[i.id]) && ITEM_COSTS[i.id] > 0, `${i.id} cost`);
      assert.equal(itemCost(i.id), ITEM_COSTS[i.id]);
      assert.ok(i.slot && i.n >= 1, `${i.id} slot, copies`);
      assert.ok(existsSync(new URL(`../../images/items/fh/${i.id}.webp`, import.meta.url)), `${i.id} front`);
      assert.equal(existsSync(new URL(`../../images/items/fh/${i.id}b.webp`, import.meta.url)), !!i.back, `${i.id} back`);
    }
  },
  'crossover: GH2E costs are untouched'() {
    assert.equal(ITEM_COSTS[1], 15);
  },
  'prosperity: reaching a level unlocks its GH2E and crossover items, giving it up locks them'() {
    const r0 = withChars(1), has = (r, id) => r.items.unl.includes(id);
    const up = setProsperity(r0, 13);                                   // level 3 (checks above 12)
    for (const id of [...PROSPERITY_ITEMS[2], ...PROSPERITY_ITEMS[3], ...FH_CROSSOVER_PROSPERITY[3]]) assert.ok(has(up, id), String(id));
    assert.ok(!has(up, PROSPERITY_ITEMS[4][0]));
    const down = setProsperity(up, 5);                                  // back to level 1
    for (const id of [...PROSPERITY_ITEMS[2], ...PROSPERITY_ITEMS[3], ...FH_CROSSOVER_PROSPERITY[3]]) assert.ok(!has(down, id), String(id));
  },
  'prosperity: a change inside a level keeps manual unlocks and locks'() {
    const r = setItemUnlocked(setProsperity(withChars(1), 13), PROSPERITY_ITEMS[3][0], false);
    assert.ok(!setProsperity(r, 14).items.unl.includes(PROSPERITY_ITEMS[3][0]));
  },
};
