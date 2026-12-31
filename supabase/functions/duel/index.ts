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
const MAX_HP = 150;
const AP_PER_TURN = 3;
const HAND_SIZE = 4;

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
// The paid skills are generated from those same base numbers, so the shop
// ladder cannot invert and a paid skill is never a downgrade. Their ceiling is
// the 150 HP pool: base burst already reaches 137 at the top of the ladder, so
// a 3-AP paid skill can add only a few points of damage before it one-shots
// from full health. Four of them sit pinned at that cap.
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

// count, AP and price a tier. The damage multiple is set against AP, because
// AP is what really gates a card - a 3 AP skill is the whole turn.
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
  { key: "I",   rank: "COMMON",    count: 30, ap: 1, mult: 1.00, price:  100 },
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
// below 35% HP and armour absorbs once, so neither buys back the turn the lost
// damage would have ended the duel in.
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
      const budget = Math.round(strike * t.ap * t.mult);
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

// How many bought skills a player may take into one duel.
//
// deckFor builds the deck as the base four plus whatever is passed to it, and
// deal draws four cards at random from the whole of it, so every extra card
// thins the odds on the ones that matter. At two skills a given card reaches
// your hand 66.7% of the time; at ten, 28.6%; at a hundred, 3.8%. Measured
// head to head, buying a second skill already costs about two points of win
// rate - clearly negative for titan, chrono, valkyrie, void and astral -
// because the cheap card dilutes the draw on the dear one.
//
// Two is deliberately the most anybody owns today, so nothing changes for a
// current player: equipping defaults to everything they have. What it adds is
// the ability to bring FEWER - one strong skill in a five-card deck draws at
// 80% where two in a six-card deck draw at 67% each - which turns the shop
// from "buy a card you cannot refuse to draw" into a choice.
//
// Raising this is not a free parameter. Each slot widens the loadout space the
// power table has to cover, and the table is what keeps the bracket honest, so
// a new slot means a new calibration run before it ships.
const EQUIP_SLOTS = 2;

// Which of a hero's bought skills this player is actually bringing.
//
// An absent or malformed entry means "bring everything you own", which is what
// every player does today. An entry that is present but empty means they chose
// to bring nothing, and that is a legitimate choice: the base four alone draw
// at 100%. Anything they do not own is dropped rather than trusted, so a
// tampered list cannot equip a skill that was never paid for, and the list is
// cut to EQUIP_SLOTS so it cannot be used to stuff a deck either.
function equippedFor(
  heroId: string,
  owned: Record<string, boolean>,
  equipped: Record<string, unknown>,
): Record<string, boolean> {
  const shop = HERO_SHOP[heroId] ?? [];
  const ownedHere = shop.filter((id) => owned && owned[id]);
  const chosen = equipped ? equipped[heroId] : undefined;
  let list: string[];
  if (Array.isArray(chosen)) {
    list = chosen.filter((id): id is string => typeof id === "string" && ownedHere.includes(id));
  } else {
    // No choice made yet, so carry the BEST owned rather than the first.
    //
    // HERO_SHOP is in catalogue order, which is cheapest first, so taking the
    // first two would hand a player who owns fifty skills their two oldest
    // Commons and leave the Mythic they just paid 2,000 AC for on the shelf
    // until they happened to find the equip screen. Sorted by tier, buying
    // something better takes effect the moment it is bought, which is what a
    // buyer expects and what the price implies.
    list = ownedHere.slice().sort((a, b) =>
      (TIER_ORDER[tierOfSkill(b) ?? "I"] ?? 0) - (TIER_ORDER[tierOfSkill(a) ?? "I"] ?? 0));
  }
  const out: Record<string, boolean> = {};
  for (const id of list.slice(0, EQUIP_SLOTS)) out[String(id)] = true;
  return out;
}

