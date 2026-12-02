-- Guard the profile row with an allow-list instead of a deny-list.
--
-- The previous version named the columns a player must NOT change. That meant
-- every column added to profiles afterwards was writable from the browser by
-- default, and several had already slipped through. A signed-in player could
-- open the console and PATCH their own row:
--
--   * `balance` - dead cruft today, nothing reads it, but a free-money bug the
--     moment anything ever does
--   * `ref`, `receipt`, `receipt_path`, `registration_ref`,
--     `registration_receipt` - a player could rewrite their own payment
--     reference after a top-up had been approved, making their profile
--     disagree with the topup_requests row it was approved from
--   * `rank`, `registered_at`, `approved_at`, `created_at`, `date`,
--     `first_fight_done`, `first_match_completed`, `name`, `phone`, `bday`,
--     `birthday`, `payment_method`, `id`
--
-- None of those could move money on their own - wallet, wins, xp, approved,
-- frozen, role and the roster were already named and refused, and the duel
-- engine never trusts a number from the browser. But the shape of the rule was
-- wrong, and that is what gets fixed here rather than adding thirteen more
-- names to the list.
--
-- A player legitimately changes exactly two things about themselves, and the
-- client makes exactly one write to this table:
--
--     update profiles set nickname = .., active_hero = ..
--
-- So state that, and let anything added later be refused until somebody
-- deliberately opens it. The failure mode of a forgotten column flips from
-- "writable by anyone with F12" to "the app cannot write it either", which is
-- the direction a wallet wants to fail in.
--
-- is_server() still passes straight through: the edge function holds the
-- service role and is what legitimately moves wallet, wins, xp and the roster.
-- Every peso in the game moves through apply_wallet_delta, which writes
-- profiles.wallet and therefore through this trigger - verified after applying
-- this by running a 5 AC duel end to end and watching escrow, payout, wins and
-- xp all land.
--
-- A no-op write (setting a column to the value it already holds) still
-- passes, because nothing is distinct from itself. That is harmless: it
-- changes no data.
create or replace function public.guard_profile_columns()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $function$
begin
    if public.is_server() then
        return new;
    end if;

    if (to_jsonb(new) - 'nickname' - 'active_hero')
       is distinct from
       (to_jsonb(old) - 'nickname' - 'active_hero') then
        raise exception
            'only your nickname and equipped hero are yours to change; balance, progress, roster, identity and payment references are set by the server only';
    end if;

    -- Equipping still has to be something they actually own.
    if new.active_hero is distinct from old.active_hero
       and new.active_hero is not null
       and not (new.active_hero = any (coalesce(new.unlocked_heroes, array[]::text[]))) then
        raise exception 'cannot equip a hero that is not unlocked';
    end if;

    return new;
end;
$function$;
