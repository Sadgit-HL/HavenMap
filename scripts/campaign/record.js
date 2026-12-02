// Campaign record: shape, validation and derived values. Pure data logic (no DOM, no storage), so the read-only
// view, the future server and the session commit can share it. Draft schema: docs/campaign-schema.md section 4.
// Ids refer to the generated tables in scripts/games/gh2_*.js and battle_goals.js.
import { CLASSES } from '../games/gh2_classes.js';
import { ALL_CLASSES } from './classList.js';
import { CARDS } from '../games/gh2_cards.js';
import { ITEMS } from './itemList.js';
import { SCENARIOS } from '../games/gh2_scenarios.js';
import { cleanAmd } from './amdDeck.js';
import { cleanRest } from './rest.js';
import { cleanSup } from './supply.js';
import { cleanRx, cleanRxOf } from './prescription.js';

export const RECORD_VERSION = 1;

// Scenario states (scn[n].s).
export const SCN_STATE = { LOCKED: 0, UNLOCKED: 1, COMPLETED: 2, LOCKED_OUT: 3 };
export const SCN_STATE_NAME = ['Locked', 'Unlocked', 'Completed', 'Locked out'];

/*
Record fields (all optional on load, defaults filled by normalize):
  v, ver            schema version, revision counter (optimistic locking)
  name, players     [{ seat, name }]
  party             { insp, avg, diff, diffName }   inspiration, average level, difficulty modifier
  rep               { demons, merchants, guard }    reputation, -10..20
  pros              prosperity checkmarks
  imb, don          imbuement boxes ticked (0..80) and gold donated to the Sanctuary of the Oak (0..100); counts. Older
                    records hold imb as the importer's raw "row:col" list of both box grids: normalize converts it
  stk, cls          sticker labels, unlocked class names
  avail             class names available in this campaign (optional; absent = every class in scripts/campaign/classList.js)
  scn               { "<number>": { s, l?, p?, ch?, d? } }   state, level, party size, chests, date
  chars             [{ id, cls, name, seat?, lv, xp, gold, inh, traits, special, hand, deck, disc, act, lost, play, hord, tok, bench, own, items:[{id, st, s, f?}], am, rest? }]
                    own = the item ids the character owns (given from the Items tab); items = the owned items that are equipped (slot limits), with their state (f: 1 = a flip item turned to its back)
                    Every ability card of `deck` is in exactly one place: lost, disc (discard pile, last = top), play, act (active area) or the hand
                    (all the rest). play = [slot 1, slot 2], each null or { id, up } (up = face up); only hand cards enter a slot, slot 1 sets the
                    initiative. hord = manual hand order [cardId] or null (null = sorted by initiative),
                    hgrid = cell of a hand card in the grid layout { cardId: cell } or null (cells count along 6 columns; cards without a cell fill the free cells),
                    tok = class special tokens { key: count or state index } (scripts/campaign/classTokens.js)
                    bgo, pqo = battle goals (3) and personal quests (2) just drawn, one to be kept, or null; pqc = { questSlug: [count per requirement] };
                    notes = free text of the journal (markdown)
                    pk = perks taken { perks: [index into the class perk list], boxes: { index: ticked-box mask of a multi-box perk }, ms: [masteries achieved, index into scripts/games/masteries.js] } (scripts/amd/heroDeck.js);
                    the modifier deck follows from it (scripts/campaign/amdDeck.js)
                    amd = the modifier deck's draw state (optional; absent = full deck, nothing placed): { disc: { key: n }, order: [key],
                    adj: { key: +-n }, bless, curse, top: [key], bot: [key], act: [key] } (amdDeck.js cleanAmd, edit.js charAm)
                    special = special traits gained through events (keys of scripts/campaign/traits.js)
  items             { unl: [itemId], taken: { itemId: copies in use } }
  events            { city, road: { top, bottom, out, locked }, pend? }   piles are ordered, see scripts/campaign/events.js
                    pend = the open events, one per deck: { city?: e, road?: e } with e = { kind, id, votes: { seat: label }, closed?, rnd? }
                    marks = { "road:4": [1] }   ticked box indexes of cards with boxes (the card keeps them in every pile)
                    notes = { "road:4": "text" }   free note on a card
  evlog             finished events [{ kind, id, opt, votes, rnd?, closed?, place }]
  decks             { bg, tre, mp }                 battle goals drawn, treasures claimed, med packs
  sup               { 'c:<card id>' | 'i:<item id>': charId }   the supply of the Sawbones (medical packs) and the Quartermaster (items QM1 to QM9): what is lent to whom; a key that is not listed is in the supply (scripts/campaign/supply.js)
  bgs, pq           battle goals of the current scenario and personal quests that are out of the deck: { slug: { st: 'mine'|'done'|'disc'|'locked', c: charId|null } }   (disc = discarded from this scenario's deck; locked = a personal quest not unlocked yet; no entry = unlocked, in the deck)
                    (c = the character who holds it, null = a player who is not in the app; a slug that is not listed is in the deck)
  enh, retired      enhancement log [{ cls, card, top, bottom, price? }] (top and bottom = what was added, price = gold paid), retired characters
  log               edit history, oldest first: [{ t: epoch ms, u: user, tab, kind, d }] (scripts/campaign/changelog.js), the last 1000 kept
  resLinks          { "<resource title>|<game>": url }   overrides scripts/games/resources.js's own link for that cell
*/
// The class names available in the campaign: r.avail when set, otherwise every class. Unlocked classes are always available.
export function availableSet(r) {
  const names = r.avail ? [...r.avail, ...(r.cls || [])] : ALL_CLASSES.map(c => c.name);
  return new Set(names.map(n => String(n).toLowerCase()));
}

