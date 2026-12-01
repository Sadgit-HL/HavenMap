import assert from 'node:assert/strict';
import { applicableOutcomes, checkRequirement, payInfo } from '../../scripts/campaign/outcomes.js';
import { EVENT_BACK } from '../../scripts/games/gh2_event_back.js';
import { CLASS_TRAITS } from '../../scripts/games/gh2_class_traits.js';

const nimbleCls = Object.keys(CLASS_TRAITS).find(k => CLASS_TRAITS[k].includes('nimble'));
const plainCls = Object.keys(CLASS_TRAITS).find(k => !CLASS_TRAITS[k].includes('nimble'));
const ch = (name, extra = {}) => ({ name, cls: 'zzz-none', traits: [], special: [], lv: 1, gold: 0, ...extra });
const rec = (chars, marks = {}) => ({ chars, rep: {}, events: { marks } });
const back = (kind, id, opt) => EVENT_BACK[kind][id][opt];
const states = list => list.map(x => x.state);

export const tests = {
  'city 44: nobody indebted, everybody nimble, otherwise'() {
    const o = back('city', 44, 0);
    assert.deepEqual(states(applicableOutcomes(o, rec([ch('A'), ch('B')]), undefined, [], { kind: 'city', id: 44 })), ['met', 'unmet']);
    assert.deepEqual(states(applicableOutcomes(o, rec([ch('A', { special: ['indebted'] }), ch('B')]), undefined, [], { kind: 'city', id: 44 })).slice(0, 2), ['unmet', 'unmet']);
    const nimble = rec([ch('A', { cls: nimbleCls, special: ['indebted'] })]);
    assert.deepEqual(states(applicableOutcomes(o, nimble, undefined, [], { kind: 'city', id: 44 })), ['unmet', 'met']);
    const none = rec([ch('A', { cls: plainCls, special: ['indebted'] })]);
    assert.deepEqual(states(applicableOutcomes(o, none, undefined, [], { kind: 'city', id: 44 })), ['unmet', 'unmet', 'otherwise']);
  },
  'city 78: average level above 3'() {
    const o = back('city', 78, 0)[0];
    assert.equal(checkRequirement(o, rec([ch('A', { lv: 3 }), ch('B', { lv: 3 })])).ok, false);
    assert.equal(checkRequirement(o, rec([ch('A', { lv: 4 }), ch('B', { lv: 4 })])).ok, true);
  },
  'collective masteries: at least one per character, C-1 one fewer'() {
    const c = back('road', 67, 1).find(x => x.ms === 0), c1 = back('road', 67, 2).find(x => x.ms === -1);
    const two = rec([ch('A', { pk: { ms: [0] } }), ch('B')]);
    assert.equal(checkRequirement(c, two).ok, false);
    assert.equal(checkRequirement(c1, two).ok, true);
    assert.equal(checkRequirement(c, rec([ch('A', { pk: { ms: [0, 1] } }), ch('B')])).ok, true);
  },
  'boxes: all ticked (city 27), the third and the last (road 3)'() {
    const all = back('city', 27, 0).find(x => x.bx === 'all');
    assert.equal(checkRequirement(all, rec([ch('A')], { 'city:27': [0, 1] }), { kind: 'city', id: 27 }).ok, false);
    assert.equal(checkRequirement(all, rec([ch('A')], { 'city:27': [0, 1, 2] }), { kind: 'city', id: 27 }).ok, true);
    assert.equal(checkRequirement(all, rec([ch('A')]), undefined).ok, false);
    const third = back('road', 3, 0).find(x => x.bx === 3), last = back('road', 3, 0).find(x => x.bx === 'last');
    const ctx = { kind: 'road', id: 3 };
    assert.equal(checkRequirement(third, rec([ch('A')], { 'road:3': [2] }), ctx).ok, true);
    assert.equal(checkRequirement(third, rec([ch('A')], { 'road:3': [1] }), ctx).ok, false);
    assert.equal(checkRequirement(last, rec([ch('A')], { 'road:3': [7] }), ctx).ok, true);
    assert.equal(checkRequirement(last, rec([ch('A')], { 'road:3': [2] }), ctx).ok, false);
  },
  'city 22: item 113 owned by a character'() {
    const o = back('city', 22, 1).find(x => x.it === 113);
    assert.deepEqual(checkRequirement(o, rec([ch('A', { own: [113] }), ch('B')])), { ok: true, who: ['A'] });
    assert.equal(checkRequirement(o, rec([ch('A')])).ok, false);
  },
  'road 59: the Friend of the Silent Knife trait present'() {
    const o = back('road', 59, 0).find(x => x.t);
    assert.equal(checkRequirement(o, rec([ch('A', { special: ['friend of the silent knife'] })])).ok, true);
    assert.equal(checkRequirement(o, rec([ch('A')])).ok, false);
  },
  'payments stay with the players and show what the party has'() {
    const o = back('road', 4, 0).find(x => x.pay);
    assert.deepEqual(o.pay, { g: 20 });
    const list = applicableOutcomes(back('road', 4, 0), rec([ch('A', { gold: 12 }), ch('B', { gold: 5 })]));
    const pay = list.find(x => x.o.pay);
    assert.equal(pay.state, 'manual');
    assert.equal(pay.info.ok, false);
    assert.match(pay.info.text, /17 gold, 3 short/);
    assert.equal(payInfo(o, rec([ch('A', { gold: 20 })])).ok, true);
    const item = back('road', 12, 0).find(x => x.pay);
    assert.equal(payInfo(item, rec([ch('A', { own: [12] })])).text, 'owned by A');
    assert.equal(payInfo(item, rec([ch('A')])).ok, false);
  },
};
