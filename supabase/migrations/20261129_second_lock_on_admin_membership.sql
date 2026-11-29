-- Applied to the live project on 2026-11-29 as second_lock_on_admin_membership.
--
-- Nothing may write itself into the admin list.
--
-- This was already refused, but only because RLS is on and no INSERT, UPDATE
-- or DELETE policy exists - the table-level grants were still open to anon and
-- authenticated. Proven refused against the live API before this ran, so it is
-- not a fix for a hole; it is a second, independent lock on the one table that
-- decides who can approve cash-outs and move player balances.
--
-- Safe by absence is the weaker kind of safe: anyone adding a write policy
-- later to solve some unrelated problem would silently unlock this. After
-- this, they would also have to grant the privilege back on purpose.
--
-- admin-actions writes here with the service role, which bypasses both RLS and
-- these grants, so Create Staff Admin and Remove Admin keep working.
--
-- Verified after applying: anon INSERT, UPDATE and DELETE all return 42501
-- "permission denied for table admins" rather than the RLS message, which is
-- how you can tell the grant - not the policy - is now the thing refusing.

revoke insert, update, delete, truncate on public.admins from anon, authenticated, public;

-- SELECT stays: the "read own admin row" policy is how the page knows to show
-- the owner portal, and it only ever returns the caller's own row.
grant select on public.admins to authenticated;

grant all on public.admins to service_role;

comment on table public.admins is
  'Who may approve money. Readable only as your own row; writes are service-role only, by grant as well as by RLS.';
