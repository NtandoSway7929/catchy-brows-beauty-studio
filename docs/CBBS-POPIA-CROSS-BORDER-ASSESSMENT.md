# CBBS preliminary POPIA cross-border processing assessment

**Assessment date:** 29 December 2026  
**Scope:** Catchy Brows Beauty Studio (CBBS) website, backend, authentication, notifications and backup architecture  
**Status:** **PRELIMINARY — NOT LEGAL SIGN-OFF; PRODUCTION RELEASE GATE REMAINS OPEN**

This document records technical data-flow facts and legal questions that must be resolved before CBBS accepts live customer information through the proposed platform. It is not a legal opinion, a completed privacy impact assessment, or a determination that any vendor contract satisfies POPIA section 72. The CBBS responsible party and its Information Officer must review it, verify the contracting entities and obtain legal advice where needed.

## 1. Executive finding

CBBS is a South African business planning to process customer and prospective-customer information through service enquiries, appointment requests, customer accounts, training/event enquiries and business administration. The proposed platform uses a Supabase project in AWS region eu-west-1 (Ireland), Cloudflare services and GitHub Pages. These locations and providers create cross-border processing that must be assessed under POPIA.

The technical design includes useful safeguards: database row-level security, fixed allowlisted authenticated API routes, MFA-gated owner access, server-side session-token storage, EU-jurisdiction Durable Objects in source, and a proposed encrypted off-site backup design. These measures reduce risk; they do not by themselves establish a lawful transfer ground or satisfy all operator-contract duties.

**No section 72 approval is recorded.** The two vendor DPAs reviewed are useful contractual evidence, but whether their terms, contracting parties and onward-transfer protections satisfy section 72(1)(a) for CBBS must be formally determined. A provider's EU region or GDPR claims are not, by themselves, a POPIA transfer basis.

## 2. Provisional party and responsibility map

| Party | Provisional role | Must be verified |
|---|---|---|
| Catchy Brows Beauty Studio | Responsible party for customer and prospective-customer information, if it determines why and how the information is used | Exact legal name, legal form, registered/contact details, Information Officer and authority to approve vendors |
| Swayphics | Likely operator/service provider to CBBS for website and platform administration, to the extent it processes information on CBBS's instructions | Written CBBS–Swayphics operator agreement, permitted instructions, confidentiality, security, incident escalation, subcontracting and deletion |
| Supabase | Processor/operator for database, Auth and Storage services | Which CBBS legal entity is the customer under the account/Agreement; evidence the applicable DPA is in force; current subprocessor list and transfer terms |
| Cloudflare | Processor/operator for R2, and in future Workers/Durable Objects and network services | Which legal entity is the customer under the account/Main Agreement; evidence the DPA is in force; current subprocessor list and transfer terms |
| GitHub | Git-hosting and static-site provider; precise role depends on the data it receives and its account terms | Whether any personal data is sent to or retained by GitHub beyond ordinary site traffic/operational logs; applicable privacy terms and processing locations |
| Brevo | Candidate transactional email provider only; not activated | Do not treat as appointed. Review its DPA, subprocessors, transfer locations, sender account and retention before enabling |
| PayFast / Yoco | Potential payment providers; no live integration established | Review each provider's terms, hosted-checkout design, card-data boundary, webhook data and transfer basis before activation |

The connected product nicknames “CBBS” and “Primary” distinguish Cloudflare workspaces; they do not prove the legal identity of the contracting customer. The Cloudflare DPA says a person accepting it for a customer warrants that they have legal authority to bind that customer. The legal entity named in each service agreement must therefore be checked rather than inferred from an account nickname or email address.

## 3. POPIA legal test

### 3.1 Section 72 — transfers outside South Africa

Section 72(1) prohibits a responsible party in South Africa from transferring personal information about a data subject to a third party in a foreign country unless at least one statutory condition applies:

1. **Section 72(1)(a): adequate protection.** The recipient is subject to a law, binding corporate rules or binding agreement providing an adequate level of protection. The protections must effectively uphold principles substantially similar to POPIA's lawful-processing conditions and include substantially similar rules for further transfers to foreign third parties.
2. **Section 72(1)(b): consent.** The data subject consents to the transfer.
3. **Section 72(1)(c): contract with the data subject.** The transfer is necessary to perform a contract between the data subject and the responsible party, or to implement pre-contractual measures taken in response to the data subject's request.
4. **Section 72(1)(d): contract in the data subject's interest.** The transfer is necessary for a contract between the responsible party and a third party concluded in the data subject's interest.
5. **Section 72(1)(e): benefit where consent is impracticable.** The transfer benefits the data subject, consent is not reasonably practicable to obtain, and the data subject would likely have consented if it were practicable.

