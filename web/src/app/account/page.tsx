import { AccountPreview } from "../experience-ui";
export const metadata = { title: "My account" };
export default function Account() {
  return <section className="section content-page"><p className="eyebrow">Customer area</p><h1>My account</h1>
    <p className="page-intro">Preview your appointments, receipts and rewards in one place. Account access is planned. Guests can still prepare an enquiry.</p><AccountPreview /></section>;
}

