import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.49.4";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Prices and gates live here, not in the page, so the client cannot set them.
const HEROES: Record<string, { price: number; wins: number; xp: number; starter: boolean }> = {
  "pyra":             { price: 200,  wins: 0,  xp: 0,    starter: true },
  "sylph":            { price: 200,  wins: 0,  xp: 0,    starter: true },
  "valen":            { price: 200,  wins: 0,  xp: 0,    starter: true },
  "nyx":              { price: 200,  wins: 0,  xp: 0,    starter: true },
  "storm-knight":     { price: 350,  wins: 2,  xp: 150,  starter: false },
  "ironclad-titan":   { price: 500,  wins: 4,  xp: 350,  starter: false },
  "chrono-warden":    { price: 750,  wins: 7,  xp: 600,  starter: false },
  "sky-valkyrie":     { price: 1000, wins: 10, xp: 950,  starter: false },
  "void-necromancer": { price: 1500, wins: 15, xp: 1400, starter: false },
  "blood-berserker":  { price: 2500, wins: 25, xp: 2500, starter: false },
  "astral-archmage":  { price: 3500, wins: 30, xp: 3200, starter: false },
};

// The 22 skills the shop used to sell. Retired from sale: 5 granted with the
// hero plus 95 in the market is the 100 a hero the roster offers, and keeping
// these would make 102 and leave two skills priced by a system nothing else
// uses. Kept here only so an account that owns one is still recognised - and
// checked before retiring them, no account owns a single skill.
const SKILLS: Record<string, { price: number; hero: string }> = {
  "shop-pyra-2":     { price: 150, hero: "pyra" },
  "shop-pyra-3":     { price: 500, hero: "pyra" },
  "shop-sylph-2":    { price: 150, hero: "sylph" },
  "shop-sylph-3":    { price: 500, hero: "sylph" },
  "shop-valen-2":    { price: 150, hero: "valen" },
  "shop-valen-3":    { price: 500, hero: "valen" },
  "shop-nyx-2":      { price: 150, hero: "nyx" },
  "shop-nyx-3":      { price: 500, hero: "nyx" },
  "shop-storm-2":    { price: 200, hero: "storm-knight" },
  "shop-storm-3":    { price: 500, hero: "storm-knight" },
  "shop-titan-2":    { price: 200, hero: "ironclad-titan" },
  "shop-titan-3":    { price: 500, hero: "ironclad-titan" },
  "shop-chrono-2":   { price: 250, hero: "chrono-warden" },
  "shop-chrono-3":   { price: 500, hero: "chrono-warden" },
  "shop-valkyrie-2": { price: 250, hero: "sky-valkyrie" },
  "shop-valkyrie-3": { price: 500, hero: "sky-valkyrie" },
  "shop-void-2":     { price: 300, hero: "void-necromancer" },
  "shop-void-3":     { price: 500, hero: "void-necromancer" },
  "shop-berserk-2":  { price: 300, hero: "blood-berserker" },
  "shop-berserk-3":  { price: 500, hero: "blood-berserker" },
  "shop-astral-2":   { price: 350, hero: "astral-archmage" },
  "shop-astral-3":   { price: 500, hero: "astral-archmage" },
};

// ---- the market catalogue -------------------------------------------------
// 95 skills a hero on sale, 1,045 in all. Not listed: a skill's price is set
// entirely by its tier, and its tier is set entirely by its index in the id, so
// listing 1,045 prices would be storing 1,045 copies of five numbers and giving
// each its own chance to disagree with the duel function.
//
// The id carries everything needed: sk-<short>-<NN>, where NN is 1-based and the
// tier boundaries are the generator's cumulative counts. The duel function
// derives tier from the same boundaries, which is why a card cannot be sold at
// one tier's price and fought at another's.
const MARKET_TIER_PRICE: Array<{ upto: number; key: string; price: number }> = [
  { upto: 30, key: "I",   price:  100 },
  { upto: 55, key: "II",  price:  250 },
  { upto: 75, key: "III", price:  500 },
  { upto: 89, key: "IV",  price: 1000 },
  { upto: 95, key: "V",   price: 2000 },
];

// The short prefix each hero's cards carry, which is not the hero id.
const HERO_FOR_SHORT: Record<string, string> = {
  "pyra": "pyra", "sylph": "sylph", "valen": "valen", "nyx": "nyx",
  "storm": "storm-knight", "titan": "ironclad-titan", "chrono": "chrono-warden",
  "valkyrie": "sky-valkyrie", "void": "void-necromancer",
  "berserk": "blood-berserker", "astral": "astral-archmage",
};

