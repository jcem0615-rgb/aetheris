// The duel engine as the simulators play it, in one place.
//
// fairness.mts and calibrate.mts both need to play duels, and they must play
// them identically or their answers cannot be compared: a calibration fitted
// under one policy and a fairness check run under another would disagree
// without either being wrong. This is the same reason CARD_TABLE is checked
// against the page rather than written twice and hoped over.
//
// Everything here reads the real numbers out of botlogic.ts, which extract.mjs
// slices from the deployed duel function, so the simulators measure what is
// actually running.
import * as B from './botlogic.ts';

const { CARDS, HERO_BASE, HERO_SHOP, MAX_HP, AP_PER_TURN, HAND_SIZE,
        deal, hit, deckFor, rnd, MARKET, MARKET_BY_ID, MARKET_TIERS } = B as any;

export { CARDS, HERO_BASE, HERO_SHOP, MAX_HP, AP_PER_TURN, HAND_SIZE, deal, deckFor,
         MARKET, MARKET_BY_ID, MARKET_TIERS };
export const HEROES: string[] = Object.keys(HERO_BASE);

export type Side = {
  hero: string; hp: number; armor: number; ap: number; poison: number;
  deck: string[]; hand: string[];
};

export function side(hero: string, owned: Record<string, boolean>): Side {
  const deck = deckFor(hero, owned);
  return { hero, hp: MAX_HP, armor: 0, ap: AP_PER_TURN, poison: 0, deck, hand: deal(deck) };
}

// Burn is damage that simply has not landed yet: a 6-point burn ticks
// 6 + 4 + 2 before it expires, so SCORCH is worth 33 + 12, not 33. The first
// version of this policy sorted on `damage` alone, which priced every burn
// hero below every raw-damage hero and made the fairness numbers for Pyra,
// Sylph, Nyx and Void look worse than the cards deserve. It turned out to
// change little - pyra+1 moved from 25.5% to 26.7% - but a measurement that
// undervalues a whole mechanic cannot be used to set prices.
export function burnTotal(p: number): number {
  let t = 0;
  for (let v = p; v > 0; v -= 2) t += v;
  return t;
}
const worth = (c: any) => (c.damage || 0) + burnTotal(c.poison || 0);

// One policy, used by BOTH sides, so any difference in outcome comes from the
// cards rather than from one side being played better than the other. Heal
// when badly hurt, otherwise spend AP on the most valuable affordable card.
export function takeTurn(me: Side, foe: Side) {
  for (let guard = 0; guard < 8; guard++) {
    const affordable = me.hand
      .map((id, i) => ({ i, c: CARDS[id] }))
      .filter((x: any) => x.c && x.c.ap <= me.ap);
    if (!affordable.length) break;

    let choice = me.hp < MAX_HP * 0.35
      ? affordable.filter((x: any) => x.c.heal > 0).sort((a: any, b: any) => b.c.heal - a.c.heal)[0]
      : undefined;
    if (!choice) {
      const atk = affordable.filter((x: any) => worth(x.c) > 0);
      choice = atk.length
        ? atk.sort((a: any, b: any) => worth(b.c) - worth(a.c))[0]
        : affordable.sort((a: any, b: any) => (b.c.armor + b.c.heal) - (a.c.armor + a.c.heal))[0];
    }

    const c = choice.c;
    me.ap -= c.ap;
    me.hand.splice(choice.i, 1);
    if (c.damage) {
      const r = hit(c.damage, foe.armor);
      foe.armor = r.armor;
      foe.hp = Math.max(0, foe.hp - r.dmg);
    }
    if (c.armor) me.armor += c.armor;
    if (c.heal) me.hp = Math.min(MAX_HP, me.hp + c.heal);
    if (c.poison) foe.poison += c.poison;
    if (foe.hp <= 0) return;
  }
}

// Returns true if side A won.
// A side holding an arbitrary deck, for measuring cards that are not in the
// shipped tables yet - a generated catalogue has to be measured BEFORE it can
// be priced, and pricing it is what keeps the matchmaking bracket honest.
export function sideWithDeck(hero: string, deck: string[]): Side {
  return { hero, hp: MAX_HP, armor: 0, ap: AP_PER_TURN, poison: 0, deck, hand: deal(deck) };
}

