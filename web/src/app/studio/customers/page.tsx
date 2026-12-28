import Link from "next/link";
import { CustomerDirectory } from "./customer-directory";
import { StudioPageHeading } from "../../studio-page-heading";

export const metadata = { title: "Customer directory" };

export default function CustomerDirectoryPage() {
  return <section className="section content-page studio-page">
    <StudioPageHeading
      label="Studio operations"
      title="Customer directory"
      intro="Find customer records, review their contact details and inspect appointment history from one owner-only workspace."
    />
    <div className="inline-links">
      <Link className="outline-button" href="/studio/appointments">Appointment requests</Link>
      <Link className="outline-button" href="/studio/customer-accounts">Customer account linking</Link>
      <Link className="outline-button" href="/studio/notifications">Notification inbox</Link>
    </div>
    <CustomerDirectory />
  </section>;
}
