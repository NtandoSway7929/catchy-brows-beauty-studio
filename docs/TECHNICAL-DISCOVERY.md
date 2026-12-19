# Technical Discovery — CBBS

**Status:** Initial repository inspection complete; architecture decisions pending  
**Inspection date:** 2026-12-19  
**Repository:** `NtandoSway7929/catchy-brows-beauty-studio`  
**Working branch:** `docs/project-foundation`

## 1. Repository inspection

Verified through the connected GitHub account:

- Repository exists and is private.
- Default branch is `main`.
- `main` contains the initial `README.md`.
- `docs/project-foundation` contains the approved requirements baseline.
- The repository had no application source files or dependency manifests when inspected.
- No existing framework, build system, database client, deployment workflow, or environment configuration could be identified.
- No existing application code was overwritten or modified.

This is a clean project foundation, not an existing application migration.

## 2. Available project assets

The current Client Websites project conversation has no attached client files available for inspection. A Library search did not identify a clearly attributable Catchy Brows Beauty Studio logo/brand pack, approved photography, or service catalogue. Unrelated beauty/hair brand assets must not be reused.

Required client inputs still to collect:

- Approved logo and any alternate logo formats.
- Brand colours, typography, and usage guidance, or approval to propose a client-specific direction.
- Authentic studio, work, team, and service photography, with permission for website use.
- Approved business description, contact details, physical/service locations, and social links.
- Final service catalogue, prices, durations, eligibility, and policies.
- Training/event details, dates, capacity, pricing, and terms.

Do not generate or publish factual business claims, service prices, testimonials, credentials, or imagery as though they were client-approved.

## 3. Infrastructure and provider discovery

No infrastructure or third-party provider has yet been connected or verified for this client project.

The following must be established before architecture selection:

| Area | Current status | Evidence needed |
|---|---|---|
| Domain and DNS | Unknown | Domain name, registrar, DNS host, account ownership/access |
| Existing website/hosting | Unknown | Current URL, hosting provider, source access, migration constraints |
| Hosting target | Not selected | Cost, runtime, regional availability, deployment controls |
| Database | Not selected | Relational data model, backup/restore, access controls, regional processing |
| Authentication | Not selected | Owner-only access, mandatory TOTP, secure recovery and session revocation |
| Payments | Not selected | South African merchant availability, fees, payment methods, verified webhooks, refunds |
| Email | Not selected | Transactional delivery, domain authentication, bounce/retry visibility |
| WhatsApp | Not selected | WhatsApp Business eligibility, approved provider, template rules and per-message costs |
| File/image storage | Not selected | Private access, upload constraints, deletion verification, backup/retention |
| Monitoring | Not selected | Error reporting, security events, uptime and alert routing |
| Backups | Not selected | Automated schedule, retention, restore testing and recovery objectives |

Do not request passwords, API keys, payment credentials, or other secrets in chat or commit them to this repository. Use provider invitations, least-privilege access, and secure environment/secret management.

## 4. Architecture selection criteria

Evaluate candidate solutions against:

1. Total recurring cost and South African payment/messaging availability.
2. Security controls for customer personal information and owner administration.
3. POPIA-conscious processing, retention, deletion, and data-subject requests.
4. Reliable scheduled jobs for payment deadlines, cancellations, reminders, promotions, and reports.
5. Transactional consistency for booking availability, payment records, capacity release, and loyalty accounting.
6. Webhook verification, idempotency, retries, and auditable state transitions.
7. Maintainability by Swayphics without unnecessary infrastructure or dependencies.
8. Backup and tested restore capability.
9. Practical deployment and preview environments without exposing production data.

A static brochure site alone cannot satisfy the approved booking, CRM, payment, calendar, audit, and scheduled-automation requirements. The final design will need a trusted server-side component and persistent data store. Exact products and hosting are not selected yet.

## 5. High-risk workflows requiring explicit technical design

Before implementation, produce state diagrams and acceptance criteria for:

- Appointment request → availability validation → owner approval → payment → confirmation → completion.
- Training/event enquiry → owner approval/quotation → enrolment/booking → partial/final payment → deadline cancellation if unpaid.
- Seven-day final-payment deadline → immediate cancellation after missed deadline → release of capacity/calendar allocations → customer and owner notifications.
- Verified payment webhook → idempotent payment recording → receipt generation.
- Appointment completion → reference image deletion → database-reference removal → verification/retry/audit.
- Loyalty earning/redemption and referral qualification.
- Account deletion, retention exceptions, and session revocation.
- TOTP recovery and owner account security.

Time zones, date arithmetic, race conditions, duplicate webhooks, failed notifications, job retries, and concurrent booking attempts must be handled explicitly.

## 6. Immediate blockers and next inputs

The first architecture decision is blocked by missing ownership/infrastructure facts:

- Whether CBBS already owns a domain and the exact domain name.
- Whether a current website or hosting account exists and must be preserved.
- Which client-approved brand and content assets are available.

Once these are established, compare a small number of viable low-cost architectures and document the selected stack, data boundaries, provider responsibilities, recurring costs, and deployment plan for approval.

## 7. Change control

This document records findings, not approvals to purchase services, change DNS, create paid infrastructure, migrate data, or deploy. Obtain explicit approval before those actions.
