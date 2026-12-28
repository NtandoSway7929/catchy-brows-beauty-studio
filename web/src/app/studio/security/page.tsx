import { StudioPageHeading } from "../../studio-page-heading";
import { OwnerMfaManager } from "./owner-mfa-manager";

export const metadata = { title: "Studio security" };

export default function StudioSecurityPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Restricted studio access"
        title="Owner security"
        intro="Verify your authenticator before accessing studio operations. Owner data and administrative actions are protected at the database level."
      />
      <OwnerMfaManager />
    </section>
  );
}
