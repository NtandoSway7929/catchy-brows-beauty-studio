import { StudioPageHeading } from "../../studio-page-heading";
import { OwnerWeeklyCalendar } from "./owner-weekly-calendar";

export const metadata = { title: "Studio calendar" };

export default function StudioCalendarPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Bookings"
        title="Calendar"
        intro="See your week at a glance and block off times when you are unavailable. Confirmed bookings appear here automatically."
      />
      <OwnerWeeklyCalendar />
    </section>
  );
}
