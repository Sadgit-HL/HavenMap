import assert from 'node:assert/strict';
import { emptyRecord, normalize, validate, scenarioLevel, scenarioScaling, normalDifficulty, SCN_STATE } from '../../scripts/campaign/record.js';
import { setPerkChecks, setScenarioState, setParty, addCharacter, setCharacter } from '../../scripts/campaign/edit.js';
import { SCENARIOS } from '../../scripts/games/gh2_scenarios.js';
import { withChars } from './helpers.mjs';
import { CARDS } from '../../scripts/games/gh2_cards.js';
import { classByName, ownedCards, cardLevel } from '../../scripts/campaign/record.js';

const linking = () => SCENARIOS.find(x => (x.unl || []).length);

export const tests = {
  'perk checkmarks: set, clamp, normalize'() {
    const r = normalize(withChars(1)), id = r.chars[0].id;
    assert.equal(r.chars[0].pk.chk, 0);
    const a = setPerkChecks(r, id, 7);
    assert.equal(a.chars[0].pk.chk, 7);
    assert.equal(setPerkChecks(a, id, 19), a);
    assert.equal(setPerkChecks(a, id, -1), a);
    assert.equal(setPerkChecks(a, id, 7), a);
    const j = JSON.parse(JSON.stringify(a)); j.chars[0].pk.chk = 99;
    assert.equal(normalize(j).chars[0].pk.chk, 18);
  },
  'normalize puts missing level 1 and X cards into the pool'() {
    const r = withChars(1), c = r.chars[0], k = classByName(c.cls);
    const base = CARDS.filter(x => x.cls === k.i && cardLevel(x.id) < 2).map(x => x.id);
    c.deck = []; c.bench = [];
    const n = normalize(JSON.parse(JSON.stringify(r))).chars[0];
    for (const id of base) assert.ok(ownedCards(n).includes(id));
  },
  'empty record is valid'() {
    assert.deepEqual(validate(emptyRecord()), []);
  },
  'normalize is idempotent'() {
    const a = normalize(JSON.parse(JSON.stringify(withChars(2))));
    assert.deepEqual(normalize(JSON.parse(JSON.stringify(a))), a);
  },
  'normalize survives junk'() {
    for (const raw of [null, undefined, {}]) {
      assert.ok(Array.isArray(normalize(raw).chars));
    }
  },
  'validate flags unknown scenario and item'() {
    const r = emptyRecord(); r.scn['99999'] = { s: 1 }; r.items.unl.push(-5);
    assert.equal(validate(r).length, 2);
  },
  'edit functions return a new record and bump ver'() {
    const r = emptyRecord(), n = setParty(r, 'diff', 1);
    assert.notEqual(n, r);
    assert.equal(n.ver, (r.ver || 0) + 1);
    assert.equal(r.party.diff, emptyRecord().party.diff);
  },
  'party values are clamped'() {
    assert.equal(setParty(emptyRecord(), 'diff', 99).party.diff, 4);
    assert.equal(setParty(emptyRecord(), 'diff', -99).party.diff, -2);
  },
  'completing a scenario unlocks the linked ones'() {
    const s = linking(), r = setScenarioState(emptyRecord(), s.n, SCN_STATE.COMPLETED);
    assert.equal(r.scn[String(s.n)].s, SCN_STATE.COMPLETED);
    for (const u of s.unl) if (SCENARIOS.some(x => x.n === u)) assert.ok(r.scn[String(u)].s >= SCN_STATE.UNLOCKED);
  },
  'completing with unlockNext false unlocks nothing'() {
    const r = setScenarioState(emptyRecord(), linking().n, SCN_STATE.COMPLETED, { unlockNext: false });
    assert.equal(Object.keys(r.scn).length, 1);
  },
  'setting a scenario back to locked removes its entry'() {
    const n = SCENARIOS[0].n, r = setScenarioState(setScenarioState(emptyRecord(), n, SCN_STATE.UNLOCKED), n, SCN_STATE.LOCKED);
    assert.equal(r.scn[String(n)], undefined);
  },
  'unknown scenario or state is ignored'() {
    const r = emptyRecord();
    assert.equal(setScenarioState(r, 99999, 1), r);
    assert.equal(setScenarioState(r, SCENARIOS[0].n, 42), r);
  },
  'scenario level follows party level and difficulty, clamped 0 to 7'() {
    let r = withChars(2);
    r = { ...r, chars: r.chars.map(c => ({ ...c, lv: 9 })) };
    assert.equal(normalDifficulty(r), 5);
    assert.equal(scenarioLevel(setParty(r, 'diff', 4)), 7);
    assert.equal(scenarioLevel(setParty({ ...r, chars: r.chars.map(c => ({ ...c, lv: 1 })) }, 'diff', -2)), 0);
  },
  'scenario scaling table follows the scenario level'() {
    const r = withChars(2);
    const at = l => scenarioScaling({ ...r, chars: r.chars.map(c => ({ ...c, lv: 1 })), party: { ...r.party, diff: l - 1 } });
    assert.deepEqual(at(0), { level: 0, gold: 2, trap: 2, hazard: 1, xp: 4 });
    assert.deepEqual(at(4), { level: 4, gold: 4, trap: 6, hazard: 3, xp: 12 });
    assert.deepEqual(at(7), { level: 7, gold: 6, trap: 9, hazard: 4, xp: 18 });
  },
  'adding the same class twice is refused'() {
    const r = withChars(1);
    assert.equal(addCharacter(r, { cls: r.chars[0].cls, name: 'Dup' }), r);
  },
  'character values are clamped'() {
    const r = withChars(1), n = setCharacter(r, r.chars[0].id, 'gold', 99999);
    assert.ok(n.chars[0].gold <= 9999);
  },
};
