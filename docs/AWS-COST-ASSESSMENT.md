> **SUPERSEDED — 2026-12-20:** AWS is no longer the selected CBBS architecture. This file is retained as historical cost research only. Do not use it as a current estimate, quote, spending cap or provisioning instruction. The current architecture is Cloudflare Workers + Supabase; see `docs/ARCHITECTURE-DECISION-CLOUDFLARE-SUPABASE.md`.

# CBBS — AWS Cape Town Cost Assessment (Preliminary)

**Assessment date:** 2026-12-19  
**Region:** AWS Africa (Cape Town), `af-south-1`  
**Status:** Preliminary cost-driver review. Not an AWS Pricing Calculator quote and not approval to provision resources.

## 1. Purpose and decision boundary

This assessment identifies the main recurring cost drivers in the approved CBBS AWS architecture and defines the inputs required for a defensible monthly estimate. It does not authorise paid resources, account changes or production deployment.

A final amount must be produced in the AWS Pricing Calculator for `af-south-1`, exported and reviewed with CBBS before any paid provisioning. AWS states that the calculator estimate depends on configured usage and excludes applicable taxes. The calculator currently has no public API, so a calculator-generated quote must be configured in its web interface.

Sources:
- https://calculator.aws/
- https://docs.aws.amazon.com/pricing-calculator/latest/userguide/getting-started.html

## 2. Preliminary cost drivers

| Component | Billing basis / key variables | Assessment |
|---|---|---|
| RDS PostgreSQL | Instance hours, deployment mode, storage, I/O, backups and data transfer | Likely a material fixed monthly cost. Price single-AZ and Multi-AZ separately. |
| ECS Fargate | vCPU, memory, ephemeral storage and task runtime | Model one always-on application task plus temporary scheduled tasks; separately model staging. |
| Application Load Balancer | Load-balancer hours and Load Balancer Capacity Units | Mostly fixed hourly baseline plus usage. |
| NAT Gateway | Gateway hours and GB processed | Major cost risk for a small application; avoid creating one per AZ without a justified availability requirement. |
| VPC endpoints | Endpoint hours and data processing, depending on endpoint type | Compare against NAT processing for S3 and other AWS service traffic. S3 gateway endpoint may avoid routing S3 traffic through NAT. |
| S3 | Storage GB-month, requests, retrieval and transfer | Model gallery assets, appointment reference images and temporary EFT evidence separately with lifecycle/deletion policies. |
| Cognito | Monthly active users, selected feature tier and optional SMS | Estimate customer MAUs and owner access; TOTP avoids relying on SMS MFA. Validate required security features against tier pricing. |
| KMS | Customer-managed key-months and API requests | Count customer-managed keys only where required; AWS-managed keys have different cost treatment. |
| Secrets Manager | Secret-months and API calls | Count PayFast, Yoco, database and other secrets; use least privilege and avoid duplicating secrets per task unnecessarily. |
| CloudWatch | Log ingestion/storage, custom metrics, alarms and queries | Set retention and redact sensitive fields to control spend. |
| SES / transactional email | Email volume and optional plan charges | Estimate customer, owner, reminder and summary messages. Verify regional availability and sending limits. |
| Data transfer / CloudFront | Outbound GB, request volume and edge delivery | Estimate image-heavy gallery traffic; evaluate CDN delivery rather than serving all media directly from application tasks. |
| Backups / recovery | RDS backup retention, snapshots, S3 backup storage and restore testing | Price retention and recovery requirements explicitly; backup cost is not equivalent to Multi-AZ availability. |
| Support / tax / currency | Support plan, VAT, USD/ZAR exchange rate and bank charges | Show pre-tax USD, VAT treatment and an exchange-rate sensitivity separately. |

AWS references:
- RDS cost elements: https://aws.amazon.com/rds/postgresql/pricing/
- Fargate billing: https://aws.amazon.com/fargate/pricing/
- ALB billing: https://aws.amazon.com/elasticloadbalancing/pricing/
- NAT Gateway billing: https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-pricing.html
- Cognito pricing: https://aws.amazon.com/cognito/pricing/
- KMS pricing: https://aws.amazon.com/kms/pricing/
- Secrets Manager pricing: https://aws.amazon.com/secretsmanager/pricing/
- CloudWatch pricing: https://aws.amazon.com/cloudwatch/pricing/
- SES pricing: https://aws.amazon.com/ses/pricing/

## 3. Indicative regional price observations (not a quote)

