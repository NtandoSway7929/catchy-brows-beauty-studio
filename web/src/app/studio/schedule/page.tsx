import Link from "next/link";
import { StudioPageHeading } from "../../studio-page-heading";
import { StudioNotificationLink } from "../studio-notification-link";
import { OwnerConfirmedAppointmentAgenda } from "./owner-confirmed-appointment-agenda";

export const metadata = { title: "Upcoming confirmed appointments" };

export default function ConfirmedAppointmentSchedulePage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Studio operations"
        title="Upcoming appointments"
        intro="A read-only schedule of confirmed bookings. New requests and customer reschedule proposals remain in their own review queues."
      />
      <div className="inline-links">
        <Link className="outline-button" href="/studio">Workspace overview</Link>
        <Link className="outline-button" href="/studio/calendar">Studio calendar</Link>
        <Link className="outline-button" href="/studio/appointments">Appointment requests</Link>
        <Link className="outline-button" href="/studio/reschedule-requests">Reschedule requests</Link>
        <StudioNotificationLink />
      </div>
      <OwnerConfirmedAppointmentAgenda />
    </section>
  );
}
