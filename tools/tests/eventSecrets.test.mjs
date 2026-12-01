import assert from 'node:assert/strict';
import { EVENT_SECRETS, secretSection, voteKeys } from '../../scripts/campaign/eventSecrets.js';
import { setVote } from '../../scripts/campaign/edit.js';
import { tally } from '../../scripts/campaign/events.js';
import { CLASS_TRAITS } from '../../scripts/games/gh2_class_traits.js';
import { EVENT_FRONT } from '../../scripts/games/gh2_event_front.js';

const classOf = species => Object.keys(CLASS_TRAITS).find(k => CLASS_TRAITS[k][3] === species);
const ch = cls => ({ name: cls, cls, traits: [], special: [] });

export const tests = {
  'secret sections are the card number .1 and the cards exist'() {
    for (const [kind, cards] of Object.entries(EVENT_SECRETS)) for (const [id, s] of Object.entries(cards)) {
      assert.equal(s.section, `${id}.1`);
      assert.ok(EVENT_FRONT[kind][id], `${kind} ${id}`);
      assert.ok(classOf(s.species), s.species);
    }
  },
  'shown only with a character of the species in the party'() {
    assert.equal(secretSection({ chars: [ch(classOf('lurker'))] }, 'road', 2), '2.1');
    assert.equal(secretSection({ chars: [ch(classOf('algox'))] }, 'road', 35), '35.1');
    assert.equal(secretSection({ chars: [ch(classOf('algox'))] }, 'road', 2), null);
    assert.equal(secretSection({ chars: [] }, 'road', 2), null);
    assert.equal(secretSection({ chars: [ch(classOf('lurker'))] }, 'road', 3), null);
  },
  'S joins the vote keys only when unlocked, and a vote for S decides the event'() {
    const r0 = { chars: [ch(classOf('algox'))] };
    assert.deepEqual(voteKeys(r0, 'road', 35), ['A', 'B', 'S']);
    assert.deepEqual(voteKeys({ chars: [] }, 'road', 35), ['A', 'B']);
    const r = { chars: [ch(classOf('algox'))], players: [{ seat: 0 }], events: { pend: { road: { id: 35, votes: {} } } } };
    const r1 = setVote(r, 'road', 0, 'S');
    assert.equal(r1.events.pend.road.votes[0], 'S');
    assert.equal(tally(r1.events.pend.road, voteKeys(r1, 'road', 35), [0]).opt, 'S');
    assert.equal(setVote({ ...r, chars: [] }, 'road', 0, 'S').events.pend.road.votes[0], undefined);
  },
};