Third-party price indexes refreshed in October 2026 report the following Cape Town examples:
- RDS PostgreSQL `db.t4g.micro`: approximately US$0.021/hour, or US$15.33 for a 730-hour month, instance compute only.
- RDS PostgreSQL `db.t4g.small`: approximately US$0.041/hour, or US$29.93 for a 730-hour month, instance compute only.
- NAT Gateway: approximately US$0.057/hour plus US$0.057/GB processed; the hourly component alone is approximately US$41.61 over 730 hours.
- A NAT Gateway plus 1 TB processed is estimated at approximately US$99.98/month before other network/data-transfer charges.

These are third-party regional observations, not an AWS quote. Revalidate every figure in the AWS Pricing Calculator before presenting a total or making a purchase decision.

Sources:
- https://sparecores.com/database/aws/db.t4g.micro
- https://cloud-credits.org/prices/rds/db.t4g-small/af-south-1
- https://cloud-credits.org/prices/nat-gateway

## 4. Cost-control recommendations for calculator scenarios

Create three scenarios, all in `af-south-1`:

### A. Non-production proof of concept
- Short-lived development/test resources only.
- Smallest RDS instance suitable for testing, with limited storage and no production customer data.
- ECS tasks stopped when not needed where practical.
- No public production domain or live payment processing.
- Minimal log retention and synthetic test data.
- Explicitly include any NAT, load balancer, public IPv4 and storage charges rather than assuming they are free.

### B. Initial production — cost-controlled
- One production application task sized after a load test; no assumed autoscaling minimum beyond what the application needs.
- Small RDS PostgreSQL instance selected only after memory, connection and workload validation.
- Price both Single-AZ and Multi-AZ. Single-AZ is a lower-cost option with a reduced availability posture; it must not be described as high availability.
- One ALB, S3 private storage, Cognito, KMS/secrets, CloudWatch, backup retention, email and realistic traffic.
- Assess NAT Gateway versus VPC endpoints and other secure egress options. Do not expose RDS publicly to avoid NAT costs.

### C. Production — resilience option
- Multi-AZ RDS.
- Application deployment across Availability Zones with health checks and adequate capacity.
- Network egress designed for the required availability level.
- Independent backups and restore testing.
- Monitoring and alarms with defined log retention.
- Price the incremental monthly cost over scenario B.

Do not choose the cheapest scenario solely on monthly price. Record the operational and recovery trade-offs.

## 5. Inputs required to complete the estimate

The current project baseline does not specify measured traffic, storage growth or exact production task sizing. Use these explicit assumptions for a first calculator pass, then revise after testing:
- Small local service business at initial launch; low traffic, no existing paying online customers.
- One owner/admin user; customer accounts are optional.
- One production application task initially, subject to load test and availability review.
- Separate development/staging resources, using synthetic data only.
- Initial S3 allocation and retention to be proposed and reviewed before calculator entry.
- Email volume and customer notification mix to be estimated from the approved workflows.
- WhatsApp Business API charges are external to AWS and must be estimated separately.
- PayFast and Yoco transaction fees are variable payment costs and are not AWS infrastructure charges.

## 6. Current conclusion

A complete, defensible monthly ZAR total is **not yet verified**. The public price observations establish that RDS and especially NAT/networking can create recurring costs even at low traffic. The final estimate must be generated in AWS Pricing Calculator with explicit task sizes, database deployment, storage, backup retention, traffic, NAT/endpoints, logs and email assumptions. Include a separate VAT and USD/ZAR sensitivity.

No AWS resources have been provisioned. No payment merchant account has been activated. No application code or production service has been deployed.

## 7. Approval gate

Before provisioning:
1. Complete the AWS Pricing Calculator scenarios and save/export the estimate.
2. Confirm AWS account owner, billing authority, payment method and budget alerts.
3. Obtain CBBS approval of the monthly and one-off costs.
4. Confirm the required availability/recovery trade-off.
5. Only then request approval for the specific non-production resources to be created.


## 8. Comparable workload assumptions and first-pass cost floor — 2026-12-20

This addendum establishes a consistent low-volume comparison baseline. It is an engineering estimate worksheet, **not an AWS Pricing Calculator quote**. Usage quantities below are planning assumptions to be replaced by measured usage; they are not claims about actual CBBS traffic.

### 8.1 Common workload assumptions for both architectures

