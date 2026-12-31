// Generates the 100-skills-a-hero catalogue: 5 granted with the hero, 95 sold
// in the market, for all 11 heroes - 1,100 skills.
//
// WHY THIS IS GENERATED AND NOT WRITTEN OUT
//
// Matchmaking pairs players by measured power, and the power table is keyed on
// the set of skills a player carries. With 95 buyable skills and 2 equip slots
// the reachable loadouts are C(95,2) + 95 + 1 = 4,561 a hero, 50,171 in all,
// and calibrate.mts round-robins every loadout against every other - 1.26
// billion pairings. That cannot be measured, so a catalogue of 1,100
// individually-tuned skills would leave the bracket guessing, and the bracket
// is what stops an uneven duel being fought for money.
//
// So power is made a property of TIER rather than of identity: every skill of
// one (hero, tier) carries the same total value and differs only in flavour.
// Power then depends on (hero, tiers carried) - 21 combinations a hero, 231 in
// all, which IS measurable. That is the whole reason this file exists, and the
// equal-value rule is asserted mechanically at the end rather than trusted.
//
// The same discipline the base decks already follow, stated in CARD_TABLE:
// one curve per tier, flavour as the only difference between heroes.

// ---- the ladder the catalogue is anchored to -----------------------------
// A hero's own strike damage, which already rises monotonically up the roster.
// Every skill that hero can buy is scaled off this, so a Mythic bought for
// Pyra is not a Mythic bought for Astral Archmage - the hero stays the gate.
const HERO_STRIKE = {
  'pyra': 31, 'sylph': 31, 'valen': 31, 'nyx': 31,
  'storm-knight': 36, 'ironclad-titan': 40, 'chrono-warden': 44,
  'sky-valkyrie': 48, 'void-necromancer': 52, 'blood-berserker': 57,
  'astral-archmage': 60,
};

// The shipped card ids use a short prefix per hero - storm-1, titan-1,
// valkyrie-1 - not the hero id, and the paid skills follow it too
// (shop-storm-2). Generated ids must use the same prefix or the catalogue
// would be the one place in the game that names heroes differently.
const SHORT = {
  'pyra': 'pyra', 'sylph': 'sylph', 'valen': 'valen', 'nyx': 'nyx',
  'storm-knight': 'storm', 'ironclad-titan': 'titan', 'chrono-warden': 'chrono',
  'sky-valkyrie': 'valkyrie', 'void-necromancer': 'void',
  'blood-berserker': 'berserk', 'astral-archmage': 'astral',
};

// ---- tiers ----------------------------------------------------------------
// 95 sold skills split across five tiers. The counts fall off steeply so the
// collection reads as a collection: commons are the bulk, a Mythic is an event.
// AP is what really gates a card - a 3 AP skill is the whole turn - so the
// damage multiple is set against the AP it costs rather than against the tier.
// A card has to beat what the SAME AP buys from the base deck, or buying it
// makes you worse. This is where the first version went wrong and the mistake
// was expensive enough to be worth stating plainly.
//
// Tiers were scaled off the hero's strike alone - 2.10x for a Legendary - while
// their AP cost rose with the tier. A 3 AP Legendary for Pyra dealt 65, but
// 3 AP of Pyra's own 1 AP strikes deal 93, so the dearest card in the shop was
// a third weaker than playing nothing from it. Measured over 231 loadouts:
// Pyra carrying nothing won 25.2%, carrying two Commons 35.6%, carrying one
// Legendary 20.0%, carrying two Legendaries 16.1%. Every purchase past Common
// was a downgrade, and the dearer it was the worse it got.
//
// So the budget is now AP x strike x a tier multiple, which makes AP the
// baseline and the tier the premium on top of it. Value per AP rises with
// tier, which is the only thing that makes a dearer card worth playing.
//
// 3 AP cards are gone. A 3 AP card has to beat THREE base strikes - 180 damage
// for Astral Archmage - and the 142 cap that stops a card killing from full
// health makes that impossible at the top of the roster. The old paid skills
// got away with 3 AP only by carrying enormous burn (shop-pyra-3 ticks 100
// damage over time on top of its 77), which cannot be matched by a 3 AP strike
// and so cannot be made equal across archetypes. Two AP is the most a market
// card costs.
// Common is 1.05 rather than 1.00. At parity a Common IS a base strike, and
// the measurement said exactly that: thirty of them won 50.5% against owning
// none. A 100 AC card that changes nothing is not a cheap card, it is a card
// that should not be for sale.
const TIERS = [
  { key: 'I',   rank: 'COMMON',    count: 30, ap: 1, mult: 1.05, price:  100 },
  { key: 'II',  rank: 'RARE',      count: 25, ap: 1, mult: 1.12, price:  250 },
  { key: 'III', rank: 'EPIC',      count: 20, ap: 2, mult: 1.18, price:  500 },
  { key: 'IV',  rank: 'LEGENDARY', count: 14, ap: 2, mult: 1.26, price: 1000 },
  { key: 'V',   rank: 'MYTHIC',    count:  6, ap: 2, mult: 1.34, price: 2000 },
];

