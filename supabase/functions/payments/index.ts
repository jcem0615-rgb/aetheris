import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.49.4";

// Starts an automatic wallet top-up.
//
// The player asks for an amount, this creates a payment with the processor and
// hands back the URL that OPENS THE WALLET APP with the merchant and the figure
// already filled in. They confirm in the app; money is credited by
// payments-webhook when the processor says it settled, never by this function
// and never by the page.
//
// The manual QR path stays exactly as it is. This is an additional way to pay,
// not a replacement, because it only works where the processor works - and if
// the account is ever suspended, a shop with no other way to take money is a
// shop that is shut.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PAYMONGO_SECRET = Deno.env.get("PAYMONGO_SECRET_KEY") ?? "";

const MIN_TOPUP = 50;
const MAX_TOPUP = 50000;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const db = () => createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// ---------------------------------------------------------------------------
// EVERYTHING PROCESSOR-SPECIFIC LIVES IN THIS BLOCK.
//
// It is written from PayMongo's documented Payment Intent flow but has NOT been
// run against the live API - there is no merchant account yet, so no sandbox to
// try it in. Endpoint paths and payload shapes are the parts most likely to need
// correcting, so they are fenced here: fixing them is an edit to this block and
// nothing else. The wallet logic, the idempotency and the webhook do not depend
// on the shapes being right, only on this returning an intent id and a URL.
//
// The flow is three calls:
//   1. POST /payment_intents        - how much, and what we will accept
//   2. POST /payment_methods        - type 'gcash' or 'paymaya'
//   3. POST /payment_intents/:id/attach - returns next_action.redirect.url
// Auth is HTTP Basic with the secret key as the username and no password.
// Amounts are in CENTAVOS.
//
// GCash and Maya are the SAME flow - only the payment method type differs - so
// supporting both is one parameter, not a second integration. Maya is typically
// the cheaper of the two to accept, which is a reason to offer it rather than
// quietly default everyone to GCash.
const PAYMONGO_API = "https://api.paymongo.com/v1";

// The processor's own type strings. Maya's is 'paymaya', not 'maya' - getting it
// wrong is a 400 from the processor at the worst moment, after the player has
// committed to paying. Anything not in here is refused before a row is written,
// so a crafted body cannot ask the processor for a method we never meant to take.
const WALLET_TYPES: Record<string, string> = { gcash: "gcash", maya: "paymaya" };

function basicAuth(secret: string): string {
  return "Basic " + btoa(`${secret}:`);
}

