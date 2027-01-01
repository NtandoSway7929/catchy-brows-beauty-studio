import { StudioPageHeading } from "../../studio-page-heading";
import { OwnerAuditSettings } from "./owner-audit-settings";

export const metadata = { title: "Business settings and history" };

export default function StudioAuditPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Studio settings"
        title="Business settings and history"
        intro="View your studio operating rules and the last 12 months of booking, payment and customer activity."
      />
      <OwnerAuditSettings />
    </section>
  );
}
