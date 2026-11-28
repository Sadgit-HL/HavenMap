import assert from 'node:assert/strict';
import { snapToEnhancement, stepToEnhancement, hasEnhancementSlots, snapToSlot, stepToSlot, slotOf, forwardSlot, trackOf, trackAtPoint, lastTokenOnTrack, slotCardId, SNAP_REACH } from '../../scripts/campaign/tokenSnap.js';
import { TOKEN_SLOTS } from '../../scripts/games/card_token_slots.js';
import { ITEM_TOKEN_SLOTS } from '../../scripts/games/item_token_slots.js';
import { tokenSlots, hasTokenSlots, forwardMoves, hoverTokenIndex } from '../../scripts/campaign/tokenSnap.js';
import { ITEMS } from '../../scripts/campaign/itemList.js';
import { addMarker, giveItem, setItemUnlocked, setEquippedItems } from '../../scripts/campaign/edit.js';
import { withChars } from './helpers.mjs';
import { existsSync } from 'node:fs';
import { ENHANCE_SLOTS } from '../../scripts/games/card_enhancement_slots.js';

const ASPECT = 1050 / 750;
const id = Object.keys(TOKEN_SLOTS).find(k => TOKEN_SLOTS[k].length >= 3);
const key = `c:${id}`, slots = TOKEN_SLOTS[id], pct = s => ({ x: s.x * 100, y: s.y * 100 });