| Dimension | Initial comparison assumption | Why it is used |
|---|---:|---|
| Business profile | One small studio, one owner/admin | Matches the initial owner-managed operating model |
| Customer accounts | Optional; model 100 monthly active users (MAU) initially | Small planning allowance, not a traffic forecast |
| Application availability | 730 hours/month | Always-on customer booking site |
| Application runtime | One small always-on web application instance/task | Baseline only; final size must pass a load test |
| Database | One small PostgreSQL instance, 20 GB allocated storage as a placeholder | Must be checked against actual schema, backups and performance |
| Object storage | 20 GB of mixed gallery/reference assets as a placeholder | Reference-image retention and deletion rules must be tested |
| Internet traffic | 100 GB/month outbound as a placeholder | Gallery and public website traffic are not yet measured |
| Transactional email | 2,000 emails/month as a placeholder | Covers a low-volume initial booking/reminder workflow; actual notification volume unknown |
| WhatsApp | Excluded from both infrastructure totals | Third-party messaging fees and templates are separately priced |
| Payments | PayFast and Yoco gateway fees excluded | Variable merchant fees, not hosting charges |
| Environments | Production priced separately; dev/staging assumed stopped or short-lived where practical | Avoids hiding always-on non-production spend |
| Backups | Daily/automated backups plus independent restore test | Both options must meet the same agreed RPO/RTO |
| Tax and FX | Show pre-tax USD and indicative ZAR conversion separately | Final invoicing uses the agreed FX/tax method, not a generic web rate |

The 100 MAU, 20 GB storage and 100 GB traffic figures are modelling placeholders only. They must be replaced after a traffic forecast, storage inventory and load test. The final AWS Calculator estimate must include both a cost-controlled single-AZ scenario and a resilience scenario.

### 8.2 Verified public-price observations usable in the first pass

| AWS item | Published/observed rate | 730-hour / sample calculation | Indicative ZAR at R17.6894/USD |
|---|---:|---:|---:|
| RDS PostgreSQL db.t4g.micro, Single-AZ compute | US$0.021/hour (third-party regional index; validate in calculator) | US$15.33/month | R271.18 |
| RDS PostgreSQL db.t4g.micro, Multi-AZ passive standby example | US$0.041/hour (third-party regional index; validate in calculator) | US$29.93/month | R529.44 |
| NAT Gateway hourly component | US$0.057/hour (third-party regional index; validate in calculator) | US$41.61/month | R736.06 |
| NAT Gateway, 100 GB processed | US$0.057/GB in addition to hourly component | US$47.31/month total | R836.89 |
| NAT Gateway, 1 TB processed | US$0.057/GB in addition to hourly component | Approximately US$99.98/month total | R1,768.59 |
| Customer-managed KMS key | US$1/key-month | US$1/month per key, before request charges | R17.69 |
| Secrets Manager | US$0.40/secret-month | Three secrets: US$1.20/month, before API calls | R21.23 |
| Cognito Lite or Essentials direct/social users | First 10,000 MAUs/month free under the published free tier | 100 MAUs: US$0/month, excluding SMS and other separately billed features | R0 |
| SES Essentials outbound email | US$0.16 per 1,000 emails in the first published tier | 2,000 emails: approximately US$0.32/month | R5.66 |

**FX method:** the ZAR column uses an indicative reference of R17.6894 per US$1 published for 20 December 2026. This is not a bank settlement rate or a contractual billing rate. Actual card/bank conversion, AWS invoice currency treatment, VAT and any applicable taxes may differ.

Sources:
- RDS regional instance observation: https://instances.usage.ai/aws/rds/region/af-south-1
- RDS pricing dimensions: https://aws.amazon.com/rds/postgresql/pricing/
- Fargate billing dimensions: https://aws.amazon.com/fargate/pricing/
- Cognito free-tier and tier details: https://aws.amazon.com/cognito/pricing/
- KMS key pricing: https://aws.amazon.com/kms/pricing/
- Secrets Manager pricing: https://aws.amazon.com/secrets-manager/pricing/
- SES pricing: https://aws.amazon.com/ses/pricing/
- FX reference: https://exchangeratetool.com/usd-to-zar

The regional RDS and NAT hourly figures are third-party price-index observations, not official calculator output. All rows must be revalidated in the AWS Pricing Calculator before they are used for approval.

### 8.3 What the current evidence already tells us

- A single-AZ db.t4g.micro compute estimate plus one always-on NAT Gateway hourly charge is already approximately **US$56.94/month (about R1,007.23)** before NAT data processing, Fargate, ALB, database storage, S3, logs, backups, data transfer, secrets, KMS, email and taxes.
- With the illustrative 100 GB NAT processing assumption, that subtotal becomes approximately **US$62.64/month (about R1,108.06)** before those remaining services.
- A Multi-AZ db.t4g.micro plus one NAT Gateway hourly component is approximately **US$71.54/month (about R1,265.50)** before NAT processing and all other services.
- These are partial subtotals, not a minimum mandatory AWS bill. NAT is a design choice that must be compared against secure VPC endpoint and egress patterns. Do not add a NAT Gateway automatically, and do not expose RDS publicly to avoid it.
- The published Cloudflare Workers Paid + Supabase Pro baseline of US$30/month (about R531 at the same indicative FX reference) is materially lower on fixed starting price, but it does not provide the same South African primary data location and its total must include any overages, backups/PITR, monitoring and external services.
- On current evidence, AWS is likely to cost materially more than the US$30 starting baseline. The exact difference is **not yet confirmed**, because the AWS Fargate, ALB, S3, networking design, database storage/backups, CloudWatch, traffic and tax lines still need calculator pricing.