// A market skill's hero, tier and price, or null if the id is not one. Every
// field is read out of the id itself, so a forged id cannot name a cheaper
// tier than the card it buys.
function marketSkill(id: string): { hero: string; tier: string; price: number } | null {
  const m = /^sk-([a-z]+)-(\d{2})$/.exec(id);
  if (!m) return null;
  const hero = HERO_FOR_SHORT[m[1]];
  if (!hero) return null;
  const i = Number(m[2]) - 1;
  if (!Number.isInteger(i) || i < 0 || i >= 95) return null;
  for (const t of MARKET_TIER_PRICE) if (i < t.upto) return { hero, tier: t.key, price: t.price };
  return null;
}

// ---- buff items -----------------------------------------------------------
// 200 items, sold by tier like the skills. The price is set entirely by which
// tier the id's index falls in, so there is no second list of 200 prices to
// disagree with the duel function's.
//
// Boundaries are the cumulative counts: 56 Commons, then 48 Rares, 40 Epics,
// 32 Legendaries, 24 Mythics.
const ITEM_TIER_PRICE: Array<{ upto: number; key: string; price: number }> = [
  { upto:  56, key: "I",   price:  150 },
  { upto: 104, key: "II",  price:  350 },
  { upto: 144, key: "III", price:  700 },
  { upto: 176, key: "IV",  price: 1400 },
  { upto: 200, key: "V",   price: 2800 },
];

// How many a player may take into a duel. The duel function clamps to its own
// ITEM_SLOTS, so a drift here cannot smuggle a fourth item into a duel - it is
// repeated so the player is TOLD the limit rather than having a choice silently
// dropped.
const ITEM_SLOTS = 3;

