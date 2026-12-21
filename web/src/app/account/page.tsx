import { AccountPreview } from "../experience-ui";
import { StudioPageHeading } from "../studio-page-heading";
export const metadata = { title: "My account" };
export default function Account() {
  return <section className="section content-page studio-page"><StudioPageHeading label="Customer access" title="My account" intro="Preview your appointments, receipts and rewards in one place. Account access is planned. Guests can still prepare an enquiry." /><AccountPreview /></section>;
}

