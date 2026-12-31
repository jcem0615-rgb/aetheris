// What a player OWNS and what they BRING are different things, and with 95
// skills a hero on sale the difference is most of the game. Two codebases
// decide it - equippedFor() in the duel function and equippedList() in
// index.html - and if they disagree the page shows one loadout while the arena
// fights with another. Since what is carried also sets matchmaking power, a
// disagreement is money rather than cosmetics.
//
// These check the server's own function, on the cases reachable from a real
// client or a tampered one.
import { equippedFor, EQUIP_SLOTS, HERO_SHOP, deckFor, powerOf, HERO_BASE } from './botlogic.ts';

let failed = 0;
const check = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { console.log(`  ok    ${name}`); return; }
  console.log(`  FAIL  ${name}\n          got  ${g}\n          want ${w}`);
  failed++;
};
const keys = (o: Record<string, boolean>) => Object.keys(o).sort();

// Index 0 is the cheapest Common; 94 the dearest Mythic. Tier boundaries are
// 30 / 55 / 75 / 89, so 01 is Common, 31 Rare, 56 Epic, 76 Legendary, 90 Mythic.
const C1 = 'sk-pyra-01', C2 = 'sk-pyra-02', RARE = 'sk-pyra-31';
const EPIC = 'sk-pyra-56', MYTH = 'sk-pyra-90';
const own = (...ids: string[]) => Object.fromEntries(ids.map((i) => [i, true]));

console.log(`EQUIP_SLOTS = ${EQUIP_SLOTS}, ${HERO_SHOP['pyra'].length} skills a hero on sale\n`);

// The default every player is on until they choose.
check('no entry carries the BEST owned, not the first',
  keys(equippedFor('pyra', own(C1, C2, RARE, EPIC, MYTH), {})), [EPIC, MYTH].sort());
check('no entry, owning one, carries that one',
  keys(equippedFor('pyra', own(RARE), {})), [RARE]);
check('owning nothing carries nothing',
  keys(equippedFor('pyra', {}, {})), []);
check('junk in the column falls back to the best owned',
  keys(equippedFor('pyra', own(C1, MYTH), { pyra: 'not-an-array' as unknown as string[] })), [C1, MYTH].sort());

// A deliberate choice, including the choice to carry a weaker card - a player
// may well prefer a 1 AP Common to a 2 AP Mythic, and that is theirs to decide.
check('an explicit list is honoured, even when it is weaker',
  keys(equippedFor('pyra', own(C1, MYTH), { pyra: [C1] })), [C1]);
check('an empty list means carry nothing',
  keys(equippedFor('pyra', own(C1, MYTH), { pyra: [] })), []);

// Tampering. The profile guard refuses this column from a player's own token,
// so only the shop function writes it - the engine still checks.
check('cannot carry a skill that was never bought',
  keys(equippedFor('pyra', own(C1), { pyra: [MYTH] })), []);
check('cannot carry another hero\'s skill',
  keys(equippedFor('pyra', own(C1, MYTH), { pyra: ['sk-nyx-90'] })), []);
check('a list longer than the slots is cut',
  keys(equippedFor('pyra', own(C1, C2, RARE), { pyra: [C1, C2, RARE] })).length <= EQUIP_SLOTS, true);
check('another hero\'s entry does not leak in',
  keys(equippedFor('pyra', own(C1, MYTH), { nyx: ['sk-nyx-90'] })), [C1, MYTH].sort());
check('the retired paid skills are no longer carryable',
  keys(equippedFor('pyra', own('shop-pyra-2', 'shop-pyra-3'), {})), []);

// The point of the whole exercise: fewer carried means a smaller deck and
// better odds of drawing what was paid for. Base is 5 cards now.
const deck = (ids: string[]) => deckFor('pyra', equippedFor('pyra', own(C1, MYTH), { pyra: ids })).length;
check('deck is 5 cards carrying nothing', deck([]), 5);
check('deck is 6 cards carrying one', deck([MYTH]), 6);
check('deck is 7 cards carrying two', deck([C1, MYTH]), 7);
check('the base deck itself is 5 cards', HERO_BASE['pyra'].length, 5);

// Power is keyed on TIERS, which is what makes 95 skills priceable at all.
check('two cards of one tier price the same whichever two they are',
  powerOf('pyra', own(C1, C2)), powerOf('pyra', own('sk-pyra-03', 'sk-pyra-04')));
check('carrying order does not change power',
  powerOf('pyra', own(C1, MYTH)), powerOf('pyra', own(MYTH, C1)));
check('a dearer tier is never priced below a cheaper one',
  [powerOf('pyra', own(C1)), powerOf('pyra', own(RARE)), powerOf('pyra', own(EPIC)), powerOf('pyra', own(MYTH))]
    .every((v, i, a) => i === 0 || v >= a[i - 1]), true);
check('carrying nothing is priced below carrying something',
  powerOf('pyra', {}) < powerOf('pyra', own(C1)), true);

// Every hero must be able to carry what it sells.
let heroBad = 0;
for (const [hero, list] of Object.entries(HERO_SHOP)) {
  const all = own(...(list as string[]));
  if (Object.keys(equippedFor(hero, all, {})).length !== EQUIP_SLOTS) heroBad++;
}
check(`all ${Object.keys(HERO_SHOP).length} heroes can carry ${EQUIP_SLOTS} of what they own`, heroBad, 0);

console.log(failed ? `\n${failed} FAILED` : '\nEvery equip case behaves as the page promises.');
process.exit(failed ? 1 : 0);
