-- Run the sweep on a clock instead of on somebody else's search.
--
-- expire_stale_duels was only ever called from findMatch in the duel edge
-- function, so it ran only when a player happened to look for a match. With
-- few players that is almost never: a queue row sat waiting for 62 hours
-- before anyone noticed, because the 15-minute cleanup inside the sweep had
-- had no opportunity to run.
--
-- That is not a cosmetic problem. Two things in the sweep hold money:
--
--   * an abandoned duel's two escrowed wagers stay held until it runs, so the
--     forfeit payout or (since the toss fix) the double refund never happens
--   * a stale queue row stays matchable, so the next player to search gets
--     paired against somebody who left days ago, stakes both sides, and wins
--     by forfeit while the absent player quietly loses their wager
--
-- Every minute is the finest granularity pg_cron offers and is well inside
-- the thresholds the sweep itself uses (2 minutes for an abandoned duel, 15
-- for a queue row). The work is two indexed scans over small tables when
-- there is nothing to do, which is almost always.
--
-- The findMatch call stays where it is, as a backstop: it costs nothing when
-- the cron has already cleaned up, and it means a duel is still swept if the
-- cron is ever disabled.
--
-- is_server() passes here: it falls back to session_user when no JWT claim is
-- present, and a pg_cron job runs as the postgres role. Confirmed after
-- applying - cron.job_run_details shows the job succeeding, where a failing
-- is_server() would have raised 'server-only' on every run.
--
-- Note for later: pg_cron writes a row to cron.job_run_details per run, which
-- at one a minute is about 525k rows a year and is not pruned automatically.
create extension if not exists pg_cron;

-- cron.schedule upserts on the job name, so re-running this is safe.
select cron.schedule(
    'aetheris-expire-stale-duels',
    '* * * * *',
    $$select public.expire_stale_duels();$$
);
