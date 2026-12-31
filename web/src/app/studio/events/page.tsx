import Link from "next/link";
import { StudioPageHeading } from "../../studio-page-heading";
import { StudioNotificationLink } from "../studio-notification-link";
import { OwnerEventEnquiryWorkspace } from "./owner-event-enquiry-workspace";

export const metadata = { title: "Event enquiry management" };

export default function StudioEventsPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Studio operations"
        title="Event enquiry management"
        intro="Review group and occasion requests, inspect their service requirements, and record an owner decision. Enquiries are not bookings; quotes and event reservations are handled separately."
      />
      <div className="inline-links">
        <Link className="outline-button" href="/studio">Workspace overview</Link>
        <Link className="outline-button" href="/studio/calendar">Studio calendar</Link>
        <Link className="outline-button" href="/studio/customers">Customer directory</Link>
        <StudioNotificationLink />
      </div>
      <OwnerEventEnquiryWorkspace />
    </section>
  );
}