The existence of a service contract between CBBS and a cloud vendor is **not automatically** the section 72(1)(c) ground: that paragraph refers to a contract between the data subject and the responsible party or pre-contractual measures taken at the data subject's request. The section 72(1)(a) binding-agreement route should be evaluated for recurring platform processing, backups, operational metadata and vendor onward transfers. If another ground is relied upon, document why it applies to the particular data flow; do not insert a blanket consent statement as a substitute for that analysis.

### 3.2 Operator and security duties

Sections 20 and 21 are also relevant. An operator must process personal information only with the responsible party's knowledge or authorisation and keep it confidential. The responsible party must use a written contract to ensure the operator maintains the section 19 security measures. The CBBS–Swayphics agreement and each relevant vendor agreement must be checked against these requirements.

Section 19 requires appropriate, reasonable technical and organisational measures, identification of foreseeable risks, safeguards, regular verification and updates. Section 22 requires the responsible party to notify the Information Regulator and affected data subjects, subject to the Act, as soon as reasonably possible after there are reasonable grounds to believe that personal information was accessed or acquired by an unauthorised person. Vendor incident notices support this process but do not replace CBBS's own assessment and notification duties.

## 4. Data-flow and location register

### 4.1 Supabase — live managed project, eu-west-1

**Purpose and data:** Application database, service catalogue, appointment and event workflows, training administration, customer records, authentication records and related audit/payment-allocation metadata. The project currently has no CBBS Auth users and no Storage buckets or objects. The schema is deployed, but no CBBS production owner/customer account has been provisioned.

**Location and transfer:** Supabase identifies the selected project region as the location for the primary database and its backups. Its data-residency FAQ states that the database, Auth service and Storage objects are hosted in the selected AWS region. The project region is eu-west-1 (Ireland), outside South Africa. Supabase also states that some account information, support access, telemetry, service metadata and other operational records may be processed outside the selected region; support personnel are global, and Storage content may be cached or served through a global CDN depending on configuration and users' locations.

**Contract evidence reviewed:** Supabase's current DPA describes Supabase as processor and Customer as controller (or processor where applicable), limits processing to documented instructions, requires written flow-down terms for authorised subprocessors, provides data-subject request assistance, sets out security commitments, and provides for security-incident notice without undue delay (where feasible, within 48 hours after Supabase becomes aware of a defined Security Incident). It states that the primary project database and backups remain in the selected region, while project metadata, logs, telemetry and support records may be processed elsewhere. It also provides for deletion of covered data within 30 days after a deletion event, with system-log retention up to 365 days and legal-retention exceptions.

**Section 72 conclusion:** Ireland is a foreign processing location. The DPA is relevant evidence, but the CBBS contracting customer, DPA effective status, complete subprocessor list and the legal adequacy of its onward-transfer provisions for POPIA must be confirmed. The DPA's transfer clause discusses the circumstances in which EU Standard Contractual Clauses apply; do not assume this alone resolves the distinct South African section 72 test.

### 4.2 Cloudflare R2 — backup destination

**Purpose and data:** Intended off-site storage for encrypted database archives and, if the application later stores files, encrypted Storage-object copies. The backup design uses age for the database archive and rclone crypt for Storage files, with recovery keys held separately offline. The R2 bucket is recorded in the repository's current release notes as **cbbs-production-backups**, in the CBBS Cloudflare account, with EU jurisdiction and public r2.dev access disabled.

**Location and transfer:** Cloudflare's R2 documentation distinguishes a best-effort geographic location hint from a jurisdictional restriction. It states that an R2 jurisdiction restriction guarantees that objects are stored and processed within the selected jurisdiction. Its documented eu jurisdiction means the European Union. This limits the R2 object data; it must not be interpreted as proving that every Cloudflare account record, billing record, control-plane record or other Cloudflare service is confined to the EU.

**Operational status:** No live CBBS backup export, R2 upload, Storage object transfer or restore rehearsal has been verified. The backup workflow remains disabled pending scoped credentials, GitHub Actions secrets/variables, a real encrypted transfer and a restore test. The live database currently has no CBBS Auth users, Storage buckets or Storage objects.

