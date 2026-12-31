// The market catalogue exists three times: the generator in tools/catalogue,
// the duel function that applies it, and index.html that shows it to players.
// All three derive the 1,045 cards from one rule over one word list rather
// than listing them, which is what keeps the page from growing 40 KB and
// removes 1,045 chances to disagree - but the derivations are still three
// pieces of code, and three pieces of code can drift.
//
// check-cards.mjs cannot see these: it compares literals, and these are built
// at run time on both sides. So this plays the same role for them, and the
// page is read in a real browser rather than by regexp, because what matters
// is what the page actually computes.
//
//   node tools/catalogue/check-three-way.mjs
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire('/opt/node-tools/');
const G = await import(resolve(root, 'tools/catalogue/generate.mjs'));

// --- the server's copy, through the same extraction the simulator uses, so
// this checks the deployed source rather than a transcription of it.
execFileSync('node', [resolve(root, 'tools/duel-sim/extract.mjs')], { stdio: 'pipe' });
const B = await import(resolve(root, 'tools/duel-sim/botlogic.ts'));

// --- the page's copy, as a browser builds it
const { chromium } = require('playwright');
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await (await browser.newContext()).newPage();
await page.goto(`file://${resolve(root, 'index.html')}`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);
const pageCards = await page.evaluate(() => {
  if (typeof marketById === 'undefined') return null;
  const out = {};
  for (const [id, s] of Object.entries(marketById)) {
    out[id] = { ap: s.ap, damage: s.damage, armor: s.armor, heal: s.heal,
                poison: s.poison, name: s.name, tier: s.tier, cost: s.cost, archetype: s.archetype };
  }
  return out;
});
await browser.close();

if (!pageCards) {
  console.error('index.html did not build marketById - the catalogue is not reaching the page at all.');
  process.exit(1);
}

const FIELDS = ['ap', 'damage', 'armor', 'heal', 'poison', 'name'];
const problems = [];
let n = 0;

for (const hero of G.HEROES) {
  for (const want of G.marketSkills(hero)) {
    n++;
    const srv = B.CARDS[want.id];
    const pg = pageCards[want.id];
    if (!srv) { problems.push(`${want.id}: missing from the duel function`); continue; }
    if (!pg) { problems.push(`${want.id}: missing from index.html`); continue; }
    for (const f of FIELDS) {
      if (srv[f] !== want[f]) problems.push(`${want.id} ${f}: function says ${srv[f]}, generator says ${want[f]}`);
      if (pg[f] !== want[f]) problems.push(`${want.id} ${f}: page says ${pg[f]}, generator says ${want[f]}`);
    }
    // The page carries two fields the engine does not, and both are money: the
    // tier sets the bracket and the price is what a player pays.
    if (pg.tier !== want.tier) problems.push(`${want.id} tier: page says ${pg.tier}, generator says ${want.tier}`);
    if (pg.cost !== want.price) problems.push(`${want.id} price: page says ${pg.cost}, generator says ${want.price}`);
    // A card must not claim a shape it does not have.
    if (pg.archetype === 'strike' && (pg.poison || pg.heal || pg.armor)) {
      problems.push(`${want.id}: shown as a plain strike but carries a rider`);
    }
  }
}

// Every sold skill must be equippable, or a player can buy a card the engine
// will not put in their deck.
for (const hero of G.HEROES) {
  const shop = B.HERO_SHOP[hero] ?? [];
  const want = G.marketSkills(hero).map((s) => s.id);
  const missing = want.filter((id) => !shop.includes(id));
  if (missing.length) problems.push(`${hero}: ${missing.length} sold skills are not in HERO_SHOP`);
}

if (problems.length) {
  console.error(`The catalogue does not agree across all three copies (${problems.length} problems):\n`);
  for (const p of problems.slice(0, 25)) console.error('  ' + p);
  if (problems.length > 25) console.error(`  ... and ${problems.length - 25} more`);
  process.exit(1);
}
console.log(`checked ${n} market cards across the generator, the duel function and index.html`);
console.log('all three agree, every sold skill is equippable, and no card misstates its shape');
