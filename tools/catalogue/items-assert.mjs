// What the item catalogue has to hold, checked rather than asserted in prose.
import * as I from './items.mjs';

let bad = 0;
const fail = (m) => { console.log('  FAIL  ' + m); bad++; };
const ok = (m) => console.log('  ok    ' + m);
const all = I.items();

if (all.length !== 200) fail(`${all.length} items, want 200`); else ok('200 items');
if (new Set(all.map((x) => x.id)).size !== all.length) fail('duplicate ids'); else ok('every id unique');
if (new Set(all.map((x) => x.name)).size !== all.length) fail('repeated names'); else ok('every name unique');

// --- the load-bearing one: worth per turn IS the tier, exactly. This is what
//     lets powerOf price a player's items without measuring 1.3 million
//     three-item combinations.
let off = 0;
for (const it of all) {
  const want = I.ITEM_TIERS.find((t) => t.key === it.tier).perTurn;
  if (Math.abs(I.itemValue(it) / it.cooldown - want) > 0.001) off++;
}
if (off) fail(`${off} items are not worth their tier per turn`);
else ok('every item is worth exactly its tier per turn');

// --- a dearer tier must be worth more a turn, and cost more
const pt = I.ITEM_TIERS.map((t) => t.perTurn);
const pr = I.ITEM_TIERS.map((t) => t.price);
if (pt.some((v, i) => i && v <= pt[i - 1])) fail('worth per turn does not rise with tier');
else ok('worth a turn rises: ' + pt.join(' / ') + ' a turn');
if (pr.some((v, i) => i && v <= pr[i - 1])) fail('prices do not rise with tier');
else ok('prices rise: ' + pr.join(' / ') + ' AC');

// --- the request was POSITIVE buffs. Nothing here may cost the player anything.
const harmful = all.filter((x) =>
  ['heal', 'armor', 'damage', 'empower', 'ap', 'draw', 'purge'].some((k) => (x[k] ?? 0) < 0));
if (harmful.length) fail(`${harmful.length} items carry a drawback`);
else ok('every effect is a positive buff - no drawbacks');
const inert = all.filter((x) => I.itemValue(x) <= 0);
if (inert.length) fail(`${inert.length} items do nothing`); else ok('no item does nothing');

// --- variety, which is what "different effects" asked for
const kinds = new Set(all.map((x) => x.kind));
if (kinds.size !== I.ITEM_KINDS.length) fail(`only ${kinds.size} of ${I.ITEM_KINDS.length} kinds appear`);
else ok(`all ${kinds.size} effect kinds appear: ${I.ITEM_KINDS.join(', ')}`);
const shapes = new Set(all.map((x) => `${x.heal}/${x.armor}/${x.damage}/${x.empower}/${x.ap}/${x.draw}/${x.purge}`));
if (shapes.size < 100) fail(`only ${shapes.size} distinct effect lines`);
else ok(`${shapes.size} distinct effect lines across the 200`);

// --- cooldowns must be real. A cooldown of 1 is not a cooldown, and anything
//     past a duel's length is a one-shot dressed as a reusable item.
const cds = [...new Set(all.map((x) => x.cooldown))].sort((a, b) => a - b);
if (cds[0] < 2) fail('an item has a cooldown below 2 turns');
else ok(`cooldowns run ${cds[0]} to ${cds[cds.length - 1]} turns`);

// --- nothing may swing a duel on its own. A full slate of the best items must
//     stay a help rather than the whole game.
const best = Math.max(...all.map((x) => I.itemValue(x) / x.cooldown));
const slate = best * I.ITEM_SLOTS;
// A starter hero's turn is worth about 228 and the strongest about 480.
if (slate > 228 * 0.5) fail(`three best items add ${slate.toFixed(0)} a turn - over half a starter's turn`);
else ok(`three of the best add ${slate.toFixed(0)} a turn, against a starter's ~228`);

console.log(bad ? `\n${bad} FAILED` : '\nEvery item invariant holds.');
process.exit(bad ? 1 : 0);
