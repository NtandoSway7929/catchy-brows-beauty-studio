import Link from "next/link";
import { StudioPageHeading } from "../../studio-page-heading";
import { StudioNotificationLink } from "../studio-notification-link";
import { OwnerWeeklyCalendar } from "./owner-weekly-calendar";

export const metadata = { title: "Studio calendar" };

export default function StudioCalendarPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Studio operations"
        title="Studio calendar"
        intro="View confirmed appointments and other reservations, then manage the studio’s blocked periods. Booking times remain read-only here; calendar blocks can be created, edited and deactivated."
      />
      <div className="inline-links">
        <Link className="outline-button" href="/studio">Workspace overview</Link>
        <Link className="outline-button" href="/studio/schedule">Upcoming appointments</Link>
        <Link className="outline-button" href="/studio/training">Training management</Link>
        <Link className="outline-button" href="/studio/appointments">Appointment requests</Link>
        <StudioNotificationLink />
      </div>
      <OwnerWeeklyCalendar />
    </section>
  );
}
