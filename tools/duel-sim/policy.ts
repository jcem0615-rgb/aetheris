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

const { CARDS, HERO_BASE, HERO_SHOP, MAX_HP, AP_PER_TURN,
        deal, hit, deckFor, rnd } = B as any;

export { CARDS, HERO_BASE, HERO_SHOP, MAX_HP, AP_PER_TURN };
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

// Every hero at every combination of purchases it can reach.
//
// This used to enumerate PREFIXES - own the first n shop skills - which quietly
// assumed a player buys the cheap skill before the dear one. The shop enforces
// no such order: buySkill checks only that you own the hero and can afford it,
// so "owns the 500 AC skill and not the 150 AC one" is a loadout a player can
// reach today and neither tool had ever measured. With two shop skills per
// hero the prefix walk covered 3 of the 4 cases per hero and missed the one a
// player who saves up for the good skill would actually be in.
//
// Subsets are 2^k, so this enumeration is for the current two-skill shop. A
// hundred skills a hero cannot be enumerated at all, and power there has to
// come from a formula over tier and rank that the generator also emits.
export function loadouts(): Loadout[] {
  const out: Loadout[] = [];
  for (const hero of HEROES) {
    const shop: string[] = HERO_SHOP[hero] ?? [];
    for (let mask = 0; mask < (1 << shop.length); mask++) {
      const owned: Record<string, boolean> = {};
      const picked: string[] = [];
      for (let i = 0; i < shop.length; i++) {
        if (mask & (1 << i)) { owned[shop[i]] = true; picked.push(String(i + 2)); }
      }
      const label = picked.length ? `${hero}+${picked.join('&')}` : `${hero}+0`;
      out.push({ hero, owned, label, buys: picked.length, mask });
    }
  }
  return out;
}
