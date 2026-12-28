# CBBS owner daily and weekly operational summaries

**Status:** Implemented in draft PR #25. Database migration and Edge Function are not deployed; scheduled workflow is dormant unless explicitly enabled.

## Delivery and timing

- Daily snapshot: 20:00 South Africa time (18:00 UTC), covering the current local calendar day from midnight up to generation time.
- Weekly snapshot: Sunday 20:00 South Africa time (18:00 UTC), covering Monday midnight through Sunday generation time.
- Both summaries are stored as internal owner notifications and appear in the existing owner notification inbox.
- Sunday intentionally produces both the daily snapshot and the weekly snapshot as separate reports.
- Summary keys are unique by local day or Monday-start week. Re-running a schedule does not create duplicate summaries.
- GitHub scheduled workflows run from the repository's default branch and may be delayed. They are not a hard real-time scheduler.

## Included metrics

Each summary contains aggregate counts only:

- Activity received during the reporting window: appointments created, reschedule requests, new customer records, training enrolments and event enquiries.
- Current pending queues: appointment requests, reschedule requests, training enrolments and event enquiries.
- Confirmed workload over the next seven days: appointments, training seats and event bookings.
- Unread payment alerts and total unread internal owner alerts.

Names, contact details, private notes, owner responses, addresses, payment references and raw customer payloads are not included.

## Security boundaries

The summary endpoint uses a dedicated bearer secret and calls one service-role-only database function. The database function is SECURITY INVOKER, revoked from PUBLIC/anon/authenticated and granted only to service_role. It only creates an internal inbox record with aggregate counts.

The notification dispatcher has an additional channel boundary: it claims only email/WhatsApp and rejects internal-channel rows during final authorisation. Internal owner alerts and summaries therefore cannot enter external provider handoff.

No email or WhatsApp provider is configured for CBBS, and no owner-channel contact preference/consent configuration is in place. Summaries are in-app only. This workflow does not send email or WhatsApp messages.

## Enablement prerequisites

After the PR is reviewed and merged, a separate release operation must:

1. Apply the migration to the CBBS Supabase project.
2. Deploy the cbbs-owner-summary-scheduler Edge Function.
3. Set Edge Function secret CBBS_OWNER_SUMMARY_WORKER_SECRET (at least 32 random characters).
4. Set repository variable CBBS_OWNER_SUMMARIES_ENABLED=true.
5. Set repository secret CBBS_OWNER_SUMMARY_WORKER_URL to the deployed function URL and CBBS_OWNER_SUMMARY_WORKER_SECRET to the same value.

With the enable variable absent or false, the scheduled workflow exits without making a network request. Manual workflow_dispatch can enqueue a daily or weekly snapshot once enabled.

No extension such as pg_cron or pg_net is required. No service-role key is placed in GitHub or browser code; GitHub stores only the dedicated endpoint secret. Do not enable the workflow before the migration and function are deployed.
