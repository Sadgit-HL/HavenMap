// Campaign record edits. Every function takes a record and returns a NEW record with `ver` bumped (the record
// passed in is never changed), so callers can keep history for undo and the server can later use `ver` for
// optimistic locking. Invalid input is clamped or ignored, never thrown. Pure data logic, no DOM, no storage.
import { SCENARIOS, STICKERS } from '../games/gh2_scenarios.js';
import { ITEMS } from './itemList.js';
import { CLASSES } from '../games/gh2_classes.js';
import { ALL_CLASSES } from './classList.js';
import { prosperityLevel } from './record.js';
import { SCN_STATE, availableSet, CARD_ZONES, zoneOf, handList, cardLevel, ownedCards, pendingPicks, handLimit, normalDifficulty, classByName, SLOT_ORDER, itemsInUse, ownsItem, handGrid } from './record.js';
import { CARDS } from '../games/gh2_cards.js';
import { ITEM_COSTS } from './itemList.js';
import { PROSPERITY_ITEMS } from '../games/gh2_prosperity.js';
import { FH_CROSSOVER_PROSPERITY } from '../games/fh_crossover_items.js';
import { SPECIAL_TRAITS } from './traits.js';
import { tokenDefs, markerTokens, MARK_STICKERS } from './classTokens.js';
import { perkList, amdAct, amOwner, drawState, cleanAmd, AM_SPECIAL } from './amdDeck.js';
import { restPool, canShortRest, restRedoable } from './rest.js';
import { supplyKey, validSupplyKey, inSupply, cleanSup } from './supply.js';
import { cleanRx } from './prescription.js';
import { itemDesignPool, scenarioPool, pickOne } from './draws.js';
import { MON_MAX, monOf, monsterById, deckCards, deckState, deckNeedsShuffle, monSlugs } from './monsters.js';
import { MASTERIES } from '../games/masteries.js';
import { BATTLE_GOALS } from '../games/battle_goals.js';
import { PERSONAL_QUESTS } from '../games/gh2_quests.js';
import { GH2_PQ } from '../games/gh2_pq_text.js';
import { voteKeys } from './eventSecrets.js';
import { EVENT_TABLE, PILES, frontOf, boxState, markKey, eventPlace, nextEvent, seatList, tally, cryptoRandom } from './events.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const toInt = v => { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? n : null; };

function edit(r, fn) {
  const n = structuredClone(r);
  fn(n);
  if (n.sup && Object.keys(n.sup).length) n.sup = cleanSup(n.sup, n.chars);        // a loan whose card or item the character no longer holds is back in the supply
  cleanRx(n.chars);                                                                // a prescription whose receiver is gone goes back to the discard pile
  n.ver = (r.ver || 0) + 1;
  return n;
}

// --- party and campaign values -------------------------------------------------------------------------------

const PARTY_RANGE = { avg: [1, 9], diff: [-2, 4], insp: [0, 99] };
export function setParty(r, key, value) {
  const range = PARTY_RANGE[key], n = toInt(value);
  if (!range || n === null) return r;
  return edit(r, x => { x.party[key] = clamp(n, ...range); });
}

export const REP_FACTIONS = ['demons', 'merchants', 'guard'];
export function setReputation(r, faction, value) {
  const n = toInt(value);
  if (!REP_FACTIONS.includes(faction) || n === null) return r;
  return edit(r, x => { x.rep[faction] = clamp(n, -10, 20); });
}

export function setProsperity(r, value) {
  const n = toInt(value);
  return n === null ? r : edit(r, x => {
    const was = prosperityLevel(r.pros), now = prosperityLevel(clamp(n, 0, 90));
    x.pros = clamp(n, 0, 90);
    // A level reached unlocks its items (GH2E and Frosthaven crossover); a level given up locks them again (also those unlocked by hand).
    for (let lv = Math.min(was, now) + 1; lv <= Math.max(was, now); lv++) {
      for (const id of [...(PROSPERITY_ITEMS[lv] || []), ...(FH_CROSSOVER_PROSPERITY[lv] || [])]) {
        const has = x.items.unl.includes(id);
        if (now > was && !has) x.items.unl.push(id);
        if (now < was && has) { x.items.unl = x.items.unl.filter(v => v !== id); delete x.items.taken[String(id)]; }
      }
    }
  });
}

export function setImbuement(r, value) {
  const n = toInt(value);
  return n === null ? r : edit(r, x => { x.imb = clamp(n, 0, 80); });
}

export function setDonations(r, value) {
  const n = toInt(value);
  return n === null ? r : edit(r, x => { x.don = clamp(n, 0, 100); });
}

// --- scenarios -----------------------------------------------------------------------------------------------

const scenarioByNum = new Map(SCENARIOS.map(s => [String(s.n), s]));

// Set a scenario's state. Completing one also unlocks the scenarios it links to that are still locked
// (the flow chart arrows), unless `opts.unlockNext` is false. Leaving the completed state drops the result record.
export function setScenarioState(r, n, state, opts = {}) {
  const key = String(n);
  const s = scenarioByNum.get(key);
  if (!s || !Object.values(SCN_STATE).includes(state)) return r;
  return edit(r, x => {
    const cur = x.scn[key] || {};
    x.scn[key] = state === SCN_STATE.COMPLETED ? { ...cur, s: state } : { s: state };
    if (state === SCN_STATE.LOCKED) delete x.scn[key];
    if (state === SCN_STATE.COMPLETED && opts.unlockNext !== false) {
      for (const u of s.unl || []) {
        if (scenarioByNum.has(String(u)) && !(x.scn[String(u)]?.s > SCN_STATE.LOCKED)) x.scn[String(u)] = { s: SCN_STATE.UNLOCKED };
      }
    }
  });
}

// Result record of a completed scenario: l level, p party size, ch chest numbers (array or "1, 2" text), d ISO date.
export function setScenarioResult(r, n, patch) {
  const key = String(n);
  if (r.scn[key]?.s !== SCN_STATE.COMPLETED) return r;
  return edit(r, x => {
    const cur = x.scn[key];
    if ('l' in patch) { const v = toInt(patch.l); if (v !== null) cur.l = clamp(v, -2, 3); }
    if ('p' in patch) { const v = toInt(patch.p); if (v !== null) cur.p = clamp(v, 1, 4); }
    if ('d' in patch) { if (patch.d) cur.d = String(patch.d).slice(0, 10); else delete cur.d; }
    if ('ch' in patch) {
      const list = (Array.isArray(patch.ch) ? patch.ch : String(patch.ch).split(/[,\s]+/)).map(toInt).filter(v => v !== null && v > 0);
      if (list.length) cur.ch = list; else delete cur.ch;
    }
  });
}

// --- items ---------------------------------------------------------------------------------------------------

const itemById = new Map(ITEMS.map(i => [String(i.id), i]));

export function setItemUnlocked(r, id, unlocked) {
  const item = itemById.get(String(id));
  if (!item) return r;
  return edit(r, x => {
    const has = x.items.unl.includes(item.id);
    if (unlocked && !has) x.items.unl.push(item.id);
    if (!unlocked && has) {
      x.items.unl = x.items.unl.filter(v => v !== item.id);
      delete x.items.taken[String(item.id)];
    }
  });
}

// Copies of an item in use by players, 0 .. total copies.
export function setItemTaken(r, id, value) {
  const item = itemById.get(String(id)), n = toInt(value);
  if (!item || n === null) return r;
  return edit(r, x => {
    const v = clamp(n, 0, item.n || 0);
    if (v) x.items.taken[String(item.id)] = v; else delete x.items.taken[String(item.id)];
  });
}

// --- events and decks ----------------------------------------------------------------------------------------

export const EVENT_PLACES = ['', 'top', 'bottom', 'out', 'locked'];      // '' = the undefined part of the deck
const EVENT_KINDS_ = ['city', 'road'];

// Remove a card from every pile.
function unplace(x, kind, id) {
  for (const p of PILES) x.events[kind][p] = x.events[kind][p].filter(v => v !== id);
}
// Put a card into a pile. top: to the front (drawn first). bottom, out, locked: to the end.
function place(x, kind, id, where) {
  const list = x.events[kind][where];
  if (where === 'top') list.unshift(id); else if (list) list.push(id);
}

// Move a card to a pile (it leaves the pile it was in). Placing it where it already is changes nothing.
export function setEventPlace(r, kind, id, where) {
  if (!EVENT_KINDS_.includes(kind) || !EVENT_PLACES.includes(where) || !eventIds(kind).has(id)) return r;
  if (eventPlace(r, kind, id) === where) return r;
  return edit(r, x => { unplace(x, kind, id); if (where) place(x, kind, id, where); });
}

// Drop a card at a place: where is top, bottom, '' (deck), out or locked. For top and bottom `index` is the position in
// that pile (0 = first drawn); a card dropped into the deck, discarded or locked pile has no position (discarded and locked
// cards are appended, the deck is unordered). Dropping a card inside its own pile moves it to the index.
export function moveEventTo(r, kind, id, where, index = 0) {
  if (!EVENT_KINDS_.includes(kind) || !EVENT_PLACES.includes(where) || !eventIds(kind).has(id)) return r;
  const from = eventPlace(r, kind, id);
  const ordered = where === 'top' || where === 'bottom';
  if (from === where && !ordered) return r;
  return edit(r, x => {
    let i = Math.max(0, Math.trunc(Number(index)) || 0);
    if (from === where) {
      const old = x.events[kind][where].indexOf(id);
      if (old < i) i--;                              // the card itself no longer takes a place in front of the drop point
    }
    unplace(x, kind, id);
    if (!where) return;
    const list = x.events[kind][where];
    if (ordered) list.splice(Math.min(i, list.length), 0, id); else list.push(id);
  });
}

