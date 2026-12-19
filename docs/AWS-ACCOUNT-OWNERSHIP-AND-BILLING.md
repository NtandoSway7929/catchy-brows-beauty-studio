# CBBS AWS Account Ownership and Billing Model

**Status:** Approved operating model; implementation and paid provisioning not authorised by this document alone.
**Decision date:** 2026-12-19

## Decision

Swayphics will own and manage the AWS account used to host the Catchy Brows Beauty Studio (CBBS) solution and administer AWS billing on CBBS's behalf.

- **AWS account owner:** Swayphics.
- **Account and infrastructure administrator:** Swayphics.
- **Service beneficiary/client:** CBBS.
- **Billing administration:** Swayphics administers the AWS billing account and cost controls; CBBS is responsible for infrastructure costs only as defined in the separately agreed commercial arrangement.
- **Project isolation:** CBBS resources, data, identities, secrets, logs, backups and environments must remain logically and operationally separated from Swayphics' own products and other clients.

This decision resolves the previously open question of whether CBBS would own a dedicated AWS account or Swayphics would manage the account and billing on its behalf. It does not change the approved AWS Cape Town (af-south-1) architecture or the separately recorded PayFast and Yoco provider decision.

## Required controls before provisioning

1. Create or use a dedicated AWS account for CBBS under Swayphics' controlled account-management structure; do not deploy CBBS production resources into a shared application account.
2. Enable MFA on the root user, secure root credentials, and do not use root for routine administration.
3. Use named individual IAM Identity Center or IAM identities, least-privilege roles, and audited administrative access. Do not share personal credentials.
4. Enable billing visibility and configure AWS Budgets and billing alerts before creating billable resources.
5. Agree in writing with CBBS on the cost estimate, billing cycle, payment or reimbursement method, treatment of taxes and currency fluctuations, spending thresholds, and approval required for material cost increases.
6. Provide CBBS with an agreed, appropriately scoped view of project costs and relevant service status without exposing other Swayphics or client information.
7. Maintain project-specific resource naming, tags, logs, backups, encryption keys, secrets and access boundaries.
8. Document account access, incident handling, data export, retention/deletion, and infrastructure/data handover or migration if the Swayphics-CBBS relationship ends.
9. Confirm the AWS account's region opt-in and service availability for af-south-1; verify current prices in AWS Pricing Calculator before provisioning.

## Approval boundaries

The account-ownership decision is not approval to create or activate paid AWS resources, incur recurring charges, select a final monthly infrastructure budget, connect payment-provider merchant accounts, enable live payment processing, or deploy production infrastructure or customer data.

Those actions remain gated by a reviewed AWS Pricing Calculator estimate, explicit cost/budget approval, account security setup, and the project's documented sandbox and production-readiness checks.

## Commercial and legal documentation

The parties should record the billing and service arrangement in the CBBS agreement, including ownership of customer data, Swayphics' role in administering infrastructure, access rights, payment obligations, support/maintenance scope, breach/incident notification, termination, and orderly handover. The account arrangement should be reviewed against applicable contractual and POPIA obligations before production customer data is processed.