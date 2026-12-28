import Link from "next/link";
import { StudioPageHeading } from "../../studio-page-heading";
import { StudioNotificationLink } from "../studio-notification-link";
import { OwnerTrainingWorkspace } from "./owner-training-workspace";

export const metadata = { title: "Training management" };

export default function StudioTrainingPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Studio operations"
        title="Training management"
        intro="Manage training programmes and sessions, review enrolment requests, and monitor confirmed seat allocations. Customer enrolments still require an owner decision."
      />
      <div className="inline-links">
        <Link className="outline-button" href="/studio">Workspace overview</Link>
        <Link className="outline-button" href="/studio/calendar">Studio calendar</Link>
        <Link className="outline-button" href="/studio/customers">Customer directory</Link>
        <StudioNotificationLink />
      </div>
      <OwnerTrainingWorkspace />
    </section>
  );
}
