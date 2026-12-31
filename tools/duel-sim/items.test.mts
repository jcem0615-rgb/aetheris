// Items are bought with money and they change what a turn is worth, so two
// things have to hold or the arena takes a wager on an uneven duel: a player
// cannot carry an item they did not pay for, and carrying one must raise their
// matchmaking power.
import { ITEMS, ITEM_BY_ID, ITEM_SLOTS, itemValue, carriedItemsFor, itemTurnValue, powerOf, toleranceFor } from './botlogic.ts';

let failed = 0;
const check = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { console.log(`  ok    ${name}`); return; }
  console.log(`  FAIL  ${name}\n          got  ${g}\n          want ${w}`);
  failed++;
};
const own = (...ids: string[]) => Object.fromEntries(ids.map((i) => [i, true]));
const ids = (l: any[]) => l.map((x: any) => x.id);
const tier = (k: string, n: number) => (ITEMS as any[]).filter((x) => x.tier === k).slice(0, n);

console.log(`${(ITEMS as any[]).length} items, ${ITEM_SLOTS} slots, bracket ${toleranceFor(0)}\n`);

check('the engine carries all 200 items', (ITEMS as any[]).length, 200);
check('every item is reachable by id', Object.keys(ITEM_BY_ID as any).length, 200);

// --- what a player may carry
const three = tier('V', 3);
check('three owned items are all carried',
  carriedItemsFor(own(...ids(three)), ids(three)).length, 3);
check('a fourth is dropped at the slot limit',
  carriedItemsFor(own(...ids(tier('V', 4))), ids(tier('V', 4))).length, ITEM_SLOTS);
check('an item that was never bought is refused',
  carriedItemsFor({}, ['it-200']).length, 0);
check('an item id that does not exist is refused',
  carriedItemsFor(own('it-999'), ['it-999']).length, 0);
check('the same item listed twice is carried once',
  carriedItemsFor(own('it-200'), ['it-200', 'it-200']).length, 1);
check('junk in the column carries nothing',
  carriedItemsFor(own('it-200'), 'not-an-array' as unknown as string[]).length, 0);
check('carrying nothing is allowed', carriedItemsFor(own('it-200'), []).length, 0);

// --- worth, and that the bracket sees it
check('a Mythic is worth more a turn than a Common',
  itemTurnValue(tier('V', 1)) > itemTurnValue(tier('I', 1)), true);
check('three Mythics add 90 a turn', Math.round(itemTurnValue(tier('V', 3))), 90);
const bare = powerOf('pyra', {}, []);
check('carrying items raises power above carrying none',
  powerOf('pyra', {}, tier('V', 3)) > bare, true);
check('three Mythic items push a new player out of a new player\'s bracket',
  powerOf('pyra', {}, tier('V', 3)) - bare > toleranceFor(0), true);
check('three Common items leave them inside it',
  powerOf('pyra', {}, tier('I', 3)) - bare <= toleranceFor(0), true);
check('the order items are listed in does not change power',
  powerOf('pyra', {}, tier('V', 3)),
  powerOf('pyra', {}, tier('V', 3).slice().reverse()));

// --- and nothing in the catalogue is a drawback or a dud
const harmful = (ITEMS as any[]).filter((x) =>
  ['heal', 'armor', 'damage', 'empower', 'ap', 'draw', 'purge'].some((k) => (x[k] ?? 0) < 0));
check('no item carries a drawback', harmful.length, 0);
check('no item is worth nothing', (ITEMS as any[]).filter((x) => itemValue(x) <= 0).length, 0);
check('no item has a cooldown under 2 turns',
  (ITEMS as any[]).filter((x) => x.cooldown < 2).length, 0);

console.log(failed ? `\n${failed} FAILED` : '\nEvery item rule holds in the engine.');
process.exit(failed ? 1 : 0);
