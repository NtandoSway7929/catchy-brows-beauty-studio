import { StudioPageHeading } from "../../studio-page-heading";
import { OwnerEventEnquiryWorkspace } from "./owner-event-enquiry-workspace";

export const metadata = { title: "Event enquiries and quotes" };

export default function StudioEventsPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Training and events"
        title="Event enquiries and quotes"
        intro="Review group and occasion enquiries, prepare quotations and confirm event bookings once a quote is accepted."
      />
      <OwnerEventEnquiryWorkspace />
    </section>
  );
}
