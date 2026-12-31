import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.49.4";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// The house's cut, charged on ONE player's wager rather than on the combined
// pot. Read that twice before changing it - the two are not the same number
// and the difference is the whole of the arena's revenue.
//
//   pot          = stake * 2                  two players, one stake each
//   fee          = stake * PLATFORM_FEE       10% of ONE bet, not of the pot
//   winner takes = stake * (2 - PLATFORM_FEE)
//
// On a 100 wager: the pot is 200, the fee is 10, and the winner takes 190.
// The house therefore keeps 5% of the money wagered while quoting 10%, which
// is correct and deliberate: the rate is on the bet, as the page says.
//
// At 1.9x the arena breaks even at a 52.6% player win rate, though that figure
// no longer describes a position the house holds - it takes its cut whoever
// wins, and both stakes come from players.
//
// This number exists in three other places and they must move together:
//   - public.platform_fee() in Postgres, which expire_stale_duels uses to pay
//     out a duel somebody walked away from
//   - the wager modal and the victory message in index.html, which quote the
//     rate to the player - if those drift the arena misstates its own price
// tools/duel-sim/check-cards.mjs fails if the page and this disagree.
const PLATFORM_FEE = 0.10;

// One place, so the pot maths cannot be written two different ways.
const payoutFor = (stake: number) => stake * (2 - PLATFORM_FEE);
// Small stakes exist so a new player can learn the game for the price of a
// text message rather than a day's lunch. The fee is a rate, so it scales
// down with them: a 5 AC duel pays the winner 9.5 AC and the house 0.5 AC.
// Note the 100 AC withdrawal minimum - someone playing only 5 AC duels needs
// a run of wins before they can take anything out, which is worth saying on
// the page rather than letting them discover it.
const ALLOWED_STAKES = [5, 10, 20, 50, 100, 200, 500, 1000];
// A duel is now fought over a 500 HP pool with 10 AP a turn and a hand of 8.
//
// These three move together and none of them means anything alone. 10 AP buys
// roughly 6 to 8 cards a turn, which needs a hand big enough to choose from -
// at a hand of 4 the whole hand costs about 7 AP and AP stops being a
// constraint at all. 500 HP is what keeps a duel from ending in two turns once
// a turn can put 300 damage on the board.
//
// Every card number, the power table and the bracket were calibrated against
// 150 HP and 3 AP, so all of it had to be measured again from scratch.
const MAX_HP = 500;
const AP_PER_TURN = 10;
const HAND_SIZE = 8;

// The server's own copy of every card's effect, generated from the game
// tables. The browser receives card IDs only and looks names up locally for
// display; every number below is applied here and never trusted from input.
// tools/duel-sim/check-cards.mjs fails if this disagrees with index.html.
//
// The base decks come off one power curve: for a given tier every hero has the
// same strike, guard and signature damage, so a hero's best turn is the same
// number for everyone on that rung and rises monotonically up the ladder.
// Flavour -- burn, healing, armour -- is the only difference between heroes,
// and the magnitudes are set so the three are worth the same. Before this,
// slot 4 was a pure heal or pure shield for seven heroes, which cost 2 of 3 AP
// and dealt nothing: Valen won 23% of duels and Storm Knight 29%.
//
// The four starters did not follow that rule and were brought onto one line in
// December: nyx had been about 25% stronger than pyra in every slot, which
// measured as a 4-point power gap and left two new players unable to be paired
// at all. They now share strike 31, guard 17 and a 2-AP signature, differing
// only in flavour - valen carries 41 raw and no burn, and armour where the
// others heal.
//
// Each hero also has a FIFTH card, granted with the hero, so the roster offers
// 5 base plus 95 in the market. That changed the game it was added to: deal()
// draws 4, so a 4-card deck drew itself whole every turn and a 5-card one draws
// 4 of 5. Valen's fifth is dearer than its own strike because dilution costs a
// burst hero more - see powerOf below for what that cost and how it was
// measured.
//
// The 22 older paid skills (shop-X-2, shop-X-3) are retired from sale and kept
// here only so an account that owns one is still recognised. Nothing can buy or
// carry them; the market catalogue replaced them.
const CARD_TABLE = "pyra-1,1,31,0,0,0,FLAME DART|pyra-2,1,0,17,0,0,FIRE SHIELD|pyra-3,2,36,0,0,6,SCORCH|pyra-4,2,27,0,17,0,BLAZING HEAL|pyra-5,1,31,0,0,0,FIRE FANG|sylph-1,1,31,0,0,0,GALE SLASH|sylph-2,1,0,17,0,0,WIND STEP|sylph-3,2,36,0,0,6,GALE ARROW|sylph-4,2,27,0,17,0,WIND MEND|sylph-5,1,31,0,0,0,WIND CUT|valen-1,1,31,0,0,0,SHIELD BASH|valen-2,1,0,17,0,0,IRON BASTION|valen-3,2,41,0,0,0,HEAVY SLAM|valen-4,2,27,20,0,0,FORTIFY|valen-5,1,37,0,0,0,STEEL JAB|nyx-1,1,31,0,0,0,SHADOW STAB|nyx-2,1,0,17,0,0,SMOKE CLOAK|nyx-3,2,36,0,0,6,VENOM BLADE|nyx-4,2,27,0,17,0,LIFE SIPHON|nyx-5,1,31,0,0,0,DUSK NICK|storm-1,1,36,0,0,0,SPARK STRIKE|storm-2,1,0,20,0,0,STATIC GUARD|storm-3,2,46,0,0,0,LIGHTNING BOLT|storm-4,2,36,0,33,0,ELECTRO MEND|storm-5,1,36,0,0,0,ARC TAP|titan-1,1,40,0,0,0,STONE SMASH|titan-2,1,0,22,0,0,TECTONIC BLOCK|titan-3,2,51,0,0,0,EARTHQUAKE|titan-4,2,40,28,0,0,TITAN MEND|titan-5,1,40,0,0,0,ROCK HOOK|chrono-1,1,44,0,0,0,TIME SLASH|chrono-2,1,0,24,0,0,TEMPORAL WARD|chrono-3,2,56,0,0,0,TIME WARP|chrono-4,2,44,0,39,0,HOURGLASS HEAL|chrono-5,1,44,0,0,0,SECOND CUT|valkyrie-1,1,48,0,0,0,HOLY SPEAR|valkyrie-2,1,0,26,0,0,RADIANT SHIELD|valkyrie-3,2,61,0,0,0,CELESTIAL STRIKE|valkyrie-4,2,48,0,43,0,DIVINE MEND|valkyrie-5,1,48,0,0,0,WING EDGE|void-1,1,52,0,0,0,DARK BOLT|void-2,1,0,28,0,0,SOUL BARRIER|void-3,2,66,0,0,12,PLAGUE WAVE|void-4,2,45,0,28,0,ABYSSAL DRAIN|void-5,1,52,0,0,0,GRAVE TAP|berserk-1,1,57,0,0,0,BLOOD AXE|berserk-2,1,0,31,0,0,FRENZIED BLOCK|berserk-3,2,72,0,0,0,BLOODY RAMPAGE|berserk-4,2,57,0,51,0,BLOOD FEAST|berserk-5,1,57,0,0,0,RED NICK|astral-1,1,60,0,0,0,STELLAR RAY|astral-2,1,0,32,0,0,COSMIC BARRIER|astral-3,2,77,0,0,0,SUPERNOVA|astral-4,2,60,0,54,0,ASTRAL MEND|astral-5,1,60,0,0,0,STAR MOTE|shop-pyra-2,2,42,0,0,6,INFERNAL HELLFIRE|shop-pyra-3,3,77,0,0,19,SOLAR SUPERNOVA|shop-sylph-2,2,45,0,0,6,HURRICANE BARRAGE|shop-sylph-3,3,83,0,0,20,HURRICANE APOCALYPSE|shop-valen-2,2,50,8,0,0,AEGIS FORTRESS|shop-valen-3,3,92,27,0,0,DIVINE INVINCIBILITY|shop-nyx-2,2,54,0,0,7,SHADOW ASSASSINATION|shop-nyx-3,3,98,0,0,24,ABSOLUTE SHADOW ECLIPSE|shop-storm-2,2,59,0,0,8,THUNDER GODS WRATH|shop-storm-3,3,108,0,0,26,ZEUS THUNDERSTORM|shop-titan-2,2,65,11,0,0,CONTINENTAL CRUSH|shop-titan-3,3,119,35,0,0,WORLD SHATTERING METEOR|shop-chrono-2,2,72,0,12,0,TEMPORAL REWIND|shop-chrono-3,3,131,0,40,0,ETERNAL TIME COLLAPSE|shop-valkyrie-2,2,78,0,13,0,DIVINE JUDGMENT|shop-valkyrie-3,3,142,0,44,0,HEAVENLY RAGNAROK|shop-void-2,2,82,0,15,0,SOUL HARVEST|shop-void-3,3,142,0,0,38,VOID REALM ANNIHILATION|shop-berserk-2,2,82,0,16,0,APOCALYPSE FRENZY|shop-berserk-3,3,142,0,52,0,RAGING BLOOD GOD RAMPAGE|shop-astral-2,2,82,0,17,0,GALAXY COLLAPSE|shop-astral-3,3,142,0,55,0,BIG BANG UNIVERSE STRIKE";

const BASE_TABLE = "pyra:pyra-1,pyra-2,pyra-3,pyra-4,pyra-5|sylph:sylph-1,sylph-2,sylph-3,sylph-4,sylph-5|valen:valen-1,valen-2,valen-3,valen-4,valen-5|nyx:nyx-1,nyx-2,nyx-3,nyx-4,nyx-5|storm-knight:storm-1,storm-2,storm-3,storm-4,storm-5|ironclad-titan:titan-1,titan-2,titan-3,titan-4,titan-5|chrono-warden:chrono-1,chrono-2,chrono-3,chrono-4,chrono-5|sky-valkyrie:valkyrie-1,valkyrie-2,valkyrie-3,valkyrie-4,valkyrie-5|void-necromancer:void-1,void-2,void-3,void-4,void-5|blood-berserker:berserk-1,berserk-2,berserk-3,berserk-4,berserk-5|astral-archmage:astral-1,astral-2,astral-3,astral-4,astral-5";