export function emptyRecord() {
  return {
    v: RECORD_VERSION, ver: 1, name: '', players: [],
    party: { insp: 0, avg: 1, diff: 0, diffName: 'Normal' },
    rep: { demons: 0, merchants: 0, guard: 0 }, pros: 0, imb: 0, don: 0, stk: [], cls: [],
    scn: {}, chars: [], items: { unl: [], taken: {} },
    events: { city: { top: [], bottom: [], out: [], locked: [] }, road: { top: [], bottom: [], out: [], locked: [] }, marks: {}, notes: {} }, evlog: [],
    decks: { bg: [], tre: [], mp: [] }, sup: {}, bgs: {}, pq: {}, enh: [], retired: [], resLinks: {}, log: [],
  };
}

const REP_KEY = { 'Demons': 'demons', 'Merchants': 'merchants', 'City Guard': 'guard' };

// The open events of a record: { city?, road? }. Records saved while only one event could be open hold that one event
// ({ kind, id, votes }) and are converted.
function migratePend(p) {
  if (!p || typeof p !== 'object') return null;
  if (typeof p.kind === 'string' && p.id !== undefined) return { [p.kind]: p };
  const out = {};
  for (const k of ['city', 'road']) if (p[k] && typeof p[k] === 'object') out[k] = p[k];
  return Object.keys(out).length ? out : null;
}

// Fill defaults and accept the importer's slightly different spellings (tools/import-campaign-state.py).
export function normalize(raw) {
  const base = emptyRecord();
  const r = { ...base, ...(raw || {}) };
  r.party = { ...base.party, ...(r.party || {}) };
  const rep = { ...base.rep };
  for (const [k, v] of Object.entries(r.rep || {})) rep[REP_KEY[k] || k] = v;
  r.rep = rep;
  r.items = { unl: [], taken: {}, ...(r.items || {}) };
  r.events = { city: { ...base.events.city, ...(r.events?.city || {}) }, road: { ...base.events.road, ...(r.events?.road || {}) } };
  const pend = migratePend(raw?.events?.pend);
  if (pend) r.events.pend = pend;
  r.events.marks = { ...(raw?.events?.marks || {}) };
  r.events.notes = { ...(raw?.events?.notes || {}) };
  r.evlog = Array.isArray(r.evlog) ? r.evlog : [];
  r.decks = { ...base.decks, ...(r.decks || {}) };
  r.resLinks = { ...(r.resLinks || {}) };
  r.log = Array.isArray(r.log) ? r.log : [];
  // Imbuement is the sheet's left box grid (importer columns 4..13), the Sanctuary of the Oak donations the right one (21..30).
  if (Array.isArray(r.imb)) {
    const col = k => Number(String(k).split(':')[1]);
    const left = r.imb.filter(k => col(k) >= 4 && col(k) <= 13).length;
    r.don = r.imb.length - left;
    r.imb = left;
  }
  r.imb = Math.max(0, Math.min(80, Math.trunc(Number(r.imb)) || 0));
  r.don = Math.max(0, Math.min(100, Math.trunc(Number(r.don)) || 0));
  r.scn = r.scn || {};
  for (const k of ['bgs', 'pq']) r[k] = r[k] && typeof r[k] === 'object' && !Array.isArray(r[k]) ? r[k] : {};
  r.chars = (r.chars || []).map(normalizeChar);
  r.sup = cleanSup(r.sup, r.chars);
  cleanRx(r.chars);                                                                  // a prescription whose receiver is gone goes back to the Sawbones' discard pile
  // a monster level saved by the Monsters tab before 2026-11-18 (mon.lvl) becomes the difficulty: level minus the normal difficulty
  if (r.mon && r.mon.lvl != null) {
    r.party = { ...r.party, diff: Math.max(-2, Math.min(4, Number(r.mon.lvl) - normalDifficulty(r))) };
    r.mon = { ...r.mon }; delete r.mon.lvl;
  }
  return r;
}

