# CBBS Infrastructure Cost-Recovery Arrangement

**Status:** Commercial model approved in principle; monetary cap and formal contract terms remain pending.
**Decision date:** 2026-12-19
**Applies to:** Catchy Brows Beauty Studio (CBBS) AWS infrastructure administered by Swayphics.

## Approved commercial direction

Swayphics will recover the actual AWS infrastructure costs attributable to CBBS through a separate monthly, itemised invoice. The AWS infrastructure cost-recovery charge is separate from Swayphics' website maintenance or support fee.

- **Account and billing administrator:** Swayphics, under the approved AWS account ownership model.
- **Cost beneficiary:** CBBS.
- **Recovery basis:** Actual AWS charges attributable to CBBS, supported by AWS billing records and project-specific cost allocation/tagging.
- **Billing frequency:** Monthly, with an itemised cost breakdown.
- **Spending control:** A monthly spending cap must be agreed in writing before paid provisioning. Swayphics must not knowingly provision or continue discretionary billable resources that would exceed the approved cap without CBBS's prior written approval.
- **Maintenance:** Website maintenance, support, enhancements and other professional services are charged separately under the maintenance/service agreement; they are not included in AWS cost recovery.

## Cost transparency and allocation

The monthly breakdown should identify, where applicable:

1. AWS service and resource category.
2. Billing period and usage basis.
3. Actual charge and billing currency.
4. ZAR conversion method/rate and conversion date, where AWS bills in another currency.
5. Applicable taxes or VAT treatment as shown by the AWS invoice and the parties' agreed invoicing arrangement.
6. Credits, refunds, discounts or adjustments attributable to CBBS.
7. Any shared-account allocation method, although the intended deployment is a dedicated CBBS AWS account and project-specific resources.

Only costs attributable to the CBBS environment may be passed through to CBBS. Swayphics must not allocate its own or another client's infrastructure costs to CBBS.

## Spending cap and change control

The commercial model is approved, but **no monetary monthly cap has been approved yet**. Before provisioning:

- Swayphics must prepare and share a current AWS Pricing Calculator estimate for the agreed deployment scenario in af-south-1.
- The estimate must identify assumptions, expected recurring charges, variable usage charges, taxes/currency exposure and material cost drivers.
- CBBS must approve a specific monthly cap in writing.
- AWS Budgets and billing alerts must be configured before billable resources are created.
- Any expected cap increase, material architecture change or new billable service requires prior written approval.
- The parties must agree how unavoidable usage overages, taxes, currency movements, one-off charges and AWS credits are treated. Budget alerts are monitoring controls and do not guarantee a hard AWS spending limit.

If the cap is at risk, Swayphics must notify CBBS promptly and seek approval before discretionary expansion. Swayphics must not silently disable essential security, backups or other safeguards to force costs under the cap; the parties must agree a safe cost-reduction or service-pause plan.

## Approval boundaries

This approval does not:

- Set or approve a rand-denominated monthly cap.
- Approve any AWS purchase, paid provisioning, recurring commitment or production deployment.
- Approve third-party provider charges, including payment gateway, email, WhatsApp, monitoring or domain costs; these require separate identification and agreement.
- Replace the written client agreement, maintenance agreement, or any required tax/accounting review.
- Authorise Swayphics to charge CBBS for unapproved scope or unrelated services.

Paid provisioning remains blocked until the cost estimate, specific cap, billing/reimbursement terms, AWS account security controls and required sandbox gates are approved.

## Contract terms still to finalise

The CBBS agreement should specify invoice issue date and payment due date, payment method, treatment of disputed charges, supporting billing evidence, VAT/tax treatment, foreign-exchange conversion methodology, treatment of credits/refunds, over-cap approval, service suspension/termination procedure, data export and handover. It should also distinguish infrastructure cost recovery from Swayphics' maintenance and development fees.