// Shuffle: the cards on top and on the bottom go back into the deck (the part with no known position, drawn at random).
// Discarded and locked cards stay where they are.
export function shuffleDeck(r, kind) {
  if (!EVENT_KINDS_.includes(kind) || !(r.events[kind].top.length || r.events[kind].bottom.length)) return r;
  return edit(r, x => { x.events[kind].top = []; x.events[kind].bottom = []; });
}

// Add locked cards to the deck (the part with no known position). Only locked cards are added: cards that are not in the
// card table of this deck, or are not locked, are skipped. Returns the new record.
export function addEventsToDeck(r, kind, ids) {
  if (!EVENT_KINDS_.includes(kind)) return r;
  const valid = eventIds(kind);
  const todo = [...new Set(ids)].filter(id => valid.has(id) && eventPlace(r, kind, id) === 'locked');
  if (!todo.length) return r;
  return edit(r, x => { for (const id of todo) unplace(x, kind, id); });
}

// Move a card up (-1) or down (+1) inside its pile (top, bottom or out).
export function moveEvent(r, kind, id, delta) {
  const where = eventPlace(r, kind, id);
  if (!['top', 'bottom', 'out'].includes(where)) return r;
  const i = r.events[kind][where].indexOf(id), j = i + (delta < 0 ? -1 : 1);
  if (j < 0 || j >= r.events[kind][where].length) return r;
  return edit(r, x => { const l = x.events[kind][where]; [l[i], l[j]] = [l[j], l[i]]; });
}

const eventIds = kind => new Set(EVENT_TABLE[kind].map(e => e.id));

// The event open in a deck (one per deck can be open at the same time), and helpers to set and clear it.
const openOf = (r, kind) => r.events.pend?.[kind];
function setOpen(x, kind, entry) { x.events.pend = { ...(x.events.pend || {}), [kind]: entry }; }
function clearOpen(x, kind) {
  delete x.events.pend[kind];
  if (!Object.keys(x.events.pend).length) delete x.events.pend;
}

// Draw the next card of a deck and open it for voting. Does nothing while this deck has an open event or is empty.
export function drawEvent(r, kind, rand) {
  if (!EVENT_KINDS_.includes(kind) || openOf(r, kind)) return r;
  const next = nextEvent(r, kind, rand);
  if (!next) return r;
  return edit(r, x => { unplace(x, kind, next.id); setOpen(x, kind, { kind, id: next.id, votes: {} }); });
}

// Open a card by number (a card read from the table, for a card that was drawn without the app). Any pile except locked.
export function openEvent(r, kind, id) {
  if (!EVENT_KINDS_.includes(kind) || openOf(r, kind) || !eventIds(kind).has(id) || eventPlace(r, kind, id) === 'locked') return r;
  return edit(r, x => { unplace(x, kind, id); setOpen(x, kind, { kind, id, votes: {} }); });
}

// Put the open event of a deck back on top without resolving it (an accidental draw).
export function cancelEvent(r, kind) {
  const p = openOf(r, kind);
  if (!p) return r;
  return edit(r, x => { clearOpen(x, kind); place(x, kind, p.id, 'top'); });
}

// A seat votes for an option key (or null to withdraw) in the open event of a deck. Seats can no longer vote once it is decided.
export function setVote(r, kind, seat, key) {
  const p = openOf(r, kind);
  if (!p) return r;
  const keys = voteKeys(r, kind, p.id);
  if (!seatList(r).includes(seat) || (key !== null && !keys.includes(key))) return r;
  if (tally(p, keys, seatList(r)).state !== 'open') return r;
  return edit(r, x => {
    if (key === null) delete x.events.pend[kind].votes[seat]; else x.events.pend[kind].votes[seat] = key;
  });
}

// Count the missing votes as not voting. A tie that remains is settled by the random draw.
export function closeVote(r, kind) {
  const p = openOf(r, kind);
  return p && !p.closed ? edit(r, x => { x.events.pend[kind].closed = true; }) : r;
}

// Settle a tie by a random draw among the tied options. The result is stored, so it is the same for everybody.
export function rollTie(r, kind, rand = cryptoRandom) {
  const p = openOf(r, kind);
  if (!p) return r;
  const keys = voteKeys(r, kind, p.id);
  const t = tally(p, keys, seatList(r));
  if (t.state !== 'tie' || !t.tied.length) return r;
  const pick = t.tied[Math.floor(rand() * t.tied.length)];
  return edit(r, x => { x.events.pend[kind].rnd = pick; });
}

// Tick or untick one box of a card (index into the card's boxes). The marks stay with the card in every pile.
export function toggleMark(r, kind, id, index) {
  if (!EVENT_KINDS_.includes(kind) || !Number.isInteger(index)) return r;
  const { boxes, ticked } = boxState(r, kind, id);
  if (index < 0 || index >= boxes.length) return r;
  return edit(r, x => {
    const key = markKey(kind, id);
    const next = ticked.includes(index) ? ticked.filter(i => i !== index) : [...ticked, index].sort((a, b) => a - b);
    if (next.length) x.events.marks[key] = next; else delete x.events.marks[key];
  });
}

// Free note on a card (empty text removes it). Limited to 500 characters.
export function setNote(r, kind, id, value) {
  if (!EVENT_KINDS_.includes(kind) || !eventIds(kind).has(id)) return r;
  const text = String(value ?? '').trim().slice(0, 500), key = markKey(kind, id);
  if ((r.events.notes?.[key] || '') === text) return r;
  return edit(r, x => { if (text) x.events.notes[key] = text; else delete x.events.notes[key]; });
}

// Finish the open event of a deck: place the card in a pile and log the result. The event must be decided.
export function finishEvent(r, kind, where) {
  const p = openOf(r, kind);
  if (!p || !['top', 'bottom', 'out'].includes(where)) return r;
  const keys = voteKeys(r, kind, p.id);
  const t = tally(p, keys, seatList(r));
  if (t.state !== 'decided') return r;
  return edit(r, x => {
    const entry = { kind, id: p.id, opt: t.opt, votes: { ...p.votes }, place: where };
    if (t.random) entry.rnd = 1;
    if (p.closed) entry.closed = 1;
    x.evlog = [...(x.evlog || []), entry];
    clearOpen(x, kind);
    place(x, kind, p.id, where);
  });
}

// --- campaign stickers ------------------------------------------------------------------------------------------

// Campaign stickers that can be gained several times (record.stk then holds the name once per copy). Hand-kept: STICKERS is generated.
export const STICKER_MAX = { 'activating the device': 6, 'ancient technology': 5, 'end of gloom': 3 };
export const stickerMax = name => STICKER_MAX[String(name ?? '').trim().toLowerCase()] || 1;
export const stickerCount = (r, name) => r.stk.filter(v => String(v).toLowerCase() === String(name ?? '').trim().toLowerCase()).length;

// Set how many copies of a campaign sticker the party has (record.stk holds the sticker names). Only known stickers, clamped to 0..stickerMax.
export function setStickerCount(r, name, count) {
  const st = STICKERS.find(s => s.name.toLowerCase() === String(name ?? '').trim().toLowerCase());
  const nm = st ? st.name : String(name ?? '').trim();                                                    // unknown labels in an old record can still be removed, not added
  const n = Math.max(0, Math.min(st ? stickerMax(nm) : 0, Math.trunc(Number(count)) || 0));
  if (!nm || n === stickerCount(r, nm)) return r;
  return edit(r, x => {
    const same = v => String(v).toLowerCase() === nm.toLowerCase();
    const at = x.stk.findIndex(same), rest = x.stk.filter(v => !same(v));
    const i = at < 0 ? rest.length : at;
    x.stk = n ? [...rest.slice(0, i), ...Array(n).fill(nm), ...rest.slice(i)] : rest;
  });
}

// One more copy (one at most for stickers that are not repeatable).
export function addSticker(r, name) { return setStickerCount(r, name, stickerCount(r, name) + 1); }

// One copy less.
export function removeSticker(r, name) { return setStickerCount(r, name, stickerCount(r, name) - 1); }

// --- unlocked classes ------------------------------------------------------------------------------------------

// record.cls holds the names of the classes unlocked in the campaign, record.avail (optional) the ones available.
// Unlocking a class makes it available; making a class unavailable locks it again.
const classOf = name => ALL_CLASSES.find(x => x.name.toLowerCase() === String(name ?? '').trim().toLowerCase());
const hasName = (list, name) => list.some(v => String(v).toLowerCase() === name.toLowerCase());
const without = (list, name) => list.filter(v => String(v).toLowerCase() !== name.toLowerCase());

export function addUnlockedClass(r, name) {
  const c = classOf(name);
  if (!c || hasName(r.cls, c.name)) return r;
  return edit(r, x => {
    x.cls = [...x.cls, c.name];
    if (x.avail && !hasName(x.avail, c.name)) x.avail = [...x.avail, c.name];
  });
}

export function removeUnlockedClass(r, name) {
  if (!hasName(r.cls, String(name ?? ''))) return r;
  return edit(r, x => { x.cls = without(x.cls, String(name)); });
}

export function setClassAvailable(r, name, on) {
  const c = classOf(name);
  if (!c) return r;
  const cur = availableSet(r).has(c.name.toLowerCase());
  if (cur === !!on) return r;
  return edit(r, x => {
    const list = ALL_CLASSES.map(k => k.name).filter(n => availableSet(r).has(n.toLowerCase()));
    x.avail = on ? [...list, c.name] : without(list, c.name);
    if (!on) x.cls = without(x.cls, c.name);
  });
}