// Markers on cards ('c:<card id>') and items ('i:<item id>'): [{ k, s?: 1 (sticker), x, y }] with x and y in percent of the card.
function cleanMarks(mk) {
  const out = {};
  if (!mk || typeof mk !== 'object' || Array.isArray(mk)) return out;
  for (const [key, list] of Object.entries(mk)) {
    if (!/^[ci]:\w+$/.test(key) || !Array.isArray(list)) continue;
    const a = list.filter(m => m && typeof m.k === 'string' && Number.isFinite(m.x) && Number.isFinite(m.y)).map(m => ({ k: m.k, ...(m.s ? { s: 1 } : {}), x: Math.max(0, Math.min(100, m.x)), y: Math.max(0, Math.min(100, m.y)) }));
    if (a.length) out[key] = a;
  }
  return out;
}

// A character with every field present. Each ability card is in one place only: a record that lists a card twice keeps it in
// the first of lost, discard, a play slot, active; play slots keep { id, up } or null; hord keeps hand cards only.
function normalizeChar(c) {
  const ch = { traits: [], special: [], deck: [], disc: [], act: [], lost: [], bench: [], items: [], play: [null, null], hord: null, hgrid: null, tok: {}, bgo: null, pqo: null, pqc: {}, notes: '', mk: {}, mp: {}, pk: { perks: [], boxes: {}, ms: [] }, ...c };
  // a card is owned once: the deck lists it once, and the bench does not list a card that is in the deck (an import may have both)
  ch.deck = [...new Set(Array.isArray(ch.deck) ? ch.deck : [])];
  ch.bench = [...new Set(Array.isArray(ch.bench) ? ch.bench : [])].filter(id => !ch.deck.includes(id));
  // the level 1 and X cards of the class are never locked: any that is missing from the pool goes to the bench
  const klass = classByName(ch.cls);
  if (klass) {
    const have = new Set([...ch.deck, ...ch.bench]);
    for (const k of CARDS) if (k.cls === klass.i && cardLevel(k.id) < 2 && !have.has(k.id)) ch.bench.push(k.id);
  }
  const seen = new Set();
  const take = list => (Array.isArray(list) ? list : []).filter(id => !seen.has(id) && seen.add(id));
  ch.lost = take(ch.lost);
  ch.disc = take(ch.disc);
  { const rs = cleanRest(ch.rest, ch.deck); if (rs) ch.rest = rs; else delete ch.rest; }                  // the last short rest (scripts/campaign/rest.js)
  const play = Array.isArray(ch.play) ? ch.play : [];
  ch.play = [0, 1].map(i => { const p = play[i]; return p && ch.deck.includes(p.id) && !seen.has(p.id) && seen.add(p.id) ? { id: p.id, up: !!p.up } : null; });
  ch.act = take(ch.act);
  { const rx = cleanRxOf(ch.rx, ch.deck, seen); if (Object.keys(rx).length) ch.rx = rx; else delete ch.rx; }   // prescriptions given to other characters (scripts/campaign/prescription.js)
  ch.bgo = Array.isArray(ch.bgo) ? ch.bgo.slice(0, 3) : null;
  ch.pqo = Array.isArray(ch.pqo) ? ch.pqo.slice(0, 2) : null;
  if (!ch.pqc || typeof ch.pqc !== 'object' || Array.isArray(ch.pqc)) ch.pqc = {};
  ch.items = (Array.isArray(ch.items) ? ch.items : []).map(it => { const o = { ...it, s: Math.max(0, Math.min(2, Math.trunc(Number(it.s ?? ((it.st || []).some(Boolean) ? 1 : 0))) || 0)) }; if (o.f) o.f = 1; else delete o.f; return o; });
  { const seenIt = new Set(); ch.own = [...(Array.isArray(ch.own) ? ch.own : []), ...ch.items.map(it => it.id)].filter(id => !seenIt.has(String(id)) && seenIt.add(String(id))); }   // the equipped items are owned
  ch.notes = typeof ch.notes === 'string' ? ch.notes : '';
  ch.mk = cleanMarks(ch.mk);
  ch.mp = ch.mp && typeof ch.mp === 'object' && !Array.isArray(ch.mp) ? Object.fromEntries(Object.entries(ch.mp).filter(([k, v]) => /^c:\d+$/.test(k) && Number.isInteger(v) && v >= 0 && v <= 9999)) : {};
  { const pk = ch.pk && typeof ch.pk === 'object' ? ch.pk : {}; ch.pk = { chk: Math.max(0, Math.min(18, Math.trunc(Number(pk.chk)) || 0)), perks: [...new Set((Array.isArray(pk.perks) ? pk.perks : []).map(Number).filter(n => Number.isInteger(n) && n >= 0))].sort((x, y) => x - y), boxes: pk.boxes && typeof pk.boxes === 'object' && !Array.isArray(pk.boxes) ? pk.boxes : {}, ms: [...new Set((Array.isArray(pk.ms) ? pk.ms : []).map(Number).filter(n => Number.isInteger(n) && n >= 0))].sort((x, y) => x - y) }; }
  ch.tok = ch.tok && typeof ch.tok === 'object' && !Array.isArray(ch.tok) ? Object.fromEntries(Object.entries(ch.tok).map(([k, v]) => [k, Math.max(0, Math.min(99, Math.trunc(Number(v)) || 0))])) : {};
  if (Array.isArray(ch.hord)) { const own = new Set(); ch.hord = ch.hord.filter(id => ch.deck.includes(id) && !seen.has(id) && !own.has(id) && own.add(id)); } else ch.hord = null;
  if (ch.hgrid && typeof ch.hgrid === 'object' && !Array.isArray(ch.hgrid)) {
    const cells = new Set(), out = {};
    for (const [k, v] of Object.entries(ch.hgrid)) { const id = Number(k); if (ch.deck.includes(id) && Number.isInteger(v) && v >= 0 && v < 300 && !cells.has(v)) { out[id] = v; cells.add(v); } }
    ch.hgrid = Object.keys(out).length ? out : null;
  } else ch.hgrid = null;
  { const amd = cleanAmd(ch.amd); if (amd) ch.amd = amd; else delete ch.amd; }
  return ch;
}

