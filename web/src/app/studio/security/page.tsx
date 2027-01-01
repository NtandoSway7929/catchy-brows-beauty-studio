import { StudioPageHeading } from "../../studio-page-heading";
import { OwnerAccessManager } from "./owner-mfa-manager";

export const metadata = { title: "Owner access" };

export default function StudioSecurityPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Studio settings"
        title="Owner access"
        intro="Sign in with your Catchy Brows owner email and password to access your studio dashboard."
      />
      <OwnerAccessManager />
    </section>
  );
}