const SHOP_TABLE = "pyra:shop-pyra-2,shop-pyra-3|sylph:shop-sylph-2,shop-sylph-3|valen:shop-valen-2,shop-valen-3|nyx:shop-nyx-2,shop-nyx-3|storm-knight:shop-storm-2,shop-storm-3|ironclad-titan:shop-titan-2,shop-titan-3|chrono-warden:shop-chrono-2,shop-chrono-3|sky-valkyrie:shop-valkyrie-2,shop-valkyrie-3|void-necromancer:shop-void-2,shop-void-3|blood-berserker:shop-berserk-2,shop-berserk-3|astral-archmage:shop-astral-2,shop-astral-3";

interface Card { ap: number; damage: number; armor: number; heal: number; poison: number; name: string }

const CARDS: Record<string, Card> = {};
for (const row of CARD_TABLE.split("|")) {
  const p = row.split(",");
  CARDS[p[0]] = { ap: +p[1], damage: +p[2], armor: +p[3], heal: +p[4], poison: +p[5], name: p[6] };
}

function parseDecks(table: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const row of table.split("|")) {
    const [hero, ids] = row.split(":");
    out[hero] = ids.split(",");
  }
  return out;
}
const HERO_BASE = parseDecks(BASE_TABLE);
const HERO_SHOP = parseDecks(SHOP_TABLE);

// ---- the market catalogue -------------------------------------------------
// 95 skills a hero on sale, 1,045 in all, on top of the 5 granted with the
// hero: 100 a hero as the roster advertises.
//
// Built here rather than listed. The cards are fully determined by the hero's
// own slot-1 strike damage - already in CARD_TABLE above - plus the tier
// curve and the word list below, so listing all 1,045 would add 40 KB to this
// file and another 40 to the page, and create 1,045 fresh chances for the two
// to disagree about what a card does. The page runs this same derivation over
// the same lexicon, so agreement is structural rather than something
// check-cards.mjs has to police card by card.
//
// Nothing here is reasoned about. Every constant was measured:
// tools/catalogue/ generates the catalogue, asserts its invariants, and the
// numbers below are what the measurements settled on. See the generator for
// what each one cost to get wrong.
const MARKET_LEX = "pyra:EMBER,CINDER,ASH,KINDLED,SCORCHING,PYRE,MAGMA,SOLAR,INFERNAL,PHOENIX:SPARK,LASH,BRAND,BURST,PLUME,WAVE,STORM,CROWN,NOVA,CATACLYSM|sylph:BREEZE,GALE,ZEPHYR,CUTTING,HOWLING,CYCLONE,TEMPEST,SKYBORNE,HURRICANE,HEAVENWIND:DART,SLASH,VOLLEY,STEP,SHRIEK,SPIRAL,BARRAGE,TALON,MAELSTROM,APOCALYPSE|valen:IRON,TEMPERED,WARDED,BULWARK,ADAMANT,SANCTUM,OATHBOUND,RADIANT,AEGIS,INVICTUS:BASH,GUARD,SLAM,WALL,VIGIL,HAMMER,BASTION,JUDGEMENT,FORTRESS,RECKONING|nyx:SHADOW,VEILED,CREEPING,SILENT,UMBRAL,NIGHTFALL,ECLIPSING,DREAD,ABYSSAL,VOIDBORN:STAB,CLOAK,FANG,WHISPER,GARROTE,VENOM,ASSASSINATION,SHROUD,ECLIPSE,ANNIHILATION|storm-knight:STATIC,CHARGED,ARCING,CRACKLING,VOLTAIC,THUNDERING,TEMPESTUOUS,STORMCLAD,LEVIN,ZEUSBORN:JOLT,GUARD,LANCE,CHAIN,SURGE,PEAL,BOLT,MANTLE,THUNDERHEAD,WRATH|ironclad-titan:STONE,GRANITE,TECTONIC,CRUSHING,SEISMIC,MOUNTAINOUS,COLOSSAL,TITANIC,CONTINENTAL,WORLDBREAKER:SMASH,BLOCK,FIST,FAULT,TREMOR,QUAKE,AVALANCHE,MONOLITH,UPHEAVAL,METEOR|chrono-warden:FLEETING,WOUND,SHIFTING,STILLED,LOOPING,PARADOX,TIMELESS,ETERNAL,AEONIC,ENTROPIC:TICK,WARD,SLASH,ECHO,RECALL,REWIND,HOURGLASS,STASIS,COLLAPSE,ZEROHOUR|sky-valkyrie:FEATHERED,GILDED,SOARING,HALLOWED,SERAPHIC,EMPYREAN,CELESTIAL,DIVINE,HEAVENLY,VALHALLAN:SPEAR,SHIELD,DIVE,HYMN,PINION,VERDICT,JUDGEMENT,CHOIR,RAGNAROK,ASCENSION|void-necromancer:HOLLOW,WITHERED,CREEPING,SEPULCHRAL,PLAGUED,GRAVEBORN,SOULRENT,ENTROPIC,VOIDWROUGHT,OBLIVION:BOLT,BARRIER,GRASP,ROT,TOLL,HARVEST,PLAGUE,OSSUARY,UNMAKING,ANNULMENT|blood-berserker:RAGGED,BLOODY,SAVAGE,FRENZIED,RAVENOUS,BERSERK,CARNAGE,WARBORN,APOCALYPTIC,GODSLAYER:AXE,BLOCK,CLEAVE,HOWL,GORGE,RAMPAGE,FEAST,SLAUGHTER,BLOODTIDE,EXECUTION|astral-archmage:FADED,GLIMMERING,STELLAR,COSMIC,NEBULAR,GALACTIC,ASTRAL,INFINITE,UNIVERSAL,SINGULAR:RAY,BARRIER,ARC,SIGIL,ORBIT,FLARE,SUPERNOVA,CONSTELLATION,BIGBANG,GENESIS";

// A card has to beat what the SAME AP buys from the base deck, or buying it
// makes you worse. The first version scaled tiers off the hero's strike alone
// while their AP cost rose with the tier: a 3 AP Legendary for Pyra dealt 65
// where 3 AP of Pyra's own strikes deal 93. Measured over 231 loadouts, Pyra
// carrying two Legendaries won 16.1% against 25.2% for carrying nothing - every
// purchase was a downgrade and the dearer it was the worse it got. The budget
// is now AP x strike x tier, so AP is the baseline and the tier is the premium
// on top. 3 AP cards are gone: one must beat THREE base strikes, which the cap
// that stops a card killing from full health makes impossible at the top.
const MARKET_TIERS: Array<{ key: string; rank: string; count: number; ap: number; mult: number; price: number }> = [
  { key: "I",   rank: "COMMON",    count: 30, ap: 1, mult: 1.05, price:  100 },
  { key: "II",  rank: "RARE",      count: 25, ap: 1, mult: 1.12, price:  250 },
  { key: "III", rank: "EPIC",      count: 20, ap: 2, mult: 1.18, price:  500 },
  { key: "IV",  rank: "LEGENDARY", count: 14, ap: 2, mult: 1.26, price: 1000 },
  { key: "V",   rank: "MYTHIC",    count:  6, ap: 2, mult: 1.34, price: 2000 },
];

// A rider costs half its face value in damage. Charged at face value, a
// Legendary heal-rider card won 38.7% against its own tier's plain strike - a
// 1000 AC card that was a downgrade depending only on which shape it landed
// on. Sweeping the rate put face value at 44-50%, a free rider at 50.7-54.5%
// and a half at a mean of 50.3%. The duel is decided by burst: heal only fires
// below 35% HP and armour absorbs once, so neither buys back the turn that the
// lost damage would have ended the duel in.
const MARKET_RIDER_COST = 0.5;

// How much of the budget goes to the rider, so cards of one tier and shape are
// not the same card under different names. Narrower at the top: a rider is
// dearest where the budget is biggest, which measured as 14.1 and 13.1 point
// spreads inside single tiers before this, against the ~8 that sampling noise
// explains.
const MARKET_RIDER_SPREAD: Record<string, number[]> = {
  "I":   [0.10, 0.15, 0.20, 0.25, 0.30],
  "II":  [0.10, 0.15, 0.20, 0.25, 0.30],
  "III": [0.08, 0.11, 0.14, 0.17, 0.20],
  "IV":  [0.06, 0.09, 0.12, 0.15, 0.18],
  "V":   [0.06, 0.09, 0.12, 0.15, 0.18],
};

// What a card's AP is actually worth, which is NOT what it costs.
//
// A turn gives 10 AP but a hand only holds 8 cards, so the two bind differently:
// eight 1 AP cards spend 8 of the 10 and waste 2, while five 2 AP cards spend all
// 10. A 2 AP card therefore only has to be worth 8/5 = 1.6 times a 1 AP card to
// break even, not 2 times.
//
// Priced at 2x it was worth 1.48 times what it should be, and the measurement was
// brutal: against the same hero owning nothing, four Epics won 75.3%, eight won
// 96.2% and sixteen won 99.8%, while thirty Commons won 50.5% - break-even,
// because a Common at parity IS a base strike. The shop sold one tier that did
// nothing and three that decided the duel.
//
// Derived from AP_PER_TURN and HAND_SIZE rather than written down, so changing
// either cannot leave the catalogue silently mispriced the way 3 AP -> 10 AP did.
function marketApFactor(ap: number): number {
  const playable = Math.min(HAND_SIZE, AP_PER_TURN / ap);
  return HAND_SIZE / playable;
}

// Common is 1.05 rather than 1.00, because at parity a 100 AC card changes
// nothing - thirty of them measured 50.5% against owning none.
const MARKET_ARCHETYPES = ["strike", "burn", "leech", "bulwark"];
// The 150 HP pool is the ceiling. A card dealing 150 kills from full health and
// turns the duel into a coin toss on who draws it first.
const MARKET_DAMAGE_CAP = 142;
const MARKET_PER_HERO = 95;

// Burn is damage that has not landed yet: 6 ticks 6 + 4 + 2 = 12. Pricing
// poison at face value would make every burn card the best in its tier.
function marketBurnTotal(pp: number): number {
  let t = 0;
  for (let v = pp; v > 0; v -= 2) t += v;
  return t;
}
function marketBurnFor(n: number): number {
  let pp = 0;
  while (marketBurnTotal(pp) < n) pp += 1;
  return pp;
}