// List of problems; an empty list means the record is usable. Does not throw.
export function validate(r) {
  const issues = [];
  if (!r || typeof r !== 'object') return ['not an object'];
  if (r.v !== undefined && r.v > RECORD_VERSION) issues.push(`record version ${r.v} is newer than ${RECORD_VERSION}`);
  const cardIds = new Set(CARDS.map(c => c.id));
  const itemIds = new Set(ITEMS.map(i => i.id));
  const scnNums = new Set(SCENARIOS.map(s => String(s.n)));
  for (const n of Object.keys(r.scn || {})) if (!scnNums.has(n)) issues.push(`unknown scenario ${n}`);
  for (const id of r.items?.unl || []) if (!itemIds.has(id)) issues.push(`unknown item ${id}`);
  for (const c of r.chars || []) {
    for (const id of [...(c.deck || []), ...(c.bench || [])]) if (!cardIds.has(id)) issues.push(`${c.name}: unknown card ${id}`);
    for (const it of c.items || []) if (!itemIds.has(it.id)) issues.push(`${c.name}: unknown item ${it.id}`);
  }
  return issues;
}

// --- derived values ---------------------------------------------------------------------------------------

// Scenario level: half the average party level (rounded up) plus the difficulty modifier, clamped 0..7.
// (Gloomhaven rule, using the sheet's own "Average Level" and difficulty value.) Unverified for GH2 2e edge cases.
// The scenario level (monster level) of the campaign: the normal difficulty plus the difficulty (party.diff), clamped 0..7. One
// value for the Overview (Party) and the Monsters tab (since 2026-11-18; the Monsters tab had its own level, mon.lvl, before).
export function scenarioLevel(r) {
  return Math.max(0, Math.min(7, normalDifficulty(r) + (r.party?.diff || 0)));
}
// The scenario level table of the rulebook, indexed by scenario level 0..7: gold conversion (gold per loot coin), trap damage,
// hazardous terrain damage, bonus experience at the end of a scenario. (The monster level is the scenario level itself.)
export const SCENARIO_SCALING = {
  gold: [2, 2, 3, 3, 4, 4, 5, 6],
  trap: [2, 3, 4, 5, 6, 7, 8, 9],
  hazard: [1, 2, 2, 2, 3, 3, 3, 4],
  xp: [4, 6, 8, 10, 12, 14, 16, 18],
};
export function scenarioScaling(r) {
  const l = scenarioLevel(r), S = SCENARIO_SCALING;
  return { level: l, gold: S.gold[l], trap: S.trap[l], hazard: S.hazard[l], xp: S.xp[l] };
}
// The scenario levels the difficulty range (-2 .. +4) allows at the party's normal difficulty.
export const scenarioLevelRange = r => [Math.max(0, normalDifficulty(r) - 2), Math.min(7, normalDifficulty(r) + 4)];

