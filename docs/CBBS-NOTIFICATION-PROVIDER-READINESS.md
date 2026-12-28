# CBBS notification provider readiness

**Review date:** 28 December 2026  
**Scope:** Transactional email and WhatsApp delivery for Catchy Brows Beauty Studio  
**Status:** Research and architecture review only. No provider account, API key, DNS record, production secret, deployment or message delivery has been configured.

## Executive recommendation

Use a split-provider design:

1. **Email: evaluate Brevo Transactional Email first.** Its free plan includes transactional email and allows up to 300 sends per day, with no time limit and no credit card requirement. The free plan always includes a visible “Sent with Brevo” sticker, which is a brand-quality compromise. Brevo states that its database hosting and storage are in the EU, with primary hosting in France and Germany and Google Cloud storage in Belgium. This is a better starting point than a vendor with US-only stored data while CBBS's Supabase project is already in the EU. It does not, by itself, establish POPIA compliance.
2. **WhatsApp: use Meta's direct WhatsApp Business Platform Cloud API, not a paid intermediary at the outset.** This avoids taking on an additional BSP/platform subscription before there is a paying customer base. Meta still charges for delivered business messages by recipient market and message category. This requires more engineering than email, including approved utility templates, a registered business number, a WhatsApp Business Account, an access token and webhooks.
3. Keep email and WhatsApp delivery independently enabled. Do not turn on the current all-or-nothing dispatcher until it has channel-level gates, provider-specific templates, secrets and tests.

This is a recommendation for the next implementation phase, not authorisation to create accounts or enable sending.

## Email provider comparison

| Provider | Current free allowance / entry price | Stored data location | Important trade-off |
|---|---|---|---|
| **Brevo** | Free: 300 emails/day; transactional email included | Brevo states EU database storage/hosting: France, Germany and Belgium | Free messages include a visible Brevo sticker; sender-domain authentication is required |
| **Resend** | Free: 3,000 emails/month, 100/day; Pro $20/month for 50,000/month | Resend states stored customer data, messages and logs are in the United States | EU sending region does not move stored data to the EU; evaluate POPIA section 72 transfer safeguards |
| **Postmark** | Free Developer plan: 100/month; paid plans start at $15/month for 10,000 | Confirm contractual processing locations before selection | Strong transactional focus, but the free allowance is small for routine production notices |

### Why Brevo is the initial recommendation

- It includes transactional email on the free plan: 300 sends per day, without a time limit.
- It documents EU-based data hosting and storage.
- The REST API supports sending transactional messages and webhooks. Brevo also documents UUID-based idempotency support with a 30-minute TTL.
- Its Free plan always appends “Sent with Brevo”. Starter is listed from $9/month, but branding removal is an add-on; do not assume that paying the base Starter price alone removes it.
- A domain owned and controlled by CBBS must be authenticated before sending. Brevo supports domain authentication using DNS records, including DKIM and DMARC-related setup.

**Branding decision:** The Free plan is suitable for an integration test and low-volume operational pilot, but the visible sticker may not be acceptable for a polished customer-facing brand. Do not purchase a paid plan just to hide the sticker until CBBS has revenue and the monthly cost has been approved.

### Resend as an alternative

Resend's free plan has a higher monthly limit than Postmark and does not advertise a visible provider sticker in its pricing summary. However, Resend explicitly says stored customer data, message content, delivery logs, webhook payloads and account records are held in the United States. Selecting an EU sending region changes the sending route, not data storage. Its DPA includes EU Standard Contractual Clauses, but those should not be assumed to satisfy POPIA section 72 without a CBBS-specific legal assessment.

## WhatsApp direct Cloud API

### Message pricing for South African (+27) recipients

Meta's current WhatsApp Business Platform rate card is effective 1 October 2026. Current South Africa list rates reported from that rate card are:

| Message category | USD per delivered message | Approximate ZAR per message |
|---|---:|---:|
| Utility (booking / quote / appointment update) | $0.0095 | R0.17 |
| Marketing (offers / promotions) | $0.0379 | R0.68 |
| Authentication | $0.0095 | R0.17 |
| Service replies | $0.0095 after the free tier | R0.17 after the free tier |

