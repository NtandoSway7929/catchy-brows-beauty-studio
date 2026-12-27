# CBBS direct-marketing consent evidence and privacy implementation

**Status:** Technical foundation in draft PR #25. Not deployed and not a legal compliance determination.

## What the consent register records

The migration `20261227194500_cbbs_customer_marketing_consent_evidence.sql` adds an append-only `public.customer_consent_events` ledger. Each event stores:

- Customer record and marketing channel: email or WhatsApp.
- Fixed purpose: direct marketing.
- Decision: explicitly granted or withdrawn.
- Source by which the choice was received.
- Privacy notice version for each grant.
- Owner Auth identity that recorded the evidence.
- Database timestamp when the evidence was entered.

Transactional booking/service communications are not represented as direct-marketing consent. A marketing opt-in is rejected unless a valid privacy notice version is supplied. Withdrawals can be recorded without a notice version.

The source is constrained to customer form, customer portal, customer email, customer WhatsApp, customer phone call, in-person, or owner-recorded verified evidence. The source identifies the receipt channel; the database also retains the signed-in owner who entered the event. This records what the owner states was received; it does not independently authenticate an email, prove a phone call, or verify an attachment.

## Security and audit controls

- The table has RLS enabled, but no direct API-role table privileges or policies are granted.
- Owner-only SECURITY DEFINER RPCs validate the current owner at execution time and have a pinned `pg_catalog` search path.
- The append-only trigger prevents UPDATE and DELETE.
- Grants and withdrawals are separate rows; previous evidence is not overwritten.
- Every successful entry writes a minimal `customer.marketing_consent_recorded` audit event in the same transaction.
- Audit JSON includes only channel, purpose, decision, notice version and source. It excludes email, phone, Auth user IDs, message text and secrets.
- The read RPC is bounded and returns no actor identifiers or raw audit JSON.

## Important legacy-data distinction

The original `customers` table has marketing-consent timestamps and transactional fields, but those legacy timestamps do not capture notice version or source. The new migration does not infer or backfill verified consent from those timestamps, and it does not modify the old fields. In the new register, a customer with only legacy timestamps therefore has no recorded verified event.

## Current functional boundary

The customer directory allows the owner to inspect the latest recorded marketing decision per channel and append a customer grant or withdrawal, with a mandatory notice version for a grant.

This is an evidence-capture feature only. It does not send messages, rewrite legacy preferences, enable marketing dispatch, or suppress already queued notifications. The existing notification outbox claim function has not been changed to consult this ledger. Do not treat the new panel as proof that marketing delivery is currently blocked after withdrawal.

## Remaining privacy and operational gates

1. Approve the actual privacy notice wording and a controlled notice-version registry before any customer-facing opt-in form uses the grant pathway.
2. Define and approve processing purposes and lawful bases for each workflow; do not assume consent is the appropriate basis for every transactional operation.
3. Add customer-facing capture and withdrawal mechanisms and securely retain the evidence that supports each source.
4. Add dispatch-time checks that use the latest direct-marketing choice by channel and purpose, including suppression of queued/retried marketing messages after withdrawal.
5. Resolve races between withdrawal and an already claimed message, including the final pre-send recheck and documented provider handoff boundary.
6. Define class-specific retention, legal hold, access/export, correction and anonymisation rules before adding deletion or retention jobs.
7. Complete operator/subprocessor and cross-border data-flow assessment, security and incident response, and responsible-party Information Officer governance with the appropriate South African review.

No lawful-basis conclusion or POPIA-compliance claim is made by this code. No hosted Supabase objects, customer data, providers, schedules, credentials or production site were changed.