// Average character level, from the mercenaries' own levels (the stored party.avg only when there are none), and the normal difficulty:
// that average halved and rounded up, clamped 0..7 (Overview tab, party modal, default monster level of the Monsters tab).
export const partyAvg = r => (r.chars?.length ? r.chars.reduce((s, c) => s + (c.lv || 0), 0) / r.chars.length : (r.party?.avg || 0));
export const normalDifficulty = r => Math.max(0, Math.min(7, Math.ceil(partyAvg(r) / 2)));

// Prosperity level from checkmarks. The sheet has 90 boxes in two rows of 45; level N starts at box index
// PROSPERITY_START[N-1] (read from the level numbers above the boxes), so level N is reached by ticking that box.
export const PROSPERITY_START = [0, 5, 12, 22, 33, 45, 59, 74, 89];
export function prosperityLevel(checks) {
  let lv = 1;
  for (let i = 0; i < PROSPERITY_START.length; i++) if (checks > PROSPERITY_START[i]) lv = i + 1;
  return lv;
}

export const classByName = name => CLASSES.find(c => c.name.toLowerCase() === String(name || '').toLowerCase());

// Where an ability card of the character's deck is: 'hand', 'active', 'play1', 'play2', 'discard', 'lost' or 'lent' (a prescription given away; not a zone to move to).
export const CARD_ZONES = ['hand', 'active', 'play1', 'play2', 'discard', 'lost'];
export function zoneOf(c, id) {
  if ((c.lost || []).includes(id)) return 'lost';
  if ((c.disc || []).includes(id)) return 'discard';
  const play = c.play || [];
  if (play[0]?.id === id) return 'play1';
  if (play[1]?.id === id) return 'play2';
  if ((c.act || []).includes(id)) return 'active';
  if (c.rx && Object.hasOwn(c.rx, id)) return 'lent';                                // a prescription given to another character
  return 'hand';
}

// Ability card ids in the hand (deck order): the selected deck minus lost, discard, play slots and the active area.
export function handOf(c) {
  const out = new Set([...(c.disc || []), ...(c.act || []), ...(c.lost || []), ...Object.keys(c.rx || {}).map(Number), ...(c.play || []).filter(Boolean).map(p => p.id)]);
  return (c.deck || []).filter(id => !out.has(id));
}

const CARD_INFO = new Map(CARDS.map(k => [k.id, k]));
const cardIni = id => CARD_INFO.get(id)?.ini ?? Infinity;             // unknown initiative sorts last
// Card level for sorting: X cards first, then 1 to 9, then the rest (M and unknown).
export const cardLevel = id => { const lv = CARD_INFO.get(id)?.lv; return lv === 'X' ? 0 : Number.isFinite(Number(lv)) && lv !== undefined ? Number(lv) : 99; };

// The card pool of a character: every card it owns (the deck of the scenario plus the other owned cards), and how many level up cards
// it may still pick (level - 1 minus the owned cards of level 2 and up; the cards of level 1 and X are the starting pool).
export const ownedCards = c => [...new Set([...c.deck, ...c.bench])];
export const pendingPicks = c => Math.max(0, (c.lv || 1) - 1 - ownedCards(c).filter(id => { const l = cardLevel(id); return l >= 2 && l < 99; }).length);

