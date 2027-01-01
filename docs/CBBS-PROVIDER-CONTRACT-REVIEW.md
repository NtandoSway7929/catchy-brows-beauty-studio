# CBBS provider contractual and transfer review

**Public-evidence review date:** 1 January 2027  
**Scope:** Supabase, Cloudflare, GitHub and Resend for the CBBS website, backend and transactional notifications  
**Status:** **PUBLIC CONTRACTS REVIEWED — ACCOUNT-SPECIFIC ACCEPTANCE AND POPIA SECTION 72 APPROVAL NOT VERIFIED**

This register distinguishes public vendor contract terms from evidence that the relevant contract has actually been accepted by the correct CBBS legal entity. It is a technical and contractual diligence record, not a legal opinion and not a conclusion that any cross-border transfer is lawful under POPIA.

**CBBS legal-entity status — owner-confirmed 1 January 2027:** the owner confirms that Catchy Brows Beauty Studio is registered as a separate legal entity/company, not a sole proprietorship. The exact CIPC-registered legal name, company registration number, registered address and authorised signatory have not yet been supplied or independently verified. The separate entity must be named as the Responsible Party in the CBBS–Swayphics agreement; do not substitute a trading name or assume that the studio's brand name is its registered company name.

## 1. Executive decision

| Provider | Public contract evidence reviewed | Account-specific agreement / DPA status | Current decision |
|---|---|---|---|
| Supabase | Current Data Processing Addendum (DPA), Data Residency and Transfers FAQ, published subprocessor list dated 12 October 2026 | CBBS-linked connector confirms organisation “Catchy Brows Beauty Studio” on Free plan and project “Catchy Brows Beauty Studio Web” in eu-west-1; legal contracting entity and account-level acceptance of Terms/DPA remain unverified. | **Not approved for live CBBS customer information until customer identity, applicable terms, subprocessor scope and POPIA section 72 assessment are verified.** |
| Cloudflare | DPA version 6.4 effective 3 April 2026, R2/Workers data-localisation documents, Cloudflare service subprocessor list dated 1 October 2025 | CBBS-linked connector authenticates through the dedicated CBBS connection; account details, legal billing profile, subscription/plan, Main Agreement version and DPA acceptance are not verified. | **Not approved for live CBBS customer information until the actual Main Agreement/DPA, legal customer and applicable product/plan terms are verified.** |
| GitHub | GitHub Data Protection Agreement (DPA), General Privacy Statement effective 27 April 2026, Subprocessor list, GitHub Pages HTTPS guidance and GitHub Actions hosted-runner documentation | The repository is under a personal GitHub User account and is public. No signed or otherwise applicable GitHub Customer Agreement for the CBBS legal entity, or DPA applicability record for this repository/Actions use, has been verified. If enabled, the planned backup job uses a GitHub-hosted VM to process plaintext database exports and Storage object bytes before client-side encryption. The runner's exact geographic region is not pinned by ubuntu-latest. | **Continue public source control/static publication only. Do not store customer Personal Information or secrets in the repository. Do not run the backup job until GitHub runner processing, contract applicability and the POPIA transfer ground are approved. Keep customer password authentication and payment-card transactions off GitHub Pages.** |
| Resend | Public Data Processing Addendum, GDPR/security and data-location disclosures, published retention information, plus the 19-page dashboard-downloaded DPA copy supplied by the owner | The owner reports that the billing profile displays “Swayphics” and confirms the registered name as Swayphics (Pty) Ltd; the CIPC certificate was not inspected. The account's underlying Terms acceptance, exact legal Customer named in that Agreement and accepting person's authority remain unverified. | **Do not enable transactional dispatch until the account contract/acceptance is reconciled to Swayphics (Pty) Ltd, the CBBS–Swayphics operator agreement and Resend sub-operator approval are executed, and US processing/onward-transfer terms, current subprocessors and a South African POPIA section 72 basis are reviewed and approved.** |

**No vendor has been granted blanket authorisation by this review.** Supabase, Cloudflare and GitHub services are in the architecture; Resend is now the integrated transactional email provider, but its customer-specific contract, US processing and POPIA transfer basis remain unapproved. Exact legal counterparties, contractual status and processing roles must be established against the account-specific agreements.

### Live account and contract-formation verification — 29 December 2026

Read-only checks against the dedicated CBBS connections confirmed the following current metadata:

- **Supabase:** the connected organisation is “Catchy Brows Beauty Studio”, on the Free plan. Its project “Catchy Brows Beauty Studio Web” (`bvqelwkeoqfzdacaoerp`) is `ACTIVE_HEALTHY` in `eu-west-1`. The connector does not expose a legal registration name, billing customer identity, acceptance timestamp, or the version of the Terms/DPA governing that organisation.
- **Cloudflare:** the dedicated CBBS connection is authenticated. The available identity check confirms only the connector profile identity; it does not establish the Cloudflare account’s contractual customer, billing entity, plan, accepted Main Agreement, or DPA acceptance record.

The public contract-formation wording needs to be distinguished from the missing account evidence:

