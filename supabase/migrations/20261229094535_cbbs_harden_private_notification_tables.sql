-- Defence-in-depth for internal notification release-control tables.
-- Browser API roles have no grants on these tables and no RLS policies are
-- intentionally added. Keep ordinary table-owner bypass for the reviewed
-- postgres-owned SECURITY DEFINER routines; do not FORCE ROW LEVEL SECURITY.

begin;

alter table app_private.notification_channel_release_gates
  enable row level security;

alter table app_private.notification_channel_backlog_decisions
  enable row level security;

commit;
