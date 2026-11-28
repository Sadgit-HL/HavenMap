// Edit history: describes what changed between two campaign records, as log entries { tab, kind, d }. Pure functions,
// no DOM and no storage. The app stamps each entry with the time and the user (campaign/app.js commit) and keeps them in
// record.log. The record's fields map to the page (tab) where they are edited. Scenario and item names are left out:
// locked ones are hidden from the players, so the log uses numbers only.
import { SCN_STATE_NAME, availableSet, zoneOf } from './record.js';
import { CARDS } from '../games/gh2_cards.js';
import { tokenDefs } from './classTokens.js';
import { circleOf } from './tokenSnap.js';
import { perkList, drawState, amOwner } from './amdDeck.js';
import { monOf, monsterById, deckState, deckCard } from './monsters.js';
import { MASTERIES } from '../games/masteries.js';
import { BATTLE_GOALS } from '../games/battle_goals.js';
import { GH2_PQ } from '../games/gh2_pq_text.js';
import { ALL_CLASSES } from './classList.js';
import { ITEMS } from './itemList.js';

export const LOG_TABS = ['Overview', 'Scenarios', 'Mercenaries', 'Monsters', 'Items', 'Events', 'Cards', 'Resources'];
export const LOG_MAX = 1000;                       // entries kept in the record

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fmt = v => (v === undefined || v === null || v === '' ? '-' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const diffList = (a = [], b = []) => ({ add: b.filter(x => !a.some(y => same(x, y))), del: a.filter(x => !b.some(y => same(x, y))) });
const plusMinus = ({ add, del }) => [add.length ? `+${add.join(', +')}` : '', del.length ? `-${del.join(', -')}` : ''].filter(Boolean).join(' ');
const CARD = new Map(CARDS.map(c => [c.id, c]));
const MOVE_ASPECT = 1050 / 750;                    // the printed card; only the nearest circle matters, which this tells well enough for items too
const ZONE_NAME = { hand: 'hand', active: 'active area', play1: 'play slot 1', play2: 'play slot 2', discard: 'discard pile', lost: 'lost pile' };
const cardLabel = id => {
  const k = CARD.get(id);
  if (!k) return `#${id}`;
  const name = k.slug.replace(/-/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
  const more = [k.lv != null ? `level ${k.lv}` : '', k.ini != null ? `initiative ${k.ini}` : ''].filter(Boolean).join(', ');
  return more ? `${name} (${more})` : name;
};
// Card moves between zones and flips of a played card of one character; [] when nothing of that kind changed.
function describeCards(o, c) {
  const lines = [];
  const ids = [...new Set([...(o.deck || []), ...(c.deck || [])])];
  for (const id of ids) {
    if (!(o.deck || []).includes(id) || !(c.deck || []).includes(id)) continue;          // deck changes are the generic array diff
    const from = zoneOf(o, id), to = zoneOf(c, id);
    if (from !== to) lines.push(`${cardLabel(id)}: ${ZONE_NAME[from]} to ${ZONE_NAME[to]}`);
    else if (to === 'play1' || to === 'play2') {
      const i = to === 'play1' ? 0 : 1;
      if (!!o.play?.[i]?.up !== !!c.play?.[i]?.up) lines.push(`${cardLabel(id)}: turned face ${c.play[i].up ? 'up' : 'down'}`);
    }
  }
  return lines;
}
const keys = (a = {}, b = {}) => [...new Set([...Object.keys(a), ...Object.keys(b)])];

const PARTY = { diff: 'Difficulty', insp: 'Inspiration', avg: 'Average level', diffName: 'Difficulty name' };
const FACTION = { demons: 'Demons', merchants: 'Merchants', guard: 'City Guard' };
const SCN_FIELD = { l: 'level', p: 'party size', ch: 'chests', d: 'date' };
const CHAR_FIELD = { lv: 'level', xp: 'XP', cls: 'class', name: 'name' };
const HANDLED = new Set(['ver', 'log', 'v', 'evlog', 'name', 'players', 'party', 'rep', 'pros', 'imb', 'don', 'stk', 'cls', 'avail',
  'scn', 'chars', 'items', 'events', 'decks', 'enh', 'retired', 'resLinks', 'bgs', 'pq', 'mon', 'sup']);

// Counters that change by small steps (XP, gold, tokens, quest counts) are folded: a change of the same counter by the same user within
// `windowMs` of an earlier entry is merged into it ("Sam: gold 42 to 47 (+5)"), and the entry is dropped when the counter ends where it began.
// A token that hops along the circles of a card reads "...: circle 1 to 2", so it folds the same way ("circle 1 to 3 (+2)").
const COUNTER = /^(.+) (-?\d+) to (-?\d+)(?: of (\d+))?(?: \(([+-]\d+)\))?$/;
const MOVED = /: moved (token|sticker) /;
export function foldLog(log, entries, windowMs = 4000) {
  const out = [...log];
  for (const e of entries) {
    const m = COUNTER.exec(e.d);
    if (!m && MOVED.test(e.d)) {                                                      // the same marker moved again (arrow nudges): one line, with the time of the last move
      let dup = -1;
      for (let i = out.length - 1; i >= 0 && e.t - out[i].t <= windowMs; i--) if (out[i].d === e.d && out[i].u === e.u && out[i].tab === e.tab && out[i].kind === e.kind) { dup = i; break; }
      if (dup >= 0) { out[dup] = { ...out[dup], t: e.t }; continue; }
    }
    let j = -1;
    if (m) for (let i = out.length - 1; i >= 0 && e.t - out[i].t <= windowMs; i--) {
      const p = COUNTER.exec(out[i].d);
      if (p && p[1] === m[1] && p[4] === m[4] && out[i].tab === e.tab && out[i].kind === e.kind && out[i].u === e.u) { j = i; break; }
    }
    if (j < 0) { out.push(e); continue; }
    const p = COUNTER.exec(out[j].d), from = Number(p[2]), to = Number(m[3]);
    if (from === to) out.splice(j, 1);
    else out[j] = { ...out[j], t: e.t, d: `${m[1]} ${from} to ${to}${m[4] != null ? ` of ${m[4]}` : ''} (${to > from ? '+' : ''}${to - from})` };
  }
  return out;
}

// opts.draw names how a card was drawn in this change ('random' for the app's own pick, 'BGG roll' for a card marked by hand); it is added to
// the "drew" lines of the monster ability decks and to the "Unlocked item" line of a random item design, the state line of a random side scenario and the "drew" lines of the modifier decks.
export function describeChange(a, b, opts = {}) {
  const out = [];
  const add = (tab, kind, d) => out.push({ tab, kind, d });

  if (a.name !== b.name) add('Overview', 'Campaign name', `${fmt(a.name)} to ${fmt(b.name)}`);

  for (const k of keys(a.party, b.party)) {
    if (!same(a.party?.[k], b.party?.[k])) add('Overview', 'Party', `${PARTY[k] || k} ${fmt(a.party?.[k])} to ${fmt(b.party?.[k])}`);
  }
  for (const k of keys(a.rep, b.rep)) {
    if (a.rep?.[k] !== b.rep?.[k]) add('Overview', 'Reputation', `${FACTION[k] || k} ${fmt(a.rep?.[k])} to ${fmt(b.rep?.[k])}`);
  }
  if (a.pros !== b.pros) add('Overview', 'Prosperity', `Checkmarks ${fmt(a.pros)} to ${fmt(b.pros)}`);
  if (a.imb !== b.imb) add('Overview', 'Imbuement', `Boxes ${fmt(a.imb)} to ${fmt(b.imb)}`);
  if (a.don !== b.don) add('Overview', 'Great Oak sanctuary', `Gold donated ${fmt(a.don)} to ${fmt(b.don)}`);

  const stk = diffList(a.stk, b.stk);
  stk.add.forEach(n => add('Overview', 'Campaign sticker', `Added ${n}`));
  stk.del.forEach(n => add('Overview', 'Campaign sticker', `Removed ${n}`));

  const cls = diffList(a.cls, b.cls);
  cls.add.forEach(n => add('Overview', 'Class unlock', `Unlocked ${n}`));
  cls.del.forEach(n => add('Overview', 'Class unlock', `Locked ${n}`));
  if (!same(a.avail, b.avail)) {
    const was = availableSet(a), now = availableSet(b);
    const names = ALL_CLASSES.map(c => c.name);
    const on = names.filter(n => now.has(n.toLowerCase()) && !was.has(n.toLowerCase())), off = names.filter(n => was.has(n.toLowerCase()) && !now.has(n.toLowerCase()));
    const d = [on.length ? `Made available: ${on.join(', ')}` : '', off.length ? `Made unavailable: ${off.join(', ')}` : ''].filter(Boolean).join('; ');
    if (d) add('Overview', 'Class availability', d);
  }

  const pa = new Map((a.players || []).map(p => [p.seat, p.name])), pb = new Map((b.players || []).map(p => [p.seat, p.name]));
  for (const [seat, name] of pb) {
    if (!pa.has(seat)) add('Overview', 'Player', `Added ${name} (seat ${seat + 1})`);
    else if (pa.get(seat) !== name) add('Overview', 'Player', `Renamed ${pa.get(seat)} to ${name}`);
  }
  for (const [seat, name] of pa) if (!pb.has(seat)) add('Overview', 'Player', `Removed ${name} (seat ${seat + 1})`);

  const ra = a.retired || [], rb = b.retired || [], who = x => [x.cls, x.name].filter(Boolean).join(' ') || 'character';
  if (ra.length !== rb.length) {                  // an entry added or removed: compare as sets, so a removal in the middle is not a row of edits
    const d = diffList(ra, rb);
    d.add.forEach(x => add('Overview', 'Retired character', `Added ${who(x)}`));
    d.del.forEach(x => add('Overview', 'Retired character', `Removed ${who(x)}`));
  } else {
    ra.forEach((x, i) => {
      for (const k of keys(x, rb[i])) if (!same(x[k], rb[i][k])) add('Overview', 'Retired character', `${who(rb[i])}: ${k === 'cls' ? 'class' : k} ${fmt(x[k])} to ${fmt(rb[i][k])}`);
    });
  }
  if (!same(a.enh, b.enh)) {
    const ea = a.enh || [], eb = b.enh || [];
    const what = e => `${e.cls}, ${e.card}${e.top || e.bottom ? ` (${[e.top && `top ${e.top}`, e.bottom && `bottom ${e.bottom}`].filter(Boolean).join(', ')})` : ''}`;
    const nop = e => ({ ...e, price: undefined });
    if (ea.length === eb.length && ea.every((e, i) => same(nop(e), nop(eb[i])))) {                       // only prices changed
      ea.forEach((e, i) => { if (e.price !== eb[i].price) add('Mercenaries', 'Enhancement', `${what(e)}: price ${fmt(e.price)} to ${fmt(eb[i].price)}`); });
    } else {
      const d = diffList(ea.map(e => JSON.stringify(e)), eb.map(e => JSON.stringify(e)));
      d.add.forEach(j => { const e = JSON.parse(j); add('Mercenaries', 'Enhancement', `Added ${what(e)}${e.price != null ? `, ${e.price} gold` : ''}`); });
      d.del.forEach(j => { const e = JSON.parse(j); add('Mercenaries', 'Enhancement', `Removed ${what(e)}${e.price != null ? `, ${e.price} gold` : ''}`); });
    }
  }

  for (const n of keys(a.scn, b.scn).sort((x, y) => x - y)) {
    const x = a.scn?.[n] || {}, y = b.scn?.[n] || {};
    if ((x.s || 0) !== (y.s || 0)) add('Scenarios', 'Scenario state', `Scenario ${n}: ${SCN_STATE_NAME[x.s || 0]} to ${SCN_STATE_NAME[y.s || 0]}${opts.draw ? ` (${opts.draw})` : ''}`);
    for (const f of keys(x, y)) {
      if (f !== 's' && !same(x[f], y[f])) add('Scenarios', 'Scenario result', `Scenario ${n}: ${SCN_FIELD[f] || f} ${fmt(x[f])} to ${fmt(y[f])}`);
    }
  }

  // battle goals and personal quests: who holds which
  const holder = (x, ch) => (!x ? 'in the deck' : x.c == null ? 'held by another player' : `${x.st === 'done' ? 'completed by' : 'held by'} ${(ch.find(k => k.id === x.c) || {}).name || x.c}`);
  const cap = t => String(t).replace(/-/g, ' ').replace(/^./, m => m.toUpperCase());
  for (const [key, label, title] of [['bgs', 'Battle goal', sl => cap(sl)], ['pq', 'Personal quest', sl => `${sl.slice(2)} ${GH2_PQ[sl]?.name || ''}`.trim()]]) {
    for (const sl of keys(a[key], b[key])) {
      const x = a[key]?.[sl], y = b[key]?.[sl];
      if (!same(x, y)) add('Mercenaries', label, `${title(sl)}: ${holder(x, a.chars || [])} to ${holder(y, b.chars || [])}`);
    }
  }
  // The loans of the supply (Sawbones medical packs, Quartermaster items) are described by one line each; what they do to a character's deck, owned items and
  // piles is left out of the character lines.
  const supKeys = [...new Set([...Object.keys(a.sup || {}), ...Object.keys(b.sup || {})])];
  const cleanLoans = c => {
    if (!supKeys.length) return c;
    const cardIds = supKeys.filter(k => k.startsWith('c:')).map(k => Number(k.slice(2))), itemIds = supKeys.filter(k => k.startsWith('i:')).map(k => k.slice(2));
    const dropC = l => (Array.isArray(l) ? l.filter(v => !cardIds.includes(v)) : l);
    return { ...c, deck: dropC(c.deck), bench: dropC(c.bench), disc: dropC(c.disc), lost: dropC(c.lost), act: dropC(c.act), hord: dropC(c.hord),
      play: (c.play || []).map(p => (p && cardIds.includes(p.id) ? null : p)), own: (c.own || []).filter(v => !itemIds.includes(String(v))), items: (c.items || []).filter(it => !itemIds.includes(String(it.id))) };
  };
  const ca = new Map((a.chars || []).map(c => [c.id, cleanLoans(c)])), cb = new Map((b.chars || []).map(c => [c.id, cleanLoans(c)]));
  const supName = key => (key.startsWith('c:') ? cardLabel(Number(key.slice(2))).replace(/ \(.*$/, '') : (ITEMS.find(i => String(i.id) === key.slice(2))?.slug || key.slice(2)).replace(/-/g, ' ').replace(/\w/g, ch => ch.toUpperCase()) + ` (${key.slice(2)})`);
  const holderName = (r, cid) => (r.chars || []).find(c => c.id === cid)?.name ?? '?';
  for (const key of supKeys) {
    const was = a.sup?.[key], now = b.sup?.[key];
    if (was === now) continue;
    const how = opts.draw ? ` (${opts.draw})` : '';
    if (now && !was) add('Mercenaries', 'Supply', `${supName(key)} lent to ${holderName(b, now)}${how}`);
    else if (was && !now) add('Mercenaries', 'Supply', `${supName(key)} back in the supply (from ${holderName(a, was)})`);
    else add('Mercenaries', 'Supply', `${supName(key)} lent to ${holderName(b, now)} (was ${holderName(a, was)})`);
  }
  for (const [id, c] of cb) {
    const o = ca.get(id);
    if (!o) { add('Mercenaries', 'Character', `Added ${c.name} (${c.cls})`); continue; }
    const cardLines = describeCards(o, c);
    if (c.rest && !same(o.rest, c.rest)) {                                                // a short rest: one line instead of a line per moved card
      add('Mercenaries', 'Short rest', c.rest.redo
        ? `${c.name}: short rest redone (1 damage${c.rest.roll ? ', BGG roll' : ''}), lost ${cardLabel(c.rest.x)}, ${cardLabel(c.rest.first)} back in the hand`
        : `${c.name}: short rest${c.rest.roll ? ' (BGG roll)' : ''}, lost ${cardLabel(c.rest.x)}, the rest of the discard pile back in the hand`);
    } else cardLines.forEach(d => add('Mercenaries', 'Card', `${c.name}: ${d}`));
    for (const k of keys(o, c)) {
      if (same(o[k], c[k])) continue;
      if (['disc', 'act', 'lost', 'play', 'hord', 'hgrid', 'rest'].includes(k)) continue;                  // not logged (hand order and grid), or described above
      if (k === 'deck' || k === 'bench') {
        if (k === 'bench' && !same(o.deck, c.deck)) continue;                               // described with the deck
        const own = x => new Set([...(x.deck || []), ...(x.bench || [])]), oa = own(o), ob = own(c);
        const pool = { add: [...ob].filter(i => !oa.has(i)).map(cardLabel), del: [...oa].filter(i => !ob.has(i)).map(cardLabel) };
        if (pool.add.length || pool.del.length) add('Mercenaries', 'Card pool', `${c.name}: ${plusMinus(pool)}`);
        else {
          const hand = { add: (c.deck || []).filter(i => !(o.deck || []).includes(i)).map(cardLabel), del: (o.deck || []).filter(i => !(c.deck || []).includes(i)).map(cardLabel) };
          add('Mercenaries', 'Hand selection', `${c.name}: ${(c.deck || []).length} cards selected for the scenario${plusMinus(hand) ? ` (${plusMinus(hand)})` : ''}`);
        }
        continue;
      }
      if (k === 'notes') { add('Mercenaries', 'Notes', `${c.name}: notes ${c.notes ? 'edited' : 'cleared'}`); continue; }
      if (k === 'bgo' || k === 'pqo') {
        if (c[k]) add('Mercenaries', k === 'bgo' ? 'Battle goal' : 'Personal quest', `${c.name}: drew ${c[k].map(sl => (k === 'bgo' ? cap(sl) : `${sl.slice(2)} ${GH2_PQ[sl]?.name || ''}`.trim())).join(', ')}`);
        continue;
      }
      if (k === 'pqc') {
        for (const sl of keys(o.pqc, c.pqc)) {
          const q = GH2_PQ[sl], x = o.pqc?.[sl] || [], y = c.pqc?.[sl] || [];
          (q?.reqs || []).forEach((rq, i) => { if ((x[i] || 0) !== (y[i] || 0)) add('Mercenaries', 'Personal quest', `${c.name}: quest ${sl.slice(2)} ${q.name}, ${rq.t}: ${x[i] || 0} to ${y[i] || 0}${rq.n > 1 ? ` of ${rq.n}` : ''}`); });
        }
        continue;
      }
      if (k === 'pk') {
        const perks = perkList(c.cls), name = i => perks[i]?.label || `perk ${i + 1}`, pc = m => m.toString(2).replace(/0/g, '').length;
        const pa = o.pk?.perks || [], pb = c.pk?.perks || [];
        pb.filter(i => !pa.includes(i)).forEach(i => add('Mercenaries', 'Perk', `${c.name}: took perk ${name(i)}`));
        pa.filter(i => !pb.includes(i)).forEach(i => add('Mercenaries', 'Perk', `${c.name}: gave up perk ${name(i)}`));
        keys(o.pk?.boxes, c.pk?.boxes).forEach(i => {
          const x = o.pk?.boxes?.[i] || 0, y = c.pk?.boxes?.[i] || 0;
          if (x !== y && !pa.includes(Number(i)) && !pb.includes(Number(i))) add('Mercenaries', 'Perk', `${c.name}: perk ${name(Number(i))}, boxes ${pc(x)} to ${pc(y)} of ${perks[i]?.boxes ?? '?'}`);
        });
        if ((o.pk?.chk || 0) !== (c.pk?.chk || 0)) add('Mercenaries', 'Perk', `${c.name}: perk checkmarks ${o.pk?.chk || 0} to ${c.pk?.chk || 0} of 18`);
        const ma = o.pk?.ms || [], mb = c.pk?.ms || [], mt = i => MASTERIES[c.cls]?.[i] || `mastery ${i + 1}`;
        mb.filter(i => !ma.includes(i)).forEach(i => add('Mercenaries', 'Mastery', `${c.name}: mastery achieved: ${mt(i)}`));
        ma.filter(i => !mb.includes(i)).forEach(i => add('Mercenaries', 'Mastery', `${c.name}: mastery unticked: ${mt(i)}`));
        continue;
      }
      if (k === 'mk') {
        const cnt = a => { const r = {}; (a || []).forEach(m => { const q = `${m.s ? 'sticker' : 'token'}|${m.k}`; r[q] = (r[q] || 0) + 1; }); return r; };   // counts: adds and removes; moves are compared below
        keys(o.mk, c.mk).forEach(key => {
          const x = cnt(o.mk?.[key]), y = cnt(c.mk?.[key]), on = key.startsWith('i:') ? `item #${key.slice(2).replace(/b$/, '')}${key.endsWith('b') ? ' (back)' : ''}` : cardLabel(Number(key.slice(2)));
          keys(x, y).forEach(q => {
            const d = (y[q] || 0) - (x[q] || 0), [kind, name] = q.split('|');
            if (d) add('Mercenaries', 'Marker', `${c.name}: ${d > 0 ? 'added' : 'removed'} ${kind} ${name.replace(/_/g, ' ')}${Math.abs(d) > 1 ? ` x${Math.abs(d)}` : ''} ${d > 0 ? 'to' : 'from'} ${on}`);
          });
          // moves: the same list with the same markers in the same places in the list, some at another point (an add or a remove changes the length and is the lines above)
          const la = o.mk?.[key] || [], lb = c.mk?.[key] || [];
          if (la.length !== lb.length) return;
          la.forEach((m, i) => {
            const n = lb[i];
            if (!n || m.k !== n.k || !!m.s !== !!n.s || (m.x === n.x && m.y === n.y)) return;
            const label = `${c.name}: moved ${n.s ? 'sticker' : 'token'} ${String(n.k).replace(/_/g, ' ')} on ${on}`;
            const a = n.s ? null : circleOf(key, m.x, m.y, MOVE_ASPECT), b = n.s ? null : circleOf(key, n.x, n.y, MOVE_ASPECT);
            if (a && b) { if (a.t !== b.t || a.n !== b.n) add('Mercenaries', 'Marker', `${label}${a.tracks > 1 ? ` (track ${b.t + 1})` : ''}: circle ${a.n} to ${b.n}`); }
            else add('Mercenaries', 'Marker', `${label}${a ? `, off circle ${a.n}` : b ? `, to circle ${b.n}` : ''}`);
          });
        });
        continue;
      }
      if (k === 'tok') {
        for (const t of tokenDefs(c.cls)) {
          const a = o.tok?.[t.k] || 0, b = c.tok?.[t.k] || 0, show = v => (t.states ? t.states[v] ?? v : v);
          if (a !== b) add('Mercenaries', 'Class token', `${c.name}: ${t.l} ${show(a)} to ${show(b)}`);
        }
        continue;
      }
      if (k === 'seat') add('Mercenaries', 'Character player', `${c.name}: ${(b.players || []).find(p => p.seat === c.seat)?.name ?? 'nobody'} (was ${(a.players || []).find(p => p.seat === o.seat)?.name ?? 'nobody'})`);
      else if (k === 'am') add('Cards', 'Modifier deck', `${c.name}: modifier deck changed`);
      else if (k === 'amd') describeHeroDeck(c, o.amd || {}, c.amd || {}, opts.draw).forEach(d => add('Cards', 'Modifier deck', `${c.name}: ${d}`));
      else if (k === 'items') {
        const ids = diffList((o.items || []).map(i => `#${i.id}`), (c.items || []).map(i => `#${i.id}`));
        if (ids.add.length || ids.del.length) add('Mercenaries', 'Character items', `${c.name}: ${plusMinus(ids)}`);
        else {
          const NAME = ['available', 'spent', 'consumed'];
          (c.items || []).forEach((it, i) => { const was = (o.items || []).find(x => x.id === it.id); if (was && was.s !== it.s) add('Mercenaries', 'Item state', `${c.name}: item #${it.id} ${NAME[was.s ?? 0]} to ${NAME[it.s ?? 0]}`); });
          (c.items || []).forEach(it => { const was = (o.items || []).find(x => x.id === it.id); if (was && !!was.f !== !!it.f) add('Mercenaries', 'Item state', `${c.name}: item #${it.id} flipped to its ${it.f ? 'back' : 'front'}`); });
          if (!(c.items || []).some((it, i) => { const was = (o.items || []).find(x => x.id === it.id); return was && (was.s !== it.s || !!was.f !== !!it.f); })) add('Mercenaries', 'Character items', `${c.name}: items reordered`);
        }
      } else if (Array.isArray(o[k]) || Array.isArray(c[k])) {
        add('Mercenaries', 'Character', `${c.name}: ${CHAR_FIELD[k] || k} ${plusMinus(diffList(o[k], c[k])) || 'reordered'}`);
      } else add('Mercenaries', 'Character', `${c.name}: ${CHAR_FIELD[k] || k} ${fmt(o[k])} to ${fmt(c[k])}`);
    }
  }
  for (const [id, c] of ca) if (!cb.has(id)) add('Mercenaries', 'Character', `Removed ${c.name} (${c.cls})`);

  const ua = a.items?.unl || [], ub = b.items?.unl || [];
  diffList(ua, ub).add.forEach(i => add('Items', 'Item unlock', `Unlocked item #${i}${opts.draw ? ` (${opts.draw})` : ''}`));
  diffList(ua, ub).del.forEach(i => add('Items', 'Item unlock', `Locked item #${i}`));
  for (const i of keys(a.items?.taken, b.items?.taken)) {
    if ((a.items?.taken?.[i] || 0) !== (b.items?.taken?.[i] || 0)) add('Items', 'Item copies', `Item #${i}: copies in use ${a.items?.taken?.[i] || 0} to ${b.items?.taken?.[i] || 0}`);
  }

  describeEvents(a.events || {}, b.events || {}, b, add);

  const deckTab = { bg: ['Cards', 'Battle goal'], tre: ['Resources', 'Treasure'], mp: ['Cards', 'Medical pack'] };
  for (const k of Object.keys(deckTab)) {
    const d = diffList(a.decks?.[k], b.decks?.[k]);
    const [tab, kind] = deckTab[k];
    if (d.add.length || d.del.length) add(tab, kind, `${k === 'tre' ? 'Claimed' : 'Drawn'} ${plusMinus(d)}`);
  }
  for (const k of keys(a.resLinks, b.resLinks)) {
    if (a.resLinks?.[k] !== b.resLinks?.[k]) add('Resources', 'Link', `${k.replace('|', ' / ')} ${b.resLinks?.[k] ? 'set' : 'cleared'}`);
  }
  if (!same(a.mon, b.mon)) describeMonsters(monOf(a), monOf(b), add, opts.draw);
  for (const k of keys(a, b)) if (!HANDLED.has(k) && !same(a[k], b[k])) add('Overview', 'Other', `${k} changed`);
  return out;
}

const KIND = { city: 'city', road: 'road' };
function describeEvents(a, b, rec, add) {
  const seatName = s => (rec.players || []).find(p => p.seat === Number(s))?.name || `seat ${Number(s) + 1}`;
  for (const kind of Object.keys(KIND)) {
    for (const pile of keys(a[kind], b[kind])) {
      const d = diffList(a[kind]?.[pile], b[kind]?.[pile]);
      if (d.add.length || d.del.length) add('Events', 'Event pile', `${kind} ${pile}: ${plusMinus(d)}`);
    }
    const pa = a.pend?.[kind], pb = b.pend?.[kind];
    if (!pa && pb) add('Events', 'Event', `Opened ${kind} event ${pb.id}`);
    else if (pa && !pb) add('Events', 'Event', `Closed ${kind} event ${pa.id}`);
    else if (pa && pb) {
      for (const s of keys(pa.votes, pb.votes)) {
        if (pa.votes?.[s] !== pb.votes?.[s]) add('Events', 'Vote', `${kind} event ${pb.id}: ${seatName(s)} ${pb.votes?.[s] ? `voted ${pb.votes[s]}` : 'cleared the vote'}`);
      }
      if (!pa.closed && pb.closed) add('Events', 'Vote', `${kind} event ${pb.id}: voting closed`);
      if (!same(pa.rnd, pb.rnd) && pb.rnd !== undefined) add('Events', 'Vote', `${kind} event ${pb.id}: tie rolled`);
    }
  }
  for (const k of keys(a.marks, b.marks)) if (!same(a.marks?.[k], b.marks?.[k])) add('Events', 'Event box', `${k}: ticked boxes ${fmt(a.marks?.[k] || [])} to ${fmt(b.marks?.[k] || [])}`);
  for (const k of keys(a.notes, b.notes)) if (a.notes?.[k] !== b.notes?.[k]) add('Events', 'Event note', `${k}: note ${b.notes?.[k] ? 'edited' : 'removed'}`);
}

// A character's modifier deck (chars[].amd), from the two states: cards drawn, returned, shuffled back, placed on top, on the bottom or in
// the active area, bless and curse counts, edited counts.
const AM_PLACE = { top: 'top of the deck', bot: 'bottom of the deck', act: 'active area' };
function describeHeroDeck(c, sa, sb, how = '') {
  const out = [], da = drawState(c, sa), db = drawState(c, sb);
  const diff = sign => db.tiles.flatMap(t => { const n = sign * (t.d - (da.tiles.find(x => x.key === t.key)?.d || 0)); return n > 0 ? Array(n).fill(t.face) : []; });
  const drawn = diff(1), back = diff(-1);
  if (drawn.length) out.push(`drew ${drawn.join(', ')} (${db.total} left in the deck)${how ? ` (${how})` : ''}`);
  if (back.length) out.push(db.disc === 0 && back.length === da.disc ? `discard (${back.length}) shuffled back into the deck` : `returned ${back.join(', ')} from the discard to the deck`);
  for (const s of da.specials) {
    const x = s.c, y = db.specials.find(t => t.key === s.key)?.c ?? 0;
    if (x !== y) out.push(`${s.label.toLowerCase()} cards ${x} to ${y}`);
  }
  for (const [z, list] of [['top', 'topList'], ['bot', 'botList'], ['act', 'actList']]) {
    if (!same(sa[z] || [], sb[z] || [])) out.push(`${AM_PLACE[z]}: ${db[list].map(t => (t.key === 'bless' || t.key === 'curse' ? t.label : t.face)).join(', ') || 'empty'}`);
  }
  if (!same(sa.adj, sb.adj)) out.push(`cards edited (${db.total} in the deck)`);
  return out;
}

// Monsters tab: level, round, types, ability decks (cards drawn, discarded, returned, shuffles), the modifier decks (cards drawn,
// bless and curse, edits, imbuement).
function describeMonsters(a, b, add, how = '') {
  const name = id => monsterById(id)?.title.replace(/\b\w/g, ch => ch.toUpperCase()) || `#${id}`;
  const deckName = slug => slug.replace(/-/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
  if (a.round !== b.round) add('Monsters', 'Round', `Round ${a.round} to ${b.round}`);
  const t = diffList(a.types, b.types);
  t.add.forEach(id => add('Monsters', 'Monster type', `Added ${name(id)}`));
  t.del.forEach(id => add('Monsters', 'Monster type', `Removed ${name(id)}`));
  for (const slug of keys(a.decks, b.decks)) {
    const x = deckState(a, slug), y = deckState(b, slug), card = n => `card ${n} (initiative ${deckCard(slug, n)?.init ?? '?'})`;
    if (!b.decks[slug] && a.decks[slug]) { add('Monsters', 'Ability deck', `${deckName(slug)}: deck shuffled`); continue; }
    y.active.filter(n => !x.active.includes(n)).forEach(n => add('Monsters', 'Ability deck', `${deckName(slug)}: drew ${card(n)}${how ? ` (${how})` : ''}`));
    y.deck.filter(n => !x.deck.includes(n)).forEach(n => add('Monsters', 'Ability deck', `${deckName(slug)}: ${card(n)} back to the deck`));
    y.discard.filter(n => !x.discard.includes(n) && !x.active.includes(n)).forEach(n => add('Monsters', 'Ability deck', `${deckName(slug)}: ${card(n)} discarded`));
  }
  for (const g of ['m', 'a']) {
    const sa = a.am[g] || {}, sb = b.am[g] || {};
    if (same(sa, sb)) continue;
    const deck = g === 'm' ? 'Monster modifier deck' : 'Ally modifier deck';
    const da = drawState(amOwner(g, sa, a), sa), db = drawState(amOwner(g, sb, b), sb);
    const drawn = db.tiles.filter(tb => tb.d > (da.tiles.find(ta => ta.key === tb.key)?.d || 0)).map(x => x.face);
    if ((sa.imb || 0) !== (sb.imb || 0)) add('Monsters', 'Modifier deck', `${deck}: imbuement ${sa.imb || 0} to ${sb.imb || 0}`);
    else if (drawn.length) add('Monsters', 'Modifier deck', `${deck}: drew ${drawn.join(', ')} (${db.total} left)${how ? ` (${how})` : ''}`);
    else if (db.disc === 0 && da.disc > 0) add('Monsters', 'Modifier deck', `${deck}: shuffled`);
    else for (const s of ['bless', 'curse']) if ((sa[s] || 0) !== (sb[s] || 0)) add('Monsters', 'Modifier deck', `${deck}: ${s} cards ${sa[s] || 0} to ${sb[s] || 0}`);
    if (!same(sa.adj, sb.adj)) add('Monsters', 'Modifier deck', `${deck}: cards edited (${db.total} in the deck)`);
  }
}