**Section 72 conclusion:** When encrypted archives are uploaded, the underlying information remains personal information if it can be decrypted or linked back to identifiable people. Encryption is a strong security safeguard; it does not remove the cross-border transfer from the assessment. Verify that the applicable Cloudflare agreement/DPA binds the correct CBBS customer and that its provisions and onward-transfer controls satisfy section 72 or another documented ground.

### 4.3 Cloudflare Workers and Durable Objects — proposed, not deployed

**Purpose and data:** The session broker is designed to receive sign-in, registration, MFA and authenticated API requests. It processes credentials and request metadata in memory, stores encrypted Supabase session tokens in SQLite-backed Durable Objects, and stores pseudonymous HMAC rate-limit keys and counters in a second Durable Object namespace.

**Source verification:** The current Worker source resolves both Durable Object namespaces through the EU jurisdiction. This restricts the Durable Object instances and their persisted state to the EU jurisdiction. The Worker is not deployed; no production hostname, route, secret or owner/customer session exists.

**Important boundary:** Cloudflare's Durable Objects documentation says a jurisdiction restriction controls where the Durable Object itself runs and persists its data. Workers can access that object from anywhere. The same documentation states that a Durable Object ID may be logged outside the specified jurisdiction for billing and debugging. The jurisdiction setting does not prove that the Worker receiving a request, TLS termination, request body, password, email address or client IP is processed only in the EU. Cloudflare's Regional Services documentation describes regionalising Worker request processing through a Worker Custom Domain; the current ADR proposes a path-specific Worker Route. The compatibility of that routing design with Regional Services must be checked before claiming region-restricted ingress or execution.

**Section 72 conclusion:** Treat the proposed Worker request path as additional Cloudflare processing, potentially at global edge locations, until the final hostname, routing and any Regional Services configuration are verified. EU-restricted Durable Object storage is only one part of the data-flow picture.

### 4.4 GitHub repository and GitHub Pages

**Purpose and data:** GitHub stores source code and publishes static frontend assets. The application data is intended to be sent to the backend service rather than written into repository files. Ordinary site requests may still generate technical traffic/operational data at the hosting provider.

**Sensitive-transaction boundary:** GitHub explicitly warns that GitHub Pages sites should not be used for sensitive transactions such as sending passwords or credit-card numbers. The session-broker source now calls same-origin API endpoints, but the Worker route is not deployed and the current GitHub Pages origin does not route those requests to it. The Worker README says authenticated functionality must fail closed rather than fall back to direct browser-side Supabase Auth/REST/RPC calls.

**Release control:** Do not activate password sign-in, customer registration, payment collection or other sensitive transactions on the current Pages origin. Before production, approve and test a topology in which credentials are sent only to the intended secure backend and the GitHub Pages sensitive-transaction warning has been explicitly resolved. The repository must remain the frontend source of truth unless a separate hosting decision is approved.

### 4.5 Brevo, payment providers and other integrations

Brevo is a candidate transactional email provider in the project notes, not an active provider. No Brevo credentials, authenticated sender domain, delivery webhook secret or customer message delivery is configured. Before enabling it, verify its current DPA, subprocessors, exact processing/storage locations, deletion terms, incident notice commitments and the categories of information in message content and delivery events.

PayFast and Yoco are the intended payment-provider direction, but no live payment integration or provider account has been activated in this project. Before activation, map hosted-checkout redirects, payment references, payer contact details, webhook payloads, refunds/reversals and any card-data handling. Keep full card numbers and security codes out of CBBS systems; confirm each provider's contract, PCI responsibility split and transfer arrangements.

## 5. Data categories and minimisation

The application design may process the following categories:

- **Prospects and customers:** names, email addresses, telephone numbers, appointment preferences, service selections, customer messages, event/training enquiries and service/booking history.
- **Customer accounts:** email address, Supabase user identifier, password verifier/hash maintained by Supabase, confirmation state and session/authentication records. The current live project has no CBBS Auth users.
- **Owner/staff:** account identifiers, MFA status/factor metadata, audit attribution and operational actions.
- **Payment administration:** payment references, checkout traces, verification status and allocation evidence. This is not proof that card data is stored by CBBS; the live provider integration is not active.
- **Technical/security data:** request IP used transiently for rate limiting, pseudonymous HMAC limiter keys, session identifiers/hashes, audit events and vendor operational logs.
- **Backup data:** encrypted copies of database content, which may include all the categories above when populated, plus Storage files if the service begins storing files.

