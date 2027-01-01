import { StudioPageHeading } from "../../studio-page-heading";
import { OwnerPaymentsWorkspace } from "./owner-payments-workspace";

export const metadata = { title: "Payments and refunds" };

export default function StudioPaymentsPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Money"
        title="Payments and refunds"
        intro="See payments still due, record cash or manual EFT payments, and check pending refunds."
      />
      <OwnerPaymentsWorkspace />
    </section>
  );
}
