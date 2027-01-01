import { OwnerRescheduleQueue } from "./owner-reschedule-queue";
import { StudioPageHeading } from "../../studio-page-heading";

export const metadata = { title: "Reschedule requests" };

export default function RescheduleReviewPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Bookings"
        title="Reschedule requests"
        intro="Review requests from customers who want to move a confirmed booking. Their original time stays booked until you approve a new one."
      />
      <OwnerRescheduleQueue />
    </section>
  );
}