The approximate ZAR values use **USD 1 = R17.897**, the published 28 December 2026 South African weighted-average rate. Meta bills in USD; actual bank conversion, applicable taxes and fees may differ.

Illustrative Meta message charges at that exchange rate:
- 1,000 utility messages: about **R170.02**.
- 1,000 marketing messages: about **R678.30**.
- Meta provides the first 1,000 delivered service messages per business phone number each month free. This free tier applies to service replies, not utility templates. Unused service messages do not roll over.
- Messages sent by customers to the business are not charged by Meta.

Do not budget using the older 12-cent estimate published before the October 2026 rate update. The current USD utility rate is $0.0095, which is approximately 17 cents at the 28 December 2026 rate above.

### WhatsApp policy and technical requirements

- A customer must give opt-in permission for subsequent WhatsApp messages. A customer merely providing a phone number is not enough. Meta recommends separate opt-ins by message category and requires opt-outs to be honoured.
- Business-initiated conversations require an approved Message Template. Free-form text is only permitted inside the open 24-hour customer-service window after the user sends a message. A quote link or booking update sent outside that window therefore needs an approved template.
- Setup requires a Meta Business Portfolio, a WhatsApp Business Account, a registered business phone number, a system-user access token with the relevant WhatsApp permissions and a webhook endpoint subscribed to the WABA.
- Confirm whether CBBS should use a new/dedicated business number or an existing number. Do not migrate, register or repurpose the owner's everyday WhatsApp number before checking the effect on the WhatsApp Business App and any available coexistence option.
- The current CBBS message renderer creates fixed plain-text content. It is not yet an approved Meta template model. Each automated WhatsApp event must be rebuilt as a structured, versioned utility template with approved name, language and parameters. Do not send the current free-text preview through the Cloud API outside an open customer-service window.
- Keep promotional content out of utility templates. Meta determines the final message category; wording that adds offers or promotional material may make the message marketing.

### Why direct Meta is preferable initially

A direct Cloud API integration avoids adding a BSP subscription and an intermediary to a very low-volume workflow. It does place more responsibility on CBBS/Swayphics to manage business verification, phone registration, permanent credentials, approved templates, delivery webhooks, opt-out evidence and rate monitoring. A BSP should be reconsidered only if the direct integration is too difficult to operate or a provider offers a clear, priced operational benefit.

## CBBS-specific architecture changes required before enabling any provider

The current dispatcher must not be enabled as-is:

1. **Separate channel readiness.** The worker currently has a single `transport.ready` boolean and returns before claiming any notifications when it is false. Replace this with explicit email and WhatsApp readiness and allow the database claim RPC to claim only enabled external channels. Keep the internal inbox channel excluded.
2. **Independent feature gates.** Default both channels to disabled. Require a global delivery switch plus a separate channel switch; missing credentials, an invalid sender identity or missing template IDs must fail closed.
3. **Keep customer channel controls.** Email dispatch must respect `email_transactional_enabled`. WhatsApp dispatch must require `whatsapp_transactional_consent_at` and a valid phone number. Direct-marketing evidence is separate and must not authorise transactional messages, or vice versa.
4. **Provider-specific message formats.** Email can use the existing reviewed fixed-copy templates. WhatsApp needs a dedicated template-parameter model and verified approved template IDs. Do not treat the existing plain-text `RenderedNotification` as a Cloud API template.
5. **Webhook reconciliation.** Record provider accepted/delivered/bounced/failed status safely. Verify webhook signatures, reject replayed or malformed events, and never store whole provider payloads unnecessarily.
6. **Idempotency and retry safety.** Preserve the existing outbox lease model. Brevo's documented idempotency TTL is 30 minutes; it must not be the only duplicate-protection mechanism for retries that may happen after that window. Treat provider acceptance without database acknowledgement as an ambiguous outcome requiring reconciliation, not an automatic blind resend.
7. **Protect quote-link bearer tokens.** The raw event-quote token currently exists only in the owner's browser at link creation/reissue time; the database stores only its hash. Automatic quote email delivery must not put the raw bearer token into a general-purpose outbox payload in plaintext. Keep manual link sharing until a secure one-time server-side delivery handoff is designed and tested.
8. **Keep the current provider transport disabled.** No email or WhatsApp messages should be queued for provider delivery as a result of this review.

