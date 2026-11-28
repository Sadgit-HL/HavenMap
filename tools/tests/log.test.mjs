import assert from 'node:assert/strict';
import { describeChange, foldLog } from '../../scripts/campaign/changelog.js';
import { setParty, buyItem, changeCharacterClass, availableClasses } from '../../scripts/campaign/edit.js';
import { withChars, priced, unlock } from './helpers.mjs';
import { TOKEN_SLOTS } from '../../scripts/games/card_token_slots.js';
import { ITEM_TOKEN_SLOTS } from '../../scripts/games/item_token_slots.js';

const base = { tab: 'Mercenaries', kind: 'Gold', u: 'a' };

export const tests = {
  'no change gives no entries'() {
    const r = withChars(1);
    assert.deepEqual(describeChange(r, r), []);
  },
  'a party change is described'() {
    const r = withChars(1), e = describeChange(r, setParty(r, 'diff', 2));
    assert.equal(e.length, 1);
    assert.equal(e[0].tab, 'Overview');
  },
  'an item purchase gives entries'() {
    const it = priced[0];
    let r = unlock(withChars(1), it.id);
    r = { ...r, chars: r.chars.map(c => ({ ...c, gold: 999 })) };
    assert.ok(describeChange(r, buyItem(r, r.chars[0].id, it.id)).length > 0);
  },
  'a class change gives entries'() {
    const r = withChars(1), other = availableClasses(r).find(c => c.name !== r.chars[0].cls);
    assert.ok(describeChange(r, changeCharacterClass(r, r.chars[0].id, other.name)).length > 0);
  },
  'hand order and grid changes are not logged'() {
    const r = withChars(1), id = r.chars[0].id;
    const set = (k, v) => ({ ...r, chars: r.chars.map(c => ({ ...c, [k]: v })) });
    assert.deepEqual(describeChange(r, set('hord', [1, 2])), []);
    assert.deepEqual(describeChange(r, set('hord', null)), []);
    assert.deepEqual(describeChange(r, set('hgrid', { 1: 3 })), []);
  },
  'folding merges counter changes in the window'() {
    const log = foldLog([], [{ ...base, t: 1000, d: 'Sam: gold 42 to 45 (+3)' }, { ...base, t: 2000, d: 'Sam: gold 45 to 47 (+2)' }]);
    assert.equal(log.length, 1);
    assert.match(log[0].d, /42 to 47 \(\+5\)/);
  },
  'folding drops an entry that ends where it began'() {
    const log = foldLog([], [{ ...base, t: 1000, d: 'Sam: gold 42 to 45 (+3)' }, { ...base, t: 2000, d: 'Sam: gold 45 to 42 (-3)' }]);
    assert.equal(log.length, 0);
  },
  'folding keeps entries outside the window'() {
    const log = foldLog([], [{ ...base, t: 1000, d: 'Sam: gold 42 to 45 (+3)' }, { ...base, t: 9000, d: 'Sam: gold 45 to 47 (+2)' }]);
    assert.equal(log.length, 2);
  },
  // ---- moving a marker
  'a token that hops from one circle to the next is logged with the circle numbers'() {
    const id = Object.keys(TOKEN_SLOTS).find(k => TOKEN_SLOTS[k].length >= 3), sl = TOKEN_SLOTS[id], key = `c:${id}`;
    const at = i => ({ k: 'hail', x: sl[i].x * 100, y: sl[i].y * 100 });
    const r = withChars(1), put = list => ({ ...r, chars: r.chars.map(c => ({ ...c, mk: { [key]: list } })) });
    const e = describeChange(put([at(0)]), put([at(1)]));
    assert.equal(e.length, 1);
    assert.equal(e[0].tab, 'Mercenaries');
    assert.equal(e[0].kind, 'Marker');
    assert.ok(e[0].d.endsWith(': circle 1 to 2') && e[0].d.includes('moved token hail on '), e[0].d);
  },
  'hops in a row fold into one line, and a token back where it began leaves none'() {
    const id = Object.keys(TOKEN_SLOTS).find(k => TOKEN_SLOTS[k].length >= 3), sl = TOKEN_SLOTS[id], key = `c:${id}`;
    const at = i => ({ k: 'hail', x: sl[i].x * 100, y: sl[i].y * 100 });
    const r = withChars(1), put = list => ({ ...r, chars: r.chars.map(c => ({ ...c, mk: { [key]: list } })) });
    const one = describeChange(put([at(0)]), put([at(1)])).map(x => ({ ...x, t: 1000, u: 'a' }));
    const two = describeChange(put([at(1)]), put([at(2)])).map(x => ({ ...x, t: 2000, u: 'a' }));
    const back = describeChange(put([at(2)]), put([at(0)])).map(x => ({ ...x, t: 3000, u: 'a' }));
    const log = foldLog(foldLog([], one), two);
    assert.equal(log.length, 1);
    assert.ok(log[0].d.endsWith(': circle 1 to 3 (+2)'), log[0].d);
    assert.equal(foldLog(log, back).length, 0, 'circle 1 to 1: nothing happened');
  },
  'a marker moved off the circles, or a sticker, is logged without circle numbers and repeats fold'() {
    const id = Object.keys(TOKEN_SLOTS).find(k => TOKEN_SLOTS[k].length >= 3), sl = TOKEN_SLOTS[id], key = `c:${id}`;
    const r = withChars(1), put = list => ({ ...r, chars: r.chars.map(c => ({ ...c, mk: { [key]: list } })) });
    const on = { k: 'hail', x: sl[0].x * 100, y: sl[0].y * 100 }, free = { k: 'hail', x: 3, y: 3 }, free2 = { k: 'hail', x: 5, y: 3 };
    assert.ok(describeChange(put([on]), put([free]))[0].d.endsWith(', off circle 1'));
    assert.ok(describeChange(put([free]), put([on]))[0].d.endsWith(', to circle 1'));
    const nudge = describeChange(put([free]), put([free2]));
    assert.ok(nudge[0].d.endsWith(` on ${nudge[0].d.split(' on ')[1]}`) && !nudge[0].d.includes('circle'), nudge[0].d);
    const log = foldLog(foldLog([], nudge.map(x => ({ ...x, t: 1000, u: 'a' }))), nudge.map(x => ({ ...x, t: 2500, u: 'a' })));
    assert.equal(log.length, 1, 'the same nudge twice within the window');
    assert.equal(foldLog(log, nudge.map(x => ({ ...x, t: 9000, u: 'a' }))).length, 2, 'later it is a new line');
    const st = describeChange(put([{ k: 'plus_one', s: 1, x: 10, y: 10 }]), put([{ k: 'plus_one', s: 1, x: 20, y: 10 }]));
    assert.ok(st[0].d.includes('moved sticker plus one on '), st[0].d);
  },
  'no move is logged for an unchanged marker, an add or a remove'() {
    const key = 'c:1', r = withChars(1), put = list => ({ ...r, chars: r.chars.map(c => ({ ...c, mk: { [key]: list } })) });
    const m = { k: 'hail', x: 10, y: 10 };
    assert.deepEqual(describeChange(put([m]), put([{ ...m }])), []);
    const added = describeChange(put([m]), put([m, { k: 'hail', x: 20, y: 20 }]));
    assert.equal(added.length, 1);
    assert.ok(added[0].d.includes(': added token hail'), added[0].d);
    const removed = describeChange(put([m, { k: 'hail', x: 20, y: 20 }]), put([{ k: 'hail', x: 20, y: 20 }]));
    assert.equal(removed.length, 1);
    assert.ok(removed[0].d.includes(': removed token hail'), removed[0].d);
  },
  'item markers: circles of the front and the back, and the back is named'() {
    const r = withChars(1), put = (key, list) => ({ ...r, chars: r.chars.map(c => ({ ...c, mk: { [key]: list } })) });
    const f = ITEM_TOKEN_SLOTS['28'], b = ITEM_TOKEN_SLOTS['72b'], at = (s, k = 'hail') => ({ k, x: s.x * 100, y: s.y * 100 });
    const e = describeChange(put('i:28', [at(f[0])]), put('i:28', [at(f[1])]));
    assert.ok(e[0].d.endsWith(' on item #28: circle 1 to 2'), e[0].d);
    const eb = describeChange(put('i:72b', [at(b[1])]), put('i:72b', [at(b[2])]));
    assert.ok(eb[0].d.endsWith(' on item #72 (back): circle 2 to 3'), eb[0].d);
    const add = describeChange(put('i:72b', []), put('i:72b', [at(b[0])]));
    assert.ok(add[0].d.endsWith('to item #72 (back)'), add[0].d);
  },
};
