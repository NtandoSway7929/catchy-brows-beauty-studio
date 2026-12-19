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
