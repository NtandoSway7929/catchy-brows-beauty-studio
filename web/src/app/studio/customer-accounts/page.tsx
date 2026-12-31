import Link from "next/link";
import { CustomerAccountLinking } from "./customer-account-linking";
import { StudioPageHeading } from "../../studio-page-heading";
import { StudioNotificationLink } from "../studio-notification-link";

export const metadata = { title: "Customer account linking" };

export default function CustomerAccountLinkingPage() {
  return <section className="section content-page studio-page">
    <StudioPageHeading
      label="Studio operations"
      title="Customer accounts"
      intro="Link existing customer records to customer accounts only after the account has verified the same email address."
    />
    <div className="inline-links">
      <Link className="outline-button" href="/studio/schedule">Upcoming schedule</Link>
      <Link className="outline-button" href="/studio">Workspace overview</Link>
      <Link className="outline-button" href="/studio/customers">Open customer directory</Link>
      <Link className="outline-button" href="/studio/appointments">Review appointment requests</Link>
      <Link className="outline-button" href="/studio/reschedule-requests">Review reschedule requests</Link>
      <StudioNotificationLink />
    </div>
    <CustomerAccountLinking />
  </section>;
}
