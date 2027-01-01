import { StudioPageHeading } from "../../studio-page-heading";
import { OwnerConfirmedAppointmentAgenda } from "./owner-confirmed-appointment-agenda";

export const metadata = { title: "Upcoming appointments" };

export default function ConfirmedAppointmentSchedulePage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Bookings"
        title="Upcoming appointments"
        intro="All confirmed appointments in time order. New requests and reschedule proposals stay in their own lists until you approve them."
      />
      <OwnerConfirmedAppointmentAgenda />
    </section>
  );
}