## POPIA and cross-border data checks

- POPIA section 72 restricts transfers of personal information outside South Africa unless a permitted protection mechanism or exception applies. A provider's EU or US region does not, by itself, prove compliance.
- Before any live sending, retain and review the provider's current DPA, subprocessor list, security controls, retention/deletion terms, breach-notification obligations, and the contractual mechanism relied on for section 72.
- Brevo states its core database hosting/storage is in the EU. Resend states stored data is in the US and that its DPA incorporates EU SCCs. These facts inform the assessment but do not constitute a legal conclusion about POPIA.
- Meta's WhatsApp Business Platform has its own business messaging and data obligations. Verify the applicable Meta terms, data location controls available for the account, subprocessors and cross-border transfer basis before using it with CBBS customer details.
- Send only the minimum information required for a specific customer service update. Never send internal notes, enquiry narratives, customer response notes, payment-card data or unrelated customer records.
- Marketing consent must remain independent, affirmative, purpose-specific and channel-specific. The current manual message drafts are service updates only.

## Release and rollout sequence

1. Confirm the CBBS-owned sending domain and sender address. Do not use Swayphics' email identity as CBBS's sender.
2. Review Brevo's DPA, subprocessors, EU data location and free-plan branding. Create the account only after the CBBS owner approves the provider.
3. Authenticate the CBBS sending domain using the exact DNS records Brevo provides. Verify SPF/DKIM/DMARC and sender identity. Do not invent DNS values or publish records before domain ownership is confirmed.
4. Refactor the dispatcher into separately gated email and WhatsApp channels; keep both switches off in code/config by default.
5. Build and test the Brevo adapter with synthetic recipients, provider idempotency, verified webhooks, retries, bounce handling and the real outbox lease lifecycle.
6. Separately complete Meta Business Portfolio/WABA/number setup and confirm the phone-number strategy with the owner. Submit utility templates for review and store approved template IDs as secrets/configuration.
7. Implement and test the structured WhatsApp template adapter and status webhook. Confirm recorded transactional opt-in and unsubscribe behaviour with test records.
8. Complete POPIA section 72 and privacy review, controlled end-to-end testing, owner acceptance and explicit release approval before enabling any delivery switch.

## Sources and current vendor references

