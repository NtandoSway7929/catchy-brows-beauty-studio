import { StudioPageHeading } from "../../studio-page-heading";
import { OwnerAccessManager } from "./owner-mfa-manager";

export const metadata = { title: "Owner access" };

export default function StudioSecurityPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Restricted studio access"
        title="Owner access"
        intro="Sign in with the assigned owner account. Studio access is protected by owner-role checks and authenticated server-side requests."
      />
      <OwnerAccessManager />
    </section>
  );
}
