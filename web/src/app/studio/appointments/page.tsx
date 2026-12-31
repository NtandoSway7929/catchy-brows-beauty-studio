import Link from "next/link";
import { OwnerAppointmentQueue } from "./owner-appointment-queue";
import { StudioPageHeading } from "../../studio-page-heading";
import { StudioNotificationLink } from "../studio-notification-link";

export const metadata = { title: "Appointment management" };

export default function AppointmentManagementPage() {
  return <section className="section content-page studio-page">
    <StudioPageHeading label="Studio operations" title="Appointment requests" intro="Review incoming requests, set the agreed appointment window and confirm or decline bookings. The studio remains responsible for checking service duration and availability." />
    <div className="inline-links">
      <Link className="outline-button" href="/studio/schedule">Upcoming schedule</Link>
      <Link className="outline-button" href="/studio">Workspace overview</Link>
      <Link className="outline-button" href="/studio/reschedule-requests">Review reschedule requests</Link>
      <Link className="outline-button" href="/studio/customers">Customer directory</Link>
      <Link className="outline-button" href="/studio/customer-accounts">Customer account linking</Link>
      <StudioNotificationLink />
    </div>
    <OwnerAppointmentQueue />
  </section>;
}
