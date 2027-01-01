# CBBS notification provider and release readiness

**Review date:** 1 January 2027  
**Scope:** Transactional email and WhatsApp delivery for Catchy Brows Beauty Studio  
**Provider decision:** Resend is the selected primary transactional email provider. WhatsApp remains a separate channel.

## Current setup status

- The CBBS domain `catchybrowsbeautystudio.co.za` is verified in Resend (owner-confirmed).
- Resend's DNS records coexist with HostAfrica HMail Plus records in the CBBS Cloudflare zone. HostAfrica's MX records remain authoritative for inbound mailbox delivery.
- HostAfrica HMail Plus is the human mailbox service. Resend is the application's outbound transactional email service; it does not replace the HMail Plus inbox.
- A Resend adapter, signed webhook handler, database reconciliation migration and automated tests are being prepared on `feat/cbbs-resend-email-provider`.
- No Resend API key or webhook signing secret has been stored in Supabase. No live function deployment, production migration, scheduled delivery switch or customer message is authorised by this work.
- Email and WhatsApp delivery remain fail-closed. The global worker secret, provider configuration, email enable switch and owner-approved database channel gate are independent requirements.

## Resend transactional email

The existing notification dispatcher and reviewed plain-text templates are retained. Resend becomes the email transport; the WhatsApp adapter remains separately configured and gated.

### Provider request

The Resend adapter sends only the rendered `subject` and `text` through `POST https://api.resend.com/emails`. It uses:

- A Resend **Sending access** API key, restricted to the CBBS sending domain.
- A CBBS-owned, Resend-verified sender address and approved sender display name.
- A stable `Idempotency-Key` based on the immutable notification outbox UUID.
- A `cbbs_notification_id` tag containing only that opaque UUID, allowing the webhook to correlate provider events without putting recipient details or message content into correlation metadata.

Resend documents a 24-hour idempotency-key lifetime. The outbox retry model reuses the same key. The webhook reconciles accepted messages when worker acknowledgement is interrupted. The provider key is not a substitute for the database outbox and reconciliation ledger; any unresolved ambiguous outcome outside the 24-hour window must be reviewed before retrying to avoid duplicates.

### Required server-side settings (not yet configured)

| Setting | Purpose |
| --- | --- |
| `CBBS_EMAIL_DISPATCH_ENABLED` | Explicit email-only provider enable switch; must remain false/absent until release approval |
| `CBBS_RESEND_API_KEY` | Resend Sending access API key restricted to the CBBS domain |
| `CBBS_RESEND_SENDER_EMAIL` | CBBS-owned, Resend-verified sender address |
| `CBBS_RESEND_SENDER_NAME` | Approved CBBS sender display name |
| `CBBS_RESEND_WEBHOOK_SECRET` | Resend webhook signing secret beginning with `whsec_` |

Store these only as Supabase Edge Function secrets. Never put the API key or webhook signing secret in frontend code, a public environment variable, Git, a commit, or a support message. Do not paste either secret into ChatGPT.

### Delivery webhook and privacy

The new `cbbs-resend-webhook` endpoint:

1. Verifies Resend's Svix `svix-id`, `svix-timestamp` and `svix-signature` headers against the unmodified request body.
2. Rejects invalid signatures and timestamps outside a five-minute replay window.
3. Accepts only the required transactional delivery events: `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained`, `email.failed` and `email.suppressed`.
4. Uses the `cbbs_notification_id` tag to correlate an event with the outbox row.
5. Stores only the notification UUID, hashed Svix event ID, Resend email ID, normalized delivery state and event timestamp. It does not store the raw payload, recipient address, subject or message body.
6. Deduplicates retries and prevents older events from regressing a newer delivery status.

Do not subscribe to opens, clicks, marketing, contact, domain or inbound-mail events for this transactional delivery integration.

### Resend dashboard configuration after deployment

Once the webhook function has been deployed and the signing secret stored in Supabase:

- Create a Resend webhook targeting the deployed `cbbs-resend-webhook` function URL.
- Subscribe only to the seven transactional delivery events listed above.
- Store the generated signing secret as `CBBS_RESEND_WEBHOOK_SECRET`.
- Run synthetic-recipient tests first, including delivered, bounced, complained, failed and duplicate/replayed webhook cases.