function marketTierOf(i: number) {
  let seen = 0;
  for (const t of MARKET_TIERS) { seen += t.count; if (i < seen) return t; }
  return MARKET_TIERS[MARKET_TIERS.length - 1];
}

interface MarketSkill extends Card {
  id: string; hero: string; index: number; tier: string; rank: string;
  price: number; archetype: string;
}

const MARKET: Record<string, MarketSkill[]> = {};
const MARKET_BY_ID: Record<string, MarketSkill> = {};

(function buildMarket() {
  const lex: Record<string, { adj: string[]; noun: string[] }> = {};
  for (const row of MARKET_LEX.split("|")) {
    const [hero, adj, noun] = row.split(":");
    lex[hero] = { adj: adj.split(","), noun: noun.split(",") };
  }

  for (const hero of Object.keys(HERO_BASE)) {
    const short = (HERO_BASE[hero][0] ?? "").split("-")[0];
    // The hero's own 1 AP strike, which the whole catalogue is scaled off, so a
    // Mythic bought for Pyra is not a Mythic bought for Astral Archmage.
    const strike = CARDS[`${short}-1`]?.damage ?? 31;
    const words = lex[hero];
    if (!words) continue;

    const list: MarketSkill[] = [];
    const used: Record<string, boolean> = {};
    for (let i = 0; i < MARKET_PER_HERO; i++) {
      const t = marketTierOf(i);
      const budget = Math.round(strike * marketApFactor(t.ap) * t.mult);
      const spread = MARKET_RIDER_SPREAD[t.key];
      const riderFrac = spread[Math.floor(i / MARKET_ARCHETYPES.length) % spread.length];

      let kind = MARKET_ARCHETYPES[i % MARKET_ARCHETYPES.length];
      let rider = kind === "strike" ? 0 : Math.max(1, Math.round(budget * riderFrac));
      let damage = budget - Math.round(rider * MARKET_RIDER_COST);
      // Past the cap the excess buys rider rather than being discarded, which is
      // what keeps a capped hero's Mythic stronger than its Epic instead of
      // identical to it. A rider costs half its face value, so twice the
      // overflow in rider keeps total value equal to the budget.
      if (damage > MARKET_DAMAGE_CAP) {
        rider += 2 * (damage - MARKET_DAMAGE_CAP);
        damage = MARKET_DAMAGE_CAP;
        if (kind === "strike") kind = "burn";   // the only rider that can absorb it
      }
      let armor = 0, heal = 0, poison = 0;
      if (kind === "burn") {
        const need = Math.max(rider, 2 * Math.max(0, budget - MARKET_DAMAGE_CAP));
        poison = marketBurnFor(need);
        damage = Math.max(1, Math.min(MARKET_DAMAGE_CAP,
                 budget - Math.round(marketBurnTotal(poison) * MARKET_RIDER_COST)));
      } else if (kind === "leech") {
        heal = rider;
      } else if (kind === "bulwark") {
        armor = rider;
      }
      const archetype = kind;

      // Intensity rises with the index, walked as a diagonal so both words
      // escalate together rather than all ten of one adjective coming first.
      const band = Math.floor(i / 9.5);
      let name = `${words.adj[Math.min(9, band)]} ${words.noun[Math.min(9, (band + (i % 10)) % 10)]}`;
      let bump = 0;
      while (used[name]) {
        bump += 1;
        name = `${words.adj[(band + bump) % 10]} ${words.noun[(i + bump) % 10]}`;
        if (bump > 40) break;
      }
      used[name] = true;

      const sk: MarketSkill = {
        id: `sk-${short}-${String(i + 1).padStart(2, "0")}`,
        hero, index: i, tier: t.key, rank: t.rank, price: t.price, archetype,
        ap: t.ap, damage, armor, heal, poison, name,
      };
      list.push(sk);
      CARDS[sk.id] = { ap: sk.ap, damage: sk.damage, armor: sk.armor, heal: sk.heal, poison: sk.poison, name: sk.name };
      MARKET_BY_ID[sk.id] = sk;
    }
    MARKET[hero] = list;
    // What a player may own and carry for this hero. The 22 older paid skills
    // are retired from sale here: 5 granted plus 95 sold is the 100 a hero the
    // roster offers, and keeping the old two alongside would make 102 and leave
    // two skills priced by a different system than every other.
    HERO_SHOP[hero] = list.map((x) => x.id);
  }
})();

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const db = () => createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// Server-side RNG: the client cannot predict or steer a shuffle.
function rnd(n: number) {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % n;
}

// ---- the toss ------------------------------------------------------------
// Commit-reveal. The seed is drawn and its hash published when the duel is
// created; the caller picks a side afterwards; the outcome comes out of both
// seeds. Because the commit exists before the call, the arena cannot react to
// what was called, and because the seed is secret the caller cannot aim.
// See PROVABLY-FAIR.md.
const toHex = (b: Uint8Array) =>
  Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");

function randomHex(bytes: number): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return toHex(b);
}

// Hashed over the seed's TEXT, not its decoded bytes, so a player can check it
// with `echo -n <seed> | sha256sum` and nothing more.
async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return toHex(new Uint8Array(d));
}

async function tossFace(serverSeed: string, clientSeed: string, duelId: string) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(serverSeed),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode(`${clientSeed}:${duelId}`),
  ));
  return (sig[0] & 1) === 0 ? "HEADS" : "TAILS";
}

const TOSS_SECONDS = 20;

// Every skill a player owns goes into the deck.
//
// There used to be a cap of two. It existed because deal() drew 4 cards from a
// 5-card base deck, so each skill owned thinned the odds on the rest and a
// large collection made every individual card unlikely - at a hundred skills a
// named card reached the hand 4% of turns, which made each purchase past the
// first a downgrade.
//
// A 500 HP pool, 10 AP a turn and a hand of 8 change that arithmetic. A duel
// now runs long enough to draw a large part of the deck, and a hand of 8 drawn
// from a big collection is on average a BETTER hand, because the cards being
// shuffled in are worth more than the five the hero started with. Owning more
// is simply stronger, which is what a shop is for.
//
// What that costs is the bracket's job: power can no longer be read off two
// slots, it has to price the whole collection. See powerOf below.
//
// equipped_skills stays on the profile unused rather than being dropped, so no
// migration is needed if a future change wants a cap again.

// The five skills granted with a hero go into the deck TWICE.
//
// A hand of 8 cannot be filled from a 5-card deck. deal() takes
// min(HAND_SIZE, deck), so a player who owns nothing played five cards a turn
// against an opponent's eight, and measured it was not close: owning a single
// Common won 83.2% and owning five won 99.6%. The first purchase decided the
// duel outright, which is not a shop, it is a toll.
//
// Two copies of each makes the starting deck ten cards. The hero still grants
// five SKILLS - that is what a player learns and what the roster shows - but
// there are enough cards to draw a full hand, so a purchase adds quality and
// variety instead of fixing a structural hole. The same measurement then reads
// 50.1% for the first skill and 92.4% for all ninety-five: a gradient, which is
// what a shop is supposed to sell against.
const BASE_COPIES = 2;

function deckFor(heroId: string, owned: Record<string, boolean>): string[] {
  const base = HERO_BASE[heroId] ?? HERO_BASE["pyra"];
  const deck: string[] = [];
  for (let c = 0; c < BASE_COPIES; c++) deck.push(...base);
  for (const id of (HERO_SHOP[heroId] ?? [])) {
    if (owned && owned[id]) deck.push(id);
  }
  return deck;
}

function deal(deck: string[]): string[] {
  const pool = [...deck];
  // Count the cards BEFORE drawing. The bound used to be re-evaluated every
  // pass against a pool that shrinks as cards come out of it, so a four-card
  // deck dealt two and a six-card deck dealt three. Every hand in the game,
  // the opponent's included, had been short since server-side combat shipped.
  const draw = Math.min(HAND_SIZE, pool.length);
  const hand: string[] = [];
  for (let i = 0; i < draw; i++) {
    hand.push(pool.splice(rnd(pool.length), 1)[0]);
  }
  return hand;
}

// Extra cards, for the items that hand them out. Drawn from the deck the same
// way a hand is, so an insight on a big collection draws from that collection.
function drawExtra(deck: string[], n: number): string[] {
  const pool = [...deck];
  const out: string[] = [];
  for (let i = 0; i < n && pool.length; i++) {
    out.push(pool.splice(rnd(pool.length), 1)[0]);
  }
  return out;
}

// Armour absorbs damage first, exactly as the UI shows. Nothing in this engine
// bypasses it, which is why no card text claims to.
function hit(dmg: number, armor: number) {
  if (armor >= dmg) return { dmg: 0, armor: armor - dmg };
  return { dmg: dmg - armor, armor: 0 };
}

// HERO_BASE is ordered weakest to strongest, so a hero's index is its tier.
const HERO_LADDER = Object.keys(HERO_BASE);

// ---- buff items -----------------------------------------------------------
// 200 items sold in the market, activated during a duel and then on cooldown.
//
// An item is not a card: it costs no AP and sits outside the deck, so what it is
// worth is what it adds to an average turn - its effect divided by its cooldown.
// A 90-point heal every 3 turns and a 30-point heal every turn are the same
// item priced differently, and the shop has to treat them alike or one is a trap.
//
// That is also how items reach the bracket. powerOf reads a player's expected
// turn value; a carried item adds its value/cooldown to that number, so items
// are charged for. Without it they would be an advantage bought with money that
// matchmaking cannot see, which is the single thing this whole calibration
// exists to prevent.
//
// Every item of one tier is worth the same per turn and differs only in WHAT it
// does - the same discipline the skills follow, and what keeps 200 items across
// 3 slots from being 1.3 million combinations to measure.
//
// Universal rather than per-hero: 200 a hero would be 2,200. The cost is real -
// a flat 40-point heal is a larger share of Pyra's turn than of Astral
// Archmage's, so items lean slightly toward the weaker heroes.
const ITEM_SLOTS = 3;

