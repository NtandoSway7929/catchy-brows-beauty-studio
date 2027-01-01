import { StudioPageHeading } from "../../studio-page-heading";
import { OwnerLoyaltyWorkspace } from "./owner-loyalty-workspace";

export const metadata = { title: "Loyalty" };

export default function StudioLoyaltyPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Customers"
        title="Loyalty"
        intro="See customer reward points, record points earned or redeemed, and check points expiring soon. Earned points expire after 12 months."
      />
      <OwnerLoyaltyWorkspace />
    </section>
  );
}
