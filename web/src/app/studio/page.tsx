import { StudioPageHeading } from "../studio-page-heading";
import { StudioOperationalDashboard } from "./studio-operational-dashboard";

export const metadata = { title: "Studio overview" };

export default function StudioWorkspacePage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Studio operations"
        title="Studio overview"
        intro="Operational summary across appointments, training, events, payments, customers and security. Detailed actions remain in their dedicated workspaces."
      />
      <StudioOperationalDashboard />
    </section>
  );
}