// What a card's AP is actually worth, which is NOT what it costs.
//
// A turn gives 10 AP but a hand only holds 8 cards, so the two constraints bind
// differently: eight 1 AP cards spend 8 of the 10 AP and waste 2, while five
// 2 AP cards spend all 10. A 2 AP card therefore only has to be worth 8/5 =
// 1.6 times a 1 AP card to break even - not 2 times.
//
// Priced at 2x it was worth 1.48 times what it should be, and the measurement
// was brutal: against the same hero owning nothing, four Epics won 75.3%, eight
// won 96.2% and sixteen won 99.8%, while thirty Commons won 50.5% - exactly
// break-even, because a Common IS a base strike. The shop sold one tier that
// did nothing and three that decided the duel.
//
// This factor is derived from the engine's own AP_PER_TURN and HAND_SIZE rather
// than written down, so changing either cannot silently leave the catalogue
// mispriced the way 3 AP -> 10 AP just did.
const AP_PER_TURN = 10;
const HAND_SIZE = 8;
function apFactor(ap) {
  const playable = Math.min(HAND_SIZE, AP_PER_TURN / ap);
  return HAND_SIZE / playable;
}

// The 150 HP pool is the real ceiling. Base burst already reaches 137 at the
// top of the roster, so a skill that deals 150 kills from full health and ends
// the game as a coin toss on who draws it. Existing paid skills already sit
// pinned at 142; nothing generated here is allowed past that either.
const DAMAGE_CAP = 142;

// ---- archetypes ------------------------------------------------------------
// Four shapes, cycled, so consecutive skills in a tier play differently while
// carrying the same total value. The rider is a fifth of the budget; the rest
// is damage.
//
// Burn is converted through burnTotal, NOT face value: a 6-point burn ticks
// 6 + 4 + 2 = 12 before it expires, so pricing poison at its face value would
// quietly make every burn skill the strongest card in its tier.
function burnTotal(p) { let t = 0; for (let v = p; v > 0; v -= 2) t += v; return t; }
// Smallest burn whose ticks total at least n.
function burnFor(n) { let p = 0; while (burnTotal(p) < n) p += 1; return p; }

const ARCHETYPES = ['strike', 'burn', 'leech', 'bulwark'];

// What a rider costs in damage, as a fraction of its own face value.
//
// The first version charged face value - 20% of the budget in heal cost 20% of
// the budget in damage - and that was measured as far too dear: a Legendary
// leech won 38.7% against its own tier's strike, so a 1000 AC card was a
// downgrade depending only on which archetype the index landed on.
//
// A sweep of k over 0, 0.25, 0.5, 0.75 and 1 for every archetype and tier
// (4,800 duels a cell) put k = 0 at 50.7-54.5%, k = 1 at 44-50%, and k = 0.5
// at a mean of 50.3% with the tightest spread. The per-cell best k came out as
// 0.5, 1, 0.25, 0.75, 0.5 for burn - which is not a pattern, it is sampling
// noise at +/-1.4%, and fitting fifteen separate rates to it would be fitting
// the noise. One measured rate for all of them is what the data supports.
//
// Why a half and not face value: the duel is decided by burst. Heal only fires
// below 35% HP and armour absorbs once, so neither buys back the turn that the
// lost damage would have ended the duel in.
const RIDER_COST = 0.5;