export const tests = {
  'token snap: card id from the marker key'() {
    assert.equal(slotCardId('c:1234'), 1234);
    assert.equal(slotCardId('i:12'), null);
    assert.equal(slotCardId('c:'), null);
  },
  'token snap: a drop near a circle lands on its centre'() {
    const s = slots[1], p = pct(s), r = snapToSlot(key, p.x + 1.5, p.y - 1, ASPECT);
    assert.deepEqual([r.x, r.y, r.slot], [p.x, p.y, 1]);
  },
  'token snap: out of reach stays free'() {
    assert.equal(snapToSlot(key, 1, 1, ASPECT), null);
    const s = slots[0], p = pct(s);
    assert.equal(snapToSlot(key, p.x, p.y + (SNAP_REACH * s.r + 0.05) * 100 / ASPECT, ASPECT), null);
  },
  'token snap: a taken circle is skipped, the next free one in reach wins'() {
    const p0 = pct(slots[0]), p1 = pct(slots[1]);
    const r = snapToSlot(key, p1.x - 4, p0.y, ASPECT, [{ x: p0.x, y: p0.y }]);
    assert.equal(r.slot, 1);
    assert.equal(snapToSlot(key, p0.x, p0.y, ASPECT, [{ x: p0.x, y: p0.y }]), null);
  },
  'token snap: stickers do not take a circle; cards and items without circles do not snap'() {
    const p = pct(slots[0]);
    assert.equal(snapToSlot(key, p.x, p.y, ASPECT, [{ x: p.x, y: p.y, s: 1 }]).slot, 0);
    assert.equal(snapToSlot('i:5', p.x, p.y, ASPECT), null);
    assert.equal(snapToSlot('c:1', p.x, p.y, ASPECT), null);
  },
  'token snap: every generated circle is inside the card and has a half'() {
    for (const [cid, list] of Object.entries(TOKEN_SLOTS)) for (const s of list) {
      assert.ok(s.x > 0 && s.x < 1 && s.y > 0 && s.y < 1 && s.r > 0.05 && s.r < 0.1, `card ${cid}`);
      assert.ok(s.h === 't' || s.h === 'b', `card ${cid}`);
    }
  },
  'token snap: arrows hop to the next free circle in that direction'() {
    const p0 = pct(slots[0]), p1 = pct(slots[1]), p2 = pct(slots[2]);
    assert.equal(stepToSlot(key, p0.x, p0.y, ASPECT, [], 1, 0).slot, 1);
    assert.equal(stepToSlot(key, p1.x, p1.y, ASPECT, [], -1, 0).slot, 0);
    assert.equal(stepToSlot(key, p0.x, p0.y, ASPECT, [{ x: p1.x, y: p1.y }], 1, 0).slot, 2);
    assert.equal(stepToSlot(key, p2.x, p2.y, ASPECT, [], 1, 0), null);
    assert.equal(stepToSlot(key, p0.x, p0.y, ASPECT, [], 0, -1), null);
    assert.equal(stepToSlot('i:5', p0.x, p0.y, ASPECT, [], 1, 0), null);
  },
  'token snap: left and right wrap between the rows of one track (Snowball, 3 circles above 2)'() {
    const k = 'c:6610', sl = TOKEN_SLOTS[6610], P = sl.map(pct), hop = (i, dx, others = []) => stepToSlot(k, P[i].x, P[i].y, ASPECT, others, dx, 0)?.slot ?? null;
    assert.deepEqual(sl.map(s => s.t), [0, 0, 0, 0, 0]);
    assert.equal(hop(2, 1), 3);                                             // end of the first row to the start of the second
    assert.equal(hop(3, -1), 2);                                            // and back
    assert.equal(hop(4, 1), null);                                          // the last circle stays
    assert.equal(hop(0, -1), null);
    assert.equal(hop(0, 1), 1);
    assert.equal(hop(1, 1, [{ x: P[2].x, y: P[2].y }]), 3);                 // a taken circle is skipped, on to the next row
  },
  'enhancement snap: a sticker lands on the nearest free dot, a token takes no dot'() {
    const eid = Object.keys(ENHANCE_SLOTS).find(k => ENHANCE_SLOTS[k].length >= 2), ek = `c:${eid}`, es = ENHANCE_SLOTS[eid], P = es.map(pct);
    assert.ok(hasEnhancementSlots(ek) && !hasEnhancementSlots('i:5'));
    const r = snapToEnhancement(ek, P[1].x + 1, P[1].y - 0.5, ASPECT);
    assert.deepEqual([r.x, r.y, r.slot], [P[1].x, P[1].y, 1]);
    assert.equal(snapToEnhancement(ek, 1, 1, ASPECT), null);                                                             // the corner is out of reach
    assert.notEqual(snapToEnhancement(ek, P[0].x, P[0].y, ASPECT, [{ x: P[0].x, y: P[0].y, s: 1 }])?.slot, 0);   // taken by a sticker
    assert.equal(snapToEnhancement(ek, P[0].x, P[0].y, ASPECT, [{ x: P[0].x, y: P[0].y }]).slot, 0);                     // a token does not take it
    assert.equal(snapToEnhancement('c:99999', 50, 50, ASPECT), null);
  },
  'enhancement snap: arrows hop a sticker to the next free dot in that direction'() {
    const eid = Object.keys(ENHANCE_SLOTS).find(k => ENHANCE_SLOTS[k].length >= 2 && new Set(ENHANCE_SLOTS[k].map(s => s.y)).size === 1), es = ENHANCE_SLOTS[eid], ek = `c:${eid}`;
    const P = es.map(pct), left = P.reduce((a, b) => (b.x < a.x ? b : a)), i = P.indexOf(left), r = stepToEnhancement(ek, left.x, left.y, ASPECT, [], 1, 0);
    assert.ok(r && r.slot !== i && r.x > left.x);
    assert.equal(stepToEnhancement(ek, left.x, left.y, ASPECT, [], -1, 0), null);
  },
  'token snap: two-track cards keep hops inside a track and find the hovered track'() {
    const two = TOKEN_SLOTS[2010], A = ASPECT;                                // Spellweaver, Ice Armor: a track in each half
    const top = two.filter(s => s.t === 0), bot = two.filter(s => s.t === 1);
    assert.ok(top.length === 3 && bot.length === 3 && top.every(s => s.h === 't') && bot.every(s => s.h === 'b'));
    const k = 'c:2010', t0 = pct(top[2]), b0 = pct(bot[0]);
    assert.equal(trackOf(k, t0.x, t0.y, A), 0);
    assert.equal(trackOf(k, b0.x, b0.y, A), 1);
    assert.equal(stepToSlot(k, t0.x, t0.y, A, [], 0, 1), null);              // Down from the top track does not enter the bottom track
    assert.equal(stepToSlot(k, b0.x, b0.y, A, [], 0, -1), null);
    assert.equal(stepToSlot(k, pct(top[0]).x, pct(top[0]).y, A, [], 1, 0).slot, 1);
    assert.equal(trackAtPoint(k, 50, 20, A), 0);
    assert.equal(trackAtPoint(k, 50, 80, A), 1);
    const mk = [{ x: b0.x, y: b0.y }, { x: t0.x, y: t0.y }, { x: t0.x, y: t0.y, s: 1 }];
    assert.equal(lastTokenOnTrack(k, mk, A, 0), 1);                         // a sticker does not count
    assert.equal(lastTokenOnTrack(k, mk, A, 1), 0);
    assert.equal(lastTokenOnTrack(k, [], A, 0), -1);
  },
  'token snap: two single-circle tracks side by side (Terror Blade) are not connected'() {
    const k = 'c:1116', sl = TOKEN_SLOTS[1116], p0 = pct(sl[0]), p1 = pct(sl[1]);
    assert.deepEqual(sl.map(s => s.t), [0, 1]);
    assert.equal(stepToSlot(k, p0.x, p0.y, ASPECT, [], 1, 0), null);
    assert.equal(stepToSlot(k, p1.x, p1.y, ASPECT, [], -1, 0), null);
    assert.equal(trackAtPoint(k, p1.x, p1.y, ASPECT), 1);                    // the pointer picks the nearer track within the half
  },
  'token snap: forward goes to the next free circle of the track and stops at its end'() {
    const k = 'c:2010', two = TOKEN_SLOTS[2010], top = two.filter(s => s.t === 0), bot = two.filter(s => s.t === 1), A = ASPECT;
    const p = s => pct(s);
    assert.deepEqual([slotOf(k, p(top[1]).x, p(top[1]).y, A).t, slotOf(k, p(bot[0]).x, p(bot[0]).y, A).h], [0, 'b']);
    const f0 = forwardSlot(k, p(top[0]).x, p(top[0]).y, A);
    assert.deepEqual([f0.x, f0.y], [p(top[1]).x, p(top[1]).y]);
    const f1 = forwardSlot(k, p(top[0]).x, p(top[0]).y, A, [{ x: p(top[1]).x, y: p(top[1]).y }]);
    assert.deepEqual([f1.x, f1.y], [p(top[2]).x, p(top[2]).y]);                // a taken circle is skipped
    assert.equal(forwardSlot(k, p(top[2]).x, p(top[2]).y, A), null);            // end of the track: the bottom track is not entered
    assert.equal(forwardSlot('c:1116', TOKEN_SLOTS[1116][0].x * 100, TOKEN_SLOTS[1116][0].y * 100, A), null);   // one-circle tracks have no next circle
    assert.equal(forwardSlot('i:5', 50, 50, A), null);
  },
  // ---- the circles of the item cards (front 'i:<id>', back 'i:<id>b')
  'item circles: the lookup serves cards, item fronts and item backs'() {
    assert.equal(tokenSlots('i:28').length, 3);
    assert.equal(tokenSlots('i:72').length, 3);
    assert.equal(tokenSlots('i:72b').length, 3);
    assert.equal(tokenSlots('i:69').length, 5);
    assert.equal(tokenSlots('i:5'), undefined);
    assert.equal(tokenSlots(key), slots, 'an ability card as before');
    assert.equal(hasTokenSlots('i:252'), true);
    assert.equal(hasTokenSlots('i:74b'), false, 'a back without circles');
  },
  'item circles: every entry is an item (or its back) with a picture, with a dashed start, even rows inside the card'() {
    for (const [k, list] of Object.entries(ITEM_TOKEN_SLOTS)) {
      const item = ITEMS.find(i => String(i.id) === k.replace(/b$/, ''));
      assert.ok(item, `item ${k}`);
      if (k.endsWith('b')) assert.ok(existsSync(`images/items/${item.ed || 'gh2'}/${String(item.id).padStart(3, '0')}b.webp`) || existsSync(`images/items/${item.ed || 'gh2'}/${item.id}b.webp`), `back picture of ${k}`);
      assert.ok([2, 3, 5].includes(list.length), `${k}: ${list.length} circles`);
      for (const s of list) {
        assert.ok(s.x - s.r >= 0 && s.x + s.r <= 1 && s.y > 0.5 && s.y < 1 && s.r > 0.05 && s.r < 0.1, `${k} inside the card`);
        assert.equal(s.h, 'b'); assert.equal(s.t, 0);
      }
      assert.ok(list.every(s => s.r === list[0].r), `${k}: one size`);
    }
  },
  'item circles: a token snaps to the nearest free circle of the item, front and back apart'() {
    const s = ITEM_TOKEN_SLOTS['28'], p = pct(s[1]);
    const r = snapToSlot('i:28', p.x + 2, p.y - 1.5, ASPECT);
    assert.deepEqual([r.x, r.y, r.slot], [p.x, p.y, 1]);
    assert.equal(snapToSlot('i:28', p.x, p.y, ASPECT, [{ x: p.x, y: p.y }]), null, 'a taken circle');
    assert.equal(snapToSlot('i:28b', p.x, p.y, ASPECT), null, 'the back of item 28 has none');
    const b = pct(ITEM_TOKEN_SLOTS['72b'][0]);
    assert.equal(snapToSlot('i:72b', b.x, b.y, ASPECT).slot, 0);
  },
  'item circles: the arrows follow the track, and the five circles of Plate Mail wrap onto the second row'() {
    const a = ITEM_TOKEN_SLOTS['28'].map(pct);
    assert.equal(stepToSlot('i:28', a[0].x, a[0].y, ASPECT, [], 1, 0).slot, 1);
    assert.equal(stepToSlot('i:28', a[2].x, a[2].y, ASPECT, [], 1, 0), null, 'the end of the track');
    assert.equal(stepToSlot('i:28', a[1].x, a[1].y, ASPECT, [], -1, 0).slot, 0);
    const five = ITEM_TOKEN_SLOTS['69'].map(pct);
    assert.equal(stepToSlot('i:69', five[2].x, five[2].y, ASPECT, [], 1, 0).slot, 3, 'right from the end of the first row: the start of the second');
    assert.equal(stepToSlot('i:69', five[3].x, five[3].y, ASPECT, [], -1, 0).slot, 2, 'and back');
    const f = forwardSlot('i:28', a[0].x, a[0].y, ASPECT);
    assert.equal(f.slot, 1);
    assert.equal(forwardSlot('i:28', a[2].x, a[2].y, ASPECT), null);
  },
  'item circles: the menu moves the last token forward, one entry per half, none at the end of the track'() {
    const a = ITEM_TOKEN_SLOTS['28'].map(pct), at = i => ({ x: a[i].x, y: a[i].y });
    assert.deepEqual(forwardMoves('i:28', [], ASPECT), [], 'no token, no entry');
    assert.deepEqual(forwardMoves('i:5', [at(0)], ASPECT), [], 'an item without circles');
    const m = forwardMoves('i:28', [at(0)], ASPECT);
    assert.equal(m.length, 1);
    assert.deepEqual([m[0].h, m[0].idx, m[0].to.slot], ['b', 0, 1]);
    assert.equal(forwardMoves('i:28', [at(0), at(1)], ASPECT)[0].idx, 1, 'the last token placed moves');
    assert.equal(forwardMoves('i:28', [at(0), at(1)], ASPECT)[0].to.slot, 2);
    assert.equal(forwardMoves('i:28', [at(2)], ASPECT)[0].to, null, 'at the end of the track: disabled');
    assert.equal(forwardMoves('i:28', [{ ...at(0), s: 1 }], ASPECT).length, 0, 'a sticker is not a token');
    assert.equal(forwardMoves('i:28b', [at(0)], ASPECT).length, 0, 'the back has no circles');
    const c = forwardMoves(key, [pct(slots[0])], ASPECT);                                  // an ability card as before
    assert.equal(c[0].to.slot, slots.findIndex((s, i) => i > 0 && (s.t || 0) === (slots[0].t || 0)));
  },
  'item circles: the hotkey finds the last token of an item wherever the pointer is, a card by the track under it'() {
    const a = ITEM_TOKEN_SLOTS['28'].map(pct), toks = [{ x: a[0].x, y: a[0].y }, { x: a[1].x, y: a[1].y }];
    assert.equal(hoverTokenIndex('i:28', toks, 50, 10, ASPECT), 1, 'the top of the picture counts');
    assert.equal(hoverTokenIndex('i:28', toks, 50, 90, ASPECT), 1);
    assert.equal(hoverTokenIndex('i:28', [], 50, 90, ASPECT), -1);
    assert.equal(hoverTokenIndex('i:5', toks, 50, 90, ASPECT), -1, 'no circles');
    assert.equal(hoverTokenIndex('i:28', [{ ...toks[0], s: 1 }], 50, 90, ASPECT), -1, 'a sticker is not a token');
    const p = pct(slots[0]);
    assert.equal(hoverTokenIndex(key, [p], p.x, p.y, ASPECT), 0, 'an ability card: the track at the pointer');
  },
  'item circles: the record takes a marker on the back of an item the character owns, not on any other back'() {
    let r = withChars(1);
    const c = r.chars[0];
    r = setItemUnlocked(r, 72, true); r = giveItem(r, c.id, 72); r = setEquippedItems(r, c.id, ['72']);
    r.chars[0].mk = r.chars[0].mk || {};                                          // a character of the record has its marker lists
    const m = { k: 'plus_one', s: 1, x: 50, y: 50 };
    const ok = addMarker(r, c.id, 'i:72b', m);
    assert.deepEqual(ok.chars[0].mk['i:72b'].length, 1);
    assert.equal(addMarker(r, c.id, 'i:73b', m), r, 'an item the character does not own');
    assert.equal(addMarker(r, c.id, 'i:72bb', m), r);
  },
};
