// The item catalogue exists three times - the generator, the duel function and
// index.html - because all three derive it from one rule rather than listing
// 200 rows. That keeps the page small and removes 200 chances to disagree, but
// three pieces of code can still drift, so this compares them.
//
// It also drives the market in a real browser, because a catalogue a player
// cannot reach is not a feature.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire('/opt/node-tools/');
const T = await import(resolve(root, 'tools/catalogue/items.mjs'));
execFileSync('node', [resolve(root, 'tools/duel-sim/extract.mjs')], { stdio: 'pipe' });
const B = await import(resolve(root, 'tools/duel-sim/botlogic.ts'));

const { chromium } = require('playwright');
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await (await browser.newContext()).newPage();
page.on('pageerror', (e) => console.log('  page error: ' + String(e).slice(0, 140)));
await page.goto(`file://${resolve(root, 'index.html')}`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);

const pageItems = await page.evaluate(() => {
  if (typeof ITEM_INDEX === 'undefined') return null;
  const out = {};
  for (const [id, it] of Object.entries(ITEM_INDEX)) {
    out[id] = { tier: it.tier, rank: it.rank, price: it.price, kind: it.kind,
                cooldown: it.cooldown, name: it.name, heal: it.heal, armor: it.armor,
                damage: it.damage, empower: it.empower, ap: it.ap, draw: it.draw, purge: it.purge };
  }
  return out;
});

// And the market itself: can a player see and buy one?
const market = await page.evaluate(() => {
  currentUser = { active_hero: 'pyra', wallet: 99999, unlockedSkills: {}, unlocked_skills: {},
                  owned_items: { 'it-001': true }, carried_items: ['it-001'] };
  window.setShopTab('items');
  const box = document.getElementById('shop-items-container');
  const txt = box.innerText;
  return {
    visible: !box.classList.contains('hidden'),
    cards: box.querySelectorAll('.card-hover').length,
    saysCarrying: /CARRYING 1 OF 3/.test(txt),
    hasBuy: /Buy/.test(txt),
    hasCarrying: /Carrying/.test(txt),
    tierChips: [...box.querySelectorAll('button')].map((b) => b.innerText.trim()).filter((t) => /^(ALL|COMMON|RARE|EPIC|LEGENDARY|MYTHIC) \d+$/.test(t)),
  };
});
await browser.close();

const problems = [];
if (!pageItems) problems.push('index.html did not build ITEM_INDEX - the catalogue never reaches the page');
else {
  const FIELDS = ['tier', 'rank', 'price', 'kind', 'cooldown', 'name', 'heal', 'armor', 'damage', 'empower', 'ap', 'draw', 'purge'];
  for (const want of T.items()) {
    const srv = B.ITEM_BY_ID[want.id], pg = pageItems[want.id];
    if (!srv) { problems.push(`${want.id}: missing from the duel function`); continue; }
    if (!pg) { problems.push(`${want.id}: missing from index.html`); continue; }
    for (const f of FIELDS) {
      if (srv[f] !== want[f]) problems.push(`${want.id} ${f}: function ${srv[f]}, generator ${want[f]}`);
      if (pg[f] !== want[f]) problems.push(`${want.id} ${f}: page ${pg[f]}, generator ${want[f]}`);
    }
  }
}
if (!market.visible) problems.push('the item market does not show');
if (!market.cards) problems.push('the item market renders no items');
if (!market.saysCarrying) problems.push('the market does not report how many items are carried');
if (!market.hasBuy) problems.push('nothing in the market can be bought');
if (!market.hasCarrying) problems.push('an owned item does not show as carried');
if (market.tierChips.length !== 6) problems.push(`${market.tierChips.length} tier filters, want 6`);

if (problems.length) {
  console.error(`The item catalogue does not agree across all three copies (${problems.length} problems):\n`);
  for (const p of problems.slice(0, 20)) console.error('  ' + p);
  if (problems.length > 20) console.error(`  ... and ${problems.length - 20} more`);
  process.exit(1);
}
console.log(`checked ${T.items().length} items across the generator, the duel function and index.html`);
console.log(`all three agree; the market shows ${market.cards} of them with filters ${market.tierChips.join(' / ')}`);
