-- Applied live as "payment_intents_wallet_choice".
alter table public.payment_intents
  add column if not exists wallet text not null default 'gcash'
  check (wallet in ('gcash','maya'));

create index if not exists payment_intents_open_by_wallet_idx
  on public.payment_intents(user_id, wallet, created_at desc)
  where status = 'awaiting_payment';

comment on column public.payment_intents.wallet is
  'gcash or maya. The open-intent lookup filters on it so a player is never '
  'handed back a redirect for the wallet they did not pick.';