**Data minimisation controls required:**

1. Keep appointment and enquiry forms limited to information needed to respond and administer the requested service.
2. Do not invite free-text disclosures of medical history, allergies, pregnancy, biometric identifiers or other special personal information through generic notes. If a genuine service-safety need requires such information, assess the applicable POPIA special-personal-information conditions separately, explain the purpose, restrict access and define shorter retention.
3. Do not collect identity documents, full payment-card details or unnecessary birth dates unless a documented requirement and lawful basis exist.
4. Avoid collecting information about children unless CBBS has separately assessed the children's-information provisions and has the required competent-person authority.
5. Keep production secrets, access tokens and raw authentication responses out of source control, browser storage, application logs and support tickets.

## 6. Controls already represented in the technical design

The following controls are useful evidence of risk reduction, not legal sign-off:

- RLS is enabled on all 30 public application tables and all six app_private tables in the live project. Direct anon execution of public functions has been removed; owner operations require the owner/AAL2 boundary.
- Authenticated browser routes use a fixed allowlist through the proposed same-origin Worker. The browser is not intended to receive Supabase access or refresh tokens. The Worker source encrypts server-held token material and uses EU-restricted Durable Object namespaces for session and rate-limit state.
- The backup design encrypts database archives before upload, encrypts Storage object names and contents client-side, keeps crypt keys separate from the R2 access key, checks archive completeness and file-content round trips, and is intended to use a private R2 bucket.
- Email and WhatsApp dispatch gates are disabled. No external customer message should be sent until provider contracts, consent rules, sender configuration and operational controls are approved.
- The project has not provisioned an owner identity or customer accounts, deployed the Worker or Edge Functions, activated payment providers, or enabled the backup workflow.

Outstanding safeguards include deployed end-to-end tests, monitoring, final session policy approval, backup restore rehearsal, operational access review, a verified deletion process across primary data and backups, and a documented breach-response procedure.

# CBBS preliminary POPIA cross-border pro
A companion [data retention and deletion decision register](CBBS-DATA-RETENTION-REGISTER.md) inventories the application records and current expiry behaviour. It leaves periods unassigned until CBBS approves the purposes, statutory/accounting exceptions and deletion approach. This is a separate open release gate; it does not implement deletion or authorise longer retention.

cessing assessment

**Assessment date:** 29 December 2026  
**Scope:** Catchy Brows Beauty Studio (CBBS) website, backend, authentication, notifications and backup architecture  
**Status:** **PRELIMINARY — NOT LEGAL SIGN-OFF; PRODUCTION RELEASE GATE REMAINS OPEN**

This document records technical data-flow facts and legal questions that must be resolved before CBBS accepts live customer information through the proposed platform. It is not a legal opinion, a completed privacy impact assessment, or a determination that any vendor contract satisfies POPIA section 72. The CBBS responsible party and its Information Officer must review it, verify the contracting entities and obtain legal advice where needed.

## 1. Executive finding

CBBS is a South African business planning to process customer and prospective-customer information through service enquiries, appointment requests, customer accounts, training/event enquiries and business administration. The proposed platform uses a Supabase project in AWS region eu-west-1 (Ireland), Cloudflare services and GitHub Pages. These locations and providers create cross-border processing that must be assessed under POPIA.

The technical design includes useful safeguards: database row-level security, fixed allowlisted authenticated API routes, MFA-gated owner access, server-side session-token storage, EU-jurisdiction Durable Objects in source, and a proposed encrypted off-site backup design. These measures reduce risk; they do not by themselves establish a lawful transfer ground or satisfy all operator-contract duties.

**No section 72 approval is recorded.** The two vendor DPAs reviewed are useful contractual evidence, but whether their terms, contracting parties and onward-transfer protections satisfy section 72(1)(a) for CBBS must be formally determined. A provider's EU region or GDPR claims are not, by themselves, a POPIA transfer basis.

## 2. Provisional party and responsibility map

