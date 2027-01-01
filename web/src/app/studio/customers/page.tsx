import { CustomerDirectory } from "./customer-directory";
import { StudioPageHeading } from "../../studio-page-heading";

export const metadata = { title: "Customer directory" };

export default function CustomerDirectoryPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Customers"
        title="Customer directory"
        intro="Look up customers, update their contact details and check their past appointments."
      />
      <CustomerDirectory />
    </section>
  );
}
