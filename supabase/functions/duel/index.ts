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
  const list = Array.isArray(chosen)
    ? chosen.filter((id) => typeof id === "string" && ownedHere.includes(id))
    : ownedHere;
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
// valen+0 is listed at 0 rather than the 3 its global rating fits - the same
// disagreement as before, now pointing the other way. The fit is Bradley-Terry,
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
// A hundred skills a hero cannot be tabulated this way. The market catalogue is
// priced by TIER instead: every skill of one (hero, tier) is generated to the
// same value, so power depends on which tiers are carried rather than on which
// of 4,561 loadouts a player holds.
const LOADOUT_POWER: Record<string, number> = {
  "pyra"                                        :   0,   // pyra+0
  "sylph"                                       :   0,   // sylph+0
  "nyx"                                         :   0,   // nyx+0
  "valen"                                       :   0,   // valen+0  (fit says 3; see above)
  "pyra|shop-pyra-2"                            :   1,   // pyra+2
  "sylph|shop-sylph-2"                          :   2,   // sylph+2
  "nyx|shop-nyx-2"                              :   6,   // nyx+2
  "storm-knight"                                :   6,   // storm-knight+0
  "pyra|shop-pyra-2,shop-pyra-3"                :   8,   // pyra+2&3
  "valen|shop-valen-2"                          :   8,   // valen+2
  "pyra|shop-pyra-3"                            :   9,   // pyra+3
  "sylph|shop-sylph-2,shop-sylph-3"             :   9,   // sylph+2&3
  "sylph|shop-sylph-3"                          :  10,   // sylph+3
  "storm-knight|shop-storm-2"                   :  10,   // storm-knight+2
  "ironclad-titan"                              :  11,   // ironclad-titan+0
  "valen|shop-valen-3"                          :  12,   // valen+3
  "valen|shop-valen-2,shop-valen-3"             :  12,   // valen+2&3
  "nyx|shop-nyx-3"                              :  12,   // nyx+3
  "nyx|shop-nyx-2,shop-nyx-3"                   :  12,   // nyx+2&3
  "storm-knight|shop-storm-3"                   :  13,   // storm-knight+3
  "chrono-warden"                               :  13,   // chrono-warden+0
  "storm-knight|shop-storm-2,shop-storm-3"      :  14,   // storm-knight+2&3
  "ironclad-titan|shop-titan-2"                 :  14,   // ironclad-titan+2
  "chrono-warden|shop-chrono-2"                 :  15,   // chrono-warden+2
  "sky-valkyrie"                                :  16,   // sky-valkyrie+0
  "void-necromancer"                            :  16,   // void-necromancer+0
  "void-necromancer|shop-void-2"                :  16,   // void-necromancer+2
  "sky-valkyrie|shop-valkyrie-2"                :  17,   // sky-valkyrie+2
  "ironclad-titan|shop-titan-3"                 :  18,   // ironclad-titan+3
  "ironclad-titan|shop-titan-2,shop-titan-3"    :  18,   // ironclad-titan+2&3
  "blood-berserker"                             :  18,   // blood-berserker+0
  "blood-berserker|shop-berserk-2"              :  18,   // blood-berserker+2
  "astral-archmage"                             :  18,   // astral-archmage+0
  "astral-archmage|shop-astral-2"               :  18,   // astral-archmage+2
  "chrono-warden|shop-chrono-3"                 :  19,   // chrono-warden+3
  "chrono-warden|shop-chrono-2,shop-chrono-3"   :  19,   // chrono-warden+2&3
  "sky-valkyrie|shop-valkyrie-2,shop-valkyrie-3":  19,   // sky-valkyrie+2&3
  "sky-valkyrie|shop-valkyrie-3"                :  20,   // sky-valkyrie+3
  "void-necromancer|shop-void-2,shop-void-3"    :  20,   // void-necromancer+2&3
  "blood-berserker|shop-berserk-3"              :  20,   // blood-berserker+3
  "blood-berserker|shop-berserk-2,shop-berserk-3":  20,   // blood-berserker+2&3
  "astral-archmage|shop-astral-3"               :  21,   // astral-archmage+3
  "astral-archmage|shop-astral-2,shop-astral-3" :  21,   // astral-archmage+2&3
  "void-necromancer|shop-void-3"                :  22,   // void-necromancer+3
};

// Only ever reached by a loadout the calibration has not seen, which today
// means none: every hero and every subset of its shop skills is in the table
// above. It exists for the next skill added, and it deliberately prices an
// unmeasured skill at the mean measured value of a bought skill (3.3) rather than
// at zero, so a new skill cannot be used to sit in a bracket below where it
// plays. Any skill added in bulk must ship with its own calibrated power
// instead of leaning on this.
const UNMEASURED_SKILL_POWER = 3;

function powerOf(heroId: string, owned: Record<string, boolean>): number {
  const mine = (HERO_SHOP[heroId] ?? [])
    .filter((id) => owned && owned[id])
    .sort();
  const key = mine.length ? `${heroId}|${mine.join(",")}` : heroId;
  const measured = LOADOUT_POWER[key];
  if (measured !== undefined) return measured;
  return (LOADOUT_POWER[heroId] ?? 0) + mine.length * UNMEASURED_SKILL_POWER;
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
