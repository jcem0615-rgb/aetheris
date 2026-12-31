// 200 buff items, sold in the market by tier, activated during a duel and then
// on cooldown for a few turns.
//
// WHY VALUE PER TURN IS THE UNIT
//
// An item is not a card. It costs no AP and sits outside the deck, so what it
// is worth is what it adds to an average turn: its effect divided by its
// cooldown. A 90-point heal every 3 turns is worth 30 a turn, the same as a
// 30-point heal every turn, and the shop has to price them the same or one of
// them is a trap.
//
// That also makes items priceable by the SAME machinery as skills. powerOf
// reads a player's expected turn value off their deck; an item adds its
// value/cooldown to that number, so a player carrying items is charged for them
// and the bracket can see them. Without that, items would be an advantage
// bought with money that matchmaking is blind to - which is the one thing the
// whole calibration exists to prevent.
//
// EQUAL VALUE INSIDE A TIER
//
// Same discipline as the skill catalogue: every item of one tier is worth the
// same per turn and differs only in WHAT it does. That is what lets power stay
// computable - otherwise 200 items across 3 slots would be 1.3 million
// combinations to measure.
//
// Universal rather than per-hero, because 200 items a hero would be 2,200 and
// the request was for 200. The cost of that is real and worth stating: a flat
// +40 heal is a larger share of Pyra's turn than of Astral Archmage's, so items
// lean slightly toward the weaker heroes. Measured, not assumed - see
// items.test.mts.

// How many a player may take into a duel. The side panel shows these; the rest
// of the collection sits in the market. Unlike skills, this IS a choice - three
// of two hundred is a real decision, where two of ninety-five was a tax.
export const ITEM_SLOTS = 3;

// Per-turn worth and price by tier. The counts fall off so commons are the bulk
// and a Mythic item is an event, and every count divides by the 8 effect kinds
// so each tier carries a full set of them.
export const ITEM_TIERS = [
  { key: 'I',   rank: 'COMMON',    count: 56, perTurn:  6, price:  150 },
  { key: 'II',  rank: 'RARE',      count: 48, perTurn: 10, price:  350 },
  { key: 'III', rank: 'EPIC',      count: 40, perTurn: 15, price:  700 },
  { key: 'IV',  rank: 'LEGENDARY', count: 32, perTurn: 22, price: 1400 },
  { key: 'V',   rank: 'MYTHIC',    count: 24, perTurn: 30, price: 2800 },
];

// Cooldowns a variant can have. A longer cooldown buys a bigger effect at the
// same worth per turn, so the spread is what makes two items of one tier and
// kind play differently: a small steady heal or a large rare one.
export const ITEM_COOLDOWNS = [2, 3, 4, 5, 6, 7, 8];

// Eight effects, every one a positive buff to the hero or its skills, and every
// one expressible in the same value units so a tier can be held equal.
//   mend     heal
//   ward     armour
//   siphon   damage and heal, split
//   thorns   armour and damage, split
//   surge    action points this turn
//   empower  bonus damage on the next card played
//   insight  draw extra cards
//   purge    clear burn/poison, and heal what it would have dealt
//   bulwark  armour and heal, split
//   rally    heal and bonus damage, split
export const ITEM_KINDS = ['mend', 'ward', 'siphon', 'thorns', 'bulwark', 'rally',
                           'empower', 'surge', 'insight', 'purge'];

// Some effects are CHUNKY: action points and cards come in whole units, so an
// item worth 12 cannot grant "0.4 AP". Granting a whole one anyway made a
// Common surge worth 30 against a tier worth 12 - two and a half times its own
// rank. So a chunky kind takes as many whole units as its value affords and the
// remainder is paid as healing, which keeps the item worth exactly its tier and
// still lets a cheap one exist.
//
// A kind that cannot afford even one unit is simply not offered at that
// cooldown - see offerable() - rather than being rounded up into something
// dearer than it is sold as.
const AP_WORTH = 30;
const CARD_WORTH = 40;

// What clearing burn is worth. This one is an ESTIMATE, not a measurement, and
// it is the softest number in this file: against a burn-heavy opponent a purge
// is worth far more than this and against Valen, who has no burn at all, it is
// worth nothing. A quarter of the item's value is a deliberate middle. The rest
// is paid as healing so the item still totals its tier exactly.
// items.test.mts measures what purge is really worth and will move this.
const CLEANSE_SHARE = 0.25;