// An item's tier and price, read out of its own id, or null if it is not one.
function buffItem(id: string): { tier: string; price: number } | null {
  const m = /^it-(\d{3})$/.exec(id);
  if (!m) return null;
  const i = Number(m[1]) - 1;
  if (!Number.isInteger(i) || i < 0 || i >= 200) return null;
  for (const t of ITEM_TIER_PRICE) if (i < t.upto) return { tier: t.key, price: t.price };
  return null;
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

const db = () => createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// How many bought skills a player may take into one duel. The duel function
// is the authority - it clamps whatever it reads to its own EQUIP_SLOTS, so a
// drift here cannot smuggle a bigger deck into a duel. It is repeated so the
// player is TOLD "you can take 2" when they try for a third, rather than
// saving a third that silently never gets drawn. If one moves, move both.
const EQUIP_SLOTS = 2;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const sb = db();
  const { data: auth } = await sb.auth.getUser(token);
  if (!auth?.user) return json({ error: "Not signed in" }, 401);
  const uid = auth.user.id;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const { data: p } = await sb
    .from("profiles")
    .select("user_id, wallet, wins, xp, unlocked_heroes, unlocked_skills, equipped_skills, owned_items, carried_items, starter_item_claimed, approved, frozen")
    .eq("user_id", uid)
    .maybeSingle();

  if (!p) return json({ error: "No profile" }, 403);
  if (p.frozen) return json({ error: "Account is frozen" }, 403);
  if (!p.approved) return json({ error: "Account is not approved yet" }, 403);

  const action = String(body.action ?? "");
  const owned: string[] = Array.isArray(p.unlocked_heroes) ? p.unlocked_heroes : [];
  const skills: Record<string, boolean> = (p.unlocked_skills as Record<string, boolean>) ?? {};

  // ---- claim the one free starter hero ------------------------------------
  if (action === "claimStarter") {
    const heroId = String(body.heroId ?? "");
    const hero = HEROES[heroId];
    if (!hero || !hero.starter) return json({ error: "Not a starter hero" }, 400);
    if (owned.length > 0) return json({ error: "Starter already claimed" }, 409);

    await sb.from("profiles")
      .update({ unlocked_heroes: [heroId], active_hero: heroId })
      .eq("user_id", uid);

    return json({ heroId, unlocked_heroes: [heroId] });
  }

  // ---- claim the one free Common item --------------------------------------
  //
  // The hero gift and this one are deliberately separate claims. Bundling them
  // would mean a player who picked a hero before this existed could never take
  // the item, and every account today is in exactly that position.
  //
  // Common only. The tier is read out of the id by the same helper buyItem
  // uses, so a crafted body asking for a Mythic is refused by the same rule
  // that prices it - there is no second tier list here to disagree with that
  // one.
  if (action === "claimStarterItem") {
    const itemId = String(body.itemId ?? "");
    const item = buffItem(itemId);
    if (!item) return json({ error: "Unknown item" }, 400);
    if (item.tier !== "I") {
      return json({ error: "The free starter item must be a Common." }, 400);
    }
    if (p.starter_item_claimed === true) {
      return json({ error: "You have already taken your free item." }, 409);
    }

    const ownedItems = (p.owned_items as Record<string, boolean>) ?? {};
    const nextItems = { ...ownedItems, [itemId]: true };

    // The flag is set in the SAME update as the grant, and the update is
    // conditioned on the flag still being false. Two clicks racing each other
    // therefore produce one item: the second finds no row to update.
    const { data: upd } = await sb.from("profiles")
      .update({ owned_items: nextItems, starter_item_claimed: true })
      .eq("user_id", uid)
      .eq("starter_item_claimed", false)
      .select("user_id");
    if (!upd?.length) {
      return json({ error: "You have already taken your free item." }, 409);
    }

    return json({ itemId, free: true, owned_items: nextItems });
  }

  // ---- buy a hero ----------------------------------------------------------
  if (action === "buyHero") {
    const heroId = String(body.heroId ?? "");
    const hero = HEROES[heroId];
    if (!hero) return json({ error: "Unknown hero" }, 400);
    if (owned.includes(heroId)) return json({ error: "Already unlocked" }, 409);

    if (Number(p.wins ?? 0) < hero.wins || Number(p.xp ?? 0) < hero.xp) {
      return json({ error: `Requires ${hero.wins} wins and ${hero.xp} EXP` }, 403);
    }
    if (Number(p.wallet ?? 0) < hero.price) return json({ error: "Insufficient balance" }, 400);

    const { data: bal, error } = await sb.rpc("apply_wallet_delta", {
      p_user_id: uid,
      p_delta: -hero.price,
      p_reason: `Purchased hero: ${heroId}`,
      p_type: "DEBIT",
    });
    if (error) return json({ error: error.message }, 400);

    const next = [...owned, heroId];
    await sb.from("profiles")
      .update({ unlocked_heroes: next, active_hero: heroId })
      .eq("user_id", uid);

    return json({ heroId, price: hero.price, balance: bal?.[0]?.post_balance, unlocked_heroes: next });
  }

  // ---- buy a skill ---------------------------------------------------------
  if (action === "buySkill") {
    const skillId = String(body.skillId ?? "");
    // The 22 older paid skills are retired from sale - 5 granted with the hero
    // plus 95 in the market is the 100 a hero the roster offers, and the old
    // pair were priced by a system nothing else uses now. A player who already
    // owns one keeps it; it simply cannot be bought again.
    const skill = marketSkill(skillId);
    if (!skill) return json({ error: "Unknown skill" }, 400);
    if (skills[skillId]) return json({ error: "Already owned" }, 409);
    if (!owned.includes(skill.hero)) return json({ error: "You do not own that hero" }, 403);
    if (Number(p.wallet ?? 0) < skill.price) return json({ error: "Insufficient balance" }, 400);

    const { data: bal, error } = await sb.rpc("apply_wallet_delta", {
      p_user_id: uid,
      p_delta: -skill.price,
      p_reason: `Purchased skill: ${skillId}`,
      p_type: "DEBIT",
    });
    if (error) return json({ error: error.message }, 400);

    const nextSkills = { ...skills, [skillId]: true };
    await sb.from("profiles").update({ unlocked_skills: nextSkills }).eq("user_id", uid);

    return json({ skillId, price: skill.price, balance: bal?.[0]?.post_balance, unlocked_skills: nextSkills });
  }

  // ---- choose which owned skills to take into a duel ----------------------
  // Owning a skill and bringing it are now separate things. deckFor builds the
  // deck as the base five plus the EQUIPPED skills and deal draws four cards
  // from the whole of it, so each extra card thins the odds on the rest.
  // Without this a purchase was a card you could not refuse to draw, and with
  // 95 skills a hero on sale every purchase past the first would be a
  // downgrade.
  //
  // This has to live on the server even though it spends nothing, because what
  // a player equips sets their matchmaking power and therefore who they are
  // paired against for money. guard_profile_columns refuses equipped_skills
  // from a player's own token, so this function is the only way in.
  if (action === "equipSkills") {
    const heroId = String(body.heroId ?? "");
    if (!owned.includes(heroId)) return json({ error: "You do not own that hero" }, 403);

    const wanted = Array.isArray(body.skillIds) ? body.skillIds : [];
    if (wanted.length > EQUIP_SLOTS) {
      return json({ error: `You can take ${EQUIP_SLOTS} skills into a duel` }, 400);
    }

    // Every id has to be a real skill, belong to THIS hero, and be one the
    // player has actually paid for. Anything else is refused outright rather
    // than quietly dropped, so a player who mis-clicks is told, and a tampered
    // request cannot equip a skill that was never bought.
    const seen = new Set<string>();
    const list: string[] = [];
    for (const raw of wanted) {
      const id = String(raw);
      // Market skills only. The 22 older paid skills are not in the duel
      // function's HERO_SHOP any more, so equipping one would store a choice
      // the engine then drops from the deck - and its power is unpriced under
      // the tier model, which would put a player in a bracket nothing measured.
      // Checked before retiring them: not one account owns a single skill, so
      // nobody loses a card they paid for.
      const skill = marketSkill(id);
      if (!skill) return json({ error: `Unknown skill: ${id}` }, 400);
      if (skill.hero !== heroId) return json({ error: `${id} is not a skill for that hero` }, 400);
      if (!skills[id]) return json({ error: `You do not own ${id}` }, 403);
      if (seen.has(id)) return json({ error: `${id} listed twice` }, 400);
      seen.add(id);
      list.push(id);
    }

    // Stored per hero, so switching champion does not re-arm the wrong deck.
    const current = (p.equipped_skills as Record<string, unknown>) ?? {};
    const nextEquipped = { ...current, [heroId]: list };
    const { error } = await sb.from("profiles")
      .update({ equipped_skills: nextEquipped }).eq("user_id", uid);
    if (error) return json({ error: error.message }, 400);

    return json({ heroId, skillIds: list, slots: EQUIP_SLOTS, equipped_skills: nextEquipped });
  }

  // ---- buy a buff item ----------------------------------------------------
  if (action === "buyItem") {
    const itemId = String(body.itemId ?? "");
    const item = buffItem(itemId);
    if (!item) return json({ error: "Unknown item" }, 400);
    const ownedItems = (p.owned_items as Record<string, boolean>) ?? {};
    if (ownedItems[itemId]) return json({ error: "Already owned" }, 409);
    if (Number(p.wallet ?? 0) < item.price) return json({ error: "Insufficient balance" }, 400);

    const { data: bal, error } = await sb.rpc("apply_wallet_delta", {
      p_user_id: uid,
      p_delta: -item.price,
      p_reason: `Purchased item: ${itemId}`,
      p_type: "DEBIT",
    });
    if (error) return json({ error: error.message }, 400);

    const nextItems = { ...ownedItems, [itemId]: true };
    await sb.from("profiles").update({ owned_items: nextItems }).eq("user_id", uid);
    return json({ itemId, price: item.price, balance: bal?.[0]?.post_balance, owned_items: nextItems });
  }

  // ---- choose which items to take into a duel ------------------------------
  // Items are not cards: they cost no AP and sit outside the deck, so what they
  // are worth is their effect divided by their cooldown, and powerOf adds that
  // to a player's turn value. That is why this is server-side even though it
  // spends nothing - the choice sets matchmaking power, so being able to write
  // it from a browser would be being able to choose your own bracket.
  if (action === "carryItems") {
    const wanted = Array.isArray(body.itemIds) ? body.itemIds : [];
    if (wanted.length > ITEM_SLOTS) {
      return json({ error: `You can carry ${ITEM_SLOTS} items into a duel` }, 400);
    }
    const ownedItems = (p.owned_items as Record<string, boolean>) ?? {};
    const seen = new Set<string>();
    const list: string[] = [];
    for (const raw of wanted) {
      const id = String(raw);
      if (!buffItem(id)) return json({ error: `Unknown item: ${id}` }, 400);
      if (!ownedItems[id]) return json({ error: `You do not own ${id}` }, 403);
      if (seen.has(id)) return json({ error: `${id} listed twice` }, 400);
      seen.add(id);
      list.push(id);
    }
    const { error } = await sb.from("profiles")
      .update({ carried_items: list }).eq("user_id", uid);
    if (error) return json({ error: error.message }, 400);
    return json({ itemIds: list, slots: ITEM_SLOTS, carried_items: list });
  }

  return json({ error: `Unknown action: ${action}` }, 400);
});