// Whole editions at once (edition = a ClassList edition name). key 'avail' makes every class of the edition available
// (off: unavailable and locked), key 'unl' unlocks them (off: locks them).
export function setEditionClasses(r, edition, key, on) {
  const names = ALL_CLASSES.filter(c => c.edition === edition).map(c => c.name);
  if (!names.length || (key !== 'avail' && key !== 'unl')) return r;
  const lowered = new Set(names.map(n => n.toLowerCase()));
  const avail = availableSet(r);
  const unl = new Set(r.cls.map(n => String(n).toLowerCase()));
  const changed = names.some(n => (key === 'avail' ? avail.has(n.toLowerCase()) : unl.has(n.toLowerCase())) !== !!on);
  if (!changed) return r;
  return edit(r, x => {
    if (key === 'avail') {
      const keep = ALL_CLASSES.map(c => c.name).filter(n => avail.has(n.toLowerCase()) && !lowered.has(n.toLowerCase()));
      x.avail = on ? [...keep, ...names] : keep;
      if (!on) x.cls = x.cls.filter(n => !lowered.has(String(n).toLowerCase()));
    } else if (on) {
      x.cls = [...x.cls, ...names.filter(n => !unl.has(n.toLowerCase()))];
      if (x.avail) x.avail = [...x.avail, ...names.filter(n => !hasName(x.avail, n))];
    } else {
      x.cls = x.cls.filter(n => !lowered.has(String(n).toLowerCase()));
    }
  });
}

// --- retired characters ----------------------------------------------------------------------------------------

// record.retired = [{ cls, player, name, lv, perks, masteries, note }], entered by hand when a character retires.
const RETIRED_NUM = { lv: [1, 9], perks: [0, 99], masteries: [0, 99] };
export function addRetired(r) {
  return edit(r, x => { x.retired = [...x.retired, { cls: '', player: '', name: '', lv: 1, perks: 0, masteries: 0, note: null }]; });
}

export function setRetired(r, index, key, value) {
  const cur = r.retired[index];
  if (!cur) return r;
  let v;
  if (RETIRED_NUM[key]) {
    const n = toInt(value);
    if (n === null) return r;
    v = clamp(n, ...RETIRED_NUM[key]);
  } else if (key === 'cls') {
    const c = ALL_CLASSES.find(k => k.name.toLowerCase() === String(value ?? '').trim().toLowerCase());
    v = c ? c.name : '';
  } else if (key === 'player' || key === 'name') v = cleanName(value);
  else return r;
  if (cur[key] === v) return r;
  return edit(r, x => { x.retired[index] = { ...cur, [key]: v }; });
}

export function removeRetired(r, index) {
  if (!r.retired[index]) return r;
  return edit(r, x => { x.retired = x.retired.filter((_, i) => i !== index); });
}

// --- players --------------------------------------------------------------------------------------------------

// record.players = [{ seat, name }]; a seat number is how a player votes on events (see events.js seatList).
const cleanName = v => String(v ?? '').trim().slice(0, 40);
const nameTaken = (r, name, except) => r.players.some(p => p.seat !== except && p.name.toLowerCase() === name.toLowerCase());

export function addPlayer(r, name) {
  const n = cleanName(name);
  if (!n || nameTaken(r, n, -1)) return r;
  const used = new Set(r.players.map(p => p.seat));
  let seat = 0;
  while (used.has(seat)) seat++;
  return edit(r, x => { x.players = [...x.players, { seat, name: n }].sort((a, b) => a.seat - b.seat); });
}

export function renamePlayer(r, seat, name) {
  const n = cleanName(name);
  const p = r.players.find(q => q.seat === seat);
  if (!p || !n || p.name === n || nameTaken(r, n, seat)) return r;
  return edit(r, x => { x.players = x.players.map(q => (q.seat === seat ? { ...q, name: n } : q)); });
}

export function removePlayer(r, seat) {
  if (!r.players.some(p => p.seat === seat)) return r;
  return edit(r, x => { x.players = x.players.filter(p => p.seat !== seat); });
}

export const DECK_LISTS = ['bg', 'tre', 'mp'];
export function toggleDeckEntry(r, list, id) {
  if (!DECK_LISTS.includes(list)) return r;
  return edit(r, x => {
    const has = x.decks[list].includes(id);
    x.decks[list] = has ? x.decks[list].filter(v => v !== id) : [...x.decks[list], id];
  });
}

// Replace a deck list from text such as "18, 32 49" (treasure numbers: the Card DB has no table to check them against).
export function setDeckList(r, list, value) {
  if (!DECK_LISTS.includes(list)) return r;
  const ids = [...new Set((Array.isArray(value) ? value : String(value).split(/[,\s]+/)).map(toInt).filter(v => v !== null && v > 0))];
  return edit(r, x => { x.decks[list] = ids.sort((a, b) => a - b); });
}

// --- resources -------------------------------------------------------------------------------------------------

