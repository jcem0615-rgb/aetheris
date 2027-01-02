-- One free Common buff item per account, claimed once.
--
-- WHY A DEDICATED FLAG RATHER THAN "owned_items IS EMPTY"
--
-- Emptiness looks like the obvious test and is wrong in both directions. A
-- player who buys an item before claiming would be locked out of a gift they
-- never took; and if an item were ever removed from owned_items the gift could
-- be taken twice. The flag records the event itself, which is the thing being
-- limited.
--
-- It is not in the guard_profile_columns allow-list (nickname, active_hero), so
-- it is server-only by default: a browser cannot set it back to false and claim
-- a second free item.
alter table public.profiles
  add column if not exists starter_item_claimed boolean not null default false;

-- Anyone already holding items predates the gift, so they are not owed one.
update public.profiles
   set starter_item_claimed = true
 where coalesce(owned_items, '{}'::jsonb) <> '{}'::jsonb;

comment on column public.profiles.starter_item_claimed is
  'True once the account has taken its one free Common buff item. Server-only '
  'and deliberately not emptiness of owned_items: buying an item first must '
  'not forfeit the gift, and losing one must not re-grant it.';