const ITEM_TIERS: Array<{ key: string; rank: string; count: number; perTurn: number; price: number }> = [
  { key: "I",   rank: "COMMON",    count: 56, perTurn:  6, price:  150 },
  { key: "II",  rank: "RARE",      count: 48, perTurn: 10, price:  350 },
  { key: "III", rank: "EPIC",      count: 40, perTurn: 15, price:  700 },
  { key: "IV",  rank: "LEGENDARY", count: 32, perTurn: 22, price: 1400 },
  { key: "V",   rank: "MYTHIC",    count: 24, perTurn: 30, price: 2800 },
];
const ITEM_COOLDOWNS = [2, 3, 4, 5, 6, 7, 8];

// What a point of AP and an extra card are worth in damage, for the kinds that
// hand those back. Mid-roster figures: a turn is 10 AP and worth 250 to 650
// depending on hero. Absolute, because the items are universal.
const ITEM_AP_WORTH = 30;
const ITEM_CARD_WORTH = 40;
// What clearing burn is worth. An ESTIMATE, and the softest number here: against
// a burn-heavy opponent a purge is worth far more, against Valen nothing at all.
const ITEM_CLEANSE_SHARE = 0.25;

const ITEM_KINDS = ["mend", "ward", "siphon", "thorns", "bulwark", "rally",
                    "empower", "surge", "insight", "purge"];
const ITEM_ADJ: Record<string, string[]> = {
  "I":   ["WORN", "PLAIN", "CHIPPED", "SIMPLE", "ROUGH", "FADED", "DULL"],
  "II":  ["POLISHED", "KEEN", "SILVERED", "TEMPERED", "BRIGHT", "FINE"],
  "III": ["RUNED", "GILDED", "ARCANE", "BLESSED", "ETCHED"],
  "IV":  ["ANCIENT", "RADIANT", "SOVEREIGN", "ASTRAL"],
  "V":   ["ETERNAL", "GODFORGED", "PRIMORDIAL"],
};
const ITEM_NOUN: Record<string, string> = {
  mend: "POULTICE", ward: "AEGIS", siphon: "LEECHSTONE", thorns: "BRIAR",
  bulwark: "BASTION", rally: "WARHORN", empower: "WHETSTONE",
  surge: "ADRENAL", insight: "LENS", purge: "CLEANSER",
};

interface BuffItem {
  id: string; tier: string; rank: string; price: number; kind: string;
  cooldown: number; name: string;
  heal: number; armor: number; damage: number; empower: number;
  ap: number; draw: number; purge: number;
}

const ITEMS: BuffItem[] = [];
const ITEM_BY_ID: Record<string, BuffItem> = {};

// AP and cards come in whole units, so an item worth 12 cannot grant "0.4 AP".
// A chunky kind takes as many whole units as its value affords and the rest is
// paid as healing; one that cannot afford a single unit is not offered at that
// cooldown rather than being rounded up into something dearer than it sells as.
function itemOfferable(kind: string, value: number): boolean {
  if (kind === "surge") return value >= ITEM_AP_WORTH;
  if (kind === "insight") return value >= ITEM_CARD_WORTH;
  return true;
}

(function buildItems() {
  let n = 0;
  for (const t of ITEM_TIERS) {
    const offers: Array<{ kind: string; cooldown: number; value: number }> = [];
    for (const cooldown of ITEM_COOLDOWNS) {
      for (const kind of ITEM_KINDS) {
        const value = t.perTurn * cooldown;
        if (itemOfferable(kind, value)) offers.push({ kind, cooldown, value });
      }
    }
    for (let v = 0; v < t.count; v++) {
      const o = offers[v % offers.length];
      const half = Math.max(1, Math.round(o.value / 2));
      let heal = 0, armor = 0, damage = 0, empower = 0, ap = 0, draw = 0, purge = 0;
      if (o.kind === "mend") heal = o.value;
      else if (o.kind === "ward") armor = o.value;
      else if (o.kind === "siphon") { damage = half; heal = o.value - half; }
      else if (o.kind === "thorns") { armor = half; damage = o.value - half; }
      else if (o.kind === "bulwark") { armor = half; heal = o.value - half; }
      else if (o.kind === "rally") { heal = half; empower = o.value - half; }
      else if (o.kind === "empower") empower = o.value;
      else if (o.kind === "surge") { ap = Math.floor(o.value / ITEM_AP_WORTH); heal = o.value - ap * ITEM_AP_WORTH; }
      else if (o.kind === "insight") { draw = Math.floor(o.value / ITEM_CARD_WORTH); heal = o.value - draw * ITEM_CARD_WORTH; }
      else if (o.kind === "purge") { purge = Math.round(o.value * ITEM_CLEANSE_SHARE); heal = o.value - purge; }

      const adj = ITEM_ADJ[t.key][(o.cooldown - ITEM_COOLDOWNS[0]) % ITEM_ADJ[t.key].length];
      const it: BuffItem = {
        id: `it-${String(++n).padStart(3, "0")}`,
        tier: t.key, rank: t.rank, price: t.price, kind: o.kind, cooldown: o.cooldown,
        name: `${adj} ${ITEM_NOUN[o.kind]}`,
        heal, armor, damage, empower, ap, draw, purge,
      };
      ITEMS.push(it);
      ITEM_BY_ID[it.id] = it;
    }
  }
})();

// What an item is worth, in the same damage-equivalent the cards use.
function itemValue(it: BuffItem): number {
  return it.heal + it.armor + it.damage + it.empower + it.purge
       + it.ap * ITEM_AP_WORTH + it.draw * ITEM_CARD_WORTH;
}

// Which items a player actually takes in. Anything they do not own is dropped
// rather than trusted, and the list is cut to ITEM_SLOTS, so a tampered list
// cannot carry an item that was never paid for or fill more slots than exist.
function carriedItemsFor(owned: Record<string, boolean>, carried: unknown): BuffItem[] {
  const list = Array.isArray(carried) ? carried : [];
  const out: BuffItem[] = [];
  const seen: Record<string, boolean> = {};
  for (const raw of list) {
    const id = String(raw);
    if (seen[id]) continue;
    if (!owned || !owned[id]) continue;
    const it = ITEM_BY_ID[id];
    if (!it) continue;
    seen[id] = true;
    out.push(it);
    if (out.length >= ITEM_SLOTS) break;
  }
  return out;
}

// What the carried items add to a turn. This is what makes items visible to the
// bracket.
function itemTurnValue(carried: BuffItem[]): number {
  let t = 0;
  for (const it of carried) t += itemValue(it) / it.cooldown;
  return t;
}

// How strong a collection actually is, measured rather than reasoned about.
//
// This has been a formula, then a 44-entry table of shop-skill subsets, then a
// 231-entry table of carried tiers. None of those survive the deck being
// everything a player owns: a collection is (count of tier I, ..., count of
// tier V), about 1.7 million shapes a hero, so there is nothing left to
// tabulate and it has to be computed.
//
// WHAT IT COMPUTES, AND WHY THIS AND NOT SOMETHING SIMPLER
//
// The obvious statistic - the average card in the deck - is wrong, and
// measurably so: sixteen Commons average HIGHER than four Mythics and win
// fourteen points less. A turn plays the BEST cards in the hand, not a random
// sample of the deck, so a big cheap collection lifts the mean while adding
// nothing anybody would choose to play.
//
// So this models the choice takeTurn() actually makes. A hand of 8 drawn from
// the deck holds, in expectation, 8 * count/deckSize of each card type; spend
// the 10 AP on them best-value-first; total what lands. Fractional counts keep
// it deterministic, which matters - a collection has to price the same on every
// search or a player's bracket would wobble between them. Checked against
// 4,000 sampled hands a shape, the two agree to within 2.3%.
//
// THE SCALE
//
// One point is ln(1.5)/3 of log-odds as it has always been, but the anchor is
// now a turn value rather than a table row, so SCALE is set by what has to be
// pairable and what must not be. Measured against pyra owning nothing: four
// Commons won 49.7% and must be pairable; sixteen Commons won 52.0% and must be
// pairable; four Mythics won 64.2% and must NOT be. At 20 points per e-fold
// those price at 1, 2 and 3 against a bracket of 2, which admits the first two
// and refuses the third. fairness.mts checks every pairing this produces.
//
// REFERENCE is the weakest deck in the game - a starter hero owning nothing -
// so power starts at 0 and rises. It is a measured constant, not a choice: if
// the base decks change, it changes with them, and tools/duel-sim re-derives it.
//
// WHAT THIS MODEL STILL GETS WRONG
//
// fairness.mts samples 363 collections and 355 of them sit inside 40-60%. The
// eight that do not are mild - the worst is blood-berserker owning all 95 at
// 63.6% - and seven of the eight are UNDERcharged, every one of them a
// collection concentrated in high tiers: all six Mythics, eight Legendaries,
// all fourteen Legendaries.
//
// That is Jensen's inequality, not noise. This computes the greedy spend on the
// EXPECTED hand, f(E[hand]), but the truth is the expected value OF the greedy,
// E[f(hand)], and f is convex in how many good cards turn up. Six Mythics in a
// sixteen-card deck average three a hand but sometimes deal five, and a duel is
// a race, so the good hands are worth more than the bad ones cost. Averaging
// first throws that away and undervalues exactly the concentrated collections
// the measurement flags.
//
// Narrowing the bracket does NOT fix it and was tried. At a gap of 1 the eight
// become two - valen with eight Epics at 61.3% and valen's mixed shelf at 61.6%
// are still outside - while a player who bought sixteen Commons can no longer
// be paired with a new player at all, and that pairing measures 52.0%. So it
// buys a partial fix at the price of refusing a fair duel, which is the wrong
// way round: a bracket is for refusing uneven duels, not even ones.
//
// The fix is to take the expectation over the draw rather than at its mean -
// exactly, for the top card types, weighted hypergeometrically. Until that
// lands, the eight shapes are charged 1 to 2 points less than they are worth.
const POWER_SCALE = 20;
const POWER_REFERENCE = 228;

// A card's worth, counting burn at what it ticks rather than face value, and
// heal and armour at the measured half of their face. Same accounting the
// catalogue is generated to.
function cardValue(c: Card): number {
  let burn = 0;
  for (let v = c.poison; v > 0; v -= 2) burn += v;
  return c.damage + Math.round((burn + c.heal + c.armor) * 0.5);
}