// Override one resource link cell (scripts/games/resources.js' own RESOURCES[].{game}). An empty value clears the
// override, reverting to the shipped link. Only http(s) URLs are accepted (the value becomes an href).
export function setResourceLink(r, title, game, value) {
  const key = `${title}|${game}`;
  const v = String(value ?? '').trim();
  if (v && !/^https?:\/\//i.test(v)) return r;
  return edit(r, x => {
    if (v) x.resLinks[key] = v;
    else delete x.resLinks[key];
  });
}

// --- characters ----------------------------------------------------------------------------------------------

const CHAR_RANGE = { lv: [1, 9], xp: [0, 9999], gold: [0, 9999], inh: [0, 9999], hand: [1, 20] };
export function setCharacter(r, cid, key, value) {
  const range = CHAR_RANGE[key], n = toInt(value);
  if (!range || n === null || !r.chars.some(c => c.id === cid)) return r;
  return edit(r, x => { x.chars.find(c => c.id === cid)[key] = clamp(n, ...range); });
}

// The player who plays a character: seat = a seat number from record.players, or null for nobody.
export function setCharacterPlayer(r, cid, seat) {
  const c = r.chars.find(x => x.id === cid);
  if (!c) return r;
  const n = seat === null || seat === '' || seat === undefined ? null : toInt(seat);
  if (n !== null && !r.players.some(p => p.seat === n)) return r;
  if ((c.seat ?? null) === n) return r;
  return edit(r, x => {
    const t = x.chars.find(k => k.id === cid);
    if (n === null) delete t.seat; else t.seat = n;
  });
}

// At most this many active characters (retired ones live in `retired`, not here).
export const MAX_CHARACTERS = 4;

// New character id: 'c' and six random letters or digits ('cq3k9ab'). Random so that two players adding a character at the same time
// do not get the same id (the merge of simultaneous edits matches characters by id). Older records keep their 'c1', 'c2' ids.
function nextCharId(chars) {
  const used = new Set(chars.map(c => c.id));
  let id;
  do id = 'c' + Math.random().toString(36).slice(2, 8).padEnd(6, '0'); while (used.has(id));
  return id;
}

// Classes that can still be added: known classes not already played by an active character.
export function availableClasses(r) {
  const taken = new Set(r.chars.map(c => String(c.cls).toLowerCase()));
  return CLASSES.filter(c => !taken.has(c.name.toLowerCase()));
}

// Add a new level 1 character. Returns the same record when the class is unknown or already in play, the name is empty
// or there are already MAX_CHARACTERS characters. Cards, items and the modifier deck start empty (level-up flow comes later).
// Switch one special trait of a character on or off. Unknown characters or traits are ignored.
export function setSpecialTrait(r, charId, key, on) {
  if (!SPECIAL_TRAITS.some(t => t.key === key)) return r;
  const c = r.chars.find(x => x.id === charId);
  if (!c) return r;
  const has = (c.special || []).includes(key);
  if (Boolean(on) === has) return r;
  return edit(r, x => {
    const ch = x.chars.find(y => y.id === charId);
    const cur = ch.special || [];
    ch.special = on ? SPECIAL_TRAITS.map(t => t.key).filter(k => k === key || cur.includes(k)) : cur.filter(k => k !== key);
  });
}

export function addCharacter(r, { cls, name }) {
  const klass = CLASSES.find(c => c.name.toLowerCase() === String(cls || '').toLowerCase());
  const nm = String(name || '').trim().slice(0, 30);
  if (!klass || !nm || r.chars.length >= MAX_CHARACTERS) return r;
  if (!availableClasses(r).some(c => c.i === klass.i)) return r;
  return edit(r, x => {
    x.chars.push({ id: nextCharId(x.chars), cls: klass.name, name: nm, lv: 1, xp: 0, gold: 0, inh: 0, traits: [],
      deck: [], disc: [], act: [], lost: [], play: [null, null], hord: null, hgrid: null, tok: {}, bgo: null, pqo: null, pqc: {}, notes: '', bench: [], items: [] });
  });
}

// A character takes another class and starts over as a new character: name (the class name), player, level, XP, gold, ability cards (every zone),
// items, perks and masteries, markers on items, class tokens, hand size, the old modifier deck, and the battle goals and personal quests the character holds
// (they go back into their decks), and the event traits (special). Kept: the inherited perks and the notes. The level 1 and X ability cards of the new class are
// unlocked (they wait in the pool; the hand is chosen in the hand editor). Enhancement stickers on ability cards (c.mk 'c:<id>' with s, and their prices c.mp) are kept, they
// are removed by hand only; the cards of the old class stay out of the deck, so they show again when the class is taken back. The enhancement log is a record of the campaign (each entry names its
// class), so it is not touched. Unknown classes, a class another character plays and the same class are ignored.
export function changeCharacterClass(r, cid, cls) {
  const c = r.chars.find(x => x.id === cid), klass = CLASSES.find(k => k.name.toLowerCase() === String(cls || '').toLowerCase());
  if (!c || !klass || klass.name.toLowerCase() === String(c.cls).toLowerCase()) return r;
  if (r.chars.some(x => x.id !== cid && String(x.cls).toLowerCase() === klass.name.toLowerCase())) return r;
  const start = CARDS.filter(k => k.cls === klass.i && cardLevel(k.id) < 2).map(k => k.id);                 // level 1 and X
  return edit(r, x => {
    const t = x.chars.find(k => k.id === cid);
    t.cls = klass.name; t.name = klass.name; delete t.seat;
    t.lv = 1; t.xp = 0; t.gold = 0; t.traits = []; t.special = [];
    t.deck = []; t.bench = start; t.disc = []; t.act = []; t.lost = []; t.play = [null, null]; t.hord = null; t.hgrid = null; t.items = []; t.own = [];
    const stickers = {};                                                                                  // enhancement stickers are permanent: they stay on their ability cards (and their prices with them)
    for (const [k, list] of Object.entries(t.mk || {})) { const s = /^c:\d+$/.test(k) ? (list || []).filter(m => m.s) : []; if (s.length) stickers[k] = s; }
    t.tok = {}; t.mk = stickers; t.mp = Object.fromEntries(Object.entries(t.mp || {}).filter(([k]) => stickers[k])); t.pk ={ chk: 0, perks: [], boxes: {}, ms: [] }; delete t.amd;
    t.bgo = null; t.pqo = null; t.pqc = {};
    for (const map of [x.bgs, x.pq]) for (const k of Object.keys(map || {})) if (map[k] && map[k].c === cid) delete map[k];
    delete t.hand; delete t.am;
  });
}

export function renameCharacter(r, cid, name) {
  const nm = String(name || '').trim().slice(0, 30);
  if (!nm || !r.chars.some(c => c.id === cid)) return r;
  return edit(r, x => { x.chars.find(c => c.id === cid).name = nm; });
}

// --- ability card piles ----------------------------------------------------------------------------------------

export const CARD_AREAS = CARD_ZONES;            // hand, active, play1, play2, discard, lost

// Move a card of the character's selected deck to a zone. A card is in one zone only. Rules:
//  - play1 and play2 take cards from the hand only; a card already in a play slot can go to the other slot (the two swap, or it
//    moves into the empty slot). A card that enters an occupied slot sends that slot's card back to the hand.
//  - a card entering a play slot is face down; leaving the slot drops the face state.
//  - the manual hand order (hord) follows: cards leaving the hand are removed from it, cards entering the hand go to its end.
//  - opts.before sets the place in the hand: a card id puts the card in front of that card, null at the end (the hand then follows a
//    manual order, hord); left out, a card entering the hand keeps the automatic initiative order (or goes to the end of a manual order).
// Cards that are not in the deck, unknown zones and moves the rules forbid return the record unchanged.
export function moveCard(r, cid, cardId, dest, opts = {}) {
  const c = r.chars.find(x => x.id === cid);
  if (!c || !CARD_ZONES.includes(dest) || !c.deck.includes(cardId)) return r;
  const now = zoneOf(c, cardId);
  if (now === 'lent') return r;                                                      // a given prescription is returned with returnPrescription
  const pos = dest === 'hand' && 'before' in opts ? opts.before : undefined;      // undefined = no place given
  if (pos === cardId) return r;
  if (now === dest && pos === undefined) return r;
  const order = pos !== undefined ? handList(c).filter(id => id !== cardId) : null;
  if (order) { let i = pos === null ? order.length : order.indexOf(pos); if (i < 0) i = order.length; order.splice(i, 0, cardId); if (now === 'hand' && !Array.isArray(c.hord) && order.join() === handList(c).join()) return r; }
  const toPlay = dest === 'play1' || dest === 'play2', inPlay = now === 'play1' || now === 'play2';
  if (toPlay && now !== 'hand' && !inPlay) return r;
  return edit(r, x => {
    const ch = x.chars.find(y => y.id === cid);
    const play = ch.play || [null, null];
    const toHand = id => { if (Array.isArray(ch.hord) && !ch.hord.includes(id)) ch.hord.push(id); };
    if (toPlay && inPlay) {
      ch.play = [play[1], play[0]];
      return;
    }
    const without = list => (list || []).filter(v => v !== cardId);
    ch.disc = without(ch.disc); ch.lost = without(ch.lost); ch.act = without(ch.act);
    ch.play = play.map(p => (p && p.id === cardId ? null : p));
    if (Array.isArray(ch.hord)) ch.hord = without(ch.hord);
    if (dest !== 'hand' && ch.hgrid) { delete ch.hgrid[cardId]; if (!Object.keys(ch.hgrid).length) ch.hgrid = null; }
    if (dest === 'discard') ch.disc.push(cardId);
    else if (dest === 'lost') ch.lost.push(cardId);
    else if (dest === 'active') ch.act.push(cardId);
    else if (dest === 'hand') { if (order) ch.hord = order; else toHand(cardId); }
    else {
      const i = dest === 'play1' ? 0 : 1;
      if (ch.play[i]) toHand(ch.play[i].id);
      ch.play[i] = { id: cardId, up: false };
    }
    if ((dest === 'discard' || dest === 'lost') && x.sup && x.sup[supplyKey('c', cardId)] === cid) release(x, supplyKey('c', cardId));      // a lent medical pack that is discarded goes back to the supply
  });
}

// --- prescriptions of the Sawbones (scripts/campaign/prescription.js) ---------------------------------------------------------

// Give a card of a play slot to another character: it leaves the slot and sits in that character's active area.
export function givePrescription(r, cid, cardId, toCid) {
  const c = r.chars.find(x => x.id === cid);
  if (!c || toCid === cid || !r.chars.some(x => x.id === toCid)) return r;
  const z = zoneOf(c, cardId);
  if (z !== 'play1' && z !== 'play2') return r;
  return edit(r, x => {
    const ch = x.chars.find(y => y.id === cid);
    ch.play = ch.play.map(p => (p && p.id === cardId ? null : p));
    ch.rx = { ...(ch.rx || {}), [cardId]: { to: toCid } };
  });
}

// Take a given prescription back from its receiver into the discard or lost pile of its owner; the token on it is removed.
export function returnPrescription(r, cid, cardId, dest) {
  const c = r.chars.find(x => x.id === cid);
  if (!c?.rx?.[cardId] || (dest !== 'discard' && dest !== 'lost')) return r;
  return edit(r, x => {
    const ch = x.chars.find(y => y.id === cid);
    delete ch.rx[cardId];
    if (!Object.keys(ch.rx).length) delete ch.rx;
    if (ch.mk) delete ch.mk[`c:${cardId}`];
    if (dest === 'discard') ch.disc = [...(ch.disc || []), cardId]; else ch.lost = [...(ch.lost || []), cardId];
  });
}

// --- supply of the Sawbones and the Quartermaster (scripts/campaign/supply.js) ---------------------------------------------------------

// Take a lent card or item away from its holder (a draft record): the card leaves every zone of the deck, the item the owned and equipped items;
// markers on it go with it. The key is then in the supply.
function release(x, key) {
  const cid = x.sup && x.sup[key];
  const ch = cid && x.chars.find(y => y.id === cid);
  if (ch) {
    if (key.startsWith('c:')) {
      const id = Number(key.slice(2)), without = list => (list || []).filter(v => v !== id);
      ch.deck = without(ch.deck); ch.bench = without(ch.bench); ch.disc = without(ch.disc); ch.lost = without(ch.lost); ch.act = without(ch.act);
      ch.play = (ch.play || [null, null]).map(p => (p && p.id === id ? null : p));
      if (Array.isArray(ch.hord)) ch.hord = without(ch.hord);
      if (ch.hgrid) { delete ch.hgrid[id]; if (!Object.keys(ch.hgrid).length) ch.hgrid = null; }
    } else {
      const id = key.slice(2);
      ch.own = (ch.own || []).filter(v => String(v) !== id);
      ch.items = (ch.items || []).filter(it => String(it.id) !== id);
    }
    if (ch.mk) delete ch.mk[key];
    if (ch.mp) delete ch.mp[key];
  }
  delete x.sup[key];
}

// Lend a card or item of the supply to a character: a medical pack joins the deck (in the hand), an item joins the owned and equipped items
// (available, it takes no slot). Refused when the key is not a supply key, is lent already, or the character does not exist.
export function lendFromSupply(r, key, cid) {
  if (!validSupplyKey(key) || (r.sup && r.sup[key])) return r;
  const c = r.chars.find(x => x.id === cid);
  if (!c) return r;
  return edit(r, x => {
    const ch = x.chars.find(y => y.id === cid);
    if (key.startsWith('c:')) {
      const id = Number(key.slice(2));
      ch.deck = [...ch.deck.filter(v => v !== id), id];
      ch.bench = (ch.bench || []).filter(v => v !== id);
      toHandOf(ch, id);
    } else {
      const id = key.slice(2);
      ch.own = [...(ch.own || []).filter(v => String(v) !== id), id];
      ch.items = [...(ch.items || []).filter(it => String(it.id) !== id), { id, st: [false, false, false], s: 0 }];
    }
    x.sup = { ...(x.sup || {}), [key]: cid };
  });
}

// Put a lent card or item back in the supply (by hand: "Take back").
export function returnToSupply(r, key) {
  if (!r.sup || !r.sup[key]) return r;
  return edit(r, x => { release(x, key); });
}

// Medical pack draw: one of the packs that are in the supply is lent to a character. The pick is made here from `rand` (a number in [0, 1), the
// browser's crypto source by default); `pick` (a card id of a pack in the supply) is the pack a GeekRoller roll on BGG gave. Nothing in the supply:
// the record is returned as it is.
export function drawMedPack(r, cid, rand = cryptoRandom, pick = null) {
  const pool = inSupply(r, 'c').map(k => Number(k.slice(2)));
  if (!pool.length || !r.chars.some(c => c.id === cid)) return r;
  if (pick !== null && !pool.includes(pick)) return r;
  const id = pick !== null ? pick : pool[Math.floor(rand() * pool.length)];
  return lendFromSupply(r, supplyKey('c', id), cid);
}

// --- short rest (scripts/campaign/rest.js) -----------------------------------------------------------------------------------------

// A card back to the hand of the character: at the end of a manual hand order.
const toHandOf = (ch, id) => { if (Array.isArray(ch.hord) && !ch.hord.includes(id)) ch.hord.push(id); };

// Short rest: one random card of the discard pile is lost, the rest of the pile returns to the hand. The pick is made here from `rand`
// (a number in [0, 1), the browser's crypto source by default); chars[].rest keeps the pile and the lost card, so the rest can be redone once.
// `pick` (a card id of the pile) is the card a GeekRoller roll on BGG gave: it is lost instead of a random one (rest.roll = 1).
export function shortRest(r, cid, rand = cryptoRandom, pick = null) {
  const c = r.chars.find(x => x.id === cid);
  if (!c || !canShortRest(c)) return r;
  const pool = restPool(c);
  if (pick !== null && !pool.includes(pick)) return r;
  const x = pick !== null ? pick : pool[Math.floor(rand() * pool.length)];
  return edit(r, s => {
    const ch = s.chars.find(y => y.id === cid);
    ch.disc = ch.disc.filter(id => !pool.includes(id));
    ch.lost = [...ch.lost.filter(id => id !== x), x];
    pool.forEach(id => { if (id !== x) toHandOf(ch, id); });
    ch.rest = { x, pool, ...(pick !== null ? { roll: 1 } : {}) };
  });
}

// Redo of the last short rest (the player takes 1 damage): the first lost card goes back to the hand and is not part of the new pick, one
// of the other cards of the pile is lost at random instead. Only once per rest, and only while the rest is the last thing done with
// these cards (restRedoable). `pick` is the card a BGG roll gave, one of the other cards of the pile.
export function shortRestRedo(r, cid, rand = cryptoRandom, pick = null) {
  const c = r.chars.find(x => x.id === cid);
  if (!c || !restRedoable(c)) return r;
  const { x, pool } = c.rest, others = pool.filter(id => id !== x);
  if (pick !== null && !others.includes(pick)) return r;
  const y = pick !== null ? pick : others[Math.floor(rand() * others.length)];
  return edit(r, s => {
    const ch = s.chars.find(z => z.id === cid);
    ch.lost = [...ch.lost.filter(id => id !== x), y];
    if (Array.isArray(ch.hord)) ch.hord = ch.hord.filter(id => id !== y);
    if (ch.hgrid) { delete ch.hgrid[y]; if (!Object.keys(ch.hgrid).length) ch.hgrid = null; }
    toHandOf(ch, x);
    ch.rest = { x: y, pool, first: x, redo: 1, ...(pick !== null ? { roll: 1 } : {}) };
  });
}

// --- journal: battle goals, personal quests, notes ---------------------------------------------------------------

const BG_SLUGS = new Set(BATTLE_GOALS.map(g => g.slug));
const PQ_SLUGS = new Set(PERSONAL_QUESTS.map(q => q.slug));
export const CARD_STATUS = ['deck', 'mine', 'other', 'done', 'disc', 'locked'];     // a goal or quest: in the deck, held by this character, held by another player, completed, discarded (out of this scenario's deck)

// Where a goal or quest of the campaign (map = r.bgs or r.pq) is as seen from one character.
export function holdStatus(map, cid, slug) {
  const e = map?.[slug];
  if (!e) return 'deck';
  if (e.st === 'disc' || e.st === 'locked') return e.st;
  if (e.c !== cid) return 'other';
  return e.st === 'done' ? 'done' : 'mine';
}
export const goalDeck = r => BATTLE_GOALS.map(g => g.slug).filter(sl => !r.bgs[sl]);
export const questDeck = r => PERSONAL_QUESTS.map(q => q.slug).filter(sl => !r.pq[sl]);

// What the pure functions need from outside: the random draw is made by the caller and passed in as slugs, so everything here stays testable.
function offer(r, cid, field, slugs, deck, max) {
  const c = r.chars.find(x => x.id === cid);
  const list = Array.isArray(slugs) ? [...new Set(slugs)] : [];
  if (!c || !list.length || list.length > max || !list.every(sl => deck.includes(sl))) return r;
  return edit(r, x => { x.chars.find(y => y.id === cid)[field] = list; });
}
function keep(r, cid, field, mapKey, slug) {
  const c = r.chars.find(x => x.id === cid);
  if (!c || !Array.isArray(c[field]) || !c[field].includes(slug) || r[mapKey][slug]) return r;
  return edit(r, x => { x[mapKey][slug] = { st: 'mine', c: cid }; x.chars.find(y => y.id === cid)[field] = null; });
}
function setStatus(r, cid, mapKey, slugs, slug, status) {
  const c = r.chars.find(x => x.id === cid);
  if (!c || !slugs.has(slug) || !CARD_STATUS.includes(status) || holdStatus(r[mapKey], cid, slug) === status) return r;
  return edit(r, x => {
    if (status === 'deck') delete x[mapKey][slug];
    else if (status === 'disc') x[mapKey][slug] = { st: 'disc', c: null };
    else if (status === 'locked') x[mapKey][slug] = { st: 'locked', c: null };
    else x[mapKey][slug] = { st: status === 'done' ? 'done' : 'mine', c: status === 'other' ? null : cid };
  });
}
export const offerBattleGoals = (r, cid, slugs) => offer(r, cid, 'bgo', slugs, goalDeck(r), 3);
// Keeping one of the drawn goals: the others of the draw go to the discard (they are not in the deck until a new scenario).
export function keepBattleGoal(r, cid, slug) {
  const c = r.chars.find(x => x.id === cid);
  if (!c || !Array.isArray(c.bgo) || !c.bgo.includes(slug) || r.bgs[slug]) return r;
  return edit(r, x => {
    const cc = x.chars.find(y => y.id === cid);
    for (const sl of cc.bgo) if (sl !== slug && !x.bgs[sl]) x.bgs[sl] = { st: 'disc', c: null };
    x.bgs[slug] = { st: 'mine', c: cid };
    cc.bgo = null;
  });
}
export const setBattleGoalStatus = (r, cid, slug, status) => (status === 'locked' ? r : setStatus(r, cid, 'bgs', BG_SLUGS, slug, status));
export const offerQuests = (r, cid, slugs) => (activeQuest(r, cid) ? r : offer(r, cid, 'pqo', slugs, questDeck(r), 2));
// A character has at most one active quest (status mine).
export const activeQuest = (r, cid) => PERSONAL_QUESTS.find(q => holdStatus(r.pq, cid, q.slug) === 'mine')?.slug ?? null;
export const keepQuest = (r, cid, slug) => (activeQuest(r, cid) ? r : keep(r, cid, 'pqo', 'pq', slug));
export function setQuestStatus(r, cid, slug, status) {
  if (!['deck', 'locked', 'mine', 'done'].includes(status)) return r;                  // quests have no discard
  const now = holdStatus(r.pq, cid, slug), a = activeQuest(r, cid);
  if ((status === 'mine' || status === 'done') && now === 'locked') return r;          // unlock first
  if (status === 'mine' && a && a !== slug) return r;                                  // one active quest per character
  return setStatus(r, cid, 'pq', PQ_SLUGS, slug, status);
}

// Drop the goals or quests that were drawn and not kept ('bgo' or 'pqo').
export function clearOffer(r, cid, field) {
  const c = r.chars.find(x => x.id === cid);
  if (!c || !['bgo', 'pqo'].includes(field) || !c[field]) return r;
  return edit(r, x => { x.chars.find(y => y.id === cid)[field] = null; });
}
// A new scenario: every battle goal goes back to the deck and the open offers are dropped.
export function returnAllBattleGoals(r) {
  if (!Object.keys(r.bgs).length && !r.chars.some(c => c.bgo)) return r;
  return edit(r, x => { x.bgs = {}; x.chars.forEach(c => { c.bgo = null; }); });
}

// Progress of one requirement of the quest this character holds. A requirement is locked until the ones it follows are complete.
// All requirements complete turns a held quest into a completed one, and un-ticking one turns it back.
export function setQuestCount(r, cid, slug, index, value) {
  const c = r.chars.find(x => x.id === cid), q = GH2_PQ[slug], i = toInt(index), n = toInt(value);
  if (!c || !q || i === null || n === null || !q.reqs[i] || !['mine', 'done'].includes(holdStatus(r.pq, cid, slug))) return r;
  const cur = (c.pqc?.[slug] || []).slice();
  while (cur.length < q.reqs.length) cur.push(0);
  const done = k => (cur[k] || 0) >= q.reqs[k].n;
  if (!q.reqs[i].after.every(done)) return r;
  const v = clamp(n, 0, q.reqs[i].n);
  if (cur[i] === v) return r;
  return edit(r, x => {
    const ch = x.chars.find(y => y.id === cid);
    cur[i] = v;
    ch.pqc = { ...(ch.pqc || {}), [slug]: cur };
    const all = q.reqs.every((rq, k) => cur[k] >= rq.n);
    if (all && x.pq[slug].st === 'mine') x.pq[slug].st = 'done';
    else if (!all && x.pq[slug].st === 'done') x.pq[slug].st = 'mine';
  });
}

export function setNotes(r, cid, text) {
  const c = r.chars.find(x => x.id === cid), t = String(text ?? '').slice(0, 6000);
  if (!c || (c.notes || '') === t) return r;
  return edit(r, x => { x.chars.find(y => y.id === cid).notes = t; });
}

// --- enhancements -----------------------------------------------------------------------------------------------

const enhText = v => { const t = String(v ?? '').trim().slice(0, 60); return t || null; };

// Log an enhancement of a card: { cls, card, top, bottom, price? }. A class and a card are required; price is gold (0 to 9999).
export function addEnhancement(r, { cls, card, top, bottom, price }) {
  const c = String(cls ?? '').trim().slice(0, 40), cd = enhText(card);
  if (!c || !cd) return r;
  const p = toInt(price);
  return edit(r, x => { x.enh.push({ cls: c, card: cd, top: enhText(top), bottom: enhText(bottom), ...(p !== null && p >= 0 ? { price: Math.min(p, 9999) } : {}) }); });
}

export function removeEnhancement(r, index) {
  const i = toInt(index);
  if (i === null || i < 0 || i >= r.enh.length) return r;
  return edit(r, x => { x.enh.splice(i, 1); });
}

// Price in gold of one enhancement; an empty value clears it.
export function setEnhancementPrice(r, index, price) {
  const i = toInt(index), blank = String(price ?? '').trim() === '', p = toInt(price);
  if (i === null || i < 0 || i >= r.enh.length || (!blank && (p === null || p < 0))) return r;
  const next = blank ? undefined : Math.min(p, 9999);
  if (r.enh[i].price === next) return r;
  return edit(r, x => { if (next === undefined) delete x.enh[i].price; else x.enh[i].price = next; });
}

// --- items of a character ---------------------------------------------------------------------------------------

// State of an item of a character: 0 available, 1 spent, 2 consumed.
export function setItemState(r, cid, itemId, state) {
  const c = r.chars.find(x => x.id === cid), s = toInt(state);
  if (!c || s === null || s < 0 || s > 2) return r;
  const i = c.items.findIndex(it => String(it.id) === String(itemId));
  if (i < 0 || c.items[i].s === s) return r;
  return edit(r, x => {
    x.chars.find(y => y.id === cid).items[i].s = s;
    if (s > 0 && x.sup && x.sup[supplyKey('i', itemId)] === cid) release(x, supplyKey('i', itemId));      // a lent quartermaster item that is spent or consumed goes back to the supply
  });
}

// Side of a flip item of a character: back true shows its back (f: 1), false its front. Only items with a back picture are flipped
// (the caller checks; the record keeps the flag either way).
export function setItemFlipped(r, cid, itemId, back) {
  const c = r.chars.find(x => x.id === cid);
  if (!c) return r;
  const i = c.items.findIndex(it => String(it.id) === String(itemId));
  if (i < 0 || !!c.items[i].f === !!back) return r;
  return edit(r, x => { const it = x.chars.find(y => y.id === cid).items[i]; if (back) it.f = 1; else delete it.f; });
}

// Random side scenario: one of the random scenarios that are still locked (draws.js) is unlocked. `rand` is a number in [0, 1) (the browser's
// crypto source by default). No random scenario left: the record is returned as it is.
export function drawSideScenario(r, rand = cryptoRandom) {
  const n = pickOne(scenarioPool(r), rand);
  return n === null ? r : setScenarioState(r, n, SCN_STATE.UNLOCKED);
}

// Random item design: one of the random items (draws.js) that is not unlocked yet is unlocked. `rand` is a number in [0, 1) (the browser's
// crypto source by default). No random item left: the record is returned as it is.
export function drawItemDesign(r, rand = cryptoRandom) {
  const id = pickOne(itemDesignPool(r), rand);
  return id === null ? r : setItemUnlocked(r, id, true);
}

// The items a character carries: unlocked, owned items only, one copy each. Slot limits are not enforced (items found during a scenario can be
// equipped regardless of slot). Items kept keep their state, new ones start available.
export function setEquippedItems(r, cid, ids) {
  const c = r.chars.find(x => x.id === cid);
  if (!c) return r;
  const owned = new Set((c.own || []).map(String));                             // only owned items can be equipped
  const keep = [];
  for (const raw of [...new Set((ids || []).map(String))]) {
    const item = itemById.get(raw);
    if (!item || !r.items.unl.includes(item.id)) continue;
    if (!owned.has(raw)) continue;
    const mine = c.items.some(it => String(it.id) === raw);
    keep.push(c.items.find(it => String(it.id) === raw) || { id: item.id, st: [false, false, false], s: 0 });
  }
  if (JSON.stringify(keep.map(i => i.id)) === JSON.stringify(c.items.map(i => i.id))) return r;
  return edit(r, x => { x.chars.find(y => y.id === cid).items = keep; });
}

// Give an unlocked item with a copy left in the shop to a character: it joins the owned items (not equipped yet).
export function giveItem(r, cid, itemId) {
  const c = r.chars.find(x => x.id === cid), item = itemById.get(String(itemId));
  if (!c || !item || !r.items.unl.includes(item.id) || ownsItem(c, item.id) || itemsInUse(r, item) >= (item.n || 0)) return r;
  return edit(r, x => { const t = x.chars.find(y => y.id === cid); t.own = [...(t.own || []), item.id]; });
}

// Take an item away from a character (owned and equipped): the copy goes back to the shop.
export function returnItem(r, cid, itemId) {
  const c = r.chars.find(x => x.id === cid);
  if (!c || !ownsItem(c, itemId)) return r;
  return edit(r, x => { const t = x.chars.find(y => y.id === cid); t.own = (t.own || []).filter(i => String(i) !== String(itemId)); t.items = t.items.filter(it => String(it.id) !== String(itemId)); });
}

// Cost of a shop item in gold; null for items that are not bought or sold (quartermaster and solo items).
export const itemCost = itemId => { const item = itemById.get(String(itemId)), cost = ITEM_COSTS[itemId]; return item && item.kind === 'coin' && Number.isInteger(cost) ? cost : null; };
// Sell price: half the cost, rounded down.
export const sellPrice = itemId => { const cost = itemCost(itemId); return cost === null ? null : Math.floor(cost / 2); };

// Buy an item for a character: it is given (see giveItem) and its cost is taken from the character's gold. Refused when the gold is not enough.
// An item without a cost cannot be bought; giveItem hands it out.
export function buyItem(r, cid, itemId) {
  const c = r.chars.find(x => x.id === cid), cost = itemCost(itemId);
  if (!c || cost === null || (c.gold || 0) < cost) return r;
  const given = giveItem(r, cid, itemId);
  if (given === r) return r;
  return edit(given, x => { x.chars.find(y => y.id === cid).gold -= cost; });
}

// Sell an item of a character: the copy goes back to the shop and the character gets the sell price in gold (at most 9999).
export function sellItem(r, cid, itemId) {
  const c = r.chars.find(x => x.id === cid), price = sellPrice(itemId);
  if (!c || price === null || !ownsItem(c, itemId)) return r;
  const gold = Math.min(CHAR_RANGE.gold[1], (c.gold || 0) + price);
  return edit(returnItem(r, cid, itemId), x => { x.chars.find(y => y.id === cid).gold = gold; });
}

// Order the items of a character by slot (head, body, hands, legs, small), then by number.
export function sortItems(r, cid) {
  const c = r.chars.find(x => x.id === cid), rank = { head: 0, body: 1, '1H': 2, '2H': 2, legs: 3, small: 4 };
  if (!c) return r;
  const key = it => { const item = itemById.get(String(it.id)); return [rank[item?.slot] ?? 9, Number(it.id) || 0]; };
  const sorted = [...c.items].sort((a, b) => key(a)[0] - key(b)[0] || key(a)[1] - key(b)[1]);
  if (sorted.every((it, i) => it === c.items[i])) return r;
  return edit(r, x => { x.chars.find(y => y.id === cid).items = sorted; });
}

// --- card pool and hand selection -------------------------------------------------------------------------------

// Level up: take a card of the class of level 2 up to the character's level into the pool (it is owned, not yet in the deck). One pick per level.
export function addPoolCard(r, cid, cardId) {
  const c = r.chars.find(x => x.id === cid), id = toInt(cardId), card = CARDS.find(k => k.id === id);
  if (!c || !card || card.cls !== classByName(c.cls)?.i || ownedCards(c).includes(id)) return r;
  const lv = cardLevel(id);
  if (lv < 2 || lv > (c.lv || 1) || lv >= 99 || pendingPicks(c) < 1) return r;
  return edit(r, x => { x.chars.find(y => y.id === cid).bench.push(id); });
}

// Take a picked card (level 2 and up) out of the pool again, from wherever it lies.
export function removePoolCard(r, cid, cardId) {
  const c = r.chars.find(x => x.id === cid), id = toInt(cardId), lv = cardLevel(id);
  if (!c || !ownedCards(c).includes(id) || lv < 2 || lv >= 99) return r;
  return edit(r, x => {
    const ch = x.chars.find(y => y.id === cid), out = l => l.filter(n => n !== id);
    ch.deck = out(ch.deck); ch.bench = out(ch.bench); ch.disc = out(ch.disc); ch.lost = out(ch.lost); ch.act = out(ch.act);
    ch.play = ch.play.map(p => (p && p.id === id ? null : p)); if (ch.hord) ch.hord = out(ch.hord); ch.hgrid = null;
  });
}

// The hand for a scenario: the chosen owned cards become the deck (all in the hand), the other owned cards wait in the bench, and the scenario
// cards (discard, lost, active, play slots) are reset. At most the hand size of the character (when set).
export function applyHand(r, cid, ids) {
  const c = r.chars.find(x => x.id === cid), own = c && ownedCards(c);
  if (!c) return r;
  const pick = [...new Set((ids || []).map(Number))].filter(id => own.includes(id)), limit = handLimit(c);
  if (!pick.length || (limit && pick.length > limit)) return r;
  const deck = own.filter(id => pick.includes(id));
  return edit(r, x => {
    const ch = x.chars.find(y => y.id === cid);
    ch.deck = deck; ch.bench = own.filter(id => !pick.includes(id)); ch.disc = []; ch.lost = []; ch.act = []; ch.play = [null, null]; ch.hord = null; ch.hgrid = null;
  });
}

// --- perks and masteries ----------------------------------------------------------------------------------------

// Tick or untick one checkbox of a perk (index into the class perk list). A perk with several boxes (double, triple) counts once all
// its boxes are ticked and stops counting as soon as one is unticked (the rule of scripts/attackMods.js).
export function togglePerkBox(r, cid, index, box = 0) {
  const c = r.chars.find(x => x.id === cid), i = toInt(index), b = toInt(box), perk = c && perkList(c.cls)[i];
  if (!perk || b === null || b < 0 || b >= perk.boxes) return r;
  return edit(r, x => {
    const pk = x.chars.find(y => y.id === cid).pk, full = (1 << perk.boxes) - 1, taken = pk.perks.includes(i);
    const m = (taken ? full : pk.boxes[i] || 0) ^ (1 << b);
    if ((m === full) !== taken) pk.perks = m === full ? [...pk.perks, i].sort((p, q) => p - q) : pk.perks.filter(n => n !== i);
    if (m && m !== full) pk.boxes[i] = m; else delete pk.boxes[i];
  });
}

// Perk checkmarks (battle goals): 0 to 18 counted in a row; every 3 earn a perk. Ticking box n (0-based) sets the count to n + 1,
// ticking the last ticked box again takes it back to n.
export const PERK_CHECK_MAX = 18;
export function setPerkChecks(r, cid, n) {
  const c = r.chars.find(x => x.id === cid), v = toInt(n);
  if (!c || v === null || v < 0 || v > PERK_CHECK_MAX || (c.pk.chk || 0) === v) return r;
  return edit(r, x => { x.chars.find(y => y.id === cid).pk.chk = v; });
}

// A mastery of the class (index into MASTERIES[class]) achieved or not.
export function setMastery(r, cid, index, on) {
  const c = r.chars.find(x => x.id === cid), i = toInt(index), n = c ? (MASTERIES[c.cls] || []).length : 0;
  if (!c || i === null || i < 0 || i >= n || c.pk.ms.includes(i) === !!on) return r;
  return edit(r, x => { const pk = x.chars.find(y => y.id === cid).pk; pk.ms = on ? [...pk.ms, i].sort((p, q) => p - q) : pk.ms.filter(m => m !== i); });
}

// A class token of a character: a count (0 to its max, 99 unless the token has one) or, for a token with states, the state index. Keys the class does not have are ignored.
export function setToken(r, cid, key, value) {
  const c = r.chars.find(x => x.id === cid);
  const d = c && tokenDefs(c.cls).find(t => t.k === key), n = toInt(value);
  if (!d || n === null) return r;
  const v = d.states ? clamp(n, 0, d.states.length - 1) : d.step ? clamp(Math.round(n / d.step) * d.step, 0, (d.max ?? 99) - ((d.max ?? 99) % d.step)) : clamp(n, 0, d.max ?? 99);   // a token with a step (the supply: 10) holds multiples of it
  if ((c.tok?.[key] || 0) === v) return r;
  return edit(r, x => { const ch = x.chars.find(y => y.id === cid); ch.tok = { ...(ch.tok || {}), [key]: v }; });
}

// Turn the card in a play slot (0 = slot 1, 1 = slot 2) face up or down.
export function flipPlayCard(r, cid, slot) {
  const c = r.chars.find(x => x.id === cid), i = Number(slot);
  if (!c || !(i === 0 || i === 1) || !c.play?.[i]) return r;
  return edit(r, x => { const p = x.chars.find(y => y.id === cid).play[i]; p.up = !p.up; });
}

// Sort the hand: 'ini' = automatic mode, always lowest initiative first (clears the manual order); 'lvl' = a one-time order by card level,
// (level 1, then X, then 2 to 9), then initiative, which stays until the hand is reordered or 'ini' is chosen.
export function sortHand(r, cid, mode) {
  const c = r.chars.find(x => x.id === cid);
  if (!c || !['ini', 'lvl'].includes(mode)) return r;
  if (mode === 'ini') return Array.isArray(c.hord) || c.hgrid ? edit(r, x => { const ch = x.chars.find(y => y.id === cid); ch.hord = null; ch.hgrid = null; }) : r;
  const cur = handList({ ...c, hord: null });
  const key = id => { const l = cardLevel(id); return l === 0 ? 1.5 : l; };         // the X cards come right after level 1
  const order = [...cur].sort((a, b) => key(a) - key(b));                          // stable: initiative order inside a level
  if (order.join() === (Array.isArray(c.hord) ? c.hord : []).join() && !c.hgrid) return r;
  return edit(r, x => { const ch = x.chars.find(y => y.id === cid); ch.hord = order; ch.hgrid = null; });   // the grid layout packs the cards again, in this order
}

// Grid layout of the hand: put a card into a cell (0 is the top left, 6 cells per row). A card of the hand that is dropped on a taken
// cell swaps places with that card; a card from another zone enters the hand and takes the cell only when it is free. Every card of the
// hand keeps the cell it is shown in, so one move does not shift the others.
export function placeInHand(r, cid, cardId, cell) {
  if (!Number.isInteger(cell) || cell < 0 || cell >= 300) return r;
  let c = r.chars.find(x => x.id === cid);
  if (!c || !c.deck.includes(cardId)) return r;
  const wasHand = zoneOf(c, cardId) === 'hand';
  let next = r;
  if (!wasHand) { next = moveCard(r, cid, cardId, 'hand'); if (next === r) return r; c = next.chars.find(x => x.id === cid); }
  const cells = handGrid(c, handLimit(c)).cells.slice(), from = cells.indexOf(cardId);
  if (from === cell) return next;
  if (cells[cell] != null && !wasHand) return next;
  cells[from] = cells[cell] ?? null; cells[cell] = cardId;
  const grid = {}; cells.forEach((id, i) => { if (id != null) grid[id] = i; });
  return edit(next, x => { x.chars.find(y => y.id === cid).hgrid = grid; });
}

// Put a hand card into the active area, or clear it from there (back to the hand). Kept for older callers; moveCard does the work.
export function setCardActive(r, cid, cardId, active) {
  const c = r.chars.find(x => x.id === cid);
  if (!c) return r;
  if (active) return moveCard(r, cid, cardId, zoneOf(c, cardId) === 'hand' ? 'active' : zoneOf(c, cardId));
  return zoneOf(c, cardId) === 'active' ? moveCard(r, cid, cardId, 'hand') : r;
}

// --- markers on ability cards and items ('c:<card id>', 'i:<item id>' for the front of an item and 'i:<item id>b' for its back; x and y in percent of the card) -----------------------------------------
const markKeyOk = (c, key) => (/^c:\d+$/.test(key) && [...c.deck, ...c.bench].includes(Number(key.slice(2)))) || (/^i:\w+$/.test(key) && c.items.some(it => `i:${it.id}` === key || `i:${it.id}b` === key));   // 'i:<id>b' = markers on the back of a flip item
const pct = v => Math.round(clamp(Number(v), 0, 100) * 10) / 10;

export function addMarker(r, cid, key, m) {
  const c = r.chars.find(x => x.id === cid);
  if (!c || !markKeyOk(c, key) || !m || !Number.isFinite(Number(m.x)) || !Number.isFinite(Number(m.y))) return r;
  if (!(m.s ? MARK_STICKERS.includes(m.k) : markerTokens(c.cls).includes(m.k))) return r;
  return edit(r, x => { const ch = x.chars.find(y => y.id === cid); (ch.mk[key] = ch.mk[key] || []).push({ k: m.k, ...(m.s ? { s: 1 } : {}), x: pct(m.x), y: pct(m.y) }); });
}

// Place an enhancement sticker on a dot of an ability card and pay for it: the sticker is added, the price (gold, 0 to 9999) is taken from the character's gold and added
// to the card's price in the Enhancements table (c.mp). Refused (the record stays) when the gold is not enough or the sticker is not a known one. { k, x, y } = sticker and its dot.
export function enhanceCard(r, cid, key, m, price) {
  const c = r.chars.find(x => x.id === cid), p = toInt(price);
  if (!c || !/^c:\d+$/.test(key) || !markKeyOk(c, key) || !m || !MARK_STICKERS.includes(m.k) || !Number.isFinite(Number(m.x)) || !Number.isFinite(Number(m.y))) return r;
  if (p === null || p < 0 || p > 9999 || (c.gold || 0) < p) return r;
  return edit(r, x => {
    const ch = x.chars.find(y => y.id === cid);
    (ch.mk[key] = ch.mk[key] || []).push({ k: m.k, s: 1, x: pct(m.x), y: pct(m.y) });
    if (p > 0) { ch.gold -= p; ch.mp = ch.mp || {}; ch.mp[key] = Math.min(9999, (ch.mp[key] || 0) + p); }
  });
}

export function moveMarker(r, cid, key, i, px, py) {
  const c = r.chars.find(x => x.id === cid), m = c?.mk?.[key]?.[i];
  if (!m || !Number.isFinite(Number(px)) || !Number.isFinite(Number(py)) || (m.x === pct(px) && m.y === pct(py))) return r;
  return edit(r, x => { const t = x.chars.find(y => y.id === cid).mk[key][i]; t.x = pct(px); t.y = pct(py); });
}

export function removeMarker(r, cid, key, i) {
  const c = r.chars.find(x => x.id === cid);
  if (!c?.mk?.[key]?.[i]) return r;
  return edit(r, x => { const ch = x.chars.find(y => y.id === cid); ch.mk[key].splice(i, 1); if (!ch.mk[key].length) delete ch.mk[key]; });
}

export function clearMarkers(r, cid, key) {
  const c = r.chars.find(x => x.id === cid);
  if (!c?.mk?.[key]) return r;
  return edit(r, x => { delete x.chars.find(y => y.id === cid).mk[key]; });
}

// Price of the enhancements shown for a card in the Enhancements table (rows derived from the stickers on the card), key 'c:<card id>'.
export function setMarkPrice(r, cid, key, price) {
  const c = r.chars.find(x => x.id === cid), raw = String(price ?? '').trim(), p = raw === '' ? null : toInt(raw);
  if (!c || !/^c:\d+$/.test(key) || (raw !== '' && (p === null || p < 0))) return r;
  if ((c.mp?.[key] ?? null) === (p === null ? null : Math.min(p, 9999))) return r;
  return edit(r, x => { const ch = x.chars.find(y => y.id === cid); ch.mp = ch.mp || {}; if (p === null) delete ch.mp[key]; else ch.mp[key] = Math.min(p, 9999); });
}

// --- Monsters tab (scripts/campaign/monsters.js): level, round, monster types, ability decks, the monster and ally modifier decks ---------

const monEdit = (r, fn) => edit(r, x => { x.mon = structuredClone(monOf(x)); fn(x.mon); });
// Level 0..7, or null for the scenario level of the party.
// Set the scenario level (Monsters tab, Party window): it is stored as the difficulty (party.diff = level - normal difficulty, -2 .. +4).
// null or '' = back to the normal difficulty (difficulty 0).
export function monSetLevel(r, value) {
  const n = value === null || value === '' ? null : toInt(value);
  return setParty(r, 'diff', n === null ? 0 : clamp(n, 0, 7) - normalDifficulty(r));
}
export function monAddType(r, id) {
  const t = monsterById(id), cur = monOf(r);
  if (!t || cur.types.includes(t.id) || cur.types.length >= MON_MAX) return r;
  return monEdit(r, m => { m.types.push(t.id); });
}
// A removed type takes its ability deck state along, unless another chosen type shares the deck.
export function monRemoveType(r, id) {
  if (!monOf(r).types.includes(Number(id))) return r;
  return monEdit(r, m => {
    m.types = m.types.filter(x => x !== Number(id));
    const keep = new Set(monSlugs(m));
    for (const k of Object.keys(m.decks)) if (!keep.has(k)) delete m.decks[k];
  });
}
// Ability deck: draw (deck to active), back (active or discard to the deck: undo a draw or a misclick), discard (active to discard), shuffle.
export function monDeck(r, slug, kind, n) {
  if (!deckCards(slug).length) return r;
  const cur = deckState(monOf(r), slug), c = Number(n);
  let next;
  if (kind === 'draw') { if (!cur.deck.includes(c)) return r; next = { deck: cur.deck.filter(x => x !== c), active: [...cur.active, c], discard: cur.discard }; }
  else if (kind === 'back') { if (!cur.active.includes(c) && !cur.discard.includes(c)) return r; next = { deck: [...cur.deck, c].sort((a, b) => a - b), active: cur.active.filter(x => x !== c), discard: cur.discard.filter(x => x !== c) }; }
  else if (kind === 'discard') { if (!cur.active.includes(c)) return r; next = { deck: cur.deck, active: cur.active.filter(x => x !== c), discard: [...cur.discard, c] }; }
  else if (kind === 'shuffle') next = null;
  else return r;
  const full = next && next.deck.length === deckCards(slug).length;
  return monEdit(r, m => { if (next && !full) m.decks[slug] = next; else delete m.decks[slug]; });
}
// Random draw of a monster ability deck: one card of the cards left in the deck is drawn (becomes active). `rand` is a number in [0, 1)
// (the browser's crypto source by default). Nothing to draw (unknown deck, empty draw pile): the record is returned as it is.
export function monDraw(r, slug, rand = cryptoRandom) {
  const cur = deckState(monOf(r), slug);
  if (!deckCards(slug).length || !cur.deck.length) return r;
  return monDeck(r, slug, 'draw', cur.deck[Math.floor(rand() * cur.deck.length)]);
}
// A random card for every deck of the chosen monster types that has no card drawn yet (a deck shared by several types draws once).
export function monDrawAll(r, rand = cryptoRandom) {
  let next = r;
  for (const slug of monSlugs(monOf(r))) if (!deckState(monOf(r), slug).active.length) next = monDraw(next, slug, rand);
  return next;
}
// A character's attack modifier deck (chars[].amd, the state shape of amdDeck.js): the actions of amdAct (draw, ret, add, rem, shuffle,
// plus, minus, move), and retall (the whole discard back into the deck). A state with nothing drawn, placed or edited is removed.
// Bless and curse cards of all character decks share one pool of 10 each (the monster deck has its own): how many are in the character decks now.
export const heroSpecialUsed = (r, key) => r.chars.reduce((n, x) => n + (x.amd?.[key] || 0), 0);
export function charAm(r, cid, kind, key, opts = {}) {
  const c = r.chars.find(x => x.id === cid);
  if (!c) return r;
  const sp = AM_SPECIAL.find(x => x.key === key);
  if (kind === 'add' && sp && heroSpecialUsed(r, key) >= sp.max) return r;
  const st = c.amd || {};
  let next = st;
  if (kind === 'retall') for (const t of drawState(c, st).pile) next = amdAct(c, next, 'ret', t.key);
  else next = amdAct(c, st, kind, key, opts);
  const clean = cleanAmd(next);
  if (JSON.stringify(clean) === JSON.stringify(cleanAmd(st))) return r;
  return edit(r, x => { const t = x.chars.find(k => k.id === cid); if (clean) t.amd = clean; else delete t.amd; });
}
// Modifier deck g ('m' monsters, 'a' allies): the actions of amdDeck.js amdAct (draw, ret, add, rem, shuffle, plus, minus, move).
export function monAm(r, g, kind, key, opts = {}) {
  if (g !== 'm' && g !== 'a') return r;
  const st = monOf(r).am[g] || {}, next = amdAct(amOwner(g, st, r), st, kind, key, opts);
  if (JSON.stringify(next) === JSON.stringify(st)) return r;
  return monEdit(r, m => { m.am[g] = next; });
}
// Monster imbuement 0, 1 or 2 (changes the cards of the monster deck).
export function monImbue(r, level) {
  const n = toInt(level);
  if (n === null) return r;
  return monEdit(r, m => { m.am.m = { ...(m.am.m || {}), imb: clamp(n, 0, 2) }; });
}
// End of round: drawn ability cards go to the discard; a deck with a shuffle card drawn, or with nothing left to draw, is shuffled; a
// modifier deck with x2 or Miss in its discard, or with nothing left to draw, is shuffled. The round counts up.
export function monEndRound(r) {
  return monEdit(r, m => {
    const rec = { chars: r.chars };
    for (const slug of Object.keys(m.decks)) {
      const ds = deckState(m, slug);
      if (deckNeedsShuffle(slug, ds)) delete m.decks[slug];
      else if (ds.active.length) m.decks[slug] = { deck: ds.deck, active: [], discard: [...ds.discard, ...ds.active] };
    }
    for (const g of ['m', 'a']) {
      const st = m.am[g];
      if (!st) continue;
      const d = drawState(amOwner(g, st, rec), st);
      if (d.pool === 0 || d.tiles.some(t => t.shuffle && t.d > 0)) m.am[g] = amdAct(amOwner(g, st, rec), st, 'shuffle');
    }
    m.round = (m.round || 1) + 1;
  });
}
// New scenario: round 1, every ability deck and modifier deck shuffled (bless and curse removed, placed cards back); the chosen types,
// the level, the imbuement and the hand edits of the modifier decks stay.
export function monNewScenario(r) {
  return monEdit(r, m => {
    m.round = 1; m.decks = {};
    for (const g of ['m', 'a']) if (m.am[g]) { const { imb, adj } = m.am[g]; m.am[g] = { ...(imb ? { imb } : {}), ...(adj ? { adj } : {}) }; }
  });
}