function deckFor(heroId: string, owned: Record<string, boolean>): string[] {
  const deck = [...(HERO_BASE[heroId] ?? HERO_BASE["pyra"])];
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

// Armour absorbs damage first, exactly as the UI shows. Nothing in this engine
// bypasses it, which is why no card text claims to.
function hit(dmg: number, armor: number) {
  if (armor >= dmg) return { dmg: 0, armor: armor - dmg };
  return { dmg: dmg - armor, armor: 0 };
}

// HERO_BASE is ordered weakest to strongest, so a hero's index is its tier.
const HERO_LADDER = Object.keys(HERO_BASE);

// How strong a loadout actually is, measured rather than reasoned about.
//
// This used to be a formula: a rung on the hero ladder cost 2 power, a bought
// shop skill cost 3. Both numbers were argued for in a comment and neither was
// ever measured. tools/duel-sim/fairness.mts says what that cost players. At
// the opening bracket, where the matchmaker calls two people evenly matched:
//
//   pyra+2  (owns the 150 AC skill)  won 20.1% of its duels
//   valen+3 (owns the 500 AC skill)  won 66.0%
//
// Both were charged the same +3. One buyer was overcharged into a bracket they
// lose in, the other undercharged into one they dominate, and in an arena
// where every duel carries a wager that is money moved by the pairing rule
// rather than by the cards.
//
// The numbers below come from tools/duel-sim/calibrate.mts, which plays every
// reachable loadout against every other and fits a Bradley-Terry strength
// rating to 285,000 duels. The scale is pinned to the band fairness.mts
// enforces: 60% is a 1.5x strength ratio, so one point is ln(1.5)/3 and a
// charged gap of 2 cannot hide more than ln(1.5) of real difference once
// rounding is allowed for. That is what makes the bracket mean something.
//
// Two things the measurement showed that a formula could not say:
//
//   * the true spread is 32 points where the formula used 20, and a starter
//     sits ~17 points below Storm Knight where the formula said 2 - which is
//     exactly why the opening bracket was pairing them
//   * strength is NOT additive. valen measures +12 for the cheap skill and
//     +20 for the dear one but +19 for both, not +32, because a second skill
//     competes with the first for the four slots a hand has. So this is a
//     table of loadouts, not a sum of weights.
//
// Recalibrated in December for the 5-card base deck. deal() draws 4, so a
// 4-card deck drew itself whole every turn and a 5-card one draws 4 of 5: every
// base card fell from certain to 80%, which moved every number in this table.
// The spread widened from 22 points to 22 with the floor reset to 0, and the
// mean value of a bought skill came out at 3.3 rather than 4.6.
//
// valen+0 is listed at 0 rather than the 3 its global rating fits - the third
// time this hero has needed it, and for the same reason every time. The fit is Bradley-Terry,
// which assumes one number can describe a loadout against every opponent, and
// valen breaks that assumption: no burn, and armour where the others heal,
// which holds up better against the ranked field than against its fellow
// starters. Swept directly against pyra, sylph and nyx at 4,000 duels a
// pairing, valen wins 50.6%. Charging it the fitted 3 against their 0 would put
// it outside the bracket of 2 from the only opponents it can actually meet, so
// a new Valen player could not duel a new Pyra player - the precise failure the
// bracket exists to prevent. Within the bracket valen meets only those three
// and the two cheapest first purchases, and fairness.mts checks every one of
// those pairings rather than taking this on trust.
//
// A hundred skills a hero cannot be tabulated by identity: with 95 on sale and
// 2 slots the reachable loadouts are C(95,2) + 95 + 1 = 4,561 a hero, 50,171 in
// all, and calibrating them would be 1.26 billion pairings. So the catalogue is
// generated so that every skill of one (hero, tier) is worth the same, and
// power depends on WHICH TIERS are carried. That is 21 combinations a hero and
// 231 in all, which is what this table holds - measured the same way, by
// round-robin over all 26,565 pairs.
const TIER_POWER: Record<string, number> = {
  "pyra"                    :   0,   // pyra+0
  "pyra|I"                  :   2,   // pyra+I
  "pyra|II"                 :   3,   // pyra+II
  "pyra|I,I"                :   4,   // pyra+I&I
  "pyra|I,II"               :   5,   // pyra+I&II
  "pyra|II,II"              :   5,   // pyra+II&II
  "pyra|III"                :   8,   // pyra+III
  "pyra|I,III"              :   8,   // pyra+I&III
  "pyra|II,III"             :   8,   // pyra+II&III
  "pyra|IV"                 :   9,   // pyra+IV
  "pyra|I,IV"               :   9,   // pyra+I&IV
  "pyra|II,IV"              :   9,   // pyra+II&IV
  "pyra|V"                  :  10,   // pyra+V
  "pyra|I,V"                :  10,   // pyra+I&V
  "pyra|II,V"               :  10,   // pyra+II&V
  "pyra|III,III"            :  10,   // pyra+III&III
  "pyra|III,IV"             :  10,   // pyra+III&IV
  "pyra|III,V"              :  11,   // pyra+III&V
  "pyra|IV,IV"              :  11,   // pyra+IV&IV
  "pyra|IV,V"               :  11,   // pyra+IV&V
  "pyra|V,V"                :  11,   // pyra+V&V
  "sylph"                   :   0,   // sylph+0
  "sylph|I"                 :   2,   // sylph+I
  "sylph|II"                :   3,   // sylph+II
  "sylph|I,I"               :   4,   // sylph+I&I
  "sylph|I,II"              :   5,   // sylph+I&II
  "sylph|II,II"             :   5,   // sylph+II&II
  "sylph|III"               :   8,   // sylph+III
  "sylph|I,III"             :   8,   // sylph+I&III
  "sylph|IV"                :   9,   // sylph+IV
  "sylph|I,IV"              :   9,   // sylph+I&IV
  "sylph|II,III"            :   9,   // sylph+II&III
  "sylph|II,IV"             :   9,   // sylph+II&IV
  "sylph|V"                 :  10,   // sylph+V
  "sylph|I,V"               :  10,   // sylph+I&V
  "sylph|II,V"              :  10,   // sylph+II&V
  "sylph|III,III"           :  10,   // sylph+III&III
  "sylph|III,IV"            :  10,   // sylph+III&IV
  "sylph|III,V"             :  11,   // sylph+III&V
  "sylph|IV,IV"             :  11,   // sylph+IV&IV
  "sylph|IV,V"              :  11,   // sylph+IV&V
  "sylph|V,V"               :  11,   // sylph+V&V
  "valen"                   :   0,   // valen+0  (fit says 3; hand-set, see above)
  "valen|I"                 :   4,   // valen+I
  "valen|II"                :   5,   // valen+II
  "valen|I,I"               :   6,   // valen+I&I
  "valen|I,II"              :   6,   // valen+I&II
  "valen|II,II"             :   6,   // valen+II&II
  "valen|I,III"             :  11,   // valen+I&III
  "valen|II,III"            :  11,   // valen+II&III
  "valen|III"               :  12,   // valen+III
  "valen|I,IV"              :  12,   // valen+I&IV
  "valen|I,V"               :  12,   // valen+I&V
  "valen|II,IV"             :  12,   // valen+II&IV
  "valen|II,V"              :  12,   // valen+II&V
  "valen|IV"                :  13,   // valen+IV
  "valen|V"                 :  13,   // valen+V
  "valen|III,III"           :  13,   // valen+III&III
  "valen|III,IV"            :  14,   // valen+III&IV
  "valen|III,V"             :  14,   // valen+III&V
  "valen|IV,IV"             :  14,   // valen+IV&IV
  "valen|IV,V"              :  14,   // valen+IV&V
  "valen|V,V"               :  14,   // valen+V&V
  "nyx"                     :   0,   // nyx+0
  "nyx|I"                   :   2,   // nyx+I
  "nyx|II"                  :   3,   // nyx+II
  "nyx|I,I"                 :   4,   // nyx+I&I
  "nyx|I,II"                :   5,   // nyx+I&II
  "nyx|II,II"               :   5,   // nyx+II&II
  "nyx|III"                 :   8,   // nyx+III
  "nyx|I,III"               :   8,   // nyx+I&III
  "nyx|IV"                  :   9,   // nyx+IV
  "nyx|I,IV"                :   9,   // nyx+I&IV
  "nyx|II,III"              :   9,   // nyx+II&III
  "nyx|II,IV"               :   9,   // nyx+II&IV
  "nyx|V"                   :  10,   // nyx+V
  "nyx|I,V"                 :  10,   // nyx+I&V
  "nyx|II,V"                :  10,   // nyx+II&V
  "nyx|III,III"             :  10,   // nyx+III&III
  "nyx|III,IV"              :  11,   // nyx+III&IV
  "nyx|III,V"               :  11,   // nyx+III&V
  "nyx|IV,IV"               :  11,   // nyx+IV&IV
  "nyx|IV,V"                :  11,   // nyx+IV&V
  "nyx|V,V"                 :  11,   // nyx+V&V
  "storm-knight"            :   7,   // storm-knight+0
  "storm-knight|I"          :   8,   // storm-knight+I
  "storm-knight|II"         :   8,   // storm-knight+II
  "storm-knight|I,I"        :   9,   // storm-knight+I&I
  "storm-knight|I,II"       :   9,   // storm-knight+I&II
  "storm-knight|II,II"      :  10,   // storm-knight+II&II
  "storm-knight|III"        :  13,   // storm-knight+III
  "storm-knight|IV"         :  13,   // storm-knight+IV
  "storm-knight|V"          :  13,   // storm-knight+V
  "storm-knight|I,III"      :  13,   // storm-knight+I&III
  "storm-knight|I,IV"       :  13,   // storm-knight+I&IV
  "storm-knight|I,V"        :  13,   // storm-knight+I&V
  "storm-knight|II,III"     :  13,   // storm-knight+II&III
  "storm-knight|II,V"       :  13,   // storm-knight+II&V
  "storm-knight|III,III"    :  13,   // storm-knight+III&III
  "storm-knight|II,IV"      :  14,   // storm-knight+II&IV
  "storm-knight|III,V"      :  14,   // storm-knight+III&V
  "storm-knight|IV,IV"      :  14,   // storm-knight+IV&IV
  "storm-knight|IV,V"       :  14,   // storm-knight+IV&V
  "storm-knight|V,V"        :  14,   // storm-knight+V&V
  "storm-knight|III,IV"     :  15,   // storm-knight+III&IV
  "ironclad-titan"          :  12,   // ironclad-titan+0
  "ironclad-titan|I"        :  12,   // ironclad-titan+I
  "ironclad-titan|II"       :  13,   // ironclad-titan+II
  "ironclad-titan|I,I"      :  13,   // ironclad-titan+I&I
  "ironclad-titan|I,II"     :  13,   // ironclad-titan+I&II
  "ironclad-titan|I,V"      :  14,   // ironclad-titan+I&V
  "ironclad-titan|II,II"    :  14,   // ironclad-titan+II&II
  "ironclad-titan|V"        :  15,   // ironclad-titan+V
  "ironclad-titan|II,V"     :  15,   // ironclad-titan+II&V
  "ironclad-titan|III"      :  16,   // ironclad-titan+III
  "ironclad-titan|IV"       :  16,   // ironclad-titan+IV
  "ironclad-titan|I,III"    :  16,   // ironclad-titan+I&III
  "ironclad-titan|I,IV"     :  16,   // ironclad-titan+I&IV
  "ironclad-titan|II,III"   :  16,   // ironclad-titan+II&III
  "ironclad-titan|II,IV"    :  16,   // ironclad-titan+II&IV
  "ironclad-titan|III,III"  :  16,   // ironclad-titan+III&III
  "ironclad-titan|III,V"    :  16,   // ironclad-titan+III&V
  "ironclad-titan|IV,IV"    :  16,   // ironclad-titan+IV&IV
  "ironclad-titan|IV,V"     :  16,   // ironclad-titan+IV&V
  "ironclad-titan|V,V"      :  16,   // ironclad-titan+V&V
  "ironclad-titan|III,IV"   :  17,   // ironclad-titan+III&IV
  "chrono-warden"           :  13,   // chrono-warden+0
  "chrono-warden|I"         :  14,   // chrono-warden+I
  "chrono-warden|I,I"       :  14,   // chrono-warden+I&I
  "chrono-warden|II"        :  15,   // chrono-warden+II
  "chrono-warden|I,II"      :  15,   // chrono-warden+I&II
  "chrono-warden|II,II"     :  15,   // chrono-warden+II&II
  "chrono-warden|I,III"     :  16,   // chrono-warden+I&III
  "chrono-warden|I,IV"      :  16,   // chrono-warden+I&IV
  "chrono-warden|III,III"   :  16,   // chrono-warden+III&III
  "chrono-warden|III"       :  17,   // chrono-warden+III
  "chrono-warden|IV"        :  17,   // chrono-warden+IV
  "chrono-warden|II,III"    :  17,   // chrono-warden+II&III
  "chrono-warden|II,IV"     :  17,   // chrono-warden+II&IV
  "chrono-warden|III,IV"    :  17,   // chrono-warden+III&IV
  "chrono-warden|V"         :  19,   // chrono-warden+V
  "chrono-warden|I,V"       :  19,   // chrono-warden+I&V
  "chrono-warden|II,V"      :  20,   // chrono-warden+II&V
  "chrono-warden|III,V"     :  20,   // chrono-warden+III&V
  "chrono-warden|IV,IV"     :  20,   // chrono-warden+IV&IV
  "chrono-warden|IV,V"      :  20,   // chrono-warden+IV&V
  "chrono-warden|V,V"       :  21,   // chrono-warden+V&V
  "sky-valkyrie"            :  16,   // sky-valkyrie+0
  "sky-valkyrie|I"          :  16,   // sky-valkyrie+I
  "sky-valkyrie|II"         :  16,   // sky-valkyrie+II
  "sky-valkyrie|I,I"        :  16,   // sky-valkyrie+I&I
  "sky-valkyrie|I,II"       :  16,   // sky-valkyrie+I&II
  "sky-valkyrie|II,II"      :  17,   // sky-valkyrie+II&II
  "sky-valkyrie|III"        :  20,   // sky-valkyrie+III
  "sky-valkyrie|I,III"      :  20,   // sky-valkyrie+I&III
  "sky-valkyrie|I,IV"       :  20,   // sky-valkyrie+I&IV
  "sky-valkyrie|IV"         :  21,   // sky-valkyrie+IV
  "sky-valkyrie|V"          :  21,   // sky-valkyrie+V
  "sky-valkyrie|I,V"        :  21,   // sky-valkyrie+I&V
  "sky-valkyrie|II,III"     :  21,   // sky-valkyrie+II&III
  "sky-valkyrie|II,IV"      :  21,   // sky-valkyrie+II&IV
  "sky-valkyrie|II,V"       :  21,   // sky-valkyrie+II&V
  "sky-valkyrie|III,III"    :  22,   // sky-valkyrie+III&III
  "sky-valkyrie|III,IV"     :  22,   // sky-valkyrie+III&IV
  "sky-valkyrie|III,V"      :  23,   // sky-valkyrie+III&V
  "sky-valkyrie|IV,IV"      :  23,   // sky-valkyrie+IV&IV
  "sky-valkyrie|IV,V"       :  23,   // sky-valkyrie+IV&V
  "sky-valkyrie|V,V"        :  23,   // sky-valkyrie+V&V
  "void-necromancer"        :  16,   // void-necromancer+0
  "void-necromancer|I"      :  17,   // void-necromancer+I
  "void-necromancer|II"     :  18,   // void-necromancer+II
  "void-necromancer|I,I"    :  18,   // void-necromancer+I&I
  "void-necromancer|I,II"   :  18,   // void-necromancer+I&II
  "void-necromancer|II,II"  :  19,   // void-necromancer+II&II
  "void-necromancer|III"    :  21,   // void-necromancer+III
  "void-necromancer|IV"     :  21,   // void-necromancer+IV
  "void-necromancer|I,III"  :  21,   // void-necromancer+I&III
  "void-necromancer|II,III" :  21,   // void-necromancer+II&III
  "void-necromancer|V"      :  22,   // void-necromancer+V
  "void-necromancer|I,IV"   :  22,   // void-necromancer+I&IV
  "void-necromancer|I,V"    :  22,   // void-necromancer+I&V
  "void-necromancer|II,IV"  :  22,   // void-necromancer+II&IV
  "void-necromancer|II,V"   :  22,   // void-necromancer+II&V
  "void-necromancer|III,III":  23,   // void-necromancer+III&III
  "void-necromancer|III,IV" :  23,   // void-necromancer+III&IV
  "void-necromancer|III,V"  :  23,   // void-necromancer+III&V
  "void-necromancer|IV,IV"  :  23,   // void-necromancer+IV&IV
  "void-necromancer|IV,V"   :  23,   // void-necromancer+IV&V
  "void-necromancer|V,V"    :  23,   // void-necromancer+V&V
  "blood-berserker"         :  18,   // blood-berserker+0
  "blood-berserker|I"       :  19,   // blood-berserker+I
  "blood-berserker|II"      :  19,   // blood-berserker+II
  "blood-berserker|I,I"     :  20,   // blood-berserker+I&I
  "blood-berserker|I,II"    :  20,   // blood-berserker+I&II
  "blood-berserker|II,II"   :  21,   // blood-berserker+II&II
  "blood-berserker|III"     :  23,   // blood-berserker+III
  "blood-berserker|IV"      :  23,   // blood-berserker+IV
  "blood-berserker|V"       :  23,   // blood-berserker+V
  "blood-berserker|I,III"   :  23,   // blood-berserker+I&III
  "blood-berserker|I,IV"    :  23,   // blood-berserker+I&IV
  "blood-berserker|I,V"     :  23,   // blood-berserker+I&V
  "blood-berserker|II,III"  :  24,   // blood-berserker+II&III
  "blood-berserker|II,IV"   :  24,   // blood-berserker+II&IV
  "blood-berserker|II,V"    :  24,   // blood-berserker+II&V
  "blood-berserker|III,III" :  25,   // blood-berserker+III&III
  "blood-berserker|III,IV"  :  25,   // blood-berserker+III&IV
  "blood-berserker|III,V"   :  25,   // blood-berserker+III&V
  "blood-berserker|IV,IV"   :  25,   // blood-berserker+IV&IV
  "blood-berserker|IV,V"    :  25,   // blood-berserker+IV&V
  "blood-berserker|V,V"     :  25,   // blood-berserker+V&V
  "astral-archmage"         :  18,   // astral-archmage+0
  "astral-archmage|I"       :  19,   // astral-archmage+I
  "astral-archmage|II"      :  20,   // astral-archmage+II
  "astral-archmage|I,I"     :  20,   // astral-archmage+I&I
  "astral-archmage|I,II"    :  20,   // astral-archmage+I&II
  "astral-archmage|II,II"   :  21,   // astral-archmage+II&II
  "astral-archmage|III"     :  24,   // astral-archmage+III
  "astral-archmage|IV"      :  24,   // astral-archmage+IV
  "astral-archmage|V"       :  24,   // astral-archmage+V
  "astral-archmage|I,III"   :  24,   // astral-archmage+I&III
  "astral-archmage|I,IV"    :  24,   // astral-archmage+I&IV
  "astral-archmage|I,V"     :  24,   // astral-archmage+I&V
  "astral-archmage|II,III"  :  24,   // astral-archmage+II&III
  "astral-archmage|II,IV"   :  24,   // astral-archmage+II&IV
  "astral-archmage|II,V"    :  24,   // astral-archmage+II&V
  "astral-archmage|III,III" :  25,   // astral-archmage+III&III
  "astral-archmage|III,IV"  :  25,   // astral-archmage+III&IV
  "astral-archmage|IV,IV"   :  25,   // astral-archmage+IV&IV
  "astral-archmage|V,V"     :  25,   // astral-archmage+V&V
  "astral-archmage|III,V"   :  26,   // astral-archmage+III&V
  "astral-archmage|IV,V"    :  26,   // astral-archmage+IV&V
};

// Only ever reached by a loadout the calibration has not seen, which today
// means none: every hero and every subset of its shop skills is in the table
// above. It exists for the next skill added, and it deliberately prices an
// unmeasured skill at the mean measured value of a bought skill (4.2) rather than
// at zero, so a new skill cannot be used to sit in a bracket below where it
// plays. Any skill added in bulk must ship with its own calibrated power
// instead of leaning on this.
const UNMEASURED_SKILL_POWER = 4;

// Sorted by rank, not alphabetically. The roman numerals happen to sort
// correctly as strings today, which is exactly the kind of accident that breaks
// silently the moment a tier is renamed, and a wrong key here means a player
// charged the wrong bracket.
const TIER_ORDER: Record<string, number> = { "I": 0, "II": 1, "III": 2, "IV": 3, "V": 4 };

// Which tier a market skill belongs to, read out of its own id. The boundaries
// are MARKET_TIERS' cumulative counts, the same ones the catalogue was built
// from, so a card cannot be sold as one tier and fought as another.
function tierOfSkill(id: string): string | null {
  const sk = MARKET_BY_ID[id];
  return sk ? sk.tier : null;
}

function powerOf(heroId: string, owned: Record<string, boolean>): number {
  const tiers = (HERO_SHOP[heroId] ?? [])
    .filter((id) => owned && owned[id])
    .map((id) => tierOfSkill(id))
    .filter((t): t is string => t !== null)
    .sort((a, b) => (TIER_ORDER[a] ?? 0) - (TIER_ORDER[b] ?? 0));
  const key = tiers.length ? `${heroId}|${tiers.join(",")}` : heroId;
  const measured = TIER_POWER[key];
  if (measured !== undefined) return measured;
  return (TIER_POWER[heroId] ?? 0) + tiers.length * UNMEASURED_SKILL_POWER;
}

// How far apart two players may be and still be called an even match.
//
// This used to open at 2 and widen by 1 every twenty seconds, then return 99
// after two minutes - at which point any gap at all was accepted. With power
// now measured, 99 is indefensible: the spread is 32 points, so "99" paired a
// loadout that wins 8% of its duels against one that wins 73%, for money,
// because somebody had waited.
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
    turn: s.turnNo, log: s.log,
    myTurn: s.phase === "awaiting_toss" ? false : seat === s.turn,
    phase: s.phase ?? "playing",
    toss: tossView(s, seat),
  };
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

