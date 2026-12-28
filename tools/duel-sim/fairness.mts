// Is a duel between two players fair?
//
// This replaces the old house-margin simulator, which measured the arena's
// edge against its own bot. There is no bot any more and the house takes no
// position: it earns the registration fee and a fixed cut of each pot, win or
// lose. So the number that matters is no longer "does the house profit" but
// "do two players the matchmaker is willing to pair get an even fight".
//
// The hero ladder is deliberately unequal - that is the progression players
// are paying for. Fairness therefore does not mean every hero is equal; it
// means nobody is handed a duel they were going to lose before the first card.
// The matchmaker enforces that with a power bracket, so this measures the
// bracket, not the ladder: for every pairing the server would actually make,
// how often does the stronger side win?
//
//   node tools/duel-sim/extract.mjs
//   node --experimental-strip-types tools/duel-sim/fairness.mts
import { duel, loadouts, type Loadout } from './policy.ts';
import * as B from './botlogic.ts';
const { powerOf, toleranceFor } = B as any;

const DUELS = 1200;          // per pairing
const OPENING_BRACKET = toleranceFor(0);   // what a fresh search accepts

// Every hero at every combination of purchases it can reach, priced by the
// server's own powerOf, so this measures the pairing rule that is deployed.
const LOADOUTS = loadouts().map((l: Loadout) => ({
  ...l, power: powerOf(l.hero, l.owned),
}));

console.log(`Aetheris PvP fairness, ${DUELS} duels per pairing.`);
console.log(`Pairings are those the matchmaker makes on a fresh search: power within ` +
            `${OPENING_BRACKET}. A fair pairing sits near 50%.\n`);

let worst = { label: '', rate: 50, vs: '' };
const offenders: string[] = [];
let pairings = 0;

for (const A of LOADOUTS) {
  const peers = LOADOUTS.filter((C) => Math.abs(C.power - A.power) <= OPENING_BRACKET
                                        && C.label !== A.label);
  if (!peers.length) continue;
  let wins = 0, played = 0;
  for (const C of peers) {
    for (let i = 0; i < DUELS / peers.length; i++) {
      if (duel(A.hero, A.owned, C.hero, C.owned)) wins++;
      played++;
    }
  }
  pairings++;
  const rate = (wins / played) * 100;
  const flag = rate < 40 || rate > 60 ? '  <-- OUTSIDE 40-60' : '';
  if (flag) offenders.push(`${A.label} (power ${A.power}) wins ${rate.toFixed(1)}%`);
  if (Math.abs(rate - 50) > Math.abs(worst.rate - 50)) {
    worst = { label: A.label, rate, vs: peers.map((p) => p.label).join(', ') };
  }
  console.log(`  ${A.label.padEnd(22)} power ${String(A.power).padStart(2)}   ` +
              `wins ${rate.toFixed(1)}%   vs ${peers.length} peer loadout(s)${flag}`);
}

console.log(`\n${pairings} loadouts measured against the peers they can be paired with.`);
if (offenders.length) {
  console.log('\nOutside the 40-60% band:');
  for (const o of offenders) console.log('  ' + o);
  console.log('\nA loadout well outside that band is one players will either flock to or ' +
              'avoid, and the player paired into it is losing money to the matchmaker ' +
              'rather than to the opponent.');
} else {
  console.log('Every pairing the matchmaker will make sits inside 40-60%.');
}
console.log(`\nFurthest from even: ${worst.label} at ${worst.rate.toFixed(1)}%`);
process.exit(offenders.length ? 1 : 0);