// Expected value of one turn from this deck.
function turnValueOf(deck: string[]): number {
  const counts: Record<string, number> = {};
  for (const id of deck) counts[id] = (counts[id] ?? 0) + 1;
  const types = Object.keys(counts)
    .map((id) => ({ c: CARDS[id], n: counts[id] * HAND_SIZE / deck.length }))
    .filter((t) => t.c)
    .sort((a, b) => cardValue(b.c) - cardValue(a.c));

  let ap = AP_PER_TURN, cards = HAND_SIZE, got = 0;
  for (const t of types) {
    if (ap <= 0 || cards <= 0) break;
    const take = Math.min(t.n, ap / t.c.ap, cards);
    got += take * cardValue(t.c);
    ap -= take * t.c.ap;
    cards -= take;
  }
  return got;
}

// THREE THINGS WERE TRIED TO CLOSE THE LAST EIGHT SHAPES, AND ALL THREE FAILED
//
// fairness.mts samples 363 collections and 355 sit inside 40-60%. The eight that
// do not are mild - worst blood-berserker owning everything at 63.6% - and seven
// are UNDERcharged, every one concentrated in high tiers. Recorded here so the
// next attempt does not repeat these:
//
//  1. RIDER_COST, which says heal and armour are worth half of damage, was
//     measured at 150 HP and 3 AP and carried into a 500 HP, 10 AP duel
//     unchanged - a plausible stale constant. Re-measured at the new scale it
//     holds: the trade is even at a half for Pyra (50.1%) and already
//     unfavourable for Astral Archmage (41.1%). Riders are not underpaid.
//
//  2. A single scale cannot be wrong in only one place, so the implied scale was
//     measured pair by pair. It varies from 0.2 to 8.4, and worse, the ranking
//     inverts: a turn-value ratio of 1.068 gave no edge at all (49.6%) while a
//     SMALLER ratio of 1.051 gave ten points (60.3%). No value of POWER_SCALE
//     fixes that, because the statistic is not monotone in strength.
//
//     The mechanism is two regimes one number cannot tell apart. Sixteen Commons
//     is HAND-limited: eight cards a turn spending 9.2 of the 10 AP. Eight Epics
//     is AP-limited: five cards spending all 10. Both summarise as "about 260 a
//     turn" and they are ten points apart.
//
//  3. So tier weights were fitted straight from win rates instead. Used raw they
//     made it far worse - 43 outside the band, all OVERcharged, worst 23.9% -
//     because they were fitted against a hero owning NOTHING, where a strong
//     deck wins 79% to 88% and the log-odds are saturated and badly pinned.
//     Every weight came out about three times too large and the superlinear
//     curve was mostly that artefact. Cut to a sixth and used as a correction it
//     gave 9 offenders with the worst at 29.2% - fewer undercharged, but now
//     overcharged ones too, and further from even than what it replaced.
//
//  4. The peer calibration was then run: a full round-robin Bradley-Terry fit
//     over all 363 sampled collections, 65,703 pairings, which uses every
//     comparison instead of one weak anchor. Fitting this model to those ratings
//     gives R2 0.30 and an RMSE of 8.28 power points against a bracket of 2 - the
//     model cannot express what the ratings contain.
//
//     But the ratings are not clean either. At 40 duels a pairing the within-hero
//     ordering is noise: pyra owning one Mythic rated BELOW pyra owning nothing.
//     Resolving a 2-point win-rate difference across 65,703 pairings needs on the
//     order of 164 million duels, which is not affordable, so the honest limit is
//     the data as much as the model.
//
//     So the eight were measured directly instead, 12,000 duels each: FIVE are
//     real - valen+8xIV 61.6%, valen+allV 64.3%, valen's mixed shelf 62.2%,
//     blood-berserker owning everything 66.2%, astral-archmage owning everything
//     62.8% - and three sit at the band edge and are not resolved by the data.
//
//  5. Three of the five being Valen pointed at valen-5, which deals 37 where
//     every other starter's fifth card deals its own strike. That 37 was measured
//     under 150 HP, 3 AP and a 5-card deck, and a 1 AP card dealing 37 is the
//     best AP rate in the game under the current rules. Re-measured, Valen is
//     level against the other starters at ANY value from 31 to 37 now, so the
//     help is no longer needed - but LOWERING it makes fairness worse, not
//     better: it costs Valen about 1.4 points of real strength while dropping its
//     power a full point, which is worth about 3.4, leaving it more undercharged
//     than before. So 37 stays, now for a different reason than it was set.
//
// WHERE THIS LEAVES IT
//
// Five collection shapes are charged 1 to 3 points light, worst 66.2%. All five
// are concentrated in high tiers or own the whole shelf, which is thousands of AC
// away for any current player. Closing them needs a model that can price
// hand-limited and AP-limited decks separately - sixteen Commons spends 9.2 of
// 10 AP over eight cards, eight Epics spends all 10 over five, and one number
// cannot describe both. That is a different model class, not another constant,
// and four attempts at constants have each been measured and rejected.

function powerOf(heroId: string, owned: Record<string, boolean>,
                 carried: BuffItem[] = []): number {
  const tv = turnValueOf(deckFor(heroId, owned));
  if (!(tv > 0)) return 0;
  // Items add a flat amount to a turn with no hand or AP cost to compete for,
  // so the same statistic reads them straight.
  const items = itemTurnValue(carried);
  const total = tv + items;
  return Math.max(0, Math.round(POWER_SCALE * Math.log(total / POWER_REFERENCE)));
}

// How far apart two players may be and still be called an even match.
//
// This used to open at 2 and widen by 1 every twenty seconds, then return 99
// after two minutes - at which point any gap at all was accepted. With power
// now measured, 99 is indefensible: the spread is 26 points across the 231
// loadouts a player can reach, so "99" paired the weakest against the strongest,
// for money, because somebody had waited.
//
// One point is ln(1.5)/3 of log-odds, so a real gap of 3 is exactly the 60%
// edge of the band fairness.mts enforces, and rounding to integers can hide
// half a point at each end. A CHARGED gap of 2 therefore guarantees the fight
// is inside 40-60%, and 3 does not. So the bracket is 2 and does not widen:
// there is no number of seconds that makes an uneven duel even.
//
// The cost is honest and deliberate - a player with nobody near their strength
// online waits, rather than being handed a duel they were going to lose. That
// is the trade asked for, at every stake rather than only the big ones.
const FAIR_GAP = 2;

function toleranceFor(_waitedMs: number): number {
  return FAIR_GAP;
}

// ---------------------------------------------------------------- PvP ----
// Every duel is player against player. The house opponent was removed: it
// decided outcomes with the house's own money on the table, which is a risk no
// rake is worth. The arena now earns from the registration fee and the cut it
// takes from each pot, and never from whether a player wins.
//
// A duel is stored from nobody's point of view: two symmetric seats, and whose
// turn it is. Each player is shown the board from their own seat, and is only
// ever sent their own hand.
//
// Nothing here rolls a damage number. Both seats deal exactly what the card
// says - a straight fight, with the house's cut coming out of the pot rather
// than out of the odds.
interface PvpSide {
  userId: string; nick: string; heroId: string;
  hp: number; armor: number; ap: number; poison: number;
  deck: string[]; hand: string[];
  // Buff items carried into this duel, and the turn each is usable again.
  // Older duels have neither; both default empty so a duel in flight when this
  // shipped simply has no items rather than failing to load.
  items?: string[]; readyOn?: number[];
  // Bonus damage banked by a rally or whetstone, spent on the next card played.
  empower?: number;
}
interface TossInfo {
  commit: string;              // SHA-256 of the seed, published up front
  caller: "a" | "b";           // who gets to call; the side called is worth nothing
  startedAt: number;           // epoch ms, for the 20s timeout
  clientSeed?: string;
  call?: "HEADS" | "TAILS";
  face?: "HEADS" | "TAILS";
  serverSeed?: string;         // written only at the reveal
  auto?: boolean;              // true when the timeout called on their behalf
}

interface PvpState {
  mode: "pvp";
  a: PvpSide; b: PvpSide;
  turn: "a" | "b";
  turnNo: number;
  log: string;
  // Older duels have neither field. They are treated as already playing, so a
  // duel in flight when this shipped is not stranded waiting for a toss.
  phase?: "awaiting_toss" | "playing";
  toss?: TossInfo;
}

const seatOf = (s: PvpState, uid: string): "a" | "b" | null =>
  s.a.userId === uid ? "a" : s.b.userId === uid ? "b" : null;

// The final board plus the viewer's own outcome, read back from the row. Both
// the loser polling a duel that ended on the opponent's turn and the request
// that loses a settle race need exactly this, so it lives in one place.
// deno-lint-ignore no-explicit-any
async function settledPvpView(sb: any, duelId: string, uid: string) {
  const { data: row } = await sb.from("duel_sessions")
    .select("id, stake, result, payout, seq, state").eq("id", duelId).maybeSingle();
  if (!row) return null;
  const fin = row.state as PvpState;
  if (!seatOf(fin, uid)) return null;
  const iWon = String(row.result ?? "").replace("WINNER:", "") === uid;
  const paid = Number(row.payout ?? 0);
  const st = Number(row.stake);
  return {
    ...pvpPublicState(fin, row.id, row.seq, st, uid),
    finished: true,
    result: iWon ? "VICTORY" : "DEFEAT",
    byOpponent: !iWon,
    payout: iWon ? paid : 0,
    netGain: iWon ? paid - st : -st,
  };
}