| Party | Provisional role | Must be verified |
|---|---|---|
| Catchy Brows Beauty Studio | Responsible party for customer and prospective-customer information, if it determines why and how the information is used | Exact legal name, legal form, registered/contact details, Information Officer and authority to approve vendors |
| Swayphics | Likely operator/service provider to CBBS for website and platform administration, to the extent it processes information on CBBS's instructions | Written CBBS–Swayphics operator agreement, permitted instructions, confidentiality, security, incident escalation, subcontracting and deletion |
| Supabase | Processor/operator for database, Auth and Storage services | Which CBBS legal entity is the customer under the account/Agreement; evidence the applicable DPA is in force; current subprocessor list and transfer terms |
| Cloudflare | Processor/operator for R2, and in future Workers/Durable Objects and network services | Which legal entity is the customer under the account/Main Agreement; evidence the DPA is in force; current subprocessor list and transfer terms |
| GitHub | Git-hosting and static-site provider; precise role depends on the data it receives and its account terms | Whether any personal data is sent to or retained by GitHub beyond ordinary site traffic/operational logs; applicable privacy terms and processing locations |
| Brevo | Candidate transactional email provider only; not activated | Do not treat as appointed. Review its DPA, subprocessors, transfer locations, sender account and retention before enabling |
| PayFast / Yoco | Potential payment providers; no live integration established | Review each provider's terms, hosted-checkout design, card-data boundary, webhook data and transfer basis before activation |

The connected product nicknames “CBBS” and “Primary” distinguish Cloudflare workspaces; they do not prove the legal identity of the contracting customer. The Cloudflare DPA says a person accepting it for a customer warrants that they have legal authority to bind that customer. The legal entity named in each service agreement must therefore be checked rather than inferred from an account nickname or email address.

## 3. POPIA legal test

### 3.1 Section 72 — transfers outside South Africa

Section 72(1) prohibits a responsible party in South Africa from transferring personal information about a data subject to a third party in a foreign country unless at least one statutory condition applies:

1. **Section 72(1)(a): adequate protection.** The recipient is subject to a law, binding corporate rules or binding agreement providing an adequate level of protection. The protections must effectively uphold principles substantially similar to POPIA's lawful-processing conditions and include substantially similar rules for further transfers to foreign third parties.
2. **Section 72(1)(b): consent.** The data subject consents to the transfer.
3. **Section 72(1)(c): contract with the data subject.** The transfer is necessary to perform a contract between the data subject and the responsible party, or to implement pre-contractual measures taken in response to the data subject's request.
4. **Section 72(1)(d): contract in the data subject's interest.** The transfer is necessary for a contract between the responsible party and a third party concluded in the data subject's interest.
5. **Section 72(1)(e): benefit where consent is impracticable.** The transfer benefits the data subject, consent is not reasonably practicable to obtain, and the data subject would likely have consented if it were practicable.

The existence of a service contract between CBBS and a cloud vendor is **not automatically** the section 72(1)(c) ground: that paragraph refers to a contract between the data subject and the responsible party or pre-contractual measures taken at the data subject's request. The section 72(1)(a) binding-agreement route should be evaluated for recurring platform processing, backups, operational metadata and vendor onward transfers. If another ground is relied upon, document why it applies to the particular data flow; do not insert a blanket consent statement as a substitute for that analysis.

### 3.2 Operator and security duties

Sections 20 and 21 are also relevant. An operator must process personal information only with the responsible party's knowledge or authorisation and keep it confidential. The responsible party must use a written contract to ensure the operator maintains the section 19 security measures. The CBBS–Swayphics agreement and each relevant vendor agreement must be checked against these requirements.

Section 19 requires appropriate, reasonable technical and organisational measures, identification of foreseeable risks, safeguards, regular verification and updates. Section 22 requires the responsible party to notify the Information Regulator and affected data subjects, subject to the Act, as soon as reasonably possible after there are reasonable grounds to believe that personal information was accessed or acquired by an unauthorised person. Vendor incident notices support this process but do not replace CBBS's own assessment and notification duties.

## 4. Data-flow and location register

### 4.1 Supabase — live managed project, eu-west-1

**Purpose and data:** Application database, service catalogue, appointment and event workflows, training administration, customer records, authentication records and related audit/payment-allocation metadata. The project currently has no CBBS Auth users and no Storage buckets or objects. The schema is deployed, but no CBBS production owner/customer account has been provisioned.

**Location and transfer:** Supabase identifies the selected project region as the location for the primary database and its backups. Its data-residency FAQ states that the database, Auth service and Storage objects are hosted in the selected AWS region. The project region is eu-west-1 (Ireland), outside South Africa. Supabase also states that some account information, support access, telemetry, service metadata and other operational records may be processed outside the selected region; support personnel are global, and Storage content may be cached or served through a global CDN depending on configuration and users' locations.

