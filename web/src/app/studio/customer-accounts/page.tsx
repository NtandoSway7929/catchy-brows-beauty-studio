import { CustomerAccountLinking } from "./customer-account-linking";
import { StudioPageHeading } from "../../studio-page-heading";

export const metadata = { title: "Customer accounts" };

export default function CustomerAccountLinkingPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Customers"
        title="Customer accounts"
        intro="Connect a customer's booking record to their website account once they have verified their email address."
      />
      <CustomerAccountLinking />
    </section>
  );
}
