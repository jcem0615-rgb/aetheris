// Emits the market catalogue as one string in the SAME format CARD_TABLE
// already uses: id,ap,damage,armor,heal,poison,name, rows joined by '|'.
//
// Both the duel function and index.html embed this one string and parse it
// with the same five lines they already use for CARD_TABLE. That is the point:
// 1,100 card literals in each file would be 1,100 fresh chances for the page
// and the engine to disagree about what a card does, and check-cards.mjs would
// have to police every one. Sharing the string makes agreement structural -
// there is only one copy of each number to be wrong.
//
// The page needs more than the engine does to draw a card: a type, a colour, a
// price, a tier badge and a description. None of that is stored here, because
// all of it is derivable from the hero and the card's index, and storing it
// would be storing a second copy of something already known.
import * as G from './generate.mjs';

export function marketTable() {
  const rows = [];
  for (const hero of G.HEROES) {
    for (const s of G.marketSkills(hero)) {
      rows.push(`${s.id},${s.ap},${s.damage},${s.armor},${s.heal},${s.poison},${s.name}`);
    }
  }
  return rows.join('|');
}

// Which market skills belong to which hero, for HERO_SHOP. Ids carry the hero's
// short prefix, so this is derivable too, but the engine reads it as a table
// and a table is cheaper than a regexp on every call.
export function marketShopTable() {
  return G.HEROES.map((h) => `${h}:${G.marketSkills(h).map((s) => s.id).join(',')}`).join('|');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const t = marketTable(), sh = marketShopTable();
  const n = t.split('|').length;
  console.log(`market table: ${n} cards, ${t.length} bytes (${(t.length / 1024).toFixed(1)} KB)`);
  console.log(`shop table:   ${sh.length} bytes (${(sh.length / 1024).toFixed(1)} KB)`);
  console.log(`both files together grow by about ${((t.length + sh.length) * 2 / 1024).toFixed(0)} KB`);
  console.log(`\nas literals in the page instead, the same cards would be about ${(n * 160 / 1024).toFixed(0)} KB`);
  console.log('\nfirst three rows:');
  t.split('|').slice(0, 3).forEach((r) => console.log('  ' + r));
  console.log('last row:');
  console.log('  ' + t.split('|').slice(-1)[0]);
}