- **Supabase:** the current [Terms of Service](https://supabase.com/terms) say the Agreement takes effect when the user clicks “I accept” or accesses/uses the Services, and a person agreeing for an organisation represents that they have authority to bind it. The [DPA](https://supabase.com/legal/customer-resources/data-processing-addendum) says it supplements and forms part of those Terms (or another applicable agreement) and takes effect on the underlying Agreement’s Effective Date. Accordingly, the absence of a separately visible DPA signature does **not** establish that no DPA applies. What remains unverified is the legal identity of the “Customer”, the relevant account user’s authority, the actual applicable Agreement/DPA version and effective date, and any separate order or agreement that varies the standard terms.
- **Cloudflare:** the current [Self-Serve Subscription Agreement](https://www.cloudflare.com/terms/) says it takes effect on click-acceptance, use/access of Services, or another indication of acceptance; a person agreeing for an entity represents that they have authority to bind it. The [DPA v6.4](https://www.cloudflare.com/cloudflare-customer-dpa/) says it forms part of the Main Agreement but defines its own effective date as the date the Customer signed or the parties otherwise agreed to the DPA. The available connector evidence does not show whether or when that agreement occurred, or which entity is the Customer. Do not infer DPA acceptance merely from connector authentication.
- **Published list dates:** Supabase’s legal index currently identifies **12 October 2026** as the latest list for Supabase Services. Cloudflare’s current service subprocessor page still states **1 October 2025** as its last-updated date. Those are public service-wide lists, not account-specific recipient logs; Cloudflare’s list is materially older and must be rechecked before onboarding.

**Release consequence:** contract acceptance is an evidence gap, not a finding that the vendors are necessarily uncontracted. Before live CBBS Personal Information is enabled, retain the legal customer name and registration details (where applicable), the accepted Agreement/DPA versions and effective dates, evidence that the accepting person had authority, and a product-specific subprocessor/data-flow confirmation. Legal review must then determine whether the contractual transfer mechanisms and actual processing satisfy POPIA section 72. No live vendor settings, contract acceptance, payment details, or production resources were changed by these checks.

## 2. CBBS facts relevant to this review

- The live Supabase project is bvqelwkeoqfzdacaoerp, configured in AWS region eu-west-1 (Ireland). A fresh read through the CBBS-linked Supabase connection confirms the project is named “Catchy Brows Beauty Studio Web”, status ACTIVE_HEALTHY, PostgreSQL 17.12, and belongs to the Supabase organisation “Catchy Brows Beauty Studio” (organisation ID japanlsghmmgouomknai). The organisation currently reports the **Free** plan. These are verified account/project metadata, not proof of the legal entity that accepted Supabase's Terms of Service or DPA.
- The live project has the CBBS database schema, but the inventory reviewed on 29 December 2026 showed no CBBS Auth users, no CBBS customer rows, no Storage buckets and no Storage objects.
- The CBBS public appointment-intake, lifecycle-maintenance, notification-dispatch and Resend-webhook Supabase Edge Functions are deployed. Notification dispatch remains gated and has not sent customer emails. The Cloudflare session-broker Worker is not deployed and has no production route or hostname.
- The CBBS Cloudflare connection is separate from the Swayphics Primary connection. Its account nickname distinguishes the workspace, not the legal contracting customer. A fresh read through the CBBS-linked Cloudflare connection confirms the dedicated connection is authenticated (connector identity is not a company registration or proof of contractual customer identity). The Cloudflare API account-details/billing read was not completed in this review; account legal name, account type, plan/subscription, billing profile, accepted Main Agreement version and DPA acceptance therefore remain **unverified**. No Cloudflare resource was changed.
- The repository NtandoSway7929/catchy-brows-beauty-studio is a **public repository owned by a GitHub User account**, not an organisation account. The GitHub Pages website is the frontend source of truth.
- The current guest-facing appointment and event forms submit browser requests directly to the configured Supabase public Edge Function endpoints. The form does not submit passwords or card details to a GitHub Pages server. Customer account authentication and payment gateway processing are not live.
- The proposed session broker uses EU-jurisdiction Durable Object namespaces in source. It is not deployed. Its EU state restriction does not regionalise Worker ingress or request processing.
- The private R2 backup bucket is recorded in the project design as EU jurisdiction. No production backup export/upload, Storage-object transfer or restore rehearsal has been verified. The backup workflow remains disabled.

These facts describe the current project state reviewed for this document. Re-verify them before production approval.

## 3. Supabase

### 3.1 Public contractual terms

**Document reviewed:** [Supabase Data Processing Addendum](https://supabase.com/legal/customer-resources/data-processing-addendum)

The current DPA says it supplements and forms part of the Supabase Terms of Service or another applicable agreement between the customer and Supabase. It says the DPA takes effect on the Effective Date of that underlying agreement. It identifies Supabase as processor/service provider and Customer as controller/business for the relevant Covered Data.

Material provisions identified:

- **Instructions and roles:** Supabase processes Covered Data on the customer's documented instructions, including the DPA, underlying agreement and customer use/configuration of the services.
- **Personnel and confidentiality:** access to Covered Data is limited to personnel with a business need and confidentiality obligations.
- **Subprocessors:** the customer provides general authorisation to the subprocessor list. Supabase requires written flow-down obligations and remains liable for authorised subprocessors' compliance under the DPA.
- **Subprocessor change notice:** if the customer subscribes to notices, Supabase says it will provide at least 30 days' notice of proposed subprocessor changes. The customer must raise an objection within five days after the notice is provided. An unresolved objection may allow termination of the affected service portion.
- **Security:** Supabase commits to technical and organisational security measures. The DPA also makes the customer responsible for securing credentials, API keys, project access controls, policies and the systems/devices used to access Supabase.
- **Incident notice:** Supabase commits to notify the customer without undue delay and, where feasible, within 48 hours after becoming aware of a defined Security Incident. The DPA defines that incident as a **confirmed breach of Supabase's security**. It also says a customer-suspected event is not a Security Incident under the DPA until Supabase determines that it meets the definition. This is not the same as POPIA section 21/22 and CBBS must not delay its own assessment because the vendor is still classifying an event.
- **Deletion and return:** the customer is responsible for exporting data it wants before account/project deletion. After a project/account Deletion Event, Supabase says it will delete Covered Data, including backup copies and authorised-subprocessor copies, within 30 days. Data in system logs may remain under the standard schedule for up to 365 days from the Deletion Event; longer statutory retention exceptions may apply. These clauses are triggered by project/account deletion, not by every ordinary customer-record deletion in CBBS's application.
- **Transfers:** the DPA incorporates EU Standard Contractual Clauses in the circumstances described in section 12. Their presence is contractual evidence for the relevant transfer framework; it is not a legal determination that POPIA section 72(1)(a) is satisfied for CBBS.

### 3.2 Processing locations

**Document reviewed:** [Supabase Data Residency and Transfers FAQ, Version 1 — 6 October 2026](https://supabase.com/legal/privacy-resources/data-residency-and-transfers-faq)

Supabase states that the selected AWS region hosts the primary PostgreSQL database, Auth service, Storage objects and project database backups. For CBBS the project region is eu-west-1 (Ireland).

Supabase also states that data may be processed outside the selected region for:
1. customer account setup, configuration and billing information (Supabase acts as controller for this category);
2. global support requests, where support personnel may access customer data when needed to resolve support issues or security events (processor);
3. telemetry, logs and service metadata used to operate and secure the platform, with the FAQ saying these logs are ingested/stored at EU-based data centres; and
4. Storage content delivered or cached through a global CDN depending on configuration and end-user location.

Therefore, **the Ireland project-region setting is not a guarantee that all account, support, telemetry or other provider processing occurs in Ireland or the EU**.

**Edge Function execution is a separate regional path.** Supabase's [Edge Functions documentation](https://supabase.com/docs/guides/functions) describes globally distributed execution, and its [Regional Invocations guide](https://supabase.com/docs/guides/functions/regional-invocation) states that requests execute near the caller by default unless a region is specified. The CBBS browser code requests `eu-west-1` for first-party appointment-intake, event-enquiry and event-quote invocations using `forceFunctionRegion`. Each handler also checks Supabase's platform-injected `SB_REGION` value and returns HTTP 503 before request-body parsing, Turnstile verification, rate limiting or business database RPCs unless it equals `eu-west-1`. The runtime value cannot be set by a caller-supplied header; direct calls routed to another region therefore cannot execute the handler's business logic. Unit tests cover the non-EU rejection and absence of downstream calls. This is not an end-to-end residency guarantee: the global API gateway may already have received/routed the request before the handler check, and logs, telemetry, support access and separate provider services remain distinct processing paths. Once deployed, test both the successful first-party `x-sb-edge-region: eu-west-1` response and rejection of a non-EU invocation. The CBBS public appointment-intake function is now deployed. However, the live first-party `x-sb-edge-region: eu-west-1` response and a non-EU invocation's HTTP 503 rejection have not yet been verified against the deployed function; source and unit tests alone are not deployment evidence.

### 3.3 Published subprocessor evidence

**Document reviewed:** [Supabase Subprocessor List page](https://supabase.com/legal/customer-resources/subprocessor-list), including the linked list **dated 12 October 2026**.

The published service-wide list names, among others:
- Supabase, Inc. (United States) for support services;
- Supabase Pte. Ltd. (Singapore) for support in marketplace-related activities;
- Amazon Web Services, Inc. (United States) for hosting;
- Cloudflare, Inc. (United States) for hosting services and CDN;
- GitHub, Inc. (United States) for authorised-user account authentication;
- Google LLC (United States) for hosting;
- OpenAI, LLC (United States) for natural-language processing and generation; and
- Vercel, Inc. (United States) for hosting.

This is a **service-wide published list**, not proof that every listed entity receives CBBS project data. The service description matters: for example, the OpenAI entry is described as a natural-language processing/generation service, not as a default recipient of every Postgres row. CBBS must request or obtain confirmation of the subprocessors applicable to the specific Supabase database, Auth, Storage, support and other products enabled for project bvqelwkeoqfzdacaoerp. Do not represent a service-wide list as the account's actual data-flow list.

### 3.4 Account evidence required

Before production approval, retain:
- the exact legal entity named as Customer in the Supabase account's Terms/Agreement and billing profile;
- the account/project acceptance date or record establishing which DPA version applies;
- a dated copy of the DPA and the applicable subprocessor list;
- confirmation of which subprocessors and locations apply to the actual Supabase products CBBS uses;
- evidence that subprocessor change notifications are subscribed to and routed to a monitored CBBS contact;
- the current security reports/certifications available under the CBBS subscription plan; and
- the account's configured support/security contacts for incident notification.

**Supabase conclusion:** the public DPA and region disclosures provide substantial contractual and technical information, but account-specific applicability and the POPIA section 72 ground remain unverified. A legal review must specifically consider the DPA's conditional SCC mechanism, onward transfers, global support and service-wide subprocessor scope.

## 4. Cloudflare

### 4.1 Public contractual terms

**Document reviewed:** [Cloudflare Data Processing Addendum, Version 6.4, effective 3 April 2026](https://www.cloudflare.com/cloudflare-customer-dpa/)

The DPA says it forms part of a Cloudflare Enterprise Subscription Agreement, Self-Serve Subscription Agreement or another written/electronic Main Agreement. It takes effect on the date the customer signs or otherwise agrees to it. A person accepting it for a customer warrants that they have full legal authority to bind that customer.

Material provisions identified:

- **Roles and instructions:** the customer is controller (or processor in a chain) and Cloudflare is processor/sub-processor as applicable. Cloudflare processes Personal Data for the limited purpose of providing its services and according to written customer instructions.
- **Security and confidentiality:** Cloudflare commits to appropriate technical and organisational safeguards, authorised access and confidentiality obligations.
- **Incident response:** Cloudflare must notify the customer without undue delay after becoming aware of a Personal Data Breach and provide reasonable cooperation and assistance. No fixed number of hours is stated in the DPA clause reviewed.
- **Data-subject requests:** Cloudflare forwards qualifying requests to the customer and provides reasonable assistance where it can. The customer verifies the requestor; Cloudflare may charge for assistance.
- **Deletion/return:** other than where law requires otherwise, after termination/expiry of the Main Agreement or completion of the service, Cloudflare will, at the customer's choice, delete or return Personal Data processed under the DPA. The clause reviewed does not specify a universal number of days.
- **Subprocessor changes:** Cloudflare's DPA provides at least 30 days' advance notice of new/replacement subprocessors. The customer has ten days from notification to object on reasonable data-protection grounds. If no timely objection is made, the DPA deems the customer to have consented and waived the objection right. CBBS must therefore route notices to a monitored contact and calendar the objection deadline.
- **Transfers:** the DPA includes transfer terms and EU SCC/other mechanisms for the data-protection regimes it addresses. Those terms must be reviewed for the actual transfer and are not a completed POPIA section 72 determination.

### 4.2 Published subprocessor evidence

**Document reviewed:** [Cloudflare Sub-Processors — for Cloudflare services](https://www.cloudflare.com/gdpr/subprocessors/cloudflare-services/), page last updated **1 October 2025**.

The published list identifies third-party functions/locations including:
- Slack Technologies, Inc. (United States), customer-support communications;
- Zendesk, Inc. (global AWS hosting locations stated as United States, EEA, Japan and Australia), customer support/account management;
- Salesforce, Inc. (United States), customer support/account management;
- Google LLC (EEA, United States, Australia and India), Developer Platform, Zero Trust and AI Gateway;
- Oracle America, Inc. (United States, EEA, UK, Japan, Australia, Canada and Singapore), Developer Platform and Cache Reserve;
- AWS (United States and EEA), Cloudflare Email Security; and
- a number of Cloudflare Group affiliates, including entities in the United Kingdom, Singapore, Australia, Germany, Portugal, France, Japan, Canada, Netherlands, UAE, India, South Korea, Mexico, Malaysia, Sweden and Switzerland.

This list covers Cloudflare services generally. It does not establish that every named subprocessor receives R2 object data or CBBS Worker request content. CBBS should confirm the relevant subprocessor categories for R2, Workers, Durable Objects, account support and security services, and should subscribe to the Cloudflare subprocessor RSS/contract notices.

### 4.3 Location controls and their limits

- **R2:** Cloudflare's R2 documentation says a jurisdictional restriction guarantees objects in a bucket are stored and processed within the specified jurisdiction. eu means the European Union. Once an R2 bucket is created, its jurisdiction cannot be changed. This is a restriction for R2 bucket objects; it is not a guarantee that all Cloudflare account, billing, support, control-plane or other service data stays in the EU.
- **Durable Objects:** Cloudflare says an EU jurisdiction namespace restricts where the Durable Object itself runs and persists data. Workers may access it from anywhere in the world, and a Durable Object ID may be logged outside the selected jurisdiction for billing/debugging. The source code's jurisdiction("eu") setting therefore does not establish EU-only Worker request ingress.
- **Regional Services:** Cloudflare's Data Localization Suite documentation says Regional Services can regionalise TLS termination and Worker execution for a configured hostname. The documentation states that Regional Services is an Enterprise add-on and applies to configured Regional Hostnames/custom domains; it does not automatically apply to every Worker Route. The CBBS Worker is not deployed and its current source/ADR path-based Route is not evidence that Regional Services is available or configured. Do not promise EU-only Worker ingress on the current architecture.
- **Private bucket:** a private bucket and client-side archive/file encryption are valuable security controls, but they do not by themselves settle the legal basis for cross-border processing.

### 4.3.1 Self-Serve Agreement and Free Services payment restriction

**Documents reviewed:**
- [Current Cloudflare Self-Serve Subscription Agreement](https://www.cloudflare.com/terms/)
- [Updated Self-Serve Subscription Agreement effective 15 January 2027](https://www.cloudflare.com/terms-update/)

The current Self-Serve Subscription Agreement says it becomes effective when the customer accepts it, uses/accesses the Services or otherwise indicates acceptance. A person accepting for an entity represents that they are authorised to bind that entity. The current version states that an updated agreement takes effect on **15 January 2027**; the updated text was reviewed separately and retains the same relevant card-data restriction.

Both the current and published future versions prohibit processing or collecting personal or business credit-card information on any Internet Property receiving Cloudflare **Free Services**, unless Cloudflare expressly permits it in writing. The current version places this in section 2.2.1(h); the future version retains the corresponding restriction. The future version also continues to incorporate applicable product/plan and service-specific terms.

**CBBS consequence:** do not add card-number or card-security-code fields to any CBBS website/property receiving Cloudflare Free Services. Retain a payment-provider-hosted checkout flow that redirects the customer to the provider's own hosted checkout page. Before selecting a provider, verify that the checkout is genuinely hosted on the provider's domain and does not place card-entry fields or card data on the CBBS Internet Property (for example, an embedded/iframe form may need separate contractual review). No payment provider or card collection is currently active.

This is a Cloudflare contractual restriction for the relevant Free Services property, not a general ban on all external payment providers. The exact CBBS Free Services and Internet Properties covered must be confirmed against the account's accepted terms. Do not assume a connected Cloudflare account or an EU R2 bucket proves which Self-Serve Agreement version the CBBS customer accepted.

**Turnstile scope to verify:** CBBS's current website source optionally renders Cloudflare Turnstile on appointment/event intake when the public Turnstile site key and other online-intake configuration are present. Cloudflare's [Turnstile plans](https://developers.cloudflare.com/turnstile/plans/) list a Free plan and state that Turnstile can be used independently without other Cloudflare services. Its [Turnstile overview](https://developers.cloudflare.com/turnstile/) says it can be embedded without routing site traffic through Cloudflare's CDN. The [Turnstile Privacy Addendum](https://www.cloudflare.com/turnstile-privacy-policy/) lists signals such as client IP address, TLS fingerprint, User-Agent, site key and associated origin. It describes Cloudflare acting as CBBS's processor when signals are used to secure the website, and as a separate controller when it uses signals to improve Turnstile's bot-detection capabilities. The same addendum says Turnstile does not access, store or transmit form entries or other page inputs. The CBBS code has the integration, but production site-key configuration and actual activation have not been verified. The controller-side Turnstile improvement purpose is separate from the security service CBBS instructs Cloudflare to provide and must be reflected in the POPIA/legal and privacy-notice review. As a precaution, confirm with Cloudflare whether a deployed CBBS property using free Turnstile is an "Internet Property receiving Free Services" for section 2.2.1(h). Until clarified, retain the external hosted-checkout-only design and do not collect card data on the CBBS site.

### 4.4 Account evidence required

Before production approval, retain:
- the exact legal entity named in the CBBS Cloudflare Main Agreement and billing profile;
- the account's applicable Self-Serve or Enterprise agreement and DPA acceptance/effective date;
- the product/plan entitlement for R2 jurisdiction, Workers, Durable Objects, and any Data Localization/Regional Services features;
- a dated copy of the relevant subprocessor list, proof that notices are monitored and the contact responsible for the ten-day objection window;
- the actual R2 bucket jurisdiction evidence and the exact service/region settings used by deployed resources; and
- the real Worker hostname, routing, TLS/Regional Services configuration and test evidence if a Worker is ever deployed.

**Cloudflare conclusion:** the public DPA provides useful processor obligations and incident/deletion terms, but there is no account-specific proof here that the correct CBBS legal entity accepted it. EU R2 and Durable Object restrictions are narrower than an EU-only Cloudflare data-processing guarantee. The CBBS plan must not be assumed to include Enterprise Regional Services.

## 5. GitHub and GitHub Pages

### 5.1 Actual repository context

The repository NtandoSway7929/catchy-brows-beauty-studio is currently:
- **public**;
- owned by GitHub account NtandoSway7929; and
- owned by a GitHub **User** account, not an organisation account.

This means repository content and GitHub Pages output are publicly accessible. Do not commit customer records, enquiry exports, credentials, secrets, private keys, screenshots containing customer information or production database dumps. Publishing a code repository is not a suitable method to provide CBBS with access to private customer information.

### 5.2 Public contractual and privacy documents

**Documents reviewed:**
- [GitHub Data Protection Agreement](https://github.com/customer-terms/github-data-protection-agreement)
- [GitHub General Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement), effective **27 April 2026**
- [GitHub Subprocessors](https://docs.github.com/en/site-policy/privacy-policies/github-subprocessors)
- [GitHub Pages HTTPS and sensitive-transaction guidance](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https)

The GitHub DPA says it forms part of a GitHub Customer Agreement between GitHub, Inc. and the Customer, covering the legal entity's use of Online Services. The DPA defines Online Services as services/software provided under a written and executed agreement. It sets out roles, documented instructions, security, audit reporting, incident response, transfers and deletion. It excludes Previews unless expressly designated as covered.

However, the repository is in a personal User account. No executed Customer Agreement, entity-specific organisation account or DPA acceptance evidence for the CBBS legal entity has been supplied or verified. **Do not assume the GitHub DPA is in force for CBBS merely because a public DPA page exists.**

If the DPA applies, material terms include:
- GitHub notifies the customer of a Security Incident without undue delay;
- GitHub supports investigations and takes reasonable mitigation steps;
- the customer remains responsible for its own legal incident notifications;
- GitHub may transfer Customer Personal Data to the United States and other countries where GitHub or subprocessors operate, subject to the stated safeguards;
- GitHub returns or deletes Customer Personal Data after completion of the Services in accordance with its retention/deletion policy; and
- new subprocessors are notified at least 30 days before they receive Customer Personal Data.

GitHub's Subprocessor page says its list applies to Enterprise customers and to GitHub services governed by the DPA. The current published list includes subprocessors with processing in the United States and other locations, including Cloudflare as a content-delivery provider. Confirm whether the applicable GitHub service/account contract actually makes that DPA and list binding.

The General Privacy Statement separately describes GitHub's controller-side processing of account and service information. It says this can include account details, user content/files, device/IP/service-use information and website usage information. It describes product development and improvement, including AI and machine-learning technology, among its purposes for Personal Data it processes as controller. This statement does **not** establish that CBBS customer data in the Supabase database is sent to GitHub or used to train models. It does mean CBBS must keep customer information and secrets out of GitHub repositories/issues and clarify which data is GitHub customer content versus GitHub controller-side account/usage data.

### 5.2.1 GitHub Terms of Service: public repository content and AI-training licence

**Document reviewed:** [GitHub Terms of Service, effective 27 April 2026](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service), particularly sections A, D.3–D.5 and J.1–J.3.

The Terms distinguish an individual **Personal Account** from an **Organization** (a shared workspace potentially associated with an entity and multiple users). The CBBS repository is currently owned by the individual GitHub User account `NtandoSway7929`, not a CBBS organisation or verified entity account.

The Terms state that:
- the account user owns the content it creates, but grants GitHub and its affiliates the licences in D.4–D.8;
- section D.4 gives GitHub and its affiliates a worldwide licence to store, host, archive, parse, display and copy repository content as necessary to provide, develop and improve the service, expressly including training AI Features and training/developing/improving affiliate AI and machine-learning models/technologies;
- section D.5 allows other GitHub users to view and fork content placed in public repositories; and
- section J.3 permits an individual account user to opt out of certain AI Feature Input/Output use going forward, but expressly says that this opt-out does not limit the separate rights granted under D.4–D.8 and does not apply to content stored in public repositories that is not itself AI Feature Input/Output.

**CBBS consequence:** the source code and other files committed to this public repository are publicly viewable/forkable and fall within the published GitHub content licence. The personal-account AI Feature opt-out is not a control that removes the D.4 licence for repository content. This is a licence concerning content committed to GitHub; it is **not evidence that GitHub receives CBBS's Supabase customer database** or that such database content has been used to train a model.

Keep all customer Personal Information, enquiry exports, production database dumps, access tokens, passwords, API keys, backup recovery keys, private certificates and support screenshots containing customer information out of the repository, issues, pull requests and CI logs. Do not rely on making a repository private or opting out of AI Feature input/output use as permission to commit customer data or secrets. A move to an organisation or a negotiated Customer Agreement would require a separate account-contract decision and would not retrospectively make public repository content private or withdraw rights already granted.

### 5.3 GitHub Actions hosted runners — proposed backup processing

**Documents reviewed:** [Using GitHub-hosted runners](https://docs.github.com/en/actions/how-tos/manage-runners/github-hosted-runners/use-github-hosted-runners) and [GitHub Actions secure-use guidance](https://docs.github.com/en/actions/reference/security/secure-use).

The proposed backup workflow uses the ubuntu-latest runner label. The workflow connects to the Supabase database and writes logical SQL exports to the GitHub-hosted VM's temporary filesystem. It archives and encrypts the database export with age on that VM before uploading the encrypted archive to the private EU-jurisdiction R2 bucket. If Storage objects exist, the runner reads the object bytes from Supabase and encrypts them locally through rclone crypt before upload.

GitHub confirms that it provisions a new VM for each hosted job and decommissions it when the job ends. This reduces persistent runner-state exposure but does not remove GitHub from the processing chain: while the job runs, its VM can access plaintext CBBS database exports and, if present, Storage bytes. The workflow's runner label does not specify a fixed geographic region. No backup has run and no live CBBS customer information has been processed by this workflow.

**Contract and POPIA consequence:** the GitHub agreement/DPA that applies to a public repository under an individual User account, GitHub Actions usage, the runner's actual processing location and the onward-processing terms must be established before a backup job handles live personal information. Do not treat age/rclone encryption of the R2 upload as proof that GitHub never receives plaintext. The workflow now contains a separate CBBS_BACKUP_GITHUB_RUNNER_APPROVED=true gate in addition to CBBS_BACKUP_ENABLED=true; this only prevents accidental execution and is not itself legal approval.

### 5.4 GitHub Pages sensitive-transaction boundary

GitHub states that GitHub Pages sites should not be used for sensitive transactions such as sending passwords or credit-card numbers. HTTPS is supported, but HTTPS alone does not override that warning.

The current guest appointment and event forms submit data from the browser directly to Supabase public Edge Function endpoints; they are not designed to send passwords or card numbers to a GitHub Pages server. The current form does collect names, contact details, appointment/event preferences and sometimes address/free-text information, so the Supabase processing and privacy disclosures still require approval.

The authenticated customer/owner session-broker path is a different issue: the Worker is not deployed or routed, and the website cannot be treated as having a live first-party authenticated API merely because the Worker source exists. **Do not enable password sign-in, customer sessions or payment-card collection on the current GitHub Pages origin.** Resolve the final secure custom-domain/backend route and test where credentials are transmitted before enabling authentication.

### 5.5 Account evidence required

Before treating GitHub as a contracted processor for CBBS, retain:
- confirmation whether the GitHub account is used personally or under a CBBS/Swayphics legal entity;
- the executed/accepted Customer Agreement and DPA, if applicable;
- the relevant plan/product terms governing GitHub Pages and repository services;
- the actual DPA/subprocessor notice mechanism and contacts, if applicable; and
- confirmation that the public repository and Pages site contain no Personal Information or secrets.

**GitHub conclusion:** the existing public personal-user repository is a source/publication platform, not a private customer-data store. Until a CBBS legal-entity agreement/DPA is verified, treat GitHub's public privacy statement as controller-side terms for the GitHub account and GitHub's DPA as a public contractual template whose applicability to this repository is unconfirmed.

## 6. Resend transactional email

### 6.1 Actual integration and release state — 1 January 2027

The repository's Resend adapter, notification dispatcher and Resend webhook receiver are deployed to the live CBBS Supabase project. The owner confirmed that the Resend API key, webhook signing secret, worker authentication secret, sender address and sender display name were saved. The sender is configured as `hello@catchybrowsbeautystudio.co.za`. The owner also confirmed that the GitHub workflow dispatch variable remains false and the Supabase email dispatch setting remains false.

The live `app_private.notification_channel_release_gates` records show both email and WhatsApp in `review_required`, with no approval metadata and zero reviewed items. The live notification outbox and delivery-event tables each contained zero rows at the time of review. No customer email has been authorised or sent by this integration. Secret values are not exposed by the connected tools and were not read back.

### 6.2 Data sent and processing locations

If later enabled, the Resend adapter sends transactional email to the recipient address with message metadata and plain-text content. Depending on the event, the content may include a customer name and limited appointment, training or event details. The adapter uses reviewed templates and does not attach reference images. The webhook reconciliation design stores limited provider event identifiers, event type and timestamps in the CBBS ledger rather than a raw webhook payload or email body.

Resend states that customer data, including message content, delivery logs, webhook payloads and account records, is stored in the United States. The sending region selected for a domain controls where email is routed and sent from; it does not determine where stored data resides. Resend states that email and log data is retained for 30 days on Free, Pro and Scale plans. The public DPA says customer data is deleted within 90 days after account termination, subject to its terms and legal exceptions.

**Public subprocessor snapshot — 1 January 2027:** Resend's Trust Center lists the following US-based subprocessors at the organisation level: Amazon Web Services (hosting/sending infrastructure), Supabase (database/authentication), Vercel (server hosting), Cloudflare (web application firewall), Datadog (monitoring), Inngest (background jobs), Svix (webhooks), Plain (support), Google Workspace (communications), and others. It also lists TypeSafe AI for spam/phishing detection. Resend states that TypeSafe processes a sample of sent emails for spam/phishing detection with zero data retention and no model training. Resend states that Anthropic does **not** receive message content from normal sending through the Emails API; Anthropic receives content only when the customer uses specified dashboard AI or Inbox features. CBBS's deployed adapter uses the Resend Emails API and webhook, not Resend Inbox or its dashboard AI features. The public list is not a per-account or per-product processing map, so Resend must confirm which listed subprocessors actually receive CBBS message content, email addresses, event metadata, webhook data and account/support information, and for what purpose. The public Trust Center states at least 14 days' written notice before adding or replacing a subprocessor, with an objection/discontinuation process under the DPA.

**Transfer finding:** the US is a foreign processing/storage location for CBBS email data. Do not describe an EU sending region as EU data residency. Email addresses, message content, delivery metadata and related logs must be treated as personal information where they identify or relate to a customer.

### 6.3 Contract and DPA evidence

Resend's public Data Processing Addendum identifies Plus Five Five, Inc. as the provider and contains processing instructions, confidentiality, security measures, subprocessor flow-down obligations, data-subject-request assistance and breach notification without undue delay. Resend's current public security/GDPR page states that a GDPR Article 28 DPA is pre-signed by Resend and fully executed when a customer signs up, with the executed account copy available from the dashboard. The public DPA itself says it becomes binding when the Customer enters into the Agreement or executes the DPA. This is evidence that a standard DPA is intended to apply to every account; it does not prove which CBBS legal entity entered into the Agreement, who accepted it, or which version is attached to the CBBS account.

**Important scope and role question:** the DPA defines "Data Subject" by reference to people in the EEA or whose rights are protected by EU Data Protection Laws, or a CCPA "Consumer". Its definition of "Personal Information" is broader and refers to living individuals or households. Exhibit A identifies recipients of emails as data subjects and says email metadata, address and message content are transferred; it also says Resend acts as Controller for the processing of customer representatives' account-related personal information. The exact application of these definitions and role allocations to South African email recipients is not expressly resolved for POPIA in the public wording. CBBS should obtain written clarification from Resend confirming whether South African recipient data is covered by the DPA's processor obligations, which party is responsible for each processing purpose, and which onward-transfer terms bind every subprocessor.

The DPA's defined Data Protection Laws list the CCPA, EU GDPR, Swiss law and UK law. Its express Standard Contractual Clause transfer mechanisms cover EEA, UK and Swiss transfer scenarios. The published DPA does not expressly refer to POPIA or establish that its contractual protections meet both statutory limbs in section 72(1)(a), especially substantially similar lawful-processing principles and further-transfer provisions. Resend's EU-U.S. Data Privacy Framework statement is expressly tied to personal data received from the EU and UK and should not be represented as a South African section 72 mechanism.

**Account evidence required:** the account-downloaded DPA PDF has now been supplied by CBBS and reviewed. The copy itself is evidence of Resend's standard signed form, but it does not identify the CBBS customer legal entity or prove that the entity accepted the underlying Resend Terms. Retain the account's acceptance/contract record, verify the legal customer and the accepting person's authority, obtain and date the current subprocessor list and its change-notice mechanism, and confirm account-level retention/deletion settings and support/security contacts.

### 6.3.1 Account-specific DPA copy reviewed — 1 January 2027

CBBS supplied a 19-page dashboard-downloaded PDF titled `resend-dpa-signed.pdf`. The copy states that the DPA was updated on 31 December 2025. On page 13, the Resend signature block contains the DocuSign signature of Zeno Rocha Bueno Netto, identified as CEO of Plus Five Five, Inc., dated 14 January 2026. The customer signature/name/title/date fields on that page are blank. Exhibit B names the Data Exporter only as “Customer, as specified in the Agreement”; the PDF does not fill in CBBS's legal name, address or customer contact.

**Resend billing-profile and legal-name finding — owner-confirmed 1 January 2027:** the owner reports that the Resend billing profile displays “Swayphics” and confirms that the registered company name on the CIPC registration is **Swayphics (Pty) Ltd**. The CIPC certificate itself has not been inspected in this review, so this is recorded as owner-confirmed information, not independently verified documentary evidence. Obtain the account's accepted Terms/contract record and a billing document/invoice that identifies the legal customer, then reconcile both to the CIPC certificate and the accepting person's authority. Do not relabel the Resend agreement as a CBBS account based only on the sender domain or project name.

If the contracting Customer is Swayphics (Pty) Ltd, the intended relationship must be documented as a processor chain: CBBS as the responsible party/controller for its customer-booking data; Swayphics (Pty) Ltd as CBBS's operator/processor where it handles that data on CBBS's instructions; and Resend as a further processor/sub-operator used by Swayphics. This classification must be checked against the real functions and contracts, not assumed from account ownership. The draft CBBS–Swayphics operator agreement remains unsigned in the current review record. Before any live notification, CBBS must approve the subcontracting and processing instructions in writing, the Swayphics contracting identity must be verified, and the agreement must cover confidentiality, security, incident reporting, sub-operators, assistance, return/deletion and audit cooperation. POPIA section 72 must then be assessed for the actual transfer chain, including the Resend US recipient and onward transfers.

The blank customer signature fields do **not**, by themselves, establish that no DPA applies. The preamble (and section 12) says the DPA becomes legally binding when the Customer enters into the underlying Agreement or executes the DPA. However, this PDF alone does not prove the CBBS account's Terms acceptance, the acceptance date, the legal entity named as Customer, or the accepting person's authority. Those facts must be verified from the Resend account/underlying Agreement record.

The account copy confirms several material clauses already described above: Section 2 generally makes Resend a processor for Customer Personal Data except for expressly separate purposes; Section 4.5 requires written subprocessor agreements with comparable data-protection obligations and leaves Resend liable for their performance; Sections 4.2–4.4 provide at least 14 days' notice and an objection/discontinuation mechanism; Section 6.1 identifies the United States as Resend's primary processing location; Sections 8.6–8.7 require breach notice without undue delay and reasonable assistance; and Exhibit A says Customer/user data is deleted within 90 days after account termination. Exhibit A also identifies email recipients as data subjects for the schedule and identifies, at minimum, message metadata, email addresses and message content as transferred data.

The account copy does not remove the scope question: the defined “Data Subject” refers to EEA/EU-protected individuals or CCPA consumers, while the “Personal Information” definition is broader. Its express SCC transfer mechanisms remain framed around EEA, UK and Swiss transfers. The DPA does not expressly identify POPIA or state that its terms are designed to satisfy section 72 for South African recipient data.

**Clarification request:** the owner reports that a written clarification request has been sent to `privacy@resend.com`. Resend's response has not yet been received or reviewed. The request seeks confirmation of South African recipient coverage and roles, the actual subprocessor chain for the Emails API/webhooks, onward-transfer safeguards, retention/deletion, incident notification and account DPA applicability. Do not treat the request itself as vendor confirmation.

### 6.4 South African transfer decision

The public DPA and published security measures are relevant evidence, but **they do not close POPIA section 72 for CBBS**. The responsible party/Information Officer and South African legal adviser must document the transfer condition for each intended type of email. Section 72(1)(c) may be assessed for specific transactional notifications where the transfer is genuinely necessary to perform a contract with the data subject or to implement pre-contractual measures taken in response to that person's request. It should not be assumed for every message or for unrelated provider/operational data. Section 72(1)(b) consent, where relied on, must be informed and specific to the transfer; a generic privacy notice checkbox must not be used as a substitute for the complete assessment. Direct marketing requires separate lawful-basis and section 69 review.

**Decision:** Resend is technically integrated but is not approved for live customer dispatch. Keep the provider and worker dispatch switches false, keep the database release gate in `review_required`, and do not send real customer messages until the account-specific contract, POPIA transfer ground, privacy notice, retention and owner approval are recorded.

## 7. POPIA section 72 implications

The providers reviewed publish different combinations of controller/processor terms, international-transfer provisions, locations and subprocessors. Those mechanisms are drafted around several privacy regimes, especially GDPR and US privacy laws. A GDPR statement, EU region, Standard Contractual Clause, Data Privacy Framework certification, encryption setting or account nickname is **not by itself** a legal finding that POPIA section 72(1)(a) has been met.

Before CBBS uses any of these services to process live customer Personal Information, its responsible party/Information Officer and South African legal adviser must:
1. identify the exact foreign recipient and its legal entity;
2. identify the relevant data categories, processing purpose and whether each vendor is an operator, independent responsible party or sub-operator;
3. identify support, account/billing, telemetry, CDN, subprocessor and onward-transfer locations;
4. examine the actual binding agreement and not merely a public template;
5. determine and document the specific section 72(1) condition relied on for each transfer; and
6. record approval, review date, contact for notices, and the process for responding to contract/subprocessor changes.

Do not use a blanket privacy-notice consent checkbox as a substitute for this assessment. The legal sufficiency of each binding DPA and its onward-transfer terms under section 72 remains for a South African legal determination.

## 8. Consolidated action register

| Priority | Action | Owner / evidence required | Release effect |
|---|---|---|---|
| P0 | Confirm CBBS legal entity, Swayphics legal entity and each provider's customer entity | CBBS/Swayphics authorised representatives; registration records and exact agreement customer names | Blocks execution of operator agreement and provider DPAs |
| P0 | Verify Supabase Main Agreement/DPA acceptance, date and account customer | Supabase account/billing agreement copy and acceptance record | Blocks live customer data in Supabase |
| P0 | Obtain service-specific Supabase subprocessor confirmation for the actual DB/Auth/Storage/support products | Dated Supabase response or applicable service subprocessor schedule; subscribe to 30-day notices and route five-day objection window | Blocks section 72 approval |
| P0 | Verify Cloudflare Main Agreement/DPA acceptance, customer legal entity and plan | CBBS Cloudflare billing/terms record and DPA effective date | Blocks live customer data or backup upload to Cloudflare |
| P0 | Confirm which CBBS Internet Properties receive Cloudflare Free Services and keep card data off those properties | Accepted Self-Serve Agreement/version and property/service map; payment flow must use an externally hosted checkout page unless Cloudflare gives written permission | Blocks any card-entry flow on a Free Services property |
| P0 | Verify whether the deployed CBBS site actually uses the optional free Turnstile integration and whether that makes it an Internet Property receiving Free Services | Check public site key/configuration and obtain Cloudflare contractual clarification; disclose Turnstile signals in the privacy notice when enabled | Confirms applicability of the card-data restriction and cross-border notice |
| P0 | Confirm Cloudflare subprocessor scope and notice routing | Dated product/service-specific list; subscribe to update notices and calendar ten-day objection period | Blocks section 72 approval |
| P0 | Resolve whether Workers Regional Services is available and needed | Cloudflare entitlement record and final Worker hostname/routing diagram | No EU-only Worker ingress claim before evidence |
| P0 | Decide the GitHub contractual role and public-repository posture, and assess whether an entity account/Customer Agreement is needed | Account owner/legal entity and executed/accepted agreement evidence if applicable; confirm that no customer data or secrets are committed | Blocks treating GitHub as an approved processor; public content remains visible/forkable |
| P0 | Verify the Resend account DPA and obtain written scope/role clarification for South African recipients | Executed account copy, CBBS legal customer and authorised signatory confirmed, Resend confirmation of coverage/roles for South African recipients, dated subprocessor list and retention/deletion details | Blocks live transactional email dispatch |
| P0 | Complete a South African section 72 legal determination for each actual foreign transfer, including Resend | Written legal/Information Officer assessment citing the particular statutory ground and onward-transfer analysis | Blocks production launch with live Personal Information |
| P0 | Keep GitHub Pages password/card processing disabled until a secure backend topology is deployed and tested | Architecture approval plus browser-level request tests | Blocks account authentication/payment activation |
| P1 | Subscribe to vendor contract/subprocessor change notices and assign monitored contacts | Supabase, Cloudflare and GitHub notification settings/records | Operational contract monitoring |
| P1 | Ensure all vendor incident notices reach CBBS's responsible party immediately and retain the response clock | Verified customer contact details, escalation procedure and tabletop test | Production incident readiness |
| P1 | Reconcile vendor deletion/return commitments with CBBS retention and backup schedule | Approved data-retention register and tested deletion/restore procedure | Production deletion readiness |

## 9. Contractual evidence log

| Provider | Public evidence reviewed on 29 December 2026 | Important date/version stated by provider |
|---|---|---|
| Supabase DPA | https://supabase.com/legal/customer-resources/data-processing-addendum | DPA effective as of underlying Customer Agreement effective date; page's current version to be retained at account acceptance |
| Supabase data-location FAQ | https://supabase.com/legal/privacy-resources/data-residency-and-transfers-faq | Version 1 — 6 October 2026 |
| Supabase subprocessor list | https://supabase.com/legal/customer-resources/subprocessor-list | Current downloadable list reviewed: 12 October 2026 |
| Cloudflare Self-Serve Agreement (current) | https://www.cloudflare.com/terms/ | Current version is effective on acceptance/use/access; page states updated terms take effect 15 January 2027; section 2.2.1(h) prohibits collecting/processing personal or business card information on an Internet Property receiving Free Services |
| Cloudflare Self-Serve Agreement (updated) | https://www.cloudflare.com/terms-update/ | Published updated version effective 15 January 2027; retains the Free Services card-data restriction |
| Cloudflare Turnstile plans | https://developers.cloudflare.com/turnstile/plans/ | Free plan listed; documentation last updated 1 December 2026 |
| Cloudflare Turnstile Privacy Addendum | https://www.cloudflare.com/turnstile-privacy-policy/ | Last updated 18 June 2025; describes processed anti-bot signals and form-input boundary |
| Cloudflare DPA | https://www.cloudflare.com/cloudflare-customer-dpa/ | Version 6.4 — effective 3 April 2026 |
| Cloudflare service subprocessors | https://www.cloudflare.com/gdpr/subprocessors/cloudflare-services/ | Last updated 1 October 2025 |
| Cloudflare R2 location | https://developers.cloudflare.com/r2/reference/data-location/ | Last updated 8 December 2026 |
| Cloudflare Durable Objects location | https://developers.cloudflare.com/durable-objects/reference/data-location/ | Last updated 26 June 2026 |
| Cloudflare Regional Services | https://developers.cloudflare.com/data-localization/regional-services/ | Last updated 23 July 2026 |
| GitHub DPA | https://github.com/customer-terms/github-data-protection-agreement | Public agreement; applicability depends on the relevant Customer Agreement |
| GitHub General Privacy Statement | https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement | Effective 27 April 2026 |
| GitHub subprocessors | https://docs.github.com/en/site-policy/privacy-policies/github-subprocessors | Published list described as covering Enterprise services governed by the DPA |
| GitHub Pages HTTPS/sensitive transaction guidance | https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https | Current GitHub Pages guidance |
| Resend Data Processing Addendum | https://resend.com/legal/dpa/ | Public DPA last updated 31 December 2025; account-specific execution/acceptance must be verified |
| Resend GDPR and data-location disclosure | https://resend.com/security/gdpr | Reviewed 1 January 2027; provider states US storage and 30-day standard-plan email/log retention |
| Resend account quotas and limits | https://resend.com/docs/knowledge-base/account-quotas-and-limits | Reviewed 1 January 2027; email and log data retained for 30 days on Free, Pro and Scale plans |

**Re-review trigger:** update this register when the provider changes its agreement, DPA, subprocessor list, account legal entity, product plan, region, service configuration or data flow.

**Decision:** Public provider contract review is complete at the document level. Resend is integrated and deployed but customer dispatch is disabled. Account-specific acceptance and service mapping remain unverified; POPIA section 72 approval remains open. No customer email dispatch is authorised by this register.
