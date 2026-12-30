import Link from "next/link";
import { StudioPageHeading } from "../../studio-page-heading";
import { StudioNotificationLink } from "../studio-notification-link";
import { OwnerLoyaltyWorkspace } from "./owner-loyalty-workspace";

export const metadata = { title: "Loyalty ledger" };

export default function StudioLoyaltyPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Studio operations"
        title="Customer loyalty ledger"
        intro="Balances are calculated from an immutable transaction ledger. Earned rewards expire after 12 months; inactive customers are flagged after 6 months without deleting records."
      />
      <div className="inline-links">
        <Link className="outline-button" href="/studio">Workspace overview</Link>
        <Link className="outline-button" href="/studio/customers">Customer directory</Link>
        <StudioNotificationLink />
      </div>
      <OwnerLoyaltyWorkspace />
    </section>
  );
}
