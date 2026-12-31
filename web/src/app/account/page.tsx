import { CustomerAccount } from "./customer-account";
import { StudioPageHeading } from "../studio-page-heading";

export const metadata = { title: "My account" };

export default function Account() {
  return <section className="section content-page studio-page">
    <StudioPageHeading label="Customer access" title="My account" intro="Sign in to view appointments associated with your customer record. The studio reviews appointment requests and reschedule changes personally." />
    <CustomerAccount />
  </section>;
}
