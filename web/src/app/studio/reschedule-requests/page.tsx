import { OwnerRescheduleQueue } from "./owner-reschedule-queue";
import { StudioPageHeading } from "../../studio-page-heading";

export const metadata = { title: "Appointment reschedule review" };

export default function RescheduleReviewPage() {
  return <section className="section content-page studio-page">
    <StudioPageHeading label="Studio operations" title="Reschedule requests" intro="Review proposed appointment changes. A customer’s original confirmed time remains reserved until you approve a request." />
    <OwnerRescheduleQueue />
  </section>;
}
