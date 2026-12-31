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

// --- a dearer card must be worth more than a cheaper one, PER AP SPENT
//
// This used to compare raw damage, which was right when tiers differed only in
// damage. They no longer do: a rider-heavy Rare can deal less damage than a
// plain Common while being worth more, and above the damage cap a tier's whole
// gain is in its rider. Damage alone would now fail on cards that are strictly
// better.
//
// Per AP is the part that matters and the part the first version of this
// catalogue got wrong. Tiers were scaled off the hero's strike while their AP
// cost rose, so a 3 AP Legendary for Pyra dealt 65 where 3 AP of base strikes
// deal 93. Measured, Pyra carrying two Legendaries won 16.1% against 25.2% for
// carrying nothing at all: every purchase was a downgrade and the dearer the
// worse. A card has to beat what the same AP buys from the base deck.
const RIDER_COST = 0.5;
const value = (s) => s.damage + Math.round((G.burnTotal(s.poison) + s.heal + s.armor) * RIDER_COST);
for (const h of G.HEROES) {
  const keys = G.TIERS.map((t) => t.key);
  const perAp = keys.map((k) => {
    const l = G.marketSkills(h).filter((s) => s.tier === k);
    const t = G.TIERS.find((x) => x.key === k);
    return (l.reduce((a, b) => a + value(b), 0) / l.length) / t.ap;
  });
  for (let i = 1; i < perAp.length; i++) {
    if (perAp[i] < perAp[i - 1] - 0.6) { fail(`${h}: tier ${keys[i]} is worth less per AP than tier ${keys[i - 1]}`); break; }
  }
  // And every tier must beat simply spending that AP on the hero's own strike,
  // or the card is worse than not buying it.
  for (let i = 0; i < perAp.length; i++) {
    if (perAp[i] < G.HERO_STRIKE[h] - 0.6) { fail(`${h}: tier ${keys[i]} is worth less per AP than its own base strike`); break; }
  }
}
ok('value per AP rises with every tier, and every tier beats the base strike');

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