// Hand size of a character: the number set on the character (chars[].hand), else the class's hand size (gh2_classes.js, from the
// Secretariat data), else 0 (no limit).
export function handLimit(c) {
  return c?.hand || CLASSES.find(k => k.name.toLowerCase() === String(c?.cls || '').toLowerCase())?.hand || 0;
}

// The hand in display order. hord null = automatic: lowest initiative first, deck order for ties and unknown initiatives.
// With a manual order (hord) the cards follow it; hand cards missing from hord (new in the deck) come after, by initiative.
export function handList(c) {
  const hand = handOf(c).sort((a, b) => (cardIni(a) === cardIni(b) ? 0 : cardIni(a) < cardIni(b) ? -1 : 1));
  if (!Array.isArray(c.hord)) return hand;
  const pos = id => { const i = c.hord.indexOf(id); return i < 0 ? Infinity : i; };
  return hand.sort((a, b) => (pos(a) === pos(b) ? 0 : pos(a) < pos(b) ? -1 : 1));
}

// The hand in the grid layout: 6 columns, cells[i] = card id or null. Cards keep the cell saved in hgrid; the others fill the free cells
// in hand order. At least 2 rows, room for the hand limit, and one more row only when every cell is taken, so there is always a free cell.
export const HAND_COLS = 6;
export function handGrid(c, limit = 0) {
  const hand = handList(c), saved = c.hgrid && typeof c.hgrid === 'object' ? c.hgrid : {};
  const cells = [], rest = [];
  for (const id of hand) { const n = saved[id]; if (Number.isInteger(n) && n >= 0 && cells[n] === undefined) cells[n] = id; else rest.push(id); }
  let n = 0;
  for (const id of rest) { while (cells[n] !== undefined) n++; cells[n] = id; }
  let rows = Math.max(2, Math.ceil(Math.max(limit, hand.length, cells.length) / HAND_COLS));
  if (hand.length >= rows * HAND_COLS) rows++;
  return { cols: HAND_COLS, cells: Array.from({ length: rows * HAND_COLS }, (_, i) => cells[i] ?? null) };
}

// Copies of an item in use: the number of characters owning it (calculated from the character sheets,
// not stored; `items.taken` of an imported record is ignored).
export const ownsItem = (c, id) => (c.own || []).some(x => String(x) === String(id)) || (c.items || []).some(it => String(it.id) === String(id));
export function itemsInUse(r, item) {
  return r.chars.filter(c => ownsItem(c, item.id)).length;
}

// Item slots: head, body and legs one each, hands two (a one-handed item uses 1, a two-handed item 2), small items half the level rounded up.
export const SLOT_ORDER = ['head', 'body', 'legs', '1H', '2H', 'small'];
export const SLOT_LABEL = { head: 'Head', body: 'Body', legs: 'Legs', '1H': 'One hand', '2H': 'Two hands', small: 'Small items' };
export const slotLimits = lv => ({ head: 1, body: 1, legs: 1, hands: 2, small: Math.ceil((lv || 1) / 2) });
export function slotUse(items) {
  const u = { head: 0, body: 0, legs: 0, hands: 0, small: 0 };
  for (const it of items) { if (it.slot === '1H') u.hands += 1; else if (it.slot === '2H') u.hands += 2; else if (it.slot in u) u[it.slot] += 1; }
  return u;
}
export function itemFits(items, it, lv) {
  const u = slotUse(items), l = slotLimits(lv);
  return it.slot === '1H' ? u.hands + 1 <= l.hands : it.slot === '2H' ? u.hands + 2 <= l.hands : (u[it.slot] ?? 99) + 1 <= (l[it.slot] ?? 0);
}

// Copies of an item still in the shop (total copies minus copies in use); 0 when locked.
export function shopCopies(r, item) {
  if (!r.items.unl.includes(item.id)) return 0;
  return Math.max(0, (item.n || 0) - itemsInUse(r, item));
}

// Scenarios that unlock this one (reverse arrows of the flow chart).
export function unlockedBy(n) {
  return SCENARIOS.filter(s => (s.unl || []).includes(n)).map(s => s.n);
}

// A scenario is available when it is unlocked or was a start scenario, and not yet completed.
export function isAvailable(r, s) {
  const st = r.scn[String(s.n)]?.s;
  return st === SCN_STATE.UNLOCKED;
}