function pvpPublicState(s: PvpState, duelId: string, seq: number, stake: number, uid: string) {
  const seat = seatOf(s, uid);
  const me  = seat === "b" ? s.b : s.a;
  const foe = seat === "b" ? s.a : s.b;
  return {
    duelId, seq, stake, mode: "pvp" as const,
    heroId: me.heroId, enemyHeroId: foe.heroId, opponent: foe.nick,
    playerHp: me.hp, playerMaxHp: MAX_HP, playerArmor: me.armor,
    playerAp: me.ap, playerPoison: me.poison,
    enemyHp: foe.hp, enemyMaxHp: MAX_HP, enemyArmor: foe.armor,
    enemyPoison: foe.poison,
    hand: me.hand,                 // never the opponent's
    enemyHandCount: foe.hand.length,
    // Items are shown for BOTH sides. A hand is secret because it is a
    // decision not yet taken; a carried item is a standing capability, and
    // hiding it would only mean the player guesses at what the board already
    // knows. Each carries whether it is ready and how many turns until it is.
    items: itemsView(me, s.turnNo),
    enemyItems: itemsView(foe, s.turnNo),
    myEmpower: me.empower ?? 0,
    enemyEmpower: foe.empower ?? 0,
    turn: s.turnNo, log: s.log,
    myTurn: s.phase === "awaiting_toss" ? false : seat === s.turn,
    phase: s.phase ?? "playing",
    toss: tossView(s, seat),
  };
}

// What a side's items look like from outside: what they do, and when they can
// be used again. readyIn is in turns, 0 meaning now.
function itemsView(side: PvpSide, turnNo: number) {
  const ids = side.items ?? [];
  const ready = side.readyOn ?? [];
  return ids.map((id, i) => {
    const it = ITEM_BY_ID[id];
    if (!it) return null;
    const readyOn = ready[i] ?? 0;
    return {
      id: it.id, name: it.name, kind: it.kind, tier: it.tier, rank: it.rank,
      cooldown: it.cooldown,
      heal: it.heal, armor: it.armor, damage: it.damage, empower: it.empower,
      ap: it.ap, draw: it.draw, purge: it.purge,
      ready: turnNo >= readyOn,
      readyIn: Math.max(0, readyOn - turnNo),
    };
  }).filter((x) => x !== null);
}

// Before the reveal this hands out the commit and nothing else - the same
// discipline that keeps a hand private. Afterwards it hands out everything
// needed to check the result without our help.
function tossView(s: PvpState, seat: "a" | "b" | null) {
  const t = s.toss;
  if (!t) return null;
  const pending = s.phase === "awaiting_toss";
  const callerNick = t.caller === "a" ? s.a.nick : s.b.nick;
  if (pending) {
    const left = TOSS_SECONDS - Math.floor((Date.now() - t.startedAt) / 1000);
    return {
      pending: true,
      commit: t.commit,
      callerIsMe: seat === t.caller,
      callerNick,
      secondsLeft: Math.max(0, left),
    };
  }
  const firstSeat = s.turn;
  return {
    pending: false,
    commit: t.commit,
    serverSeed: t.serverSeed ?? null,
    clientSeed: t.clientSeed ?? null,
    call: t.call ?? null,
    face: t.face ?? null,
    auto: Boolean(t.auto),
    callerNick,
    callerWon: t.call === t.face,
    firstNick: firstSeat === "a" ? s.a.nick : s.b.nick,
    firstIsMe: seat === firstSeat,
    verify: "HMAC_SHA256(serverSeed, clientSeed + ':' + duelId), first byte even = HEADS",
  };
}

// Resolve the toss with a conditional update out of awaiting_toss, the same
// claim-first shape the money queues use. Two polls racing each other, or a
// call racing its own timeout, cannot both decide it: whoever flips the phase
// owns the result and the loser simply re-reads what is now there.
// deno-lint-ignore no-explicit-any
async function resolveToss(sb: any, duelId: string, ps: PvpState, seq: number,
                           call: "HEADS" | "TAILS", clientSeed: string, auto: boolean) {
  const t = ps.toss;
  if (!t) return null;

  const { data: secret } = await sb.from("duel_toss_secrets")
    .select("server_seed").eq("duel_id", duelId).maybeSingle();
  if (!secret?.server_seed) return null;

  const face = await tossFace(secret.server_seed, clientSeed, duelId) as "HEADS" | "TAILS";
  const callerWins = face === call;
  const firstSeat: "a" | "b" = callerWins ? t.caller : (t.caller === "a" ? "b" : "a");
  const firstNick = firstSeat === "a" ? ps.a.nick : ps.b.nick;

  const next: PvpState = {
    ...ps,
    turn: firstSeat,
    phase: "playing",
    log: `${auto ? "No call in time, so HEADS was called" : `${t.caller === "a" ? ps.a.nick : ps.b.nick} called ${call}`}` +
         ` - the coin came up ${face}. ${firstNick} moves first.`,
    toss: { ...t, call, clientSeed, face, serverSeed: secret.server_seed, auto },
  };

  const { data: claimed } = await sb.from("duel_sessions")
    .update({
      state: next,
      seq: seq + 1,
      turn_user_id: firstSeat === "a" ? ps.a.userId : ps.b.userId,
      toss_call: call, toss_client_seed: clientSeed, toss_face: face,
      toss_server_seed: secret.server_seed,
      toss_called_at: new Date().toISOString(), toss_auto: auto,
      last_action_at: new Date().toISOString(),
    })
    .eq("id", duelId)
    .filter("state->>phase", "eq", "awaiting_toss")
    .select("id");

  if (!claimed?.length) return null;   // someone else resolved it first
  return { next, seq: seq + 1 };
}

function newSide(userId: string, nick: string, heroId: string,
                 owned: Record<string, boolean>, items: BuffItem[] = []): PvpSide {
  const deck = deckFor(heroId, owned);
  return { userId, nick, heroId, hp: MAX_HP, armor: 0, ap: AP_PER_TURN, poison: 0,
           deck, hand: deal(deck),
           // Items are fixed at pairing, like the deck, so a player cannot swap
           // one in mid-duel. readyOn is the turn number each becomes usable
           // again; 0 means ready now.
           items: items.map((it) => it.id), readyOn: items.map(() => 0), empower: 0 };
}

