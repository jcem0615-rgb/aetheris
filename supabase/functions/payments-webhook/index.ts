import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.49.4";

// Where money ENTERS the arena automatically.
//
// The manual path credits a wallet because the owner looked at a screenshot.
// This one credits it because the payment processor said, server to server, that
// pesos settled. That is the only difference that matters, and it is the whole
// reason to have this: a screenshot proves nothing and can be edited in a phone
// gallery in thirty seconds.
//
// WHY THIS FUNCTION HAS verify_jwt OFF, AND WHY THAT IS NOT A HOLE
//
// PayMongo has no Aetheris session and cannot send a player's token, so the
// platform's JWT check has to be off or every callback is rejected. The
// authentication is an HMAC signature over the exact bytes received instead,
// which is strictly stronger than a JWT here: it proves the body was written by
// somebody holding the webhook secret and has not been altered in flight.
//
// It FAILS CLOSED. No secret configured, no signature header, a header it cannot
// parse, or a digest that does not match - every one of those is a rejection. A
// signature check that is wrong must reject everything rather than accept
// everything, because the alternative is an open endpoint that credits wallets
// from an HTTP body anyone can POST.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
// Set this from the processor's dashboard when the webhook is registered.
// Absent, nothing is accepted.
const WEBHOOK_SECRET = Deno.env.get("PAYMONGO_WEBHOOK_SECRET") ?? "";

const db = () => createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });

// The audit column is `details`, not `detail`, and PostgREST rejects an insert
// naming a column that does not exist. Written inline three times, it was wrong
// three times, and because nothing checked the returned error every one of them
// failed in silence - including the alert that fires when a player is owed
// money. One helper, and a log if even this fails, so a missing audit row can
// never again be invisible.
// deno-lint-ignore no-explicit-any
async function auditLog(sb: any, action: string, details: string) {
  const { error } = await sb.from("audit_logs")
    .insert([{ action, details, performed_by: "payments-webhook" }]);
  if (error) console.error(`audit write FAILED (${action}): ${error.message} :: ${details}`);
}

// Constant-time compare. A plain === leaks, through timing, how much of a
// forged signature was right, which is enough to find the rest a byte at a time.
function sameDigest(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
  return Array.from(sig).map((x) => x.toString(16).padStart(2, "0")).join("");
}

