import { StudioPageHeading } from "../../studio-page-heading";
import { OwnerServicesManager } from "./owner-services-manager";

export const metadata = { title: "Services and pricing" };

export default function StudioServicesPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Services"
        title="Services and pricing"
        intro="Update treatment names, descriptions and South African rand prices. Past bookings keep their original recorded prices."
      />
      <OwnerServicesManager />
    </section>
  );
}