function effectOf(kind, value) {
  const half = Math.max(1, Math.round(value / 2));
  switch (kind) {
    case 'mend':    return { heal: value };
    case 'ward':    return { armor: value };
    case 'siphon':  return { damage: half, heal: value - half };
    case 'thorns':  return { armor: half, damage: value - half };
    case 'bulwark': return { armor: half, heal: value - half };
    case 'rally':   return { heal: half, empower: value - half };
    case 'empower': return { empower: value };
    case 'surge': {
      const ap = Math.floor(value / AP_WORTH);
      return { ap, heal: value - ap * AP_WORTH };
    }
    case 'insight': {
      const draw = Math.floor(value / CARD_WORTH);
      return { draw, heal: value - draw * CARD_WORTH };
    }
    case 'purge': {
      const cleanse = Math.round(value * CLEANSE_SHARE);
      return { purge: cleanse, heal: value - cleanse };
    }
  }
}

// Whether a kind can express this value exactly. Only the chunky ones can fail.
function offerable(kind, value) {
  if (kind === 'surge') return value >= AP_WORTH;
  if (kind === 'insight') return value >= CARD_WORTH;
  return true;
}

// What an effect is actually worth, in the same damage-equivalent the skills use.
// This is the number the tiers are held equal on and the number powerOf reads.
export function itemValue(it) {
  return (it.heal ?? 0) + (it.armor ?? 0) + (it.damage ?? 0) + (it.empower ?? 0)
       + (it.purge ?? 0)
       + (it.ap ?? 0) * AP_WORTH + (it.draw ?? 0) * CARD_WORTH;
}

// Names: the noun says what it does, the adjective says how long it waits. Two
// items of one tier and kind differ only in cooldown, so naming by cooldown is
// what makes them tell themselves apart - and it is what keeps names unique.
// Indexing the adjective by block instead left all 56 Commons sharing one
// adjective: ten distinct names for fifty-six items.
const ADJ = {
  'I':   ['WORN', 'PLAIN', 'CHIPPED', 'SIMPLE', 'ROUGH', 'FADED', 'DULL'],
  'II':  ['POLISHED', 'KEEN', 'SILVERED', 'TEMPERED', 'BRIGHT', 'FINE'],
  'III': ['RUNED', 'GILDED', 'ARCANE', 'BLESSED', 'ETCHED'],
  'IV':  ['ANCIENT', 'RADIANT', 'SOVEREIGN', 'ASTRAL'],
  'V':   ['ETERNAL', 'GODFORGED', 'PRIMORDIAL'],
};
const NOUN = {
  mend: 'POULTICE', ward: 'AEGIS', siphon: 'LEECHSTONE', thorns: 'BRIAR',
  bulwark: 'BASTION', rally: 'WARHORN', empower: 'WHETSTONE',
  surge: 'ADRENAL', insight: 'LENS', purge: 'CLEANSER',
};

export function items() {
  const out = [];
  let n = 0;
  for (const t of ITEM_TIERS) {
    // Every (kind, cooldown) this tier can express exactly, in a fixed order so
    // the catalogue is identical every time it is generated.
    const offers = [];
    for (const cooldown of ITEM_COOLDOWNS) {
      for (const kind of ITEM_KINDS) {
        const value = t.perTurn * cooldown;
        if (offerable(kind, value)) offers.push({ kind, cooldown, value });
      }
    }
    if (!offers.length) throw new Error(`tier ${t.key} can express nothing`);
    for (let v = 0; v < t.count; v++) {
      const o = offers[v % offers.length];
      const eff = effectOf(o.kind, o.value);
      const adj = ADJ[t.key][(o.cooldown - ITEM_COOLDOWNS[0]) % ADJ[t.key].length];
      out.push({
        id: `it-${String(++n).padStart(3, '0')}`,
        tier: t.key, rank: t.rank, price: t.price, kind: o.kind, cooldown: o.cooldown,
        name: `${adj} ${NOUN[o.kind]}`,
        heal: 0, armor: 0, damage: 0, empower: 0, ap: 0, draw: 0, purge: 0,
        ...eff,
      });
    }
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const all = items();
  console.log(`${all.length} items, ${ITEM_KINDS.length} kinds, ${ITEM_TIERS.length} tiers, ${ITEM_SLOTS} slots\n`);
  console.log('  id       tier rank       kind     cd  effect                         worth/turn  price');
  for (const it of [all[0], all[6], all[56], all[120], all[199]]) {
    const eff = ['heal', 'armor', 'damage', 'empower', 'ap', 'draw', 'purge']
      .filter((k) => it[k]).map((k) => `${k} ${it[k]}`).join(', ');
    console.log(`  ${it.id}  ${it.tier.padEnd(4)} ${it.rank.padEnd(10)} ${it.kind.padEnd(8)} ${String(it.cooldown).padStart(2)}  ${eff.padEnd(30)} ${(itemValue(it) / it.cooldown).toFixed(1).padStart(10)}  ${String(it.price).padStart(5)}`);
  }
}