Do not create the production webhook before the endpoint is deployed and its secret is stored.

## Channel and database release gates

The current dispatcher must not be enabled merely because the Resend domain is verified or an API key exists.

1. Email and WhatsApp readiness remain independent. The email adapter requires its explicit enable switch, API key and valid sender settings. WhatsApp requires its own provider configuration and customer transactional consent.
2. The internal owner notification inbox remains in-app only and is never sent to external providers.
3. Customer email preferences and channel-scoped transactional permissions continue to be checked before provider handoff.
4. Marketing consent remains separate from transactional consent. No marketing message is authorised by this integration.
5. The owner must start a review for the email release gate, review the pre-existing queue without exposing recipient details, record a retain/expire decision for every eligible item, and separately approve the channel. A provider key or code configuration does not bypass this gate.
6. The scheduled GitHub workflow remains disabled until a separate release decision and all required secrets/configuration are in place.

The raw event-quote bearer token is not stored in the outbox. Automated quote-link emails remain disabled until a secure, one-time server-side delivery handoff is designed and tested. Continue manual owner link sharing for event quotes.

## WhatsApp

Use Meta's direct WhatsApp Business Platform Cloud API as a separate integration. It requires a Meta Business Portfolio, WhatsApp Business Account, registered business number, system-user token, webhook and approved utility templates.

- A phone number alone is not WhatsApp opt-in. Transactional WhatsApp delivery requires the existing explicit transactional consent timestamp and a valid phone number.
- Business-initiated messages outside the 24-hour customer-service window require an approved template.
- The existing plain-text email renderer is not a valid WhatsApp template model. WhatsApp needs its own structured, versioned parameters and approved template IDs.
- Do not use WhatsApp for promotional content until independent channel-specific marketing consent is recorded.
- Do not migrate or repurpose the owner's everyday WhatsApp number without first checking the impact on the WhatsApp Business App and any coexistence option.

WhatsApp remains disabled while the Meta account, number strategy, templates, secrets, webhook, consent evidence and privacy checks are incomplete.

## POPIA and cross-border processing

Resend's published security and GDPR information states that customer data, message content and logs are stored in the United States. Choosing an EU sending region changes the sending route; it should not be treated as proof that stored data is hosted in the EU.

Before any live CBBS customer information is sent through Resend:

- Review and retain the current Resend Data Processing Agreement, subprocessor list, security controls, retention/deletion terms and breach-notification obligations.
- Complete a CBBS-specific POPIA section 72 assessment and document the lawful transfer safeguard relied on for the United States processing location.
- Confirm the responsible party/operator roles and update the privacy notice and processing records where required.
- Limit outbound messages to the minimum information necessary for the customer's specific transaction. Never send internal notes, enquiry narratives, payment-card data or unrelated customer records.
- Record the decision and approval before enabling the email release gate.

Resend's GDPR/SCC materials are inputs to the assessment, not a legal conclusion that the transfer automatically satisfies POPIA. The email integration must remain disabled until the assessment is completed.

## Verification and deployment boundary

The adapter and webhook tests use injected mock `fetch` and RPC implementations. They make no requests to Resend and send no email. The database migration is tested in CI against disposable PostgreSQL 17.

This work does not create Resend credentials, set Supabase secrets, create a live Resend webhook, apply a migration to the managed CBBS Supabase project, deploy Edge Functions, enable GitHub scheduled dispatch or send customer messages.

## Official references

- [Resend Send Email API](https://resend.com/docs/api-reference/emails/send-email)
- [Resend API key permissions](https://resend.com/docs/dashboard/api-keys/permissions)
- [Resend idempotency keys](https://resend.com/changelog/idempotency-keys)
- [Resend webhook verification](https://resend.com/docs/webhooks/verify-webhooks-requests)
- [Resend webhook event types](https://resend.com/docs/webhooks/event-types)
- [Resend data protection and GDPR information](https://resend.com/security/gdpr)
- [Protection of Personal Information Act, section 72](https://www.justice.gov.za/legislation/acts/2013-004.pdf#page=25)
- [Meta WhatsApp Business Messaging Policy](https://whatsappbusiness.com/policy/)
- [Meta WhatsApp Cloud API overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview)