**Contract evidence reviewed:** Supabase's current DPA describes Supabase as processor and Customer as controller (or processor where applicable), limits processing to documented instructions, requires written flow-down terms for authorised subprocessors, provides data-subject request assistance, sets out security commitments, and provides for security-incident notice without undue delay (where feasible, within 48 hours after Supabase becomes aware of a defined Security Incident). It states that the primary project database and backups remain in the selected region, while project metadata, logs, telemetry and support records may be processed elsewhere. It also provides for deletion of covered data within 30 days after a deletion event, with system-log retention up to 365 days and legal-retention exceptions.

**Section 72 conclusion:** Ireland is a foreign processing location. The DPA is relevant evidence, but the CBBS contracting customer, DPA effective status, complete subprocessor list and the legal adequacy of its onward-transfer provisions for POPIA must be confirmed. The DPA's transfer clause discusses the circumstances in which EU Standard Contractual Clauses apply; do not assume this alone resolves the distinct South African section 72 test.

### 4.2 Cloudflare R2 — backup destination

**Purpose and data:** Intended off-site storage for encrypted database archives and, if the application later stores files, encrypted Storage-object copies. The backup design uses age for the database archive and rclone crypt for Storage files, with recovery keys held separately offline. The R2 bucket is recorded in the repository's current release notes as **cbbs-production-backups**, in the CBBS Cloudflare account, with EU jurisdiction and public r2.dev access disabled.

**Location and transfer:** Cloudflare's R2 documentation distinguishes a best-effort geographic location hint from a jurisdictional restriction. It states that an R2 jurisdiction restriction guarantees that objects are stored and processed within the selected jurisdiction. Its documented eu jurisdiction means the European Union. This limits the R2 object data; it must not be interpreted as proving that every Cloudflare account record, billing record, control-plane record or other Cloudflare service is confined to the EU.

**Operational status:** No live CBBS backup export, R2 upload, Storage object transfer or restore rehearsal has been verified. The backup workflow remains disabled pending scoped credentials, GitHub Actions secrets/variables, a real encrypted transfer and a restore test. The live database currently has no CBBS Auth users, Storage buckets or Storage objects.

**Section 72 conclusion:** When encrypted archives are uploaded, the underlying information remains personal information if it can be decrypted or linked back to identifiable people. Encryption is a strong security safeguard; it does not remove the cross-border transfer from the assessment. Verify that the applicable Cloudflare agreement/DPA binds the correct CBBS customer and that its provisions and onward-transfer controls satisfy section 72 or another documented ground.

### 4.3 Cloudflare Workers and Durable Objects — proposed, not deployed

**Purpose and data:** The session broker is designed to receive sign-in, registration, MFA and authenticated API requests. It processes credentials and request metadata in memory, stores encrypted Supabase session tokens in SQLite-backed Durable Objects, and stores pseudonymous HMAC rate-limit keys and counters in a second Durable Object namespace.

**Source verification:** The current Worker source resolves both Durable Object namespaces through the EU jurisdiction. This restricts the Durable Object instances and their persisted state to the EU jurisdiction. The Worker is not deployed; no production hostname, route, secret or owner/customer session exists.

**Important boundary:** Cloudflare's Durable Objects documentation says a jurisdiction restriction controls where the Durable Object itself runs and persists its data. Workers can access that object from anywhere. The same documentation states that a Durable Object ID may be logged outside the specified jurisdiction for billing and debugging. The jurisdiction setting does not prove that the Worker receiving a request, TLS termination, request body, password, email address or client IP is processed only in the EU. Cloudflare's Regional Services documentation describes regionalising Worker request processing through a Worker Custom Domain; the current ADR proposes a path-specific Worker Route. The compatibility of that routing design with Regional Services must be checked before claiming region-restricted ingress or execution.

**Section 72 conclusion:** Treat the proposed Worker request path as additional Cloudflare processing, potentially at global edge locations, until the final hostname, routing and any Regional Services configuration are verified. EU-restricted Durable Object storage is only one part of the data-flow picture.

### 4.4 GitHub repository and GitHub Pages

**Purpose and data:** GitHub stores source code and publishes static frontend assets. The application data is intended to be sent to the backend service rather than written into repository files. Ordinary site requests may still generate technical traffic/operational data at the hosting provider.

**Sensitive-transaction boundary:** GitHub explicitly warns that GitHub Pages sites should not be used for sensitive transactions such as sending passwords or credit-card numbers. The session-broker source now calls same-origin API endpoints, but the Worker route is not deployed and the current GitHub Pages origin does not route those requests to it. The Worker README says authenticated functionality must fail closed rather than fall back to direct browser-side Supabase Auth/REST/RPC calls.

