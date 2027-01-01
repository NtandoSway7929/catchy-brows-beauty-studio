import Link from "next/link";
import { notFound } from "next/navigation";
import { StudioPageHeading } from "../../studio-page-heading";

const content: Record<string, { title: string; intro: string; sections: { title: string; body: string }[] }> = {
  privacy: {
    title: "Privacy Policy",
    intro: "This draft explains how information shared with Catchy Brows Beauty Studio is intended to be used. Studio approval is required before publication as a final policy.",
    sections: [
      { title: "Information you share", body: "An enquiry may include your name, email address or telephone number, requested services, preferred date and time, and a house-call or event venue address where relevant. Training and event enquiries can include course interests, venue details, group size and additional messages. The appointment form lets you select a reference image on your device, but the image is not uploaded by this website; you would need to attach it separately when contacting the studio." },
      { title: "Why it is needed", body: "The studio uses enquiry details to respond to your request, discuss the services and suitability, check availability, prepare a quote and manage any resulting appointment, training enrolment or event booking. Payment and booking records may be needed to administer the service, reconcile payment and issue receipts." },
      { title: "Photographs and feedback", body: "A reference image helps explain your requested look. Permission to use client photographs or testimonials in public galleries and promotional material is separate from an appointment request." },
      { title: "Messages and marketing", body: "Service updates concern your enquiry or booking. Submitting an enquiry does not enrol you in promotional messages. Direct-marketing permission is handled separately by channel, and you may withdraw it. WhatsApp transactional messages are sent only where the required channel permission is recorded." },
      { title: "Your choices and rights", body: "You may ask for access to personal information held about you, request correction or deletion where applicable, object to certain processing, and withdraw consent where processing relies on consent. You may also raise a concern with the Information Regulator. The studio’s privacy contact and the procedure for submitting a request are awaiting owner confirmation." },
      { title: "Service providers and overseas processing", body: "The website and its planned application systems use service providers to host the site, secure requests, store booking records and support authentication. The CBBS database project is hosted in Ireland by Supabase. Planned Cloudflare services include EU-restricted storage for encrypted backups and session data, but that setting does not mean every Cloudflare request or operational record is processed only in the EU. Service providers may use subprocessors or process limited operational information in other countries. When online appointment or event intake security verification is enabled, the website uses Cloudflare Turnstile to help distinguish visitors from automated requests. Turnstile may process anti-bot signals such as the visitor IP address, TLS fingerprint, browser User-Agent, site key and website origin. Cloudflare says Turnstile does not access, store or transmit the form entries or other page inputs. Cloudflare describes its role for these signals as a processor when securing the website and as a separate controller when improving its Turnstile bot-detection capability. Its published addendum describes the purposes and signals; CBBS's final privacy notice and POPIA assessment must account for the distinction. The website source includes the Turnstile integration, but whether it is active depends on production configuration. Where a WhatsApp or email link is offered, choosing it transfers the reviewed enquiry text to the selected provider and opens a draft for you; CBBS does not send the message until you choose to send it. Those providers may process message content and associated technical data under their own terms. For automated transactional booking updates, CBBS has configured Resend (Plus Five Five, Inc.), but live dispatch remains disabled while approval is pending. If dispatch is approved later, Resend will receive the recipient email address, delivery metadata and message content needed to send the notification; a message may include a name and limited appointment, training or event details. Resend states that customer data, including message content, delivery logs, webhook payloads and account records, is stored in the United States. Its EU sending region affects where email is routed and sent from, not where stored data resides. Resend states that email and log data is retained for 30 days on Free, Pro and Scale plans. The account-specific DPA, onward-transfer terms and POPIA section 72 basis still require review. This privacy-policy text remains a draft and must not be treated as final until the legal entity, privacy contact, retention, provider list and safeguards are approved." },
      { title: "How long information is kept", body: "The studio is preparing a data-retention schedule. Information should be kept only for as long as needed for the purpose it was collected for, subject to legal, accounting, contractual and dispute-related requirements. When it is no longer authorised or required, it should be securely deleted or de-identified. Specific retention periods and any limited exceptions are awaiting approval and will be stated in the final notice." },
      { title: "Who is responsible and how to contact the studio", body: "Catchy Brows Beauty Studio is responsible for the customer enquiries and booking information described here. The exact legal entity name, privacy contact and Information Officer contact details are awaiting confirmation. This draft must not be treated as the final privacy notice until those details, the provider list and transfer safeguards have been approved." },
      { title: "Further information", body: "The South African Information Regulator provides information about POPIA and a process for lodging complaints. Its contact page is linked below." },
    ],
  },
  terms: {
    title: "Terms & Conditions",
    intro: "These draft terms describe the studio’s booking arrangements. Final customer terms require CBBS approval.",
    sections: [
      { title: "Appointment requests", body: "Select your preferred services, date and time when enquiring. The owner reviews the request and confirms availability personally. A request alone does not reserve a time." },
      { title: "Prices and deposits", body: "Prices are listed in South African rand. Microblading is R800, microshading R1,000 and combination eyebrows R1,300. Semi-permanent eyebrow services require a 30% deposit. Nail, makeup and lash prices are listed on the service menu." },
      { title: "House calls", body: "A house call around Matsulu carries a R150 fee. For locations outside Matsulu, request an owner quotation before confirming the visit." },
      { title: "Payment and receipts", body: "Beauty appointments are cash-only at launch. The owner records cash payments and issues receipts. Confirm deposit arrangements with the studio when your appointment is reviewed." },
      { title: "Training and event beauty", body: "Training is in person at the studio or an alternative venue selected by the owner. Course fees, dates, materials and deposits are confirmed individually. Event beauty is quoted by the owner according to services, group size, travel and venue needs." },
      { title: "Final balances", body: "Training enrolments and confirmed event bookings require the outstanding balance seven calendar days before the scheduled date. See the cancellation policy for the deadline and late-payment arrangements." },
    ],
  },
  cancellations: {
    title: "Cancellation & Refund Policy",
    intro: "Draft policy for studio and legal review. The seven-day deadline below applies to training enrolments and confirmed event bookings.",
    sections: [
      { title: "Seven-day payment deadline", body: "The outstanding balance must be paid by 23:59 South African time seven calendar days before the scheduled training or event date. For a Saturday event, the deadline is the preceding Saturday." },
      { title: "Unpaid bookings", body: "At midnight after the deadline, an unpaid enrolment or event booking is cancelled with no grace period. Reserved capacity and calendar time are released. The planned process includes notifying the customer and owner." },
      { title: "Payment verification", body: "An online payment qualifies when the provider confirms completion by the deadline. For EFT, funds must have cleared and the owner must verify and record them by the deadline." },
      { title: "Late payments", body: "A payment received after cancellation does not automatically restore the booking. The owner must review availability and confirm any new arrangement separately." },
      { title: "Cancellation or refund requests", body: "Contact the studio with the booking date, service and reason for your request. The owner reviews the request and records any refund. Refund eligibility, amounts and appointment cancellation terms remain subject to approval." },
    ],
  },
  loyalty: {
    title: "Loyalty programme",
    intro: "CBBS is planning rewards for returning customers. The programme is not active in this frontend preview.",
    sections: [
      { title: "Earning points", body: "Eligible beauty appointments earn points after completion and payment. The owner will approve the points awarded per rand spent and the reward thresholds." },
      { title: "Using rewards", body: "Customers will be able to view their points balance, history, expiry dates and available rewards in their account. Points will be deducted when the booking and payment conditions are met." },
      { title: "Expiry", body: "A 12-month expiry period is proposed. The studio will confirm the final period and reward values before the programme starts." },
      { title: "Referrals", body: "Registered customers will be able to share a unique referral link or code. A referral qualifies when the new customer completes and pays for their first eligible appointment. Reward values remain pending approval." },
      { title: "Account access", body: "Guest enquiries remain available. Account access and rewards processing are planned features. Customers will be able to review earned and redeemed points once activated." },
    ],
  },
  promotions: {
    title: "Promotions",
    intro: "Find studio offers and their published dates here.",
    sections: [
      { title: "Current offers", body: "No approved promotions are currently published. Browse the service menu for the studio’s approved standard prices." },
      { title: "Offer details", body: "When an offer is published, its page will identify the eligible services, start and end dates, and any approved conditions. Ask the studio to confirm eligibility when requesting an appointment." },
    ],
  },
};