async function paymongo(path: string, body: unknown): Promise<any> {
  const res = await fetch(`${PAYMONGO_API}${path}`, {
    method: "POST",
    headers: { "Authorization": basicAuth(PAYMONGO_SECRET), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = JSON.parse(text); } catch { /* keep the raw text for the error */ }
  if (!res.ok) {
    const detail = parsed?.errors?.[0]?.detail ?? text.slice(0, 200);
    throw new Error(`processor ${res.status}: ${detail}`);
  }
  return parsed;
}

async function createWalletCheckout(wallet: string, pesos: number, reference: string,
                                   returnUrl: string) {
  const type = WALLET_TYPES[wallet];
  if (!type) throw new Error(`unsupported wallet: ${wallet}`);
  const centavos = Math.round(pesos * 100);

  const intent = await paymongo("/payment_intents", {
    data: { attributes: {
      amount: centavos,
      currency: "PHP",
      payment_method_allowed: [type],
      capture_type: "automatic",
      description: `Aetheris Arena top-up ${reference}`,
      metadata: { reference },
    } },
  });
  const intentId = intent?.data?.id;
  if (!intentId) throw new Error("processor returned no payment intent id");

  const method = await paymongo("/payment_methods", {
    data: { attributes: { type } },
  });
  const methodId = method?.data?.id;
  if (!methodId) throw new Error("processor returned no payment method id");

  const attached = await paymongo(`/payment_intents/${intentId}/attach`, {
    data: { attributes: { payment_method: methodId, return_url: returnUrl } },
  });
  // This URL is the whole point: following it opens the wallet app with the
  // merchant and amount already set.
  const redirect = attached?.data?.attributes?.next_action?.redirect?.url;
  if (!redirect) throw new Error("processor returned no redirect url");

  return { intentId, redirect };
}
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const sb = db();
  const { data: auth } = await sb.auth.getUser(token);
  if (!auth?.user) return json({ error: "Not signed in" }, 401);
  const uid = auth.user.id;

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
  const action = String(body.action ?? "");

  const { data: p } = await sb.from("profiles")
    .select("user_id, email, nickname, approved, frozen").eq("user_id", uid).maybeSingle();
  if (!p) return json({ error: "No profile" }, 403);
  if (p.frozen) return json({ error: "Account is frozen" }, 403);
  if (!p.approved) return json({ error: "Account is not approved yet" }, 403);

  // Says whether the automatic route is available at all, so the page can show
  // the button or fall back to the QR without guessing.
  if (action === "status") {
    return json({ available: Boolean(PAYMONGO_SECRET), min: MIN_TOPUP, max: MAX_TOPUP,
                  wallets: Object.keys(WALLET_TYPES) });
  }

  if (action === "createGcashTopUp" || action === "createWalletTopUp") {
    if (!PAYMONGO_SECRET) {
      return json({ error: "Instant top-up is not set up yet. Use the free QR route below.",
                    available: false }, 503);
    }

    // Defaults to gcash so the older action name keeps working unchanged.
    const wallet = String(body.wallet ?? "gcash").toLowerCase();
    if (!WALLET_TYPES[wallet]) {
      return json({ error: "Choose GCash or Maya." }, 400);
    }

    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount < MIN_TOPUP || amount > MAX_TOPUP) {
      return json({ error: `Top up between ${MIN_TOPUP} and ${MAX_TOPUP} pesos.` }, 400);
    }
    // Whole centavos only: a fractional request cannot be matched against what
    // settles, and the webhook compares the two before crediting anything.
    const pesos = Math.round(amount * 100) / 100;

    // A player who closed the tab mid-payment gets the SAME payment back rather
    // than a second one. Two live intents means two chances to pay twice.
    const { data: open } = await sb.from("payment_intents")
      .select("id, amount, redirect_url, provider_intent_id, wallet, created_at")
      .eq("user_id", uid).eq("status", "awaiting_payment").eq("wallet", wallet)
      .gt("created_at", new Date(Date.now() - 30 * 60 * 1000).toISOString())
      .order("created_at", { ascending: false }).limit(1);
    const reuse = open?.[0];
    if (reuse && Math.abs(Number(reuse.amount) - pesos) < 0.009 && reuse.redirect_url) {
      return json({ redirectUrl: reuse.redirect_url, amount: Number(reuse.amount), reused: true });
    }

    // Recorded BEFORE the processor is called, so a payment that settles always
    // has a row to match against. The other order loses money on a crash: the
    // player pays and the webhook finds nothing to credit.
    const { data: rows, error: insErr } = await sb.from("payment_intents")
      .insert([{ user_id: uid, email: p.email, nickname: p.nickname,
                 amount: pesos, provider: "paymongo", wallet,
                 status: "awaiting_payment" }])
      .select("id").single();
    if (insErr || !rows) return json({ error: "Could not start the top-up" }, 500);

    const reference = `AA-${rows.id}`;
    const returnUrl = String(body.returnUrl ?? "").startsWith("https://")
      ? String(body.returnUrl) : "https://aetheris-chi-rose.vercel.app/";

    try {
      const { intentId, redirect } = await createWalletCheckout(wallet, pesos, reference, returnUrl);
      await sb.from("payment_intents")
        .update({ provider_intent_id: intentId, redirect_url: redirect,
                  updated_at: new Date().toISOString() })
        .eq("id", rows.id);
      return json({ redirectUrl: redirect, amount: pesos, reference, wallet });
    } catch (e) {
      // Nothing was paid, so the row is closed off rather than left looking live.
      await sb.from("payment_intents")
        .update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", rows.id);
      return json({ error: `Could not reach ${wallet === "maya" ? "Maya" : "GCash"}: ` +
                          `${(e as Error).message}` }, 502);
    }
  }

  // Lets the page poll after the redirect comes back, so a player sees the coins
  // land without refreshing - the webhook is what actually credits them.
  if (action === "checkTopUp") {
    const { data: rows } = await sb.from("payment_intents")
      .select("id, amount, status, wallet, credited_at, created_at")
      .eq("user_id", uid).order("created_at", { ascending: false }).limit(1);
    const row = rows?.[0];
    if (!row) return json({ none: true });
    return json({ status: row.status, amount: Number(row.amount),
                  wallet: row.wallet, credited: Boolean(row.credited_at) });
  }

  return json({ error: `Unknown action: ${action}` }, 400);
});