function newSide(userId: string, nick: string, heroId: string, owned: Record<string, boolean>): PvpSide {
  const deck = deckFor(heroId, owned);
  return { userId, nick, heroId, hp: MAX_HP, armor: 0, ap: AP_PER_TURN, poison: 0,
           deck, hand: deal(deck) };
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
    .select("user_id, email, nickname, wallet, wins, xp, approved, frozen, active_hero, unlocked_heroes, unlocked_skills, equipped_skills")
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
    // Power is what you BRING, not what you own. Pricing the collection would
    // push a player into a harder bracket for skills sitting on the shelf, and
    // the power table is keyed on subsets of a hero's shop skills - which is
    // exactly what an equipped set is - so the same table serves both.
    const myEquipped = equippedFor(myHero, owned, (profile.equipped_skills ?? {}) as Record<string, unknown>);

    const myPower = powerOf(myHero, myEquipped);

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
          .select("user_id, nickname, wallet, active_hero, unlocked_skills, equipped_skills")
          .eq("user_id", waiting.user_id).maybeSingle();

        const foeOwned = (foe?.unlocked_skills ?? {}) as Record<string, boolean>;
        const foeHero = foe?.active_hero ?? waiting.hero ?? "pyra";
        const foeEquipped = equippedFor(foeHero, foeOwned, (foe?.equipped_skills ?? {}) as Record<string, unknown>);

        // They may have spent their balance while waiting. Drop them and let
        // the caller search again rather than pairing into a duel that cannot
        // be funded.
        if (!foe || Number(foe.wallet) < stake) {
          await sb.from("matchmaking_queue").delete().eq("id", waiting.id);
          return json({ waiting: false, retry: true });
        }

        const iAmA = rnd(2) === 0;
        const meSide  = newSide(uid, myNick, myHero, myEquipped);
        const foeSide = newSide(foe.user_id, foe.nickname ?? "Challenger", foeHero, foeEquipped);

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
  if (!["start", "getState", "surrender", "playCard", "endTurn", "tossCall"].includes(action)) {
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

      if (action === "playCard" || action === "endTurn" || action === "surrender") {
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
    if (action === "playCard" || action === "endTurn") {
      if (ps.turn !== seat) return json({ error: "It is not your turn" }, 409);

      const clientSeq = Number(body.seq ?? -1);
      if (clientSeq !== duel.seq) {
        return json({ error: "Out of sync",
                      resync: pvpPublicState(ps, duel.id, duel.seq, stake, uid) }, 409);
      }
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
        const r = hit(card.damage, foe.armor);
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