**Release control:** Do not activate password sign-in, customer registration, payment collection or other sensitive transactions on the current Pages origin. Before production, approve and test a topology in which credentials are sent only to the intended secure backend and the GitHub Pages sensitive-transaction warning has been explicitly resolved. The repository must remain the frontend source of truth unless a separate hosting decision is approved.

### 4.5 Brevo, payment providers and other integrations

Brevo is a candidate transactional email provider in the project notes, not an active provider. No Brevo credentials, authenticated sender domain, delivery webhook secret or customer message delivery is configured. Before enabling it, verify its current DPA, subprocessors, exact processing/storage locations, deletion terms, incident notice commitments and the categories of information in message content and delivery events.

PayFast and Yoco are the intended payment-provider direction, but no live payment integration or provider account has been activated in this project. Before activation, map hosted-checkout redirects, payment references, payer contact details, webhook payloads, refunds/reversals and any card-data handling. Keep full card numbers and security codes out of CBBS systems; confirm each provider's contract, PCI responsibility split and transfer arrangements.

## 5. Data categories and minimisation

The application design may process the following categories:

- **Prospects and customers:** names, email addresses, telephone numbers, appointment preferences, service selections, customer messages, event/training enquiries and service/booking history.
- **Customer accounts:** email address, Supabase user identifier, password verifier/hash maintained by Supabase, confirmation state and session/authentication records. The current live project has no CBBS Auth users.
- **Owner/staff:** account identifiers, MFA status/factor metadata, audit attribution and operational actions.
- **Payment administration:** payment references, checkout traces, verification status and allocation evidence. This is not proof that card data is stored by CBBS; the live provider integration is not active.
- **Technical/security data:** request IP used transiently for rate limiting, pseudonymous HMAC limiter keys, session identifiers/hashes, audit events and vendor operational logs.
- **Backup data:** encrypted copies of database content, which may include all the categories above when populated, plus Storage files if the service begins storing files.

**Data minimisation controls required:**

1. Keep appointment and enquiry forms limited to information needed to respond and administer the requested service.
2. Do not invite free-text disclosures of medical history, allergies, pregnancy, biometric identifiers or other special personal information through generic notes. If a genuine service-safety need requires such information, assess the applicable POPIA special-personal-information conditions separately, explain the purpose, restrict access and define shorter retention.
3. Do not collect identity documents, full payment-card details or unnecessary birth dates unless a documented requirement and lawful basis exist.
4. Avoid collecting information about children unless CBBS has separately assessed the children's-information provisions and has the required competent-person authority.
5. Keep production secrets, access tokens and raw authentication responses out of source control, browser storage, application logs and support tickets.

## 6. Controls already represented in the technical design

The following controls are useful evidence of risk reduction, not legal sign-off:

- RLS is enabled on all 30 public application tables and all six app_private tables in the live project. Direct anon execution of public functions has been removed; owner operations require the owner/AAL2 boundary.
- Authenticated browser routes use a fixed allowlist through the proposed same-origin Worker. The browser is not intended to receive Supabase access or refresh tokens. The Worker source encrypts server-held token material and uses EU-restricted Durable Object namespaces for session and rate-limit state.
- The backup design encrypts database archives before upload, encrypts Storage object names and contents client-side, keeps crypt keys separate from the R2 access key, checks archive completeness and file-content round trips, and is intended to use a private R2 bucket.
- Email and WhatsApp dispatch gates are disabled. No external customer message should be sent until provider contracts, consent rules, sender configuration and operational controls are approved.
- The project has not provisioned an owner identity or customer accounts, deployed the Worker or Edge Functions, activated payment providers, or enabled the backup workflow.

Outstanding safeguards include deployed end-to-end tests, monitoring, final session policy approval, backup restore rehearsal, operational access review, a verified deletion process across primary data and backups, and a documented breach-response procedure.

## 7. Required actions before production

