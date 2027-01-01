-- Automatic GCash top-ups, through a payment processor.
--
-- The manual path - scan a QR, screenshot the receipt, owner matches it by eye -
-- is slow and forgeable: nothing in a screenshot proves money arrived. This
-- table backs the automatic path, where the processor tells us server-to-server
-- that a payment settled and the wallet is credited off that, not off a picture.
--
-- WHY A TABLE AND NOT JUST A WEBHOOK HANDLER
--
-- A webhook can arrive twice. Processors retry on any non-2xx, on a timeout, and
-- sometimes simply because they do - so "credit the wallet when the webhook
-- arrives" credits it twice the first time a retry happens, and that is money
-- invented out of a network hiccup. The processor's own payment id is stored
-- UNIQUE here, so the second arrival collides instead of paying out.
--
-- It also records what we asked for before we ask for it, which is what lets the
-- handler check that the amount settled is the amount requested. Without that
-- the wallet is credited from a number in an inbound HTTP body.
create table if not exists public.payment_intents (
  id              bigserial primary key,
  user_id         uuid not null references auth.users(id) on delete cascade,
  email           text,
  nickname        text,
  -- What the player asked to top up, in pesos, fixed at creation.
  amount          numeric(12,2) not null check (amount >= 50),
  -- The processor's ids. provider_payment_id is the idempotency key: one
  -- settled payment can credit a wallet exactly once, ever.
  provider            text not null default 'paymongo',
  provider_intent_id  text,
  provider_payment_id text unique,
  -- awaiting_payment -> paid, or failed/expired. 'credited_at' is separate from
  -- 'paid' so a crash between the two is visible rather than silent.
  status          text not null default 'awaiting_payment'
                  check (status in ('awaiting_payment','paid','failed','expired')),
  credited_at     timestamptz,
  -- The redirect that opens GCash, kept so a player who loses the tab can be
  -- sent back to the same payment rather than starting a second one.
  redirect_url    text,
  raw_event       jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists payment_intents_user_idx   on public.payment_intents(user_id, created_at desc);
create index if not exists payment_intents_status_idx on public.payment_intents(status)
  where status = 'awaiting_payment';

alter table public.payment_intents enable row level security;

-- A player may read their own, so the page can show "waiting for GCash" and
-- recover a lost tab. Nobody may write: the rows are created by the payments
-- function and only ever updated from a signature-verified webhook. A player who
-- could insert one could declare their own top-up paid.
drop policy if exists "read own payment intents" on public.payment_intents;
create policy "read own payment intents" on public.payment_intents
  for select using (user_id = auth.uid() or public.is_admin());

comment on table public.payment_intents is
  'GCash top-ups via a payment processor. provider_payment_id is UNIQUE so a '
  'retried webhook cannot credit a wallet twice. Read-only to players; written '
  'only by the payments edge function.';
comment on column public.payment_intents.provider_payment_id is
  'The processor''s settled-payment id. UNIQUE - this is the idempotency key '
  'that stops a replayed webhook paying out a second time.';