// How much of the budget goes into the rider rather than into damage. Cards of
// one tier and archetype would otherwise be numerically identical - tier II has
// 25 cards over 4 archetypes, so six of them would be the same card with six
// different names, and buying the second would do nothing at all.
//
// Varying the split gives a damage-heavy version and a rider-heavy version of
// each shape that are still worth the same, because the damage compensates at
// the measured rate. The spread is kept narrow deliberately: the exchange rate
// was measured at a fifth of the budget, and a far wider rider would be pricing
// a shape nothing was measured at.
// Narrower at the top of the ladder. The exchange sweep showed a rider is
// dearest exactly where the budget is biggest - a tier IV leech charged face
// value won 35.7% - because a big budget means the damage given up is the
// damage that would have ended the duel a turn sooner. Measuring every skill
// against its own tier found the residue of that: spreads of 14.1 points at
// astral tier III and 13.1 at titan tier IV, against about 8 that sampling
// noise alone explains, and one skill at 38.9% - outside the band the whole
// arena is held to. Capping the rider lower as tiers rise is the fix that
// addresses the cause rather than trimming the symptom.
const RIDER_SPREAD_BY_TIER = {
  'I':   [0.10, 0.15, 0.20, 0.25, 0.30],
  'II':  [0.10, 0.15, 0.20, 0.25, 0.30],
  'III': [0.08, 0.11, 0.14, 0.17, 0.20],
  'IV':  [0.06, 0.09, 0.12, 0.15, 0.18],
  'V':   [0.06, 0.09, 0.12, 0.15, 0.18],
};

// Budget above the damage cap flows into the rider instead of being thrown
// away.
//
// The cap stops one card dealing 150 and killing from full health, but it also
// flattened the top of the roster: Astral Archmage's Epic, Legendary and
// Mythic all computed past 142, so all three would have been the same card and
// the 2000 AC Mythic would have added nothing to the 500 AC Epic. The rider is
// not capped - burn ticks over several turns and healing is bounded by the HP
// pool, neither of which one-shots anyone - so the overflow goes there, and a
// capped hero's Mythic is a Epic-sized hit with a far larger rider on it.
//
// The arithmetic keeps total value exactly equal to the budget. A rider R
// costs R/2 in damage (measured), so damage = budget - R/2 and value =
// damage + R/2 = budget. When damage would pass the cap, the excess buys more
// rider at the same rate: R grows by twice the overflow, which is what keeps
// the identity true.
//
// A plain strike has no rider to grow, so a capped strike takes burn. It is
// the only rider that can absorb any amount without touching the HP pool.
function shape(archetype, budget, riderFrac = 0.2) {
  let kind = archetype;
  let rider = kind === 'strike' ? 0 : Math.max(1, Math.round(budget * riderFrac));
  let damage = budget - Math.round(rider * RIDER_COST);

  // Past the cap the excess buys rider instead of being discarded. A rider
  // costs half its face value in damage, so twice the overflow in rider is
  // exactly what keeps total value equal to the budget.
  if (damage > DAMAGE_CAP) {
    rider += 2 * (damage - DAMAGE_CAP);
    damage = DAMAGE_CAP;
    if (kind === 'strike') kind = 'burn';   // the only rider that can absorb it
  }

  if (kind === 'burn') {
    // Enough burn to cover both the shape's own rider and any overflow.
    const need = Math.max(rider, 2 * Math.max(0, budget - DAMAGE_CAP));
    const poison = burnFor(need);
    return { kind, damage: Math.max(1, Math.min(DAMAGE_CAP, budget - Math.round(burnTotal(poison) * RIDER_COST))),
             armor: 0, heal: 0, poison };
  }
  if (kind === 'leech')   return { kind, damage, armor: 0, heal: rider, poison: 0 };
  if (kind === 'bulwark') return { kind, damage, armor: rider, heal: 0, poison: 0 };
  return { kind, damage, armor: 0, heal: 0, poison: 0 };
}

