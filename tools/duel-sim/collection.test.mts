// The deck is everything a player owns, and power is computed from that deck.
// Two things therefore have to hold, or the arena takes money on an uneven
// duel: a bigger collection must never price LOWER, and the same collection
// must price the same every time it is looked at.
//
// This replaces equip.test.mts, which tested a carry cap that no longer exists.
import { powerOf, deckFor, HERO_BASE, HERO_SHOP, MARKET, MAX_HP, AP_PER_TURN, HAND_SIZE, toleranceFor } from './botlogic.ts';

let failed = 0;
const check = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { console.log(`  ok    ${name}`); return; }
  console.log(`  FAIL  ${name}\n          got  ${g}\n          want ${w}`);
  failed++;
};
const own = (...ids: string[]) => Object.fromEntries(ids.map((i) => [i, true]));
const tierIds = (hero: string, tier: string, n: number) =>
  (MARKET as any)[hero].filter((s: any) => s.tier === tier).slice(0, n).map((s: any) => s.id);

console.log(`MAX_HP ${MAX_HP}, AP_PER_TURN ${AP_PER_TURN}, HAND_SIZE ${HAND_SIZE}, bracket ${toleranceFor(0)}\n`);

// --- the deck
check('base deck is 10 cards from 5 granted skills',
  [deckFor('pyra', {}).length, HERO_BASE['pyra'].length], [10, 5]);
check('a hand of 8 can be filled from the base deck alone',
  deckFor('pyra', {}).length >= HAND_SIZE, true);
check('every bought skill joins the deck',
  deckFor('pyra', own(...tierIds('pyra', 'I', 7))).length, 17);
check('all 95 owned gives a 105-card deck',
  deckFor('pyra', own(...(HERO_SHOP['pyra'] as string[]))).length, 105);
check('a skill for another hero never joins the deck',
  deckFor('pyra', own('sk-nyx-90')).length, 10);
check('a retired paid skill never joins the deck',
  deckFor('pyra', own('shop-pyra-3')).length, 10);

// --- power must be monotone in the collection
let dips = 0;
for (const hero of Object.keys(HERO_SHOP)) {
  const pool = HERO_SHOP[hero] as string[];
  let last = powerOf(hero, {});
  for (const n of [1, 2, 4, 8, 16, 32, 64, 95]) {
    const p = powerOf(hero, own(...pool.slice(0, n)));
    if (p < last) { console.log(`  FAIL  ${hero}: owning ${n} prices ${p}, below ${last}`); dips++; break; }
    last = p;
  }
}
check('power never falls as a collection grows, for all 11 heroes', dips, 0);

// --- and deterministic, or a player's bracket would wobble between searches
const big = own(...(HERO_SHOP['astral-archmage'] as string[]).slice(0, 40));
check('the same collection prices the same every time',
  new Set([0, 1, 2, 3, 4].map(() => powerOf('astral-archmage', big))).size, 1);
check('order of ownership does not change power',
  powerOf('pyra', own(...tierIds('pyra', 'V', 3), ...tierIds('pyra', 'I', 2))),
  powerOf('pyra', own(...tierIds('pyra', 'I', 2), ...tierIds('pyra', 'V', 3))));

// --- the scale has to admit what measured fair and refuse what did not
const b = toleranceFor(0);
check('4 Commons stay pairable with owning nothing (measured 49.7%)',
  Math.abs(powerOf('pyra', own(...tierIds('pyra', 'I', 4))) - powerOf('pyra', {})) <= b, true);
check('16 Commons stay pairable with owning nothing (measured 52.0%)',
  Math.abs(powerOf('pyra', own(...tierIds('pyra', 'I', 16))) - powerOf('pyra', {})) <= b, true);
check('4 Mythics are NOT pairable with owning nothing (measured 64.2%)',
  Math.abs(powerOf('pyra', own(...tierIds('pyra', 'V', 4))) - powerOf('pyra', {})) <= b, false);
check('owning everything is NOT pairable with owning nothing (measured 96.8%)',
  Math.abs(powerOf('pyra', own(...(HERO_SHOP['pyra'] as string[]))) - powerOf('pyra', {})) <= b, false);

// --- a starter owning nothing is the floor, and the four starters still match
check('a starter owning nothing is power 0', powerOf('pyra', {}), 0);
const st = ['pyra', 'sylph', 'valen', 'nyx'].map((h) => powerOf(h, {}));
check('all four starters price alike', Math.max(...st) - Math.min(...st) <= b, true);

console.log(failed ? `\n${failed} FAILED` : '\nEvery collection and pricing rule holds.');
process.exit(failed ? 1 : 0);
