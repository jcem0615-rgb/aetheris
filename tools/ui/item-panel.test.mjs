// The item panel is the only part of the buff-item feature a player touches, so
// it is tested in a real browser rather than by reading it. Drives
// renderDuelItems() with states the server can actually produce and checks what
// a player would see and be able to click.
//
//   node tools/ui/item-panel.test.mjs
import { createRequire } from 'module';
const require = createRequire('/opt/node-tools/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await (await browser.newContext()).newPage();
page.on('pageerror', (e) => console.log('  page error: ' + String(e).slice(0, 140)));
await page.goto('file:///home/user/aetheris/index.html', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);

const r = await page.evaluate(() => {
  const out = {};
  const panel = () => document.getElementById('duel-items-panel');

  // 1. no items at all -> the panel stays out of the way entirely
  duelState = { items: [], enemyItems: [], myTurn: true, myEmpower: 0 };
  renderDuelItems();
  out.hiddenWhenNoItems = panel().classList.contains('hidden');

  // 2. three items, one ready, on your turn
  duelState = {
    myTurn: true, myEmpower: 0,
    items: [
      { id: 'it-001', name: 'WORN POULTICE', kind: 'mend', tier: 'I', cooldown: 2, heal: 12, armor: 0, damage: 0, empower: 0, ap: 0, draw: 0, purge: 0, ready: true, readyIn: 0 },
      { id: 'it-121', name: 'ARCANE ADRENAL', kind: 'surge', tier: 'III', cooldown: 3, heal: 15, armor: 0, damage: 0, empower: 0, ap: 1, draw: 0, purge: 0, ready: false, readyIn: 2 },
      { id: 'it-200', name: 'PRIMORDIAL BRIAR', kind: 'thorns', tier: 'V', cooldown: 4, heal: 0, armor: 60, damage: 60, empower: 0, ap: 0, draw: 0, purge: 0, ready: true, readyIn: 0 },
    ],
    enemyItems: [
      { id: 'it-057', name: 'POLISHED POULTICE', kind: 'mend', tier: 'II', cooldown: 2, heal: 20, armor: 0, damage: 0, empower: 0, ap: 0, draw: 0, purge: 0, ready: false, readyIn: 1 },
    ],
  };
  renderDuelItems();
  out.visible = !panel().classList.contains('hidden');
  const btns = [...panel().querySelectorAll('button')];
  out.buttonCount = btns.length;
  out.enabled = btns.map((b) => !b.disabled);
  out.readyLabels = [...panel().querySelectorAll('div')].map((d) => d.textContent.trim())
    .filter((t) => t === 'READY' || /^\d+ TURNS?$/.test(t));
  out.showsEffects = panel().innerText.includes('+12 HP') && panel().innerText.includes('+1 AP')
                  && panel().innerText.includes('60 dmg');
  out.showsEnemy = panel().innerText.includes('THEIRS') && panel().innerText.includes('POLISHED POULTICE');

  // 3. a ready item on the OPPONENT's turn must not be clickable
  duelState = Object.assign({}, duelState, { myTurn: false });
  renderDuelItems();
  out.enabledOnEnemyTurn = [...panel().querySelectorAll('button')].map((b) => !b.disabled);

  // 4. banked damage is surfaced, or a player cannot tell an empower did anything
  duelState = Object.assign({}, duelState, { myTurn: true, myEmpower: 45 });
  renderDuelItems();
  out.showsBanked = panel().innerText.includes('+45 banked');
  return out;
});
await browser.close();

const want = {
  hiddenWhenNoItems: true, visible: true, buttonCount: 3,
  enabled: [true, false, true], enabledOnEnemyTurn: [false, false, false],
  showsEffects: true, showsEnemy: true, showsBanked: true,
};
let bad = 0;
for (const [k, v] of Object.entries(want)) {
  const got = JSON.stringify(r[k]), exp = JSON.stringify(v);
  if (got === exp) console.log(`  ok    ${k} = ${got}`);
  else { console.log(`  FAIL  ${k}: got ${got}, want ${exp}`); bad++; }
}
console.log(`  ready labels shown: ${JSON.stringify(r.readyLabels)}`);
console.log(bad ? `\n${bad} FAILED` : '\nThe panel behaves as a player would expect.');
process.exit(bad ? 1 : 0);