### 8.4 Calculator scenario input checklist

Configure these as separate saved estimates in AWS Pricing Calculator, region af-south-1:

**Scenario B — cost-controlled initial production**
- ECS Fargate Linux ARM64 candidate: one task, 0.25 vCPU / 0.5 GB memory, 730 hours/month as an initial sizing placeholder only; test 0.5 vCPU / 1 GB as a sensitivity.
- One Application Load Balancer, 730 hours/month; begin with 1 average LCU only as a placeholder and test higher traffic.
- RDS PostgreSQL db.t4g.micro Single-AZ, 20 GB storage placeholder; include automated backup usage and storage.
- Private S3: 20 GB Standard storage, realistic PUT/GET/LIST requests, lifecycle and deletion operations.
- Cognito Lite/Essentials, 100 direct MAUs, no SMS MFA.
- Three Secrets Manager secrets; one customer-managed KMS key only if the security design requires it (otherwise price AWS-managed encryption separately).
- CloudWatch: model log ingestion, retention, metrics and alarms explicitly; do not leave unlimited retention.
- SES Essentials: 2,000 outbound emails/month, subject to regional availability and production sending approval.
- Outbound transfer: 100 GB/month placeholder; compare CloudFront delivery and direct transfer where supported.
- Networking: price one NAT Gateway at 100 GB processed **and** a no-NAT / VPC-endpoint design. Include all interface endpoint hourly and data-processing charges in the alternative.
- Backup: include actual RDS backup retention, manual snapshots and separate S3 backup/export storage.
- Exclude WhatsApp, payment-provider fees, domain/email mailbox subscription, maintenance, support and taxes from the AWS subtotal; list them as separate operating costs.

**Scenario C — resilience option**
- Same workload and usage assumptions.
- RDS Multi-AZ and the required application/network deployment across availability zones.
- Include additional NAT gateways or endpoints required by the actual private-subnet egress design; do not assume one NAT provides multi-AZ resilience.
- Include independent backup storage, retention, restore-test usage, monitoring and alarms.
- Record the incremental cost over Scenario B.

**Scenario A — development / proof of concept**
- Separate, short-lived synthetic-data resources.
- No production data, real customer credentials or live payment processing.
- Stop compute resources when not testing, and explicitly include persistent database/storage, public IPv4, NAT, ALB and log charges that continue while compute is stopped.
- Do not treat the development environment as a production architecture quote.

### 8.5 Important sizing and design caveats

- A 0.25 vCPU / 0.5 GB Fargate task is only a calculator starting point. Next.js SSR, image processing, background work and concurrent admin/customer use may require more memory/CPU. No sizing is approved until a representative load test.
- A db.t4g.micro may be too small for production PostgreSQL once connection pools, scheduled work and reporting are active. Treat it as a price floor candidate, not a production recommendation.
- A Single-AZ database is not high availability. It is a cheaper scenario whose downtime/recovery risk must be explicitly accepted by CBBS.
- An ALB and NAT Gateway can create fixed monthly charges even when application traffic is low. VPC endpoint alternatives must be costed and security-reviewed.
- RDS storage, backup storage, S3 requests, CloudWatch log ingestion/retention, public IPv4 and outbound data transfer remain unpriced in the partial subtotal above.
- AWS Calculator must be used for final regional prices. AWS documents RDS charges by instance hours, storage, I/O, backup storage and data transfer; Fargate by vCPU, memory, OS, CPU architecture and storage.

### 8.6 Estimate status

**Status: Partial cost floor and calculator-input model completed; full AWS monthly total not verified.**

The next required action is to enter the above assumptions into AWS Pricing Calculator, save/export the estimate for both Scenario B and Scenario C, and reconcile any service availability or price differences in af-south-1. Do not use the partial subtotal as a client quote or as the approved monthly spending cap.


## 8.7 Additional regional price checks — 2026-12-20

A second pass identified additional regional price observations that improve the partial model. These remain **planning figures, not an AWS Pricing Calculator export**. Where AWS's public page explains the billing dimensions but does not expose a Cape Town rate in the retrieved content, the regional amount below is identified as a third-party AWS Price List observation and must be checked in the calculator.