// Pays the winner out of BOTH stakes, less the fee on one wager: 1.9x the
// stake. Every peso paid out comes from the other player, never from the house.
// Settles once, by conditional update, however many clients ask.
// deno-lint-ignore no-explicit-any
async function settlePvp(sb: any, duel: any, winnerSeat: "a" | "b", reason: string) {
  const s = duel.state as PvpState;
  const stake = Number(duel.stake);
  const payout = payoutFor(stake);
  const winner = winnerSeat === "a" ? s.a : s.b;
  const loser  = winnerSeat === "a" ? s.b : s.a;

  const { data: upd, error: updErr } = await sb.from("duel_sessions")
    .update({ status: "settled", result: `WINNER:${winner.userId}`, payout,
              settled_at: new Date().toISOString(), state: s })
    .eq("id", duel.id).eq("status", "active").select("id");

  // A write that FAILED must never be reported to the player as a win: that is
  // how a duel ends with both stakes taken and nobody paid. Only "no rows" is
  // benign - it means another request settled this duel a moment earlier.
  if (updErr) throw new Error(`PvP settle write failed: ${updErr.message}`);
  if (!upd?.length) return null;

  const { data: bal } = await sb.rpc("apply_wallet_delta", {
    p_user_id: winner.userId, p_delta: payout,
    p_reason: `Ranked Duel won vs ${loser.nick} (${reason})`, p_type: "CREDIT",
  });

  const { data: wp } = await sb.from("profiles")
    .select("wins, xp").eq("user_id", winner.userId).maybeSingle();
  await sb.from("profiles")
    .update({ wins: Number(wp?.wins ?? 0) + 1, xp: Number(wp?.xp ?? 0) + 100 })
    .eq("user_id", winner.userId);

  const now = new Date();
  await sb.from("battle_history").insert([
    { user_id: winner.userId, player_name: winner.nick, opponent: loser.nick,
      result: "VICTORY", wager: stake, bet: stake, post_balance: bal?.[0]?.post_balance,
      date: now.toISOString().split("T")[0], time: now.toTimeString().slice(0, 8) },
    { user_id: loser.userId, player_name: loser.nick, opponent: winner.nick,
      result: "DEFEAT", wager: stake, bet: stake,
      date: now.toISOString().split("T")[0], time: now.toTimeString().slice(0, 8) },
  ]);

  return { winnerUserId: winner.userId, payout, stake };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const sb = db();
  const { data: authData } = await sb.auth.getUser(token);
  if (!authData?.user) return json({ error: "Not signed in" }, 401);
  const uid = authData.user.id;

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
  const action = String(body.action ?? "");

  const { data: profile } = await sb.from("profiles")
    .select("user_id, email, nickname, wallet, wins, xp, approved, frozen, active_hero, unlocked_heroes, unlocked_skills, equipped_skills, owned_items, carried_items")
    .eq("user_id", uid).maybeSingle();

  if (!profile) return json({ error: "No profile" }, 403);
  if (profile.frozen) return json({ error: "Account is frozen" }, 403);
  if (!profile.approved) return json({ error: "Account is not approved yet" }, 403);

  // ---- PvP matchmaking ----------------------------------------------------
  // Nothing is staked while a player waits: the two debits happen at the
  // moment a pair is actually formed, so a long wait never locks up money.
  if (action === "findMatch" || action === "pollMatch" || action === "cancelSearch") {
    if (action === "cancelSearch") {
      await sb.from("matchmaking_queue").delete().eq("user_id", uid).eq("status", "waiting");
      return json({ cancelled: true });
    }

    if (action === "pollMatch") {
      const { data: mine } = await sb.from("matchmaking_queue")
        .select("status, duel_id").eq("user_id", uid).maybeSingle();
      if (!mine) return json({ waiting: false, matched: false });
      if (mine.status === "matched" && mine.duel_id) {
        await sb.from("matchmaking_queue").delete().eq("user_id", uid);
        return json({ matched: true, duelId: mine.duel_id });
      }
      return json({ waiting: true, matched: false });
    }

    // ---- findMatch
    const stake = Number(body.stake);
    if (!ALLOWED_STAKES.includes(stake)) return json({ error: "Invalid stake" }, 400);
    if (Number(profile.wallet) < stake) return json({ error: "Insufficient balance" }, 400);

    const myRoster: string[] = Array.isArray(profile.unlocked_heroes) ? profile.unlocked_heroes : [];
    if (myRoster.length === 0 || !profile.active_hero || !myRoster.includes(profile.active_hero)) {
      return json({ error: "Choose your champion before entering the arena" }, 403);
    }

    await sb.rpc("expire_stale_duels");

    const myHero = profile.active_hero;
    const myNick = profile.nickname ?? "Challenger";
    const owned = (profile.unlocked_skills ?? {}) as Record<string, boolean>;
    // Power is the whole collection now, because the whole collection is in
    // the deck - plus whatever items are carried, which add to a turn without
    // being in the deck at all.
    const myItems = carriedItemsFor(
      (profile.owned_items ?? {}) as Record<string, boolean>, profile.carried_items);
    const myPower = powerOf(myHero, owned, myItems);

    // Everyone waiting at this stake, oldest first, and then the first one
    // close enough in power to be a fair fight. The bracket used is the WIDER
    // of the two: whoever has waited longer has already accepted a rougher
    // match, and it would be unfair to make them keep waiting because the
    // player who just arrived is still being fussy.
    const { data: pool } = await sb.from("matchmaking_queue")
      .select("id, user_id, player_nickname, hero, power, created_at")
      .eq("status", "waiting").eq("stake", stake).neq("user_id", uid)
      .order("created_at", { ascending: true }).limit(20);

    const now = Date.now();
    const waiting = (pool ?? []).find((row) => {
      const theirWait = now - new Date(row.created_at as string).getTime();
      const bracket = Math.max(toleranceFor(0), toleranceFor(theirWait));
      return Math.abs(Number(row.power ?? 0) - myPower) <= bracket;
    });

    if (waiting?.user_id) {
      // Claim them. The conditional update means only one caller can win this
      // row, so two players arriving at once cannot both pair with a third.
      const { data: claimed } = await sb.from("matchmaking_queue")
        .update({ status: "matching" })
        .eq("id", waiting.id).eq("status", "waiting").select("id");

      if (claimed?.length) {
        const { data: foe } = await sb.from("profiles")
          .select("user_id, nickname, wallet, active_hero, unlocked_skills, owned_items, carried_items")
          .eq("user_id", waiting.user_id).maybeSingle();

        const foeOwned = (foe?.unlocked_skills ?? {}) as Record<string, boolean>;
        const foeHero = foe?.active_hero ?? waiting.hero ?? "pyra";
        const foeItems = carriedItemsFor(
          (foe?.owned_items ?? {}) as Record<string, boolean>, foe?.carried_items);

        // They may have spent their balance while waiting. Drop them and let
        // the caller search again rather than pairing into a duel that cannot
        // be funded.
        if (!foe || Number(foe.wallet) < stake) {
          await sb.from("matchmaking_queue").delete().eq("id", waiting.id);
          return json({ waiting: false, retry: true });
        }

        const iAmA = rnd(2) === 0;
        const meSide  = newSide(uid, myNick, myHero, owned, myItems);
        const foeSide = newSide(foe.user_id, foe.nickname ?? "Challenger", foeHero, foeOwned, foeItems);

        // Draw the seed and publish only its hash. Turn order is no longer
        // decided here at all - it comes out of the toss, after one of them
        // has called a side.
        const serverSeed = randomHex(32);
        const tossCommit = await sha256Hex(serverSeed);

        const pvp: PvpState = {
          mode: "pvp",
          a: iAmA ? meSide : foeSide,
          b: iAmA ? foeSide : meSide,
          turn: "a",                      // placeholder; the toss sets this
          turnNo: 1,
          log: "Opponent found. Coin toss to decide who moves first.",
          phase: "awaiting_toss",
          toss: { commit: tossCommit, caller: "a", startedAt: Date.now() },
        };

        // Insert first: the one-active-duel trigger is what stops either side
        // being pulled into two duels at once, and it is cheaper to undo an
        // insert than to refund two debits.
        const { data: duelRow, error: duelErr } = await sb.from("duel_sessions")
          .insert([{ user_id: pvp.a.userId, opponent_user_id: pvp.b.userId,
                     mode: "pvp", stake, opponent: foe.nickname,
                     turn_user_id: null,          // nobody is up until the toss lands
                     toss_commit: tossCommit,
                     toss_caller: pvp.a.userId,
                     state: pvp, seq: 1 }])
          .select("id").single();

        if (duelErr || !duelRow) {
          await sb.from("matchmaking_queue").delete().eq("id", waiting.id);
          return json({ waiting: false, retry: true });
        }

        // The seed goes in a table with no policies, keyed to the duel. If it
        // cannot be stored there is nothing to reveal later, so the duel is
        // undone rather than started on a promise we cannot keep.
        const { error: seedErr } = await sb.from("duel_toss_secrets")
          .insert([{ duel_id: duelRow.id, server_seed: serverSeed }]);
        if (seedErr) {
          await sb.from("duel_sessions").delete().eq("id", duelRow.id);
          await sb.from("matchmaking_queue").delete().eq("id", waiting.id);
          return json({ waiting: false, retry: true });
        }

        const debit = async (who: string, nick: string) => await sb.rpc("apply_wallet_delta", {
          p_user_id: who, p_delta: -stake,
          p_reason: `Ranked Duel wager escrowed (\u20b1${stake} vs ${nick})`, p_type: "DEBIT",
        });

        const { error: e1 } = await debit(foe.user_id, myNick);
        if (e1) {
          await sb.from("duel_sessions").delete().eq("id", duelRow.id);
          await sb.from("matchmaking_queue").delete().eq("id", waiting.id);
          return json({ waiting: false, retry: true });
        }
        const { data: myBal, error: e2 } = await debit(uid, foe.nickname ?? "Challenger");
        if (e2) {
          // Put the opponent's stake back and leave them queued to try again.
          await sb.rpc("apply_wallet_delta", {
            p_user_id: foe.user_id, p_delta: stake,
            p_reason: "Ranked Duel wager refunded (pairing failed)", p_type: "CREDIT",
          });
          await sb.from("duel_sessions").delete().eq("id", duelRow.id);
          await sb.from("matchmaking_queue").update({ status: "waiting" }).eq("id", waiting.id);
          return json({ error: e2.message }, 400);
        }

        // Stamp their row so their next poll finds the duel.
        await sb.from("matchmaking_queue")
          .update({ status: "matched", duel_id: duelRow.id, opponent_nickname: myNick })
          .eq("id", waiting.id);
        await sb.from("matchmaking_queue").delete().eq("user_id", uid);

        return json({ matched: true, duelId: duelRow.id, stake,
                      opponent: foe.nickname, balance: myBal?.[0]?.post_balance });
      }
    }

    // Nobody to pair with: take a place in the queue.
    await sb.from("matchmaking_queue").delete().eq("user_id", uid);
    await sb.from("matchmaking_queue").insert([{
      user_id: uid, player_email: profile.email, player_nickname: myNick,
      stake, hero: myHero, power: myPower, status: "waiting",
    }]);
    return json({ waiting: true, matched: false, power: myPower });
  }

  // Anyone still running the old page will ask for a house duel after its
  // twenty-second search. Without this the request falls through to the duel
  // lookup below, finds no duelId and comes back "Duel not found", which tells
  // them nothing. Say what actually happened.
  if (action === "escrow") {
    return json({ error: "House duels have been retired - every duel is now against " +
                         "another player. Please refresh the page to continue." }, 410);
  }

  // A duel outlives the page that started it. Both stakes are escrowed the
  // moment a pair is formed, so a player who reloads, drops their connection
  // or closes the tab still has money on a live board - and the browser kept
  // no duel id, because it was only ever held in a variable. Nothing was left
  // asking the server about that duel.
  //
  // That is how the rehearsal stranded one: the coin toss only resolves when
  // some poll arrives past its deadline, and after a reload no poll was
  // coming. The duel sat in awaiting_toss with both wagers held until
  // expire_stale_duels swept it.
  //
  // This hands back only what is needed to re-enter - the id and the stake.
  // `start` does the rest, including resolving a toss whose deadline has
  // passed, so none of that logic is duplicated here. The row itself is never
  // returned: it holds BOTH hands, which is why no policy lets a player read
  // it and why every board a player sees is built by pvpPublicState.
  if (action === "activeDuel") {
    const { data: rows } = await sb.from("duel_sessions")
      .select("id, stake, state, mode")
      .eq("status", "active")
      .or(`user_id.eq.${uid},opponent_user_id.eq.${uid}`)
      .order("created_at", { ascending: false })
      .limit(1);
    const row = rows?.[0];
    if (!row || row.mode !== "pvp") return json({ duel: null });
    // Belt and braces: never hand back a duel the caller is not seated in.
    if (!seatOf(row.state as PvpState, uid)) return json({ duel: null });
    return json({ duel: { duelId: row.id, stake: Number(row.stake) } });
  }

  // Everything past this point needs a duel to act on, so an action that is
  // not one of these is a bad request, not a missing duel.
  if (!["start", "getState", "surrender", "playCard", "endTurn", "tossCall", "useItem"].includes(action)) {
    return json({ error: `Unknown action: ${action}` }, 400);
  }

  const { data: duel } = await sb.from("duel_sessions")
    .select("id, stake, status, opponent, state, seq, mode, opponent_user_id, turn_user_id")
    .eq("id", String(body.duelId ?? ""))
    .or(`user_id.eq.${uid},opponent_user_id.eq.${uid}`).maybeSingle();

  if (!duel) return json({ error: "Duel not found" }, 404);

  // A settled PvP duel still has one player waiting on it: the loser is
  // polling getState when their opponent lands the killing blow, and the duel
  // is no longer active by the time that poll arrives. Hand them the final
  // board and the result instead of "already finished", or they would sit in
  // the arena forever never learning they lost.
  if (duel.status !== "active") {
    if (duel.mode === "pvp" && (action === "getState" || action === "start")) {
      const view = await settledPvpView(sb, duel.id, uid);
      if (view) return json(view);
      return json({ error: "Not your duel" }, 403);
    }
    return json({ error: "Duel already finished" }, 409);
  }

  const stake = Number(duel.stake);

  if (duel.mode === "pvp") {
    let ps = duel.state as PvpState;
    let seq = duel.seq;
    const seat = seatOf(ps, uid);
    if (!seat) return json({ error: "Not your duel" }, 403);
    const me  = seat === "a" ? ps.a : ps.b;
    const foe = seat === "a" ? ps.b : ps.a;
    const foeSeat: "a" | "b" = seat === "a" ? "b" : "a";

    const sendState = (extra: Record<string, unknown> = {}) =>
      json({ ...pvpPublicState(ps, duel.id, seq, stake, uid), ...extra });

    // Whoever lost the race to resolve the toss needs the result that is now
    // on the row, not the stale copy they arrived with.
    const reread = async () => {
      const { data: fresh } = await sb.from("duel_sessions")
        .select("state, seq").eq("id", duel.id).maybeSingle();
      if (fresh) { ps = fresh.state as PvpState; seq = fresh.seq; }
    };

    // ---- the coin toss -------------------------------------------------
    // Duels created before this shipped have no phase and are already playing,
    // so they fall straight past this block.
    if ((ps.phase ?? "playing") === "awaiting_toss" && ps.toss) {
      const t = ps.toss;
      const expired = Date.now() - t.startedAt > TOSS_SECONDS * 1000;

      if (action === "tossCall") {
        if (seat !== t.caller) return json({ error: "Your opponent is calling this one" }, 403);
        const call = String(body.call ?? "").toUpperCase();
        if (call !== "HEADS" && call !== "TAILS") {
          return json({ error: "Call HEADS or TAILS" }, 400);
        }
        // The client brings its own entropy. It cannot aim with it - the seed
        // it would need is still secret - but it means neither side alone
        // decided the outcome.
        const cs = String(body.clientSeed ?? "");
        if (!/^[0-9a-fA-F]{16,64}$/.test(cs)) {
          return json({ error: "clientSeed must be 16-64 hex characters" }, 400);
        }
        const out = await resolveToss(sb, duel.id, ps, seq, call as "HEADS" | "TAILS", cs.toLowerCase(), false);
        if (out) { ps = out.next; seq = out.seq; } else { await reread(); }
        return sendState();
      }

      // Both stakes are escrowed before the toss, so a caller who walks away
      // must not strand them. Any poll past the deadline calls HEADS on their
      // behalf and starts the duel. The result stays just as checkable - only
      // the choice of side was made for them, and that is worth nothing.
      if (expired && (action === "getState" || action === "start")) {
        const out = await resolveToss(sb, duel.id, ps, seq, "HEADS", randomHex(16), true);
        if (out) { ps = out.next; seq = out.seq; } else { await reread(); }
        return sendState();
      }

      if (action === "playCard" || action === "endTurn" || action === "surrender" || action === "useItem") {
        return json({ error: "The coin has not landed yet" }, 409);
      }
    } else if (action === "tossCall") {
      return json({ error: "This toss has already been called" }, 409);
    }

    if (action === "start" || action === "getState") return sendState();

    if (action === "surrender") {
      const out = await settlePvp(sb, duel, foeSeat, "opponent surrendered");
      if (!out) {
        const view = await settledPvpView(sb, duel.id, uid);
        return view ? json(view) : json({ error: "Duel already finished" }, 409);
      }
      return sendState({ finished: true, result: "DEFEAT", payout: 0, netGain: -stake });
    }

    // Acting out of turn is refused outright: the board only ever moves on
    // the move of whoever the server says is up.
    if (action === "playCard" || action === "endTurn" || action === "useItem") {
      if (ps.turn !== seat) return json({ error: "It is not your turn" }, 409);

      const clientSeq = Number(body.seq ?? -1);
      if (clientSeq !== duel.seq) {
        return json({ error: "Out of sync",
                      resync: pvpPublicState(ps, duel.id, duel.seq, stake, uid) }, 409);
      }
    }

    // ---- use a carried item --------------------------------------------
    // Every number an item applies is applied HERE. The panel shows what an
    // item does, but it is a label on a server decision - a client that claimed
    // to have healed itself would be claiming to have changed the duel.
    if (action === "useItem") {
      const slot = Number(body.slot);
      const mine = me.items ?? [];
      if (!Number.isInteger(slot) || slot < 0 || slot >= mine.length) {
        return json({ error: "No such item" }, 400);
      }
      const it = ITEM_BY_ID[mine[slot]];
      if (!it) return json({ error: "Unknown item" }, 400);

      const ready = me.readyOn ?? mine.map(() => 0);
      if (ps.turnNo < (ready[slot] ?? 0)) {
        return json({ error: `${it.name} is not ready for ${(ready[slot] ?? 0) - ps.turnNo} more turn(s)` }, 409);
      }

      let msg = `${me.nick} used ${it.name}. `;
      if (it.heal)   { const before = me.hp; me.hp = Math.min(MAX_HP, me.hp + it.heal); msg += `Restored ${me.hp - before} HP. `; }
      if (it.armor)  { me.armor += it.armor; msg += `Gained ${it.armor} armor. `; }
      if (it.ap)     { me.ap += it.ap; msg += `Gained ${it.ap} AP. `; }
      if (it.empower) { me.empower = (me.empower ?? 0) + it.empower; msg += `Banked ${it.empower} damage for the next strike. `; }
      if (it.purge)  {
        // Clears what is burning now. The healing attached to it is paid above,
        // which is where most of a purge's value actually sits.
        if (me.poison > 0) { msg += `Cleansed ${me.poison} burn/poison. `; me.poison = 0; }
        else msg += "Nothing to cleanse. ";
      }
      if (it.draw)   {
        const extra = drawExtra(me.deck, it.draw);
        me.hand.push(...extra);
        msg += `Drew ${extra.length} card(s). `;
      }
      if (it.damage) {
        const r = hit(it.damage, foe.armor);
        foe.armor = r.armor;
        foe.hp = Math.max(0, foe.hp - r.dmg);
        msg += `Dealt ${r.dmg} damage. `;
      }

      const nextReady = mine.map((_, i) => (i === slot ? ps.turnNo + it.cooldown : (ready[i] ?? 0)));
      if (seat === "a") ps.a.readyOn = nextReady; else ps.b.readyOn = nextReady;
      ps.log = msg;

      // An item that deals damage can finish a duel, so it settles exactly as a
      // card does - including losing the settle race.
      if (foe.hp <= 0) {
        const out = await settlePvp(sb, duel, seat, `finished them with ${it.name}`);
        if (!out) {
          const view = await settledPvpView(sb, duel.id, uid);
          return view ? json(view) : json({ error: "Duel already finished" }, 409);
        }
        return sendState({ finished: true, result: "VICTORY",
                           payout: out.payout, netGain: out.payout - stake });
      }

      await sb.from("duel_sessions")
        .update({ state: ps, seq: duel.seq + 1, last_action_at: new Date().toISOString() })
        .eq("id", duel.id);
      return json(pvpPublicState(ps, duel.id, duel.seq + 1, stake, uid));
    }

    if (action === "playCard") {
      const idx = Number(body.handIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx >= me.hand.length) {
        return json({ error: "No such card in hand" }, 400);
      }
      const card = CARDS[me.hand[idx]];
      if (!card) return json({ error: "Unknown card" }, 400);
      if (me.ap < card.ap) return json({ error: "Not enough Action Points" }, 400);

      me.ap -= card.ap;
      let msg = `${me.nick} played ${card.name}! `;
      if (card.damage) {
        // Bonus damage banked by an item rides on the next DAMAGING card, and
        // is spent whether or not it kills. It is not applied to a pure guard,
        // which would waste it on a card that deals nothing.
        const banked = me.empower ?? 0;
        if (banked > 0) { me.empower = 0; msg += `Unleashed ${banked} banked damage. `; }
        const r = hit(card.damage + banked, foe.armor);
        foe.armor = r.armor;
        foe.hp = Math.max(0, foe.hp - r.dmg);
        msg += `Dealt ${r.dmg} damage. `;
      }
      if (card.armor)  { me.armor += card.armor; msg += `Gained ${card.armor} armor. `; }
      if (card.heal)   { me.hp = Math.min(MAX_HP, me.hp + card.heal); msg += `Restored ${card.heal} HP. `; }
      if (card.poison) { foe.poison += card.poison; msg += `Applied ${card.poison} burn/poison. `; }
      me.hand.splice(idx, 1);
      ps.log = msg;

      if (foe.hp <= 0) {
        const out = await settlePvp(sb, duel, seat, "opponent defeated");
        if (!out) {
          // Lost the race: whoever settled it first decided the outcome.
          const view = await settledPvpView(sb, duel.id, uid);
          return view ? json(view) : json({ error: "Duel already finished" }, 409);
        }
        return sendState({ finished: true, result: "VICTORY",
                           payout: out.payout, netGain: out.payout - stake });
      }

      await sb.from("duel_sessions")
        .update({ state: ps, seq: duel.seq + 1, last_action_at: new Date().toISOString() })
        .eq("id", duel.id);
      return json(pvpPublicState(ps, duel.id, duel.seq + 1, stake, uid));
    }

    if (action === "endTurn") {
      let msg = "";
      // The burn I put on them lands as I hand the turn over; theirs lands
      // when they hand it back, so each side's poison ticks once a round.
      if (foe.poison > 0) {
        foe.hp = Math.max(0, foe.hp - foe.poison);
        msg += `Burn/poison dealt ${foe.poison} to ${foe.nick}. `;
        foe.poison = Math.max(0, foe.poison - 2);
      }
      if (foe.hp <= 0) {
        ps.log = msg;
        const out = await settlePvp(sb, duel, seat, "burn finished them");
        if (!out) {
          // Lost the race: whoever settled it first decided the outcome.
          const view = await settledPvpView(sb, duel.id, uid);
          return view ? json(view) : json({ error: "Duel already finished" }, 409);
        }
        return sendState({ finished: true, result: "VICTORY",
                           payout: out.payout, netGain: out.payout - stake });
      }

      ps.turn = foeSeat;
      ps.turnNo += 1;
      foe.ap = AP_PER_TURN;
      foe.hand = deal(foe.deck);
      ps.log = `${msg}${me.nick} ended their turn. ${foe.nick} is up.`;

      await sb.from("duel_sessions")
        .update({ state: ps, seq: duel.seq + 1,
                  turn_user_id: foe.userId,
                  last_action_at: new Date().toISOString() })
        .eq("id", duel.id);
      return json(pvpPublicState(ps, duel.id, duel.seq + 1, stake, uid));
    }

    return json({ error: `Unknown action: ${action}` }, 400);
  }

  return json({ error: `Unknown action: ${action}` }, 400);
});
