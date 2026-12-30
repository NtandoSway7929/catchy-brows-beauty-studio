import Link from "next/link";
import { StudioPageHeading } from "../../studio-page-heading";
import { StudioNotificationLink } from "../studio-notification-link";
import { OwnerPaymentsWorkspace } from "./owner-payments-workspace";

export const metadata = { title: "Payments & balances" };

export default function StudioPaymentsPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Studio operations"
        title="Payments & outstanding balances"
        intro="Monitor payment obligations, deadlines, verified PayFast/Yoco transactions, and record verified cash or manual EFT payments."
      />
      <div className="inline-links">
        <Link className="outline-button" href="/studio">Workspace overview</Link>
        <Link className="outline-button" href="/studio/appointments">Appointment requests</Link>
        <Link className="outline-button" href="/studio/events">Event enquiries</Link>
        <Link className="outline-button" href="/studio/training">Training management</Link>
        <StudioNotificationLink />
      </div>
      <OwnerPaymentsWorkspace />
    </section>
  );
}