| Priority | Required action | Evidence required to close |
|---|---|---|
| P0 | Confirm CBBS's exact legal/contracting entity, Information Officer and the person authorised to accept vendor terms | Legal-entity details, Information Officer record and documented approval authority |
| P0 | Execute a written CBBS–Swayphics operator agreement | Signed contract covering processing instructions, confidentiality, safeguards, incidents, subcontractors, deletion/return and audit assistance |
| P0 | Verify the Supabase and Cloudflare customer entities, Main Agreements and DPA effective dates | Downloaded copies or acceptance records tied to the correct legal entity |
| P0 | Obtain current subprocessor lists and map their locations/categories | Dated copies, change-notice subscriptions and a documented risk review |
| P0 | Obtain a section 72(1)(a) legal determination for Supabase and Cloudflare, including onward transfers | Written legal/Information Officer assessment that identifies the transfer ground and explains why the binding agreement or other ground meets the statute |
| P0 | Resolve the GitHub Pages sensitive-transaction warning and confirm the final domain/Worker routing architecture | Approved architecture and deployed browser tests showing credentials only reach the approved secure endpoint |
| P0 | Verify whether Worker ingress and execution are regionalised or document global processing | Cloudflare configuration evidence for the actual hostname and routing, including any Regional Services configuration; do not rely solely on the Durable Object EU namespace |
| P1 | Publish a CBBS privacy notice before collecting customer information | Notice covering responsible party/contact, purposes, categories, recipients, overseas transfers and grounds, retention, rights and complaint/contact channel |
| P1 | Establish data-subject access/correction/deletion handling | Named owner, identity verification, request log, response procedure and vendor-assistance route |
| P1 | Approve retention and deletion periods for each data set | Data retention schedule covering appointments, enquiries, accounts, audit data, notifications, logs, backups and vendor copies |
| P1 | Complete backup and disaster-recovery rehearsal | Successful encrypted export, off-site upload, isolated restore, integrity checks, key recovery and documented retention |
| P1 | Approve incident response and vendor escalation | Internal incident playbook, vendor contacts, escalation targets and a procedure to assess section 22 notices without delay |
| P2 | Assess Brevo, WhatsApp/Meta, PayFast and Yoco individually before activation | Provider-specific contracts, locations, transfer ground, data map, consent/notice and tested controls |

**Do not enable live customer registration, owner sign-in, external notifications, payment collection or scheduled backup upload until the P0 gates relevant to that flow are closed.** The absence of current customer accounts does not remove the need to complete the assessment before launch.

## 8. Assessment decision record

| Question | Current finding |
|---|---|
| Is CBBS cross-border processing present in the intended architecture? | Yes: Supabase in Ireland; Cloudflare EU storage and proposed global Worker processing; other vendor transfers may arise when enabled |
| Is section 72 compliance established? | No — legal grounds and contracting-entity status are not approved |
| Does an EU region or encrypted backup alone prove compliance? | No |
| Are vendor DPAs useful evidence? | Yes, but their application to the correct CBBS customer and sufficiency under section 72 require review |
| Is the Worker deployed with EU-only request processing? | No. The Worker is not deployed; the source restricts Durable Objects to EU, not the request ingress |
| Are backup uploads or customer notifications active? | No |
| Can production be approved from this assessment alone? | No |

**Decision:** Cross-border processing assessment remains an open production release gate. Re-review this document whenever a vendor, region, account owner, hosting topology, data category, integration or transfer mechanism changes.

## 9. Sources reviewed

1. **Protection of Personal Information Act 4 of 2013**, especially sections 19–22 and 72: https://www.justice.gov.za/legislation/acts/2013-004.pdf
2. **Information Regulator privacy notice**, section on transborder flows: https://inforegulator.org.za/privacy-notice/
3. **Supabase Data Processing Addendum:** https://supabase.com/legal/customer-resources/data-processing-addendum
4. **Supabase Data Residency and Transfers FAQ**, version 1 dated 6 October 2026: https://supabase.com/legal/privacy-resources/data-residency-and-transfers-faq
5. **Cloudflare Data Processing Addendum**, version 6.4 effective 3 April 2026: https://www.cloudflare.com/cloudflare-customer-dpa/
6. **Cloudflare R2 data location and jurisdiction restrictions**, documentation last updated 8 December 2026: https://developers.cloudflare.com/r2/reference/data-location/
7. **Cloudflare Durable Objects data location**, including jurisdiction scope and ID logging: https://developers.cloudflare.com/durable-objects/reference/data-location/
8. **Cloudflare Workers Regional Services guidance:** https://developers.cloudflare.com/data-localization/how-to/workers/
9. **GitHub Pages HTTPS and sensitive-transaction guidance:** https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https

The vendor pages and subprocessor lists can change. Re-check the live terms and location disclosures immediately before the responsible party signs off.
