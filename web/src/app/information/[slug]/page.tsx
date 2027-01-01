import Link from "next/link";
import { notFound } from "next/navigation";
import { StudioPageHeading } from "../../studio-page-heading";

const content: Record<string, { title: string; intro: string; sections: { title: string; body: string }[] }> = {
  privacy: {
    title: "Privacy Policy",
    intro: "This draft explains how information shared with Catchy Brows Beauty Studio is intended to be used. Studio approval is required before publication as a final policy.",
    sections: [
      { title: "Information you share", body: "An enquiry may include your name, email address or telephone number, requested services, preferred date and time, and a house-call or event venue address where relevant. Training and event enquiries can include course interests, venue details, group size and additional messages. The appointment form offers an optional reference-image upload. If you attach one, it is sent with your appointment request and stored in a private Supabase Storage bucket; it is not published to the public gallery. Access is restricted to the studio owner through the secure owner portal. When an appointment is marked complete, its reference image is placed in a deletion queue. The cleanup schedule and specific retention period are still being confirmed and must be approved before this draft becomes the final privacy notice." },
      { title: "Why it is needed", body: "The studio uses enquiry details to respond to your request, discuss the services and suitability, check availability, prepare a quote and manage any resulting appointment, training enrolment or event booking. Payment and booking records may be needed to administer the service, reconcile payment and issue receipts." },
      { title: "Photographs and feedback", body: "A reference image helps explain your requested look. Permission to use client photographs or testimonials in public galleries and promotional material is separate from an appointment request." },
      { title: "Messages and marketing", body: "Service updates concern your enquiry or booking. Submitting an enquiry does not enrol you in promotional messages. Direct-marketing permission is handled separately by channel, and you may withdraw it. WhatsApp transactional messages are sent only where the required channel permission is recorded." },
      { title: "Your choices and rights", body: "You may ask for access to personal information held about you, request correction or deletion where applicable, object to certain processing, and withdraw consent where processing relies on consent. You may also raise a concern with the Information Regulator. The studio’s privacy contact and the procedure for submitting a request are awaiting owner confirmation." },
      { title: "Service providers and overseas processing", body: "The website and its planned application systems use service providers to host the site, secure requests, store booking records and support authentication. The CBBS database project is hosted in Ireland by Supabase. Planned Cloudflare services include EU-restricted storage for encrypted backups and session data, but that setting does not mean every Cloudflare request or operational record is processed only in the EU. Service providers may use subprocessors or process limited operational information in other countries. When online appointment or event intake security verification is enabled, the website uses Cloudflare Turnstile to help distinguish visitors from automated requests. Turnstile may process anti-bot signals such as the visitor IP address, TLS fingerprint, browser User-Agent, site key and website origin. Cloudflare says Turnstile does not access, store or transmit the form entries or other page inputs. Cloudflare describes its role for these signals as a processor when securing the website and as a separate controller when improving its Turnstile bot-detection capability. Its published addendum describes the purposes and signals; CBBS's final privacy notice and POPIA assessment must account for the distinction. The website source includes the Turnstile integration, but whether it is active depends on production configuration. Where a WhatsApp or email link is offered, choosing it transfers the reviewed enquiry text to the selected provider and opens a draft for you; CBBS does not send the message until you choose to send it. Those providers may process message content and associated technical data under their own terms. The final provider list, locations, contractual safeguards and applicable transfer grounds must be confirmed before this draft is approved as the final notice." },
      { title: "How long information is kept", body: "The studio is preparing a data-retention schedule. Information should be kept only for as long as needed for the purpose it was collected for, subject to legal, accounting, contractual and dispute-related requirements. When it is no longer authorised or required, it should be securely deleted or de-identified. Specific retention periods and any limited exceptions are awaiting approval and will be stated in the final notice." },
      { title: "Who is responsible and how to contact the studio", body: "Catchy Brows Beauty Studio is responsible for the customer enquiries and booking information described here. The exact legal entity name, privacy contact and Information Officer contact details are awaiting confirmation. This draft must not be treated as the final privacy notice until those details, the provider list and transfer safeguards have been approved." },
      { title: "Further information", body: "The South African Information Regulator provides information about POPIA and a process for lodging complaints. Its contact page is linked below." },
    ],
  },
  terms: {
    title: "Terms & Conditions",
    intro: "The studio has not yet supplied a complete set of approved customer terms. The information below reflects only the published service menu and booking process.",
    sections: [
      { title: "Services and prices", body: "The current service menu displays the prices provided by Catchy Brows Beauty Studio. Service inclusions have not been supplied. Please confirm what is included in your selected service when the studio reviews your request." },
      { title: "Appointment requests", body: "Appointments are requested through the website. Requests must be submitted at least 24 hours before the preferred time. The studio owner reviews availability and confirms the appointment. A submitted request is not a confirmed booking." },
      { title: "Service areas and operating hours", body: "The studio serves Matsulu and Barberton. Operating hours are Monday to Saturday, 07:00 to 17:00. The studio is closed on Sundays. The exact appointment venue is confirmed by the studio." },
      { title: "Payments and cancellations", body: "Payment methods, deposit requirements and cancellation terms have not been supplied in the onboarding information. The studio should confirm these details directly with the customer before an appointment is finalised." },
      { title: "Daddy’s Deals vouchers", body: "Daddy’s Deals vouchers are accepted. Voucher conditions and the redemption process have not yet been provided." },
    ],
  },
  cancellations: {
    title: "Cancellation & Refund Information",
    intro: "A cancellation and refund policy has not yet been supplied by the studio. This page does not create or imply additional cancellation fees, refund rights or deadlines.",
    sections: [
      { title: "Before requesting an appointment", body: "Please ask the studio to explain its cancellation and refund arrangements before you finalise an appointment. The website currently records requests for the owner to review; a request is not a confirmed booking." },
      { title: "Changes or cancellations", body: "The approved process for changing or cancelling an appointment has not yet been provided. The studio should confirm the applicable process when it approves the appointment." },
      { title: "Refunds", body: "Refund eligibility, timeframes and payment reversal arrangements have not yet been supplied. The studio must confirm the applicable terms before taking payment." },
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
    title: "Daddy’s Deals and Promotions",
    intro: "Daddy’s Deals vouchers are accepted by Catchy Brows Beauty Studio. There are no current promotions.",
    sections: [
      { title: "Daddy’s Deals vouchers", body: "The studio accepts Daddy’s Deals vouchers. Voucher terms, eligibility conditions and redemption instructions have not yet been supplied for publication." },
      { title: "Current promotions", body: "No current promotions are available. The service menu shows the current prices supplied by the studio." },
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

