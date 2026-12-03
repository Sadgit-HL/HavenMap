import assert from 'node:assert/strict';
import { setStickerCount, addSticker, removeSticker, stickerCount, stickerMax } from '../../scripts/campaign/edit.js';
import { STICKERS } from '../../scripts/games/gh2_scenarios.js';
import { withChars } from './helpers.mjs';

const base = () => withChars(1);

export const tests = {
  'repeatable campaign stickers have their maximum, the others one'() {
    assert.equal(stickerMax('Activating The Device'), 6);
    assert.equal(stickerMax('Ancient Technology'), 5);
    assert.equal(stickerMax('End Of Gloom'), 3);
    assert.equal(stickerMax('Something Else'), 1);
  },
  'a repeatable sticker is added up to its maximum and removed one at a time'() {
    let r = base();
    for (let i = 0; i < 5; i++) r = addSticker(r, 'End Of Gloom');
    assert.equal(stickerCount(r, 'End Of Gloom'), 3);
    r = removeSticker(r, 'end of gloom');
    assert.equal(stickerCount(r, 'End Of Gloom'), 2);
    assert.equal(stickerCount(setStickerCount(r, 'End Of Gloom', 0), 'End Of Gloom'), 0);
  },
  'a sticker that is not repeatable stays at one, unknown labels are not added'() {
    const one = STICKERS.find(s => stickerMax(s.name) === 1).name;
    let r = base();
    r = addSticker(addSticker(r, one), one);
    assert.equal(stickerCount(r, one), 1);
    assert.equal(setStickerCount(r, 'No Such Sticker', 1), r);
    assert.equal(stickerCount(setStickerCount(r, 'Activating The Device', 9), 'Activating The Device'), 6);
  },
  'copies stay together in the list'() {
    let r = addSticker(base(), 'Ancient Technology');
    r = addSticker(addSticker(r, 'End Of Gloom'), 'Ancient Technology');
    assert.deepEqual(r.stk.filter(v => v === 'Ancient Technology').length, 2);
    assert.equal(r.stk.indexOf('Ancient Technology') + 1, r.stk.lastIndexOf('Ancient Technology'));
  },
};
