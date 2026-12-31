import Link from "next/link";
import { OwnerRescheduleQueue } from "./owner-reschedule-queue";
import { StudioPageHeading } from "../../studio-page-heading";
import { StudioNotificationLink } from "../studio-notification-link";

export const metadata = { title: "Appointment reschedule review" };

export default function RescheduleReviewPage() {
  return <section className="section content-page studio-page">
    <StudioPageHeading label="Studio operations" title="Reschedule requests" intro="Review proposed appointment changes. A customer’s original confirmed time remains reserved until you approve a request." />
    <div className="inline-links">
      <Link className="outline-button" href="/studio/schedule">Upcoming schedule</Link>
      <Link className="outline-button" href="/studio">Workspace overview</Link>
      <Link className="outline-button" href="/studio/appointments">Review new appointment requests</Link>
      <Link className="outline-button" href="/studio/customers">Customer directory</Link>
      <Link className="outline-button" href="/studio/customer-accounts">Customer account linking</Link>
      <StudioNotificationLink />
    </div>
    <OwnerRescheduleQueue />
  </section>;
}
