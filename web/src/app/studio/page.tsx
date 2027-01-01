import { StudioPageHeading } from "../studio-page-heading";
import { StudioOperationalDashboard } from "./studio-operational-dashboard";

export const metadata = { title: "Studio overview" };

export default function StudioWorkspacePage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Home"
        title="Welcome back"
        intro="See what needs your attention, what is booked today and how your studio is doing."
      />
      <StudioOperationalDashboard />
    </section>
  );
}