export function duel(heroA: string, ownedA: Record<string, boolean>,
                     heroB: string, ownedB: Record<string, boolean>): boolean {
  return duelSides(side(heroA, ownedA), side(heroB, ownedB));
}

// The one duel loop. duel() and every custom-deck measurement go through this,
// so a measurement can never quietly diverge from what the simulator plays.
export function duelSides(a: Side, b: Side): boolean {
  let turn = rnd(2) === 0 ? a : b;   // the server flips for initiative too

  for (let t = 0; t < 200; t++) {
    const other = turn === a ? b : a;
    takeTurn(turn, other);
    if (other.hp <= 0) return turn === a;

    // burn ticks on the player being handed the turn, as in the engine
    if (other.poison > 0) {
      other.hp = Math.max(0, other.hp - other.poison);
      other.poison = Math.max(0, other.poison - 2);
      if (other.hp <= 0) return turn === a;
    }
    other.ap = AP_PER_TURN;
    other.hand = deal(other.deck);
    turn = other;
  }
  return a.hp >= b.hp;             // timeout: closest to alive
}

export type Loadout = {
  hero: string; owned: Record<string, boolean>; label: string; buys: number;
  mask: number;
};

// Every hero at a spread of the collections it can reach.
//
// This has been subsets of two shop skills (4 a hero), then combinations of two
// carried tiers (21 a hero). Neither survives the deck being everything owned:
// a collection is (count of tier I, ..., count of tier V), about 1.7 million
// shapes a hero, and they cannot be enumerated.
//
// So this SAMPLES the space instead of covering it. Power is computed from the
// deck rather than looked up, so fairness does not need every shape - it needs
// enough shapes, spread widely enough, that a mispricing anywhere in the space
// shows up in some pairing. Single tiers at rising counts find a tier that is
// priced wrong; mixtures find a combination that is worth more or less than its
// parts; owning everything finds the top of the curve.
export function loadouts(): Loadout[] {
  const out: Loadout[] = [];
  const TIER_KEYS = ['I', 'II', 'III', 'IV', 'V'];

  for (const hero of HEROES) {
    const byTier: Record<string, string[]> = {};
    for (const id of (HERO_SHOP[hero] ?? [])) {
      const t = tierOfSkillId(id);
      if (t) (byTier[t] ||= []).push(id);
    }

    const add = (picked: string[], label: string) => {
      const owned: Record<string, boolean> = {};
      for (const id of picked) owned[id] = true;
      out.push({ hero, owned, label, buys: picked.length, mask: out.length });
    };

    add([], `${hero}+0`);
    // One tier at a time, at counts that span the curve.
    for (const t of TIER_KEYS) {
      const pool = byTier[t] ?? [];
      for (const n of [1, 2, 4, 8, 16]) {
        if (n <= pool.length) add(pool.slice(0, n), `${hero}+${n}x${t}`);
      }
      if (pool.length && ![1, 2, 4, 8, 16].includes(pool.length)) {
        add(pool.slice(), `${hero}+all${t}`);
      }
    }
    // A few mixtures, to catch a combination worth more than its parts.
    const mix = (spec: Array<[string, number]>) => {
      const picked: string[] = [];
      for (const [t, n] of spec) picked.push(...(byTier[t] ?? []).slice(0, n));
      if (picked.length) add(picked, `${hero}+${spec.map(([t, n]) => n + 'x' + t).join('/')}`);
    };
    mix([['I', 8], ['II', 4]]);
    mix([['II', 8], ['III', 4]]);
    mix([['III', 4], ['IV', 2], ['V', 1]]);
    mix([['I', 16], ['III', 8]]);
    // And the whole shelf.
    add((HERO_SHOP[hero] ?? []).slice(), `${hero}+all95`);
  }
  return out;
}

// Which tier a generated skill id belongs to. The id carries its index and the
// tier boundaries are the generator's cumulative counts, so this needs no
// table - and the duel function derives it the same way, from the same
// boundaries, which is why a player's bracket cannot disagree with this.
const TIER_BOUNDS: Array<[string, number]> = [['I', 30], ['II', 55], ['III', 75], ['IV', 89], ['V', 95]];
export function tierOfSkillId(id: string): string | null {
  const m = /^sk-[a-z]+-(\d+)$/.exec(id);
  if (!m) return null;
  const i = Number(m[1]) - 1;
  for (const [key, upto] of TIER_BOUNDS) if (i < upto) return key;
  return 'V';
}
