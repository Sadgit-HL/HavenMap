// Secret resolutions of event cards: a card that leads straight to a section of the section book when a character of a given species is in the party.
// Hand maintained (not generated). Species are the last entry of CLASS_TRAITS (scripts/games/gh2_class_traits.js), lower case.
// EVENT_SECRETS[kind][card number] = { species, section }. Pure functions.
import { characterTraits } from './outcomes.js';
import { frontOf, optionKeys } from './events.js';

export const SECRET_KEY = 'S';                    // the vote key of the secret resolution

export const EVENT_SECRETS = {
  city: {
    13: { species: 'lurker', section: '13.1' },
  },
  road: {
    2: { species: 'lurker', section: '2.1' },
    35: { species: 'algox', section: '35.1' },
    43: { species: 'unfettered', section: '43.1' },
    61: { species: 'unfettered', section: '61.1' },
  },
};

// The secret resolution of a card for this party: { section, species, who (names of the characters of that species) }, or null when the card has none or nobody in the
// party has the species (it stays hidden).
export function secretOf(r, kind, id) {
  const s = EVENT_SECRETS[kind]?.[id];
  if (!s) return null;
  const who = (r.chars || []).filter(c => characterTraits(c).has(s.species)).map(c => c.name);
  return who.length ? { section: s.section, species: s.species, who } : null;
}

// The section of a card's secret resolution whether or not the party unlocks it (for a card already decided that way), or ''.
export const secretSectionOf = (kind, id) => EVENT_SECRETS[kind]?.[id]?.section ?? '';

export const secretSection = (r, kind, id) => secretOf(r, kind, id)?.section ?? null;

// The keys a seat can vote for: the options of the card, and S (the secret resolution) when the party unlocks it.
export const voteKeys = (r, kind, id) => [...optionKeys(frontOf(kind, id)), ...(secretOf(r, kind, id) ? [SECRET_KEY] : [])];
