# Technical Discovery — CBBS

**Status:** Initial repository inspection complete; consolidated discovery answers incorporated; architecture proposal prepared for approval  
**Inspection date:** 2026-12-19  
**Repository:** NtandoSway7929/catchy-brows-beauty-studio  
**Working branch:** docs/discovery-architecture-plan

## 1. Repository inspection

Verified through the connected GitHub account:
- Repository is private; default branch is main.
- The docs/project-foundation branch contains the previous requirements baseline and discovery record.
- The repository had no application source files or dependency manifests at initial inspection.
- No existing framework, build system, database client, deployment workflow, or environment configuration was identified.
- This is a greenfield project, not an existing application migration.

No application code has been implemented or tested as part of this documentation update.

## 2. Consolidated discovery status

The requirements baseline now incorporates the consolidated answers received on 2026-12-19. The decisions include owner-quoted house-call and event travel charges, editable training templates, course-specific kits/materials, printed and digital certificates, percentage-based event deposits, gateway plus configurable manual EFT, official WhatsApp Business API, professional domain email, reminders 14 and 8 days before the seven-day payment deadline, points-per-rand loyalty, points-threshold VIP status, and referral qualification after the first completed and paid appointment.

Swayphics drafts content and legal policies; CBBS supplies facts and reviews; content, pricing and workflows receive joint approval. Temporary licensed imagery must be replaced before launch. Swayphics maintenance is subject to a separate agreement. The release must include all approved functionality.

## 3. Remaining decision blockers

1. CBBS owner confirmation of operating hours.
2. Final domain approval and CBBS-controlled registrar account.
3. Exact business address, public contact details and social links.
4. Owner verification of service variants, durations, eligibility and discount rules.
5. Training course details, schedules, capacity, prices, prerequisites, deposits and kit/material inclusion.
6. Event capacity/resource rules.
7. Exact time-of-day cutoff for the seven-day final-payment deadline, using Africa/Johannesburg.
8. Initial loyalty earning rate, redemption values, expiry rules and VIP threshold.
9. Referral voucher value, expiry, minimum spend, stacking and fraud rules.
10. Payment provider selection and merchant onboarding.
11. EFT evidence review responsibility and workflow.
12. Professional mailbox and transactional email provider.
13. WhatsApp business account/number onboarding, templates, opt-in wording and cost approval.
14. Data-category retention schedule and legal policy approval.
15. Hosting/database region, backups, monitoring and recurring spend approval.

These are specific decisions, not a request to repeat broad discovery.

## 4. Provider comparison summary

- **PayFast:** provisional first proof-of-concept candidate; public aggregation fees show card and Instant EFT pricing, and the ITN integration provides a server callback requiring validation.
- **Yoco:** credible alternative with hosted Checkout API, sandbox and webhooks; clarify the exact EFT route for custom website checkout.
- **Ozow:** useful comparison for bank-payment methods and published low-volume pricing.
- **Peach Payments:** obtain a written SME quote and verify supported local EFT methods.

No provider has been selected, onboarded or tested. The full comparison and recommendation are in ARCHITECTURE-AND-IMPLEMENTATION-PLAN.md.

## 5. Architecture proposal status

Proposed candidate: Next.js + TypeScript, managed PostgreSQL (Supabase is the initial candidate), server-enforced owner TOTP, private object storage, provider adapters, durable scheduled jobs and idempotent webhooks. Vercel is the leading application hosting candidate.

Important data-location caveat: Supabase's current published region list does not include South Africa. Ireland or Frankfurt would therefore require a POPIA cross-border processing assessment and documented safeguards. Region selection is not proof of compliance. If CBBS requires South African data residency, use a Cape Town-hosted managed database/storage option instead.

No production project, paid subscription, provider account or DNS change has been created or authorised.

## 6. Technical work that can proceed

- Data model and workflow state machines.
- Wireframes and responsive design system.
- Service/training content management model.
- Payment adapter contracts and webhook threat model.
- Synthetic test fixtures and QA plan.
- POPIA data map and draft retention schedule.
- Domain shortlist and provider quote comparison.

## 7. Evidence and references

See the reference list in ARCHITECTURE-AND-IMPLEMENTATION-PLAN.md for official provider pricing, API, region, authentication and backup documentation.

## 8. Change control

This discovery record is documentation only. It does not authorise purchasing, production infrastructure creation, domain registration, DNS changes, payment onboarding, migration or deployment. No application functionality has been implemented or tested.
