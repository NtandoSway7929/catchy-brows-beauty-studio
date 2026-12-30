import Link from "next/link";
import { StudioPageHeading } from "../../studio-page-heading";
import { StudioNotificationLink } from "../studio-notification-link";
import { OwnerServicesManager } from "./owner-services-manager";

export const metadata = { title: "Services & pricing management" };

export default function StudioServicesPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Studio operations"
        title="Services & pricing"
        intro="Manage active studio services and versioned pricing in ZAR. Price changes create a new effective price version without altering historical bookings."
      />
      <div className="inline-links">
        <Link className="outline-button" href="/studio">Workspace overview</Link>
        <Link className="outline-button" href="/studio/appointments">Appointment requests</Link>
        <Link className="outline-button" href="/studio/payments">Payments</Link>
        <StudioNotificationLink />
      </div>
      <OwnerServicesManager />
    </section>
  );
}