| Item | Planning rate / assumption | Monthly calculation | Indicative USD |
|---|---:|---:|---:|
| Fargate Linux ARM64 vCPU | US$0.0546 per vCPU-hour (third-party regional price index) | 0.25 vCPU × 730 h | US$9.96 |
| Fargate Linux ARM64 memory | US$0.006 per GB-hour (third-party regional price index) | 0.5 GB × 730 h | US$2.19 |
| Fargate task subtotal | Above rates; 0.25 vCPU / 0.5 GB, 730 h | (0.25 × 0.0546 + 0.5 × 0.006) × 730 | US$12.15 |
| Application Load Balancer | US$0.030/hour + US$0.0095/LCU-hour (regional price-list index) | 730 h × (0.030 + 0.0095), assuming 1 average LCU | US$28.84 |
| S3 Standard | US$0.0274/GB-month (regional price-list index) | 20 GB × 0.0274 | US$0.55 |
| Public IPv4 | US$0.005/address-hour (AWS public pricing page) | 1 address × 730 h | US$3.65 per address |
| SES Essentials | US$0.16 per 1,000 emails (AWS published plan) | 2,000 ÷ 1,000 × 0.16 | US$0.32 |

Sources:
- Fargate Cape Town ARM64 rate observations: https://vmprices.com/serverless/fargate/ (third-party regional index; validate architecture and exact task pricing in AWS Calculator).
- ALB Cape Town rates: https://cloud-credits.org/prices/alb/af-south-1 (third-party regional index sourced from AWS offer data; validate in AWS Calculator).
- S3 Cape Town rates: https://cloud-credits.org/prices/s3/af-south-1 (third-party regional index sourced from AWS offer data; validate in AWS Calculator).
- Public IPv4 rate: https://aws.amazon.com/vpc/pricing/ (AWS published price page; verify applicable address count and billing treatment).
- SES Essentials rate: https://aws.amazon.com/ses/pricing/ (AWS published pricing).
- AWS billing dimensions: https://aws.amazon.com/fargate/pricing/ ; https://aws.amazon.com/elasticloadbalancing/pricing/ ; https://aws.amazon.com/rds/postgresql/pricing/ ; https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-pricing.html

### Illustrative subtotal — not a quote

Combining the above with the earlier planning observations gives this example only:

- RDS db.t4g.micro Single-AZ compute: US$15.33.
- Fargate 0.25 vCPU / 0.5 GB ARM64 task: US$12.15.
- ALB with one average LCU: US$28.84.
- One NAT Gateway plus 100 GB processed: US$47.31.
- S3 Standard 20 GB: US$0.55.
- SES Essentials 2,000 emails: US$0.32.
- Three Secrets Manager secrets: US$1.20.
- One customer-managed KMS key: US$1.00.

**Illustrative subtotal: approximately US$106.70/month**, before RDS storage, backup storage, additional public IPv4 addresses, CloudWatch usage above free allowances, S3 requests/retrieval/transfer, internet data transfer, VPC endpoints, certificate/domain costs, taxes, currency conversion and any other omitted services. If two separately billed public IPv4 addresses are required for the chosen network/load-balancer configuration, add approximately US$7.30/month at the published US$0.005/address-hour rate; verify the actual address count in the calculator.

This is not a minimum AWS bill, a final architecture cost, a client quotation, or an approved monthly cap. It is a more complete *illustrative partial subtotal* under a deliberately simplified single-AZ/NAT assumption. A no-NAT design must price the required endpoints and egress path rather than treating networking as free.

### Cost interpretation

1. The ALB and NAT hourly baselines are significant relative to a small studio workload. Their costs persist even when traffic is low.
2. Fargate task compute is not the only application-hosting cost; the ALB, network egress, public IPv4, database and monitoring can dominate.
3. The NAT Gateway should be evaluated against a secure endpoint/egress design. AWS explicitly bills NAT by both gateway-hours and processed GB, and recommends considering VPC endpoints for supported AWS service traffic.
4. A single-AZ RDS price is not equivalent to the resilience of Multi-AZ. Any cost reduction must preserve an explicitly approved recovery posture.
5. The alternative's US$30 starting baseline is still materially below this illustrative AWS subtotal, but the comparison remains incomplete until both scenarios include equivalent backup, monitoring, email, data transfer, tax/FX and operational requirements.

### Estimate status update

**Status: Expanded partial cost model completed; full AWS Calculator quote remains blocked.** The official calculator must still be configured and exported for the agreed af-south-1 scenarios. No billable resources have been created, and no monthly cap is approved.
