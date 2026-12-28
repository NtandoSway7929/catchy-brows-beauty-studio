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
        intro="A read-only weekly view of confirmed appointments, confirmed training and event reservations, and active studio blocks."
      />
      <div className="inline-links">
        <Link className="outline-button" href="/studio">Workspace overview</Link>
        <Link className="outline-button" href="/studio/schedule">Upcoming appointments</Link>
        <Link className="outline-button" href="/studio/appointments">Appointment requests</Link>
        <StudioNotificationLink />
      </div>
      <OwnerWeeklyCalendar />
    </section>
  );
}