- [Brevo Free plan limits](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan)
- [Brevo pricing and plans](https://help.brevo.com/hc/en-us/articles/208589409-About-Brevo-s-pricing-plans)
- [Brevo data storage location](https://help.brevo.com/hc/en-us/articles/360001005510-Data-storage-location)
- [Brevo transactional email API](https://developers.brevo.com/docs/send-a-transactional-email)
- [Brevo sender-domain authentication](https://help.brevo.com/hc/en-us/articles/12163873383186-Authenticate-your-domain-with-Brevo-Brevo-code-DKIM-DMARC)
- [Resend pricing](https://resend.com/pricing)
- [Resend data residency and GDPR information](https://resend.com/security/gdpr)
- [Postmark pricing](https://postmarkapp.com/pricing)
- [Meta WhatsApp Business Platform pricing and rate cards](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)
- [Meta WhatsApp Business Messaging Policy](https://whatsappbusiness.com/policy/)
- [Meta WhatsApp Cloud API overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview)
- [Meta WhatsApp message-template API](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates/)
- [POPIA, section 72](https://www.justice.gov.za/legislation/acts/2013-004.pdf#page=25)
- [USD/ZAR rate published 28 December 2026](https://currencyapi.com/central-bank-exchange-rates/sarb/usd)

## Verification and deployment boundary

This document records provider research and implementation requirements only. No provider account was created, no API key was requested or stored, no DNS record or Supabase secret was changed, the dispatcher remains non-delivering, and no live customer message was sent.


## Channel-scoped dispatcher implementation

The worker and database claim routine now support a list of independently enabled external channels. The database validates the channel list, claims only matching email or WhatsApp rows, and rejects the internal owner inbox channel. The dispatcher also checks the claimed row against its enabled channel list before pre-send authorization.

The current Edge Function configuration remains `readyChannels: []`, so both channels stay disabled and the worker performs no reminder enqueue, database claim or external send.

**Operational note:** rows queued for a channel that is not enabled remain pending. Before that channel is enabled in a future release, review and expire or reconcile its pending backlog so old booking or reminder notices are not sent unexpectedly. The provider-readiness review and no-production-change boundary remain in force.


## Brevo transactional email adapter and delivery reconciliation

The draft dispatcher now includes a provider-specific Brevo adapter. It sends only existing reviewed plain-text templates through `POST /v3/smtp/email`, authenticates with the Brevo `api-key` request header, and uses the immutable notification UUID in the `IdempotencyKey` custom email header. It also sends a minimal `X-Mailin-custom` correlation value containing only the outbox UUID.

The adapter exposes the `email` channel as ready only when all four settings are valid:
- `CBBS_EMAIL_DISPATCH_ENABLED=true`;
- `CBBS_BREVO_API_KEY` is present;
- `CBBS_BREVO_SENDER_EMAIL` is a valid sender address;
- `CBBS_BREVO_SENDER_NAME` is present.

With these values absent, the ready-channel list remains empty, so the dispatcher exits before enqueueing reminders or claiming outbox rows. WhatsApp remains independently disabled.

Network and server errors are treated as ambiguous provider outcomes and retried after 60 seconds with the same UUID. Brevo documents a 30-minute idempotency lifetime; this protects an immediate retry, but is not a substitute for reconciliation where a retry is delayed beyond the provider's window. A recognised duplicate-key response is treated as already accepted, not resent.

### Delivery webhook

A separate `cbbs-brevo-webhook` Edge Function verifies the Bearer token configured in Brevo, bounds request size, accepts only allowlisted delivery events, and passes only the notification UUID, SHA-256 event key, provider message ID, normalized event type and timestamp to a service-role-only database function. No raw webhook payload, recipient email, subject or message body is stored.

The database stores a deduplicated `notification_delivery_events` ledger and latest `provider_delivery_status` on the outbox row. A valid Brevo event also reconciles an interrupted provider handoff, preventing an accepted email from being blindly retried because the dispatcher's acknowledgement failed. Older webhook events cannot regress a newer status. The ledger is owner-readable through RLS, not publicly readable.

Brevo documents Bearer-token webhook authentication. A live webhook will still need creation in Brevo with the same secret configured in `CBBS_BREVO_WEBHOOK_BEARER_TOKEN`. No webhook or secret has been created. Subscribe only to the required transactional status events; do not enable marketing/open/click tracking as part of this delivery integration.

### Future settings (not configured)

| Variable | Purpose |
| --- | --- |
| `CBBS_EMAIL_DISPATCH_ENABLED` | Explicit email-only dispatch switch; must remain false/absent until separately approved |
| `CBBS_BREVO_API_KEY` | Brevo transactional API key |
| `CBBS_BREVO_SENDER_EMAIL` | CBBS-owned, Brevo-verified sender address |
| `CBBS_BREVO_SENDER_NAME` | Approved sender display name |
| `CBBS_BREVO_WEBHOOK_BEARER_TOKEN` | Independent webhook authentication secret (minimum 32 characters) |

The sender domain, provider DPA/subprocessors, POPIA cross-border transfer basis, free-plan branding and account ownership still require CBBS owner review. Quote-link emails remain manual because raw quote bearer tokens are not stored in the outbox. The adapter does not send marketing copy, HTML, attachments, WhatsApp messages or event quote links.

### Verification boundary

Adapter and webhook tests use injected mock fetch/RPC implementations only and make no provider network calls. CI runs the migration against disposable PostgreSQL 17. No Brevo account, API key, sending domain, DNS record, webhook, Supabase secret, live migration or scheduled workflow has been configured.