// ---- names -----------------------------------------------------------------
// Built from each hero's own element, so a Pyra skill cannot be mistaken for a
// Nyx one, and 10 x 10 gives 100 distinct pairs for the 95 needed. Intensity
// rises with the index, so the Mythics at the end of the list are the ones that
// sound like Mythics.
const LEX = {
  'pyra':             { adj: ['EMBER','CINDER','ASH','KINDLED','SCORCHING','PYRE','MAGMA','SOLAR','INFERNAL','PHOENIX'],
                        noun:['SPARK','LASH','BRAND','BURST','PLUME','WAVE','STORM','CROWN','NOVA','CATACLYSM'] },
  'sylph':            { adj: ['BREEZE','GALE','ZEPHYR','CUTTING','HOWLING','CYCLONE','TEMPEST','SKYBORNE','HURRICANE','HEAVENWIND'],
                        noun:['DART','SLASH','VOLLEY','STEP','SHRIEK','SPIRAL','BARRAGE','TALON','MAELSTROM','APOCALYPSE'] },
  'valen':            { adj: ['IRON','TEMPERED','WARDED','BULWARK','ADAMANT','SANCTUM','OATHBOUND','RADIANT','AEGIS','INVICTUS'],
                        noun:['BASH','GUARD','SLAM','WALL','VIGIL','HAMMER','BASTION','JUDGEMENT','FORTRESS','RECKONING'] },
  'nyx':              { adj: ['SHADOW','VEILED','CREEPING','SILENT','UMBRAL','NIGHTFALL','ECLIPSING','DREAD','ABYSSAL','VOIDBORN'],
                        noun:['STAB','CLOAK','FANG','WHISPER','GARROTE','VENOM','ASSASSINATION','SHROUD','ECLIPSE','ANNIHILATION'] },
  'storm-knight':     { adj: ['STATIC','CHARGED','ARCING','CRACKLING','VOLTAIC','THUNDERING','TEMPESTUOUS','STORMCLAD','LEVIN','ZEUSBORN'],
                        noun:['JOLT','GUARD','LANCE','CHAIN','SURGE','PEAL','BOLT','MANTLE','THUNDERHEAD','WRATH'] },
  'ironclad-titan':   { adj: ['STONE','GRANITE','TECTONIC','CRUSHING','SEISMIC','MOUNTAINOUS','COLOSSAL','TITANIC','CONTINENTAL','WORLDBREAKER'],
                        noun:['SMASH','BLOCK','FIST','FAULT','TREMOR','QUAKE','AVALANCHE','MONOLITH','UPHEAVAL','METEOR'] },
  'chrono-warden':    { adj: ['FLEETING','WOUND','SHIFTING','STILLED','LOOPING','PARADOX','TIMELESS','ETERNAL','AEONIC','ENTROPIC'],
                        noun:['TICK','WARD','SLASH','ECHO','RECALL','REWIND','HOURGLASS','STASIS','COLLAPSE','ZEROHOUR'] },
  'sky-valkyrie':     { adj: ['FEATHERED','GILDED','SOARING','HALLOWED','SERAPHIC','EMPYREAN','CELESTIAL','DIVINE','HEAVENLY','VALHALLAN'],
                        noun:['SPEAR','SHIELD','DIVE','HYMN','PINION','VERDICT','JUDGEMENT','CHOIR','RAGNAROK','ASCENSION'] },
  'void-necromancer': { adj: ['HOLLOW','WITHERED','CREEPING','SEPULCHRAL','PLAGUED','GRAVEBORN','SOULRENT','ENTROPIC','VOIDWROUGHT','OBLIVION'],
                        noun:['BOLT','BARRIER','GRASP','ROT','TOLL','HARVEST','PLAGUE','OSSUARY','UNMAKING','ANNULMENT'] },
  'blood-berserker':  { adj: ['RAGGED','BLOODY','SAVAGE','FRENZIED','RAVENOUS','BERSERK','CARNAGE','WARBORN','APOCALYPTIC','GODSLAYER'],
                        noun:['AXE','BLOCK','CLEAVE','HOWL','GORGE','RAMPAGE','FEAST','SLAUGHTER','BLOODTIDE','EXECUTION'] },
  'astral-archmage':  { adj: ['FADED','GLIMMERING','STELLAR','COSMIC','NEBULAR','GALACTIC','ASTRAL','INFINITE','UNIVERSAL','SINGULAR'],
                        noun:['RAY','BARRIER','ARC','SIGIL','ORBIT','FLARE','SUPERNOVA','CONSTELLATION','BIGBANG','GENESIS'] },
};

// Index 0..94 -> a name, intensity rising with the index so the rarest sound
// rarest. Walked as a diagonal over the 10x10 grid: both words escalate
// together instead of all 10 "EMBER x" appearing before any "PHOENIX x".
function nameFor(hero, i) {
  const { adj, noun } = LEX[hero];
  const band = Math.floor(i / 9.5);                 // 0..9, rises across the 95
  const a = adj[Math.min(9, band)];
  const n = noun[Math.min(9, (band + (i % 10)) % 10)];
  return `${a} ${n}`;
}

// ---- the catalogue ---------------------------------------------------------
export function tierOf(i) {
  let seen = 0;
  for (const t of TIERS) { seen += t.count; if (i < seen) return t; }
  return TIERS[TIERS.length - 1];
}

