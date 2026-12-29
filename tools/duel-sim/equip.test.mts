// What a player OWNS and what they BRING are now different things, and two
// separate codebases decide it: equippedFor() in the duel function, and
// equippedList() in index.html. If those disagree the page shows a player one
// loadout while the arena fights with another - and since the equipped set also
// sets matchmaking power, a disagreement is money, not cosmetics.
//
// So this checks the server function directly, against the cases that are
// reachable from a real client or a tampered one.
import { equippedFor, EQUIP_SLOTS, HERO_SHOP, deckFor } from './botlogic.ts';

let failed = 0;
const check = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { console.log(`  ok    ${name}`); return; }
  console.log(`  FAIL  ${name}\n          got  ${g}\n          want ${w}`);
  failed++;
};

const keys = (o: Record<string, boolean>) => Object.keys(o).sort();
const bothPyra = { 'shop-pyra-2': true, 'shop-pyra-3': true };

console.log(`EQUIP_SLOTS = ${EQUIP_SLOTS}\n`);

// The default every current player is on: no entry at all.
check('no entry brings everything owned',
  keys(equippedFor('pyra', bothPyra, {})), ['shop-pyra-2', 'shop-pyra-3']);
check('no entry, owning one, brings that one',
  keys(equippedFor('pyra', { 'shop-pyra-3': true }, {})), ['shop-pyra-3']);
check('owning nothing brings nothing',
  keys(equippedFor('pyra', {}, {})), []);

// A deliberate choice, including the choice to carry nothing.
check('an explicit list is honoured',
  keys(equippedFor('pyra', bothPyra, { pyra: ['shop-pyra-3'] })), ['shop-pyra-3']);
check('an empty list means carry nothing',
  keys(equippedFor('pyra', bothPyra, { pyra: [] })), []);

// Tampering. The client cannot write this column at all - the profile guard
// refuses it - but the shop function can, so the engine still checks.
check('cannot equip a skill that was never bought',
  keys(equippedFor('pyra', { 'shop-pyra-2': true }, { pyra: ['shop-pyra-3'] })), []);
check('cannot equip another hero\'s skill',
  keys(equippedFor('pyra', bothPyra, { pyra: ['shop-nyx-3'] })), []);
check('a list longer than the slots is cut',
  keys(equippedFor('pyra', bothPyra, { pyra: ['shop-pyra-3', 'shop-pyra-2', 'shop-pyra-3'] })).length <= EQUIP_SLOTS,
  true);
check('junk in the column falls back to everything owned',
  keys(equippedFor('pyra', bothPyra, { pyra: 'not-an-array' as unknown as string[] })),
  ['shop-pyra-2', 'shop-pyra-3']);
check('another hero\'s entry does not leak in',
  keys(equippedFor('pyra', bothPyra, { nyx: ['shop-nyx-3'] })), ['shop-pyra-2', 'shop-pyra-3']);

// The point of the whole exercise: fewer carried means a smaller deck, and a
// smaller deck means better odds of drawing what you paid for.
const deckSize = (n: string[]) => deckFor('pyra', equippedFor('pyra', bothPyra, { pyra: n })).length;
check('deck is 4 cards carrying nothing', deckSize([]), 4);
check('deck is 5 cards carrying one', deckSize(['shop-pyra-3']), 5);
check('deck is 6 cards carrying both', deckSize(['shop-pyra-2', 'shop-pyra-3']), 6);

// Every hero's shop list must be reachable, or a hero exists whose skills can
// be bought and never carried.
for (const [hero, list] of Object.entries(HERO_SHOP)) {
  const all: Record<string, boolean> = {};
  for (const id of list as string[]) all[id] = true;
  const got = Object.keys(equippedFor(hero, all, {})).length;
  if (got !== Math.min((list as string[]).length, EQUIP_SLOTS)) {
    console.log(`  FAIL  ${hero} carries ${got} of ${(list as string[]).length}`);
    failed++;
  }
}
console.log(`  ok    all ${Object.keys(HERO_SHOP).length} heroes can carry what they own`);

console.log(failed ? `\n${failed} FAILED` : '\nEvery equip case behaves as the page promises.');
process.exit(failed ? 1 : 0);
