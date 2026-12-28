# CBBS notification dispatch

The dispatcher is a provider-neutral orchestration layer. Provider delivery remains disabled until a tested adapter and credentials are configured.

## Message content

`templates.ts` contains versioned, plain-text templates for event payloads whose producers have been inspected:

- Training and event payment-deadline cancellations (customer email/WhatsApp and internal owner detail).
- Training and event missing-payment-obligation alerts (internal owner only).
- Training and event payment-verification holds (internal owner only).
- Late successful checkout review alerts (internal owner only).

Unknown event types, missing required fields, unsupported channels and malformed values return no template. Appointment confirmation, appointment rescheduling, appointment reminders, training enrolment confirmations and event enquiry responses do not yet have outbox producers/templates. They must not be inferred from the payment event payloads.

The templates use fixed copy and selectively render approved database fields. Arbitrary `reason` and `action_required` payload strings are not copied into customer-facing messages. All output is plain text, with date/time values formatted for `Africa/Johannesburg`.

The email subject and plain-text body are returned separately. A future provider adapter must map these fields to its API without adding extra content or logging personal details.

## Tests

Run:

```sh
deno test supabase/functions/cbbs-notification-dispatch/templates_test.ts
```

The tests cover all implemented event types, the intended delivery channels, invalid payloads, fixed-copy protections and South African local time formatting.