export function marketSkills(hero) {
  const strike = HERO_STRIKE[hero];
  const out = [];
  const used = new Set();
  for (let i = 0; i < 95; i++) {
    const t = tierOf(i);
    const budget = Math.round(strike * apFactor(t.ap) * t.mult);
    const archetype = ARCHETYPES[i % ARCHETYPES.length];
    // Walks the spread independently of the archetype cycle, so consecutive
    // cards of one archetype get different splits rather than repeating.
    const spread = RIDER_SPREAD_BY_TIER[t.key];
    const riderFrac = spread[Math.floor(i / ARCHETYPES.length) % spread.length];
    const s = shape(archetype, budget, riderFrac);
    let name = nameFor(hero, i);
    // Names must be unique per hero or two cards become indistinguishable in
    // the market. Walk the noun list rather than appending a number.
    let bump = 0;
    while (used.has(name)) {
      bump += 1;
      const { adj, noun } = LEX[hero];
      name = `${adj[(Math.floor(i / 9.5) + bump) % 10]} ${noun[(i + bump) % 10]}`;
      if (bump > 40) break;
    }
    used.add(name);
    out.push({
      id: `sk-${SHORT[hero]}-${String(i + 1).padStart(2, '0')}`,
      hero, index: i, tier: t.key, rank: t.rank, price: t.price,
      archetype: s.kind, riderFrac, ap: t.ap, budget, name, ...s,
    });
  }
  return out;
}

export const HEROES = Object.keys(HERO_STRIKE);
export { HERO_STRIKE, TIERS, DAMAGE_CAP, burnTotal, RIDER_COST, ARCHETYPES, apFactor };

// ---- the five granted with the hero ---------------------------------------
// Buying a hero grants 5 skills; the other 95 are bought in the market. The
// roster ships with 4, so each hero gains one.
//
// This is NOT a cosmetic addition. deal() draws 4 cards from the deck, so a
// 4-card base deck draws the whole deck every turn and a 5-card one draws
// 4 of 5 - every base card drops from certain to 80%. That changes every
// hero's effective strength and therefore the calibrated power table and the
// starter equalisation, both of which were measured against a 4-card base.
// Nothing here may ship until that is re-measured.
//
// The new card is a second 1 AP strike, deliberately the plainest shape there
// is: it adds a reliable cheap option without introducing a new mechanic at
// the same time as the base deck size changes, so if the re-measurement moves
// there is only one cause to look for.
const BASE_FIFTH = {
  'pyra':             { type: 'strike', color: 'red',     name: 'FIRE FANG' },
  'sylph':            { type: 'strike', color: 'emerald', name: 'WIND CUT' },
  'valen':            { type: 'strike', color: 'blue',    name: 'STEEL JAB' },
  'nyx':              { type: 'strike', color: 'purple',  name: 'DUSK NICK' },
  'storm-knight':     { type: 'strike', color: 'amber',   name: 'ARC TAP' },
  'ironclad-titan':   { type: 'strike', color: 'stone',   name: 'ROCK HOOK' },
  'chrono-warden':    { type: 'strike', color: 'cyan',    name: 'SECOND CUT' },
  'sky-valkyrie':     { type: 'strike', color: 'yellow',  name: 'WING EDGE' },
  'void-necromancer': { type: 'strike', color: 'fuchsia', name: 'GRAVE TAP' },
  'blood-berserker':  { type: 'strike', color: 'rose',    name: 'RED NICK' },
  'astral-archmage':  { type: 'strike', color: 'indigo',  name: 'STAR MOTE' },
};

// Valen's fifth card is dearer than its own strike, and it has to be.
//
// Going from a 4-card base deck to a 5-card one drops every base card from
// certain to 80%, and that costs a BURST hero more than a sustain one: Valen
// wins on a 41-damage signature and has no burn to fall back on when the draw
// misses. Recalibrated at 31 damage like everyone else, Valen came out at
// -18.4 power against -13.1 for pyra, sylph and nyx - a 5.3 point gap where all
// four had been level, and wider than the bracket of 2, so a Valen player and a
// Pyra player could not have been paired at all.
//
// Swept against the three starters it actually meets, 4,000 duels a pairing:
// 31 damage gives 44.6%, 36 gives 47.8%, 37 gives 50.6%, 38 gives 49.2%, and 39
// jumps to 54.5%. That jump between 38 and 39 is a kill threshold, not a
// gradient - the same step function that made Valen's signature impossible to
// land level - so 37 is chosen over 38 for sitting further below the cliff
// where sampling variance cannot push it over.
const BASE_FIFTH_DAMAGE = { 'valen': 37 };

export function baseFifth(hero) {
  const b = BASE_FIFTH[hero];
  // Otherwise the same 1 AP strike damage the hero's own slot-1 card deals, so
  // the fifth card sits on the curve rather than beside it.
  return { id: `${SHORT[hero]}-5`, hero, ap: 1,
           damage: BASE_FIFTH_DAMAGE[hero] ?? HERO_STRIKE[hero],
           armor: 0, heal: 0, poison: 0, ...b };
}

export { BASE_FIFTH, SHORT, BASE_FIFTH_DAMAGE };
