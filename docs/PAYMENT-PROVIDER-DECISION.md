# CBBS — Payment Provider Decision: PayFast + Yoco

**Decision date:** 2026-12-19  
**Status:** User-selected providers for the next technical phase; merchant onboarding and sandbox proof remain outstanding.

## 1. Decision

CBBS will support **both PayFast and Yoco** as online payment providers. Ozow is no longer part of the selected implementation plan.

Both gateways will be integrated behind a common CBBS payment-provider interface. The application must not assume that one gateway is always primary. The owner/admin workflow will select an enabled provider for a payment attempt, subject to merchant account availability and provider-specific method support.

This decision does not authorise merchant activation, paid services, live transactions, production provisioning or deployment.

## 2. Common payment architecture

The CBBS payment ledger remains the authoritative business record. PayFast and Yoco are external payment processors, not the source of truth for booking status or loyalty eligibility.

The common provider contract should cover:
- create a hosted checkout/payment session;
- return a provider reference and customer redirect URL;
- verify an asynchronous payment notification;
- retrieve/reconcile transaction status where the provider supports it;
- record successful, failed, cancelled, pending and refunded outcomes;
- expose provider-specific refund operations only where supported and authorised.

Persist, at minimum, the internal payment ID, booking/enrolment/event reference, provider, provider transaction/reference ID, expected amount and currency, verified amount and currency, provider status, timestamps, notification/event ID where available, reconciliation status and audit metadata.

Do not mark a payment as paid from a browser return URL, screenshot, uploaded EFT proof or unverified callback. A successful provider event must pass authenticity checks and match the expected merchant, internal payment reference, amount, currency and permitted status transition. Process notifications idempotently and retain enough metadata to investigate duplicates, retries and disputes without storing unnecessary personal or card data.

Manual EFT remains a separate owner-reviewed payment method. Cash remains restricted to beauty appointments and is manually recorded by the owner. Provider refunds are manually initiated through the relevant provider portal unless a later, separately approved workflow enables a verified refund API; the owner records the provider refund reference and audit trail in CBBS.

## 3. PayFast integration

Use PayFast's hosted checkout and Instant Transaction Notification (ITN) flow for the initial integration unless a later technical review justifies another supported mode.

Required controls:
- generate checkout parameters and the checkout signature server-side;
- keep merchant ID/key/passphrase in server-side secret storage only;
- receive ITNs at a dedicated HTTPS endpoint;
- verify the ITN signature using PayFast's documented parameter rules;
- validate the notification source using the provider's current documented method;
- perform PayFast's server-side ITN validation request;
- compare merchant identity, internal payment reference, amount and currency with the pending CBBS payment;
- apply idempotency and safe retry handling;
- treat the browser return as navigation only, never payment proof.

PayFast publishes a Sandbox for testing. Its documentation notes that the sandbox uses a test wallet and does not reproduce all external payment methods or external bank/payment-network behaviour. Sandbox success therefore proves the integration path, not every live payment rail.

Official documentation:
- Fees: https://payfast.io/fees/
- Developer documentation and sandbox: https://developers.payfast.co.za/
- ITN validation and security checks: https://developers.payfast.co.za/docs/itn-instant-transaction-notification/

Published pricing currently shown on PayFast's Aggregation schedule includes card payments at 3.2% + R2.00 and Instant EFT at 2.0% (R2.00 minimum), excluding VAT. Other payment methods have different fees. Confirm the merchant's actual agreement, available methods, payout fees, refund fees and VAT treatment before approval.

## 4. Yoco integration

Use Yoco Checkout API for the custom Next.js application, subject to merchant eligibility and current API capabilities. It provides a provider-hosted checkout page so card details do not pass through CBBS application servers.

Required controls:
- create checkout sessions server-side using server-held credentials;
- use the provider's current webhook authentication/signature verification requirements before processing events;
- validate the merchant/account, payment reference, amount, currency and status against the pending CBBS payment;
- use idempotency and replay/duplicate-event protection;
- reconcile provider status where supported;
- never treat the browser redirect/return as payment confirmation.

Yoco's current public information describes online card payments, Apple Pay and Google Pay, with payment methods and eligibility dependent on the merchant account. Do not assume that Yoco Checkout API offers the same bank/EFT rails as PayFast. Confirm the exact methods enabled for CBBS and whether a given payment type is supported by the API before exposing it at checkout.

Official information:
- Pricing: https://www.yoco.com/za/pricing/
- Online payments: https://www.yoco.com/za/online-payments/
- Checkout API: https://support.yoco.help/en/articles/739322-yoco-checkout-api

Yoco's published Core plan currently lists online local debit/credit at 2.95% + R2.00 up to R50,000 monthly card sales and 2.75% + R2.00 above that threshold, excluding VAT. International cards have a different rate. Yoco states there is no monthly fee for its online payment options, but a once-off signup fee may apply to new merchants who sign up without buying a card machine. Confirm CBBS-specific pricing and onboarding conditions before approval.

## 5. Pricing and method selection

The published fee schedules are not directly interchangeable: each provider has different payment-method coverage, turnover bands, payout arrangements, refund charges and VAT treatment.

Before live use, obtain written merchant-specific confirmation for both providers covering:
- onboarding/verification eligibility;
- enabled payment methods for the CBBS website;
- transaction rates and fixed minimum/per-transaction charges;
- VAT treatment;
- payout schedule, cutoffs and any accelerated payout fees;
- refund and chargeback fees;
- settlement/reconciliation reports;
- sandbox/test access and webhook configuration.

The owner-facing payment flow may offer both providers only where both merchant accounts are active and the selected method is supported. The application must record which provider was used for every payment attempt and must not silently switch providers mid-transaction.

## 6. Sandbox and release gates

Before either provider is enabled for live use, independently complete and document:
1. successful hosted checkout creation and redirect;
2. successful asynchronous notification verification;
3. invalid signature/authentication rejection;
4. duplicate and replayed notification handling;
5. wrong merchant, reference, amount and currency rejection;
6. pending, failed, cancelled and delayed-notification handling;
7. provider status reconciliation;
8. partial payments and multiple payment attempts against one booking;
9. refund recording and audit history;
10. seven-day training/event deadline race handling, including a payment completed before cutoff but notified after cutoff.

PayFast and Yoco must each pass their own provider-specific tests. Passing one provider's tests does not qualify the other.

Live merchant activation, live credentials, controlled live transaction, paid infrastructure and production launch each require the relevant separate approval. Keep test and live credentials isolated and never commit secrets.

## 7. Cost references reviewed on 2026-12-19

- PayFast Aggregation card: 3.2% + R2.00; Instant EFT: 2.0%, minimum R2.00. Fees shown excluding VAT. Source: https://payfast.io/fees/
- Yoco Core online local debit/credit: 2.95% + R2.00 up to R50,000 monthly card sales; 2.75% + R2.00 above the threshold. Fees shown excluding VAT. Source: https://www.yoco.com/za/pricing/
- Yoco online payments: no monthly fee for the online payment options; a once-off signup fee may apply in the stated new-merchant/no-card-machine case. Source: https://www.yoco.com/za/online-payments/

These are public headline rates, not a quote or a guarantee of CBBS merchant eligibility. Recheck immediately before onboarding.

## 8. Supersession

This decision supersedes all earlier repository references that describe Ozow as preferred or PayFast as fallback. The selected provider set is now PayFast **and** Yoco. No provider has been onboarded or sandbox-tested for CBBS, and no application payment integration has been implemented.