export function generateStaticParams() {
  return Object.keys(content).map(slug => ({ slug }));
}
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return { title: content[slug]?.title || "Information" };
}
export default async function Information({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = content[slug];
  if (!page) notFound();
  return <section className="section information-page studio-page">
    <StudioPageHeading label="Studio information" title={page.title} intro={page.intro} />
    <div className="policy-layout">
      <nav className="policy-contents" aria-label="On this page">
        <h2>On this page</h2>
        {page.sections.map((section, index) => <a key={section.title} href={`#policy-${index + 1}`}>{section.title}</a>)}
      </nav>
      <div className="policy-sections">
        {page.sections.map((section, index) => <article key={section.title} id={`policy-${index + 1}`}>
          <h2>{section.title}</h2>
          <ul>{section.body.split(/(?<=\.)\s+(?=[A-Z])/).map(sentence => <li key={sentence}>{sentence}</li>)}</ul>
        </article>)}
      </div>
    </div>
    {slug === "privacy" && <><p><a className="text-link" href="https://www.cloudflare.com/turnstile-privacy-policy/" target="_blank" rel="noreferrer">Cloudflare Turnstile Privacy Addendum</a></p><p><a className="text-link" href="https://inforegulator.org.za/contact-us/" target="_blank" rel="noreferrer">Information Regulator contact information</a></p></>}
    <div className="inline-links"><Link className="outline-button" href="/contact">Contact the studio</Link><Link className="outline-button" href={slug === "loyalty" ? "/account" : "/services"}>{slug === "loyalty" ? "Customer account" : "Service menu"}</Link></div>
  </section>;
}