// PayMongo sends: Paymongo-Signature: t=<unix>,te=<test sig>,li=<live sig>
// and signs the string `<t>.<raw body>`.
//
// VERIFY THIS AGAINST THE CURRENT API REFERENCE BEFORE TAKING REAL MONEY. The
// shape below is what the documentation describes, but it was not confirmed
// field by field, and a signature scheme that is subtly wrong is worse than
// none: it looks like it is checking and is not. The fail-closed default is
// what makes being wrong here safe - it rejects everything until it is right.
function parseSignature(header: string): { t: string; sigs: string[] } | null {
  const parts = header.split(",").map((p) => p.trim());
  let t = "";
  const sigs: string[] = [];
  for (const p of parts) {
    const eq = p.indexOf("=");
    if (eq < 0) continue;
    const k = p.slice(0, eq), v = p.slice(eq + 1);
    if (k === "t") t = v;
    else if (k === "te" || k === "li") { if (v) sigs.push(v); }
  }
  if (!t || !sigs.length) return null;
  return { t, sigs };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  // Read the RAW body once. The signature covers these exact bytes, so it must
  // not be parsed and re-serialised first - JSON.stringify would reorder keys
  // and change the digest.
  const raw = await req.text();

  if (!WEBHOOK_SECRET) {
    // Deliberately terse to the caller and loud in the log: an unconfigured
    // endpoint must not look like a working one.
    console.error("payments-webhook: PAYMONGO_WEBHOOK_SECRET is not set - rejecting all events");
    return json({ error: "Webhook not configured" }, 503);
  }

  const header = req.headers.get("Paymongo-Signature") ?? "";
  const parsed = header ? parseSignature(header) : null;
  if (!parsed) return json({ error: "Missing or unparseable signature" }, 401);

  const expected = await hmacHex(WEBHOOK_SECRET, `${parsed.t}.${raw}`);
  if (!parsed.sigs.some((s) => sameDigest(s, expected))) {
    return json({ error: "Bad signature" }, 401);
  }

  // Replays of an OLD but genuinely signed body are still forgeries in effect.
  // Five minutes is enough for a slow retry and short enough that a captured
  // body is not useful later.
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(parsed.t));
  if (!Number.isFinite(age) || age > 300) return json({ error: "Stale event" }, 401);

  let event: Record<string, any>;
  try { event = JSON.parse(raw); } catch { return json({ error: "Invalid JSON" }, 400); }

  const type = event?.data?.attributes?.type ?? "";
  const payload = event?.data?.attributes?.data ?? {};
  const paymentId = String(payload?.id ?? "");
  const attrs = payload?.attributes ?? {};
  // PayMongo works in centavos.
  const centavos = Number(attrs?.amount ?? 0);
  const pesos = centavos / 100;
  const intentId = String(attrs?.payment_intent_id ?? "");

  const sb = db();

  // Anything that is not a settled payment is acknowledged and dropped. A 2xx
  // stops the processor retrying an event we will never act on.
  if (type !== "payment.paid") {
    if (type === "payment.failed" && intentId) {
      await sb.from("payment_intents").update({ status: "failed", raw_event: event, updated_at: new Date().toISOString() })
        .eq("provider_intent_id", intentId).eq("status", "awaiting_payment");
    }
    return json({ ok: true, ignored: type || "unknown" });
  }

  if (!paymentId || !(pesos > 0)) return json({ error: "Event has no payment id or amount" }, 400);

  // Claim the payment id FIRST. The column is UNIQUE, so a retry of an event
  // already credited loses this race and returns here instead of paying again.
  // This is the one line standing between a network retry and invented money.
  const { data: claimed, error: claimErr } = await sb.from("payment_intents")
    .update({ provider_payment_id: paymentId, status: "paid",
              raw_event: event, updated_at: new Date().toISOString() })
    .eq("provider_intent_id", intentId)
    .eq("status", "awaiting_payment")
    .is("provider_payment_id", null)
    .select("id, user_id, amount, email, nickname, wallet");

  if (claimErr) {
    // A unique violation here means this payment was already recorded, which is
    // the retry case and is success as far as the processor is concerned.
    console.log(`payments-webhook: ${paymentId} already recorded (${claimErr.message})`);
    return json({ ok: true, alreadyCredited: true });
  }
  if (!claimed?.length) {
    console.log(`payments-webhook: no awaiting intent for ${intentId} / ${paymentId}`);
    return json({ ok: true, alreadyCredited: true });
  }

  const row = claimed[0];

  // The amount credited is the amount WE recorded when the player asked, not the
  // one in the body - and they have to agree. A mismatch means the intent was
  // tampered with or the wrong event matched, and neither should pay out.
  if (Math.abs(Number(row.amount) - pesos) > 0.009) {
    await sb.from("payment_intents")
      .update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", row.id);
    await auditLog(sb, "Top-Up Amount Mismatch",
      `${row.email}: asked for ${row.amount} but ${pesos} settled ` +
      `(payment ${paymentId}). Nothing credited.`);
    return json({ error: "Amount mismatch" }, 409);
  }

  const { data: bal, error: walletErr } = await sb.rpc("apply_wallet_delta", {
    p_user_id: row.user_id,
    p_delta: Number(row.amount),
    p_reason: `${row.wallet === "maya" ? "Maya" : "GCash"} top-up (${paymentId})`,
    p_type: "CREDIT",
  });

  if (walletErr) {
    // The payment is real and the wallet did not move. Leave the row paid but
    // UNcredited so it is findable, and say so loudly - this is money owed.
    await auditLog(sb, "Top-Up Not Credited",
      `${row.email}: ${row.amount} settled (payment ${paymentId}) but the wallet ` +
      `did not move (${walletErr.message}). The player is owed this. Credit by hand.`);
    return json({ error: "Credited payment but wallet move failed" }, 500);
  }

  await sb.from("payment_intents")
    .update({ credited_at: new Date().toISOString() }).eq("id", row.id);
  await auditLog(sb, "Top-Up Credited",
    `${row.email}: ${row.amount} credited automatically from ` +
    `${row.wallet === "maya" ? "Maya" : "GCash"} (payment ${paymentId}).`);

  return json({ ok: true, credited: Number(row.amount), balance: bal?.[0]?.post_balance });
});
