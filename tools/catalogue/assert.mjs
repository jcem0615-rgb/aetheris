// The invariants the catalogue has to hold, checked mechanically rather than
// asserted in a comment. Run after any change to the generator.
import * as G from './generate.mjs';

let bad = 0;
const fail = (m) => { console.log('  FAIL  ' + m); bad++; };
const ok = (m) => console.log('  ok    ' + m);

const all = G.HEROES.flatMap((h) => G.marketSkills(h));

// --- counts the spec asks for
if (all.length !== 1045) fail(`market total ${all.length}, want 1045`); else ok('1,045 market skills (11 x 95)');
for (const h of G.HEROES) {
  const n = G.marketSkills(h).length;
  if (n !== 95) { fail(`${h} has ${n} market skills, want 95`); break; }
}
ok('95 market skills a hero');
if (G.HEROES.length !== 11) fail('hero count'); else ok('11 heroes, so 11 x 100 = 1,100 skills in all');

// --- ids unique across the whole catalogue, or a purchase could grant another
//     hero's card
const ids = new Set(all.map((s) => s.id));
if (ids.size !== all.length) fail(`${all.length - ids.size} duplicate ids`); else ok('every id unique');
for (const h of G.HEROES) {
  const names = G.marketSkills(h).map((s) => s.name);
  if (new Set(names).size !== names.length) { fail(`${h} has repeated names`); break; }
}
ok('names unique within every hero');

// --- nothing may one-shot from full health
const over = all.filter((s) => s.damage > G.DAMAGE_CAP);
if (over.length) fail(`${over.length} skills past the ${G.DAMAGE_CAP} damage cap`); else ok(`no skill exceeds the ${G.DAMAGE_CAP} damage cap`);
const lethal = all.filter((s) => s.damage >= 150);
if (lethal.length) fail(`${lethal.length} skills kill from full health`); else ok('nothing kills from 150 HP in one card');

// --- price rises with tier, and only with tier
for (const h of G.HEROES) {
  for (const s of G.marketSkills(h)) {
    const t = G.TIERS.find((x) => x.key === s.tier);
    if (s.price !== t.price) { fail(`${s.id} priced ${s.price}, tier ${s.tier} is ${t.price}`); break; }
  }
}
ok('price is set by tier, the same for every hero');
const prices = G.TIERS.map((t) => t.price);
if (prices.some((p, i) => i && p <= prices[i - 1])) fail('tier prices do not rise'); else ok('tier prices rise: ' + prices.join(' / ') + ' AC');

// --- a dearer card must be worth more than a cheaper one, PER TURN
//
// Per AP was the right measure when a turn gave 3 AP and a hand held 4: AP was
// what bound. With 10 AP and a hand of 8 the hand binds for cheap cards and AP
// binds for dear ones - eight 1 AP cards spend 8 of 10, five 2 AP cards spend
// all 10 - so what a card is worth is what it contributes to a TURN.
//
// Measured under the old per-AP pricing, four Epics beat the same hero owning
// nothing 75.3% of the time and eight beat it 96.2%, while thirty Commons
// managed 50.5%. One tier did nothing and three decided the duel.
const RIDER_COST = 0.5;
const value = (s) => s.damage + Math.round((G.burnTotal(s.poison) + s.heal + s.armor) * RIDER_COST);
const AP_PER_TURN = 10, HAND_SIZE = 8;
const perTurn = (v, ap) => Math.min(HAND_SIZE, AP_PER_TURN / ap) * v;
for (const h of G.HEROES) {
  const keys = G.TIERS.map((t) => t.key);
  const baseTurn = perTurn(G.HERO_STRIKE[h], 1);
  const turns = keys.map((k) => {
    const l = G.marketSkills(h).filter((s) => s.tier === k);
    const t = G.TIERS.find((x) => x.key === k);
    return perTurn(l.reduce((a, b) => a + value(b), 0) / l.length, t.ap);
  });
  for (let i = 0; i < turns.length; i++) {
    const floor = i === 0 ? baseTurn : turns[i - 1];
    if (turns[i] < floor - 2) {
      fail(`${h}: tier ${keys[i]} is worth less a turn than ${i === 0 ? 'the base deck' : 'tier ' + keys[i - 1]}`);
      break;
    }
  }
  // The cheapest tier must be a real upgrade, not a sidegrade dressed as one.
  if (turns[0] <= baseTurn + 1) { fail(`${h}: tier I is no better a turn than the base deck`); break; }
}
ok('value a turn rises with every tier, and the cheapest still beats the base deck');

// --- equal value inside a (hero, tier): the claim that lets power be a
//     property of tier at all
for (const h of G.HEROES) {
  for (const t of G.TIERS) {
    const vs = G.marketSkills(h).filter((s) => s.tier === t.key).map(value);
    const spread = Math.max(...vs) - Math.min(...vs);
    if (spread > 2) { fail(`${h} tier ${t.key} values spread ${spread}, want <= 2 (rounding only)`); break; }
  }
}
ok('equal value inside every (hero, tier), to within rounding');

// --- the fifth base card sits on the hero's own curve, unless it is one of the
//     documented exceptions - an undocumented one is how a hero quietly drifts
//     out of its bracket
for (const h of G.HEROES) {
  const f = G.baseFifth(h);
  const want = G.BASE_FIFTH_DAMAGE[h] ?? G.HERO_STRIKE[h];
  if (f.damage !== want) { fail(`${h} fifth base card off the curve`); break; }
  if (f.damage !== G.HERO_STRIKE[h] && !(h in G.BASE_FIFTH_DAMAGE)) { fail(`${h} differs with no reason recorded`); break; }
}
ok('the 5th base card is on each hero\'s curve, bar ' +
   Object.keys(G.BASE_FIFTH_DAMAGE).join(', ') + ' (measured, reason in the generator)');

console.log(bad ? `\n${bad} FAILED` : '\nEvery catalogue invariant holds.');
process.exit(bad ? 1 : 0);
