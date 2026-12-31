import Link from "next/link";
import { OwnerNotificationInbox } from "./owner-notification-inbox";
import { StudioPageHeading } from "../../studio-page-heading";
import { StudioNotificationLink } from "../studio-notification-link";

export const metadata = { title: "Studio notification inbox" };

export default function StudioNotificationsPage() {
  return <section className="section content-page studio-page">
    <StudioPageHeading
      label="Studio operations"
      title="Notification inbox"
      intro="Review appointment, training and operational alerts in one place. Acknowledging an alert does not change its underlying booking or payment status."
    />
    <div className="inline-links">
      <Link className="outline-button" href="/studio/schedule">Upcoming schedule</Link>
      <Link className="outline-button" href="/studio">Workspace overview</Link>
      <Link className="outline-button" href="/studio/security">Studio security</Link>
      <Link className="outline-button" href="/studio/appointments">Appointment requests</Link>
      <Link className="outline-button" href="/studio/reschedule-requests">Reschedule requests</Link>
      <Link className="outline-button" href="/studio/training">Training management</Link>
      <Link className="outline-button" href="/studio/customers">Customer directory</Link>
      <StudioNotificationLink />
    </div>
    <OwnerNotificationInbox />
  </section>;
}
