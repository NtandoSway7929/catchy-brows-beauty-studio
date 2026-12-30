import Link from "next/link";
import { StudioPageHeading } from "../../studio-page-heading";
import { StudioNotificationLink } from "../studio-notification-link";
import { OwnerAuditSettings } from "./owner-audit-settings";

export const metadata = { title: "Audit log & studio settings" };

export default function StudioAuditPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Studio operations"
        title="Audit records & business settings"
        intro="Review one-year audit history for appointments, payments, quotes, customers and administrative actions alongside core studio operating rules."
      />
      <div className="inline-links">
        <Link className="outline-button" href="/studio">Workspace overview</Link>
        <Link className="outline-button" href="/studio/security">Studio security</Link>
        <StudioNotificationLink />
      </div>
      <OwnerAuditSettings />
    </section>
  );
}
