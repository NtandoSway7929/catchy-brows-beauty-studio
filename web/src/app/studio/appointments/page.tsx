import { OwnerAppointmentQueue } from "./owner-appointment-queue";
import { StudioPageHeading } from "../../studio-page-heading";

export const metadata = { title: "Appointment requests" };

export default function AppointmentManagementPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Bookings"
        title="Appointment requests"
        intro="Review new booking requests from the website, set the agreed start and end times, and confirm or decline each appointment."
      />
      <OwnerAppointmentQueue />
    </section>
  );
}
