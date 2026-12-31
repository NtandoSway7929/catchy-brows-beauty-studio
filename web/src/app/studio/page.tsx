import Link from "next/link";
import { StudioPageHeading } from "../studio-page-heading";
import { StudioOperationalDashboard } from "./studio-operational-dashboard";
import { StudioNotificationLink } from "./studio-notification-link";

export const metadata = { title: "Studio owner workspace" };

export default function StudioWorkspacePage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Studio operations"
        title="Owner workspace"
        intro="A single view of the work that needs attention across appointments, event enquiries, rescheduling, customers and operational alerts. Each workflow stays in its dedicated workspace."
      />
      <div className="inline-links">
        <Link className="outline-button" href="/studio/schedule">Upcoming schedule</Link>
        <Link className="outline-button" href="/studio/calendar">Studio calendar</Link>
        <Link className="outline-button" href="/studio/training">Training management</Link>
        <Link className="outline-button" href="/studio/appointments">Appointment requests</Link>
        <Link className="outline-button" href="/studio/events">Event enquiries</Link>
        <Link className="outline-button" href="/studio/reschedule-requests">Reschedule requests</Link>
        <Link className="outline-button" href="/studio/customers">Customer directory</Link>
        <Link className="outline-button" href="/studio/customer-accounts">Customer accounts</Link>
        <Link className="outline-button" href="/studio/services">Services & pricing</Link>
        <Link className="outline-button" href="/studio/payments">Payments</Link>
        <Link className="outline-button" href="/studio/loyalty">Loyalty</Link>
        <Link className="outline-button" href="/studio/audit">Audit & settings</Link>
        <Link className="outline-button" href="/studio/security">Studio security</Link>
        <StudioNotificationLink />
      </div>
      <StudioOperationalDashboard />
    </section>
  );
}
