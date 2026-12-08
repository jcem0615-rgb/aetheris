-- A duel swept before the coin landed refunds both players instead of
-- forfeiting whoever happened to be dealt seat A.
--
-- The forfeit rule picks the loser with coalesce(turn_user_id, user_id),
-- "the side on the clock". But during awaiting_toss nobody is on the clock:
-- turn_user_id is set to NULL deliberately when the duel is created
-- ("nobody is up until the toss lands") and is only filled in once
-- resolveToss runs. So the coalesce fell through to user_id every time,
-- which is seat A - and seat A is assigned by `const iAmA = rnd(2) === 0`
-- at pairing.
--
-- The result: if a duel died in the toss phase, seat A lost their wager and
-- seat B was paid 1.9x, decided by a coin flip at pairing that neither player
-- saw, over a duel in which neither player ever moved. Two minutes of both
-- browsers being away was enough. Observed in the rehearsal: in one duel seat
-- A was TestA, in the next it was TestB, purely from rnd(2).
--
-- Neither side moved, so neither side forfeits. The duel is cancelled and
-- both wagers go back. The house takes nothing, which is right: there was no
-- duel to take a cut of.
--
-- The resume fix (client resumeActiveDuel + the activeDuel action) makes this
-- much harder to reach, because a returning player now re-enters the board and
-- any poll past the deadline resolves the toss. This closes the case where
-- nobody comes back at all.
--
-- The forfeit branch below is unchanged from what it replaced, character for
-- character; the awaiting_toss case is simply intercepted ahead of it.
create or replace function public.expire_stale_duels()
returns integer
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
    r record;
    n integer := 0;
    winner uuid;
    loser  uuid;
    pot    numeric;
begin
    if not public.is_server() then
        raise exception 'server-only';
    end if;

    -- Someone who closed the tab mid-search. Long enough that a real wait is
    -- never interrupted; short enough that the queue does not fill with ghosts.
    delete from public.matchmaking_queue
     where status = 'waiting' and created_at < now() - interval '15 minutes';

    -- a claim that never completed: release it so the player can be paired again
    update public.matchmaking_queue
       set status = 'waiting'
     where status = 'matching' and created_at < now() - interval '1 minute';

    for r in
        select id, user_id, opponent_user_id, mode, stake, seq, turn_user_id, state
          from public.duel_sessions
         where status = 'active'
           and (
                 (coalesce(mode,'bot') = 'pvp'
                   and coalesce(last_action_at, created_at) < now() - interval '2 minutes')
              or (coalesce(mode,'bot') = 'bot'
                   and coalesce(last_action_at, created_at) < now() - interval '1 hour')
               )
         for update skip locked
    loop
        if coalesce(r.mode,'bot') = 'pvp'
           and coalesce(r.state->>'phase', 'playing') = 'awaiting_toss' then
            -- died before the coin landed: nobody was ever on the clock
            update public.duel_sessions
               set status = 'cancelled', settled_at = now()
             where id = r.id and status = 'active';

            if found then
                perform public.apply_wallet_delta(
                    r.user_id, r.stake,
                    'Ranked Duel wager refunded (abandoned before the coin landed)',
                    'CREDIT');
                if r.opponent_user_id is not null then
                    perform public.apply_wallet_delta(
                        r.opponent_user_id, r.stake,
                        'Ranked Duel wager refunded (abandoned before the coin landed)',
                        'CREDIT');
                end if;
                n := n + 1;
            end if;

        elsif coalesce(r.mode,'bot') = 'pvp' then
            -- the side on the clock forfeits
            loser  := coalesce(r.turn_user_id, r.user_id);
            winner := case when loser = r.user_id then r.opponent_user_id else r.user_id end;
            pot    := public.duel_payout(r.stake);

            update public.duel_sessions
               set status = 'settled', result = 'WINNER:' || winner::text,
                   payout = pot, settled_at = now()
             where id = r.id and status = 'active';

            if found then
                perform public.apply_wallet_delta(
                    winner, pot,
                    'Ranked Duel won (opponent abandoned the duel)', 'CREDIT');
                n := n + 1;
            end if;

        else
            -- Vestigial: the house bot was removed and no new bot duel can be
            -- created, so this only ever fires for a row left over from before.
            -- A stake was taken for it, so refund rather than forfeit - there
            -- is no longer an opponent for that player to have lost to.
            update public.duel_sessions
               set status = 'cancelled', settled_at = now()
             where id = r.id and status = 'active';

            if found then
                perform public.apply_wallet_delta(
                    r.user_id, r.stake,
                    'Ranked Duel wager refunded (house duels discontinued)', 'CREDIT');
                n := n + 1;
            end if;
        end if;
    end loop;

    return n;
end;
$function$;
