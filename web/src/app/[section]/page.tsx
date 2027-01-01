import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FAQBrowser, GalleryBrowser, RequestForm } from "../experience-ui";
import { services } from "../services";
import { businessProfile } from "../business-profile";
import { StudioPageHeading } from "../studio-page-heading";

const pages: Record<string, {title:string; eyebrow:string; intro:string}> = {
  about: {title:"About the studio",eyebrow:"Catchy Brows Beauty Studio",intro:"Catchy Brows Beauty Studio serves Matsulu and Barberton. Browse the current service menu, prices and operating hours."},
  services: {title:"Beauty services and prices",eyebrow:"Current studio menu",intro:"Explore the services supplied in the business onboarding form. Prices are listed in South African rand."},
  gallery: {title:"Beauty inspiration",eyebrow:"Visual inspiration",intro:"Browse editorial beauty images for inspiration. These images are not photographs of CBBS clients or premises."},
  reviews: {title:"Customer reviews",eyebrow:"Customer experiences",intro:"Approved customer feedback will be published here when available."},
  contact: {title:"Contact and appointments",eyebrow:"Website booking",intro:"Use the website appointment form to request a service. The studio owner reviews each request and confirms availability."},
  faq: {title:"Frequently asked questions",eyebrow:"Studio information",intro:"Find information about the current services, prices, locations, opening hours and appointment requests."},
  hygiene: {title:"Hygiene & customer care",eyebrow:"Studio information",intro:"Ask the studio about preparation, suitability and care for the service you are considering."},
  appointments: {title:"Request an appointment",eyebrow:"Book on the website",intro:"Choose one or more services, select your preferred area and request a date and time. Submit requests at least 24 hours ahead. The studio owner confirms availability."},
};

export function generateStaticParams() { return Object.keys(pages).map(section => ({section})); }

export async function generateMetadata({params}:{params:Promise<{section:string}>}) {
  const {section} = await params;
  return {title:pages[section]?.title || "Studio", description:pages[section]?.intro};
}

export default async function SectionPage({params}:{params:Promise<{section:string}>}) {
  const {section} = await params;
  const page = pages[section];
  if (!page) notFound();

  const whatsapp = (process.env.NEXT_PUBLIC_CBBS_WHATSAPP || "").replace(/\D/g,"");
  const email = process.env.NEXT_PUBLIC_CBBS_EMAIL || "";
  const kind = section === "appointments" ? "appointment" : "contact";

  return <section className="section content-page studio-page"><StudioPageHeading label={page.eyebrow} title={page.title} intro={page.intro} />

    {section === "services" && <div className="service-grid">{services.map(s => <article className="service-card" key={s.slug}>
      <div className="service-image"><Image src={s.image} alt={s.alt} fill sizes="(max-width: 600px) 90vw, 25vw" /></div>
      <div className="service-body"><h2>{s.name}</h2><p>{s.description}</p><dl className="price-list">{s.prices.map(([name,price]) => <div key={name}><dt>{name}</dt><dd>{price}</dd></div>)}</dl><Link className="card-button" href={"/services/" + s.slug}>Service details</Link></div>
    </article>)}</div>}

    {section === "gallery" && <GalleryBrowser />}
    {section === "faq" && <FAQBrowser />}

    {section === "appointments" && <RequestForm kind={kind} whatsapp={whatsapp} email={email} />}

    {section === "about" && <div className="prose-sections">
      <article><h2>Service areas</h2><p>{businessProfile.serviceAreas.join(" and ")}</p></article>
      <article><h2>Operating hours</h2><p>{businessProfile.operatingHours.label}</p></article>
      <article><h2>Services and prices</h2><p>View the current service menu and submit an appointment request through the website.</p><div className="inline-links"><Link className="button" href="/services">View services and prices</Link><Link className="outline-button" href="/appointments">Request an appointment</Link></div></article>
    </div>}

    {section === "contact" && <div className="prose-sections">
      <article><h2>Request an appointment</h2><p>Online appointment requests are available through the website. The owner reviews the requested service, preferred area, date and time before confirming availability.</p><Link className="button" href="/appointments">Open appointment form</Link></article>
      <article><h2>Service areas and hours</h2><p>{businessProfile.serviceAreas.join(" and ")}</p><p>{businessProfile.operatingHours.label}</p></article>
      <article><h2>Other contact channels</h2><p>A WhatsApp booking number and social media profiles were not included in the onboarding details. The website appointment form is the published booking route.</p></article>
    </div>}

    {section === "reviews" && <div className="empty-state"><h2>No published reviews yet</h2><p>There are no approved customer testimonials to display at present.</p><details className="feedback-details"><summary>Share your feedback</summary><RequestForm kind="feedback" whatsapp={whatsapp} email={email} /></details></div>}

    {section === "hygiene" && <div className="prose-sections">
      <article><h2>Before your visit</h2><p>Discuss any questions about preparation, suitability or personal sensitivities with the studio before your appointment.</p></article>
      <article><h2>Service care</h2><p>Ask the practitioner for care guidance relevant to the service you receive. Specific hygiene procedures and aftercare instructions have not been supplied in the onboarding information.</p></article>
      <article><h2>Ask the studio</h2><Link className="outline-button" href="/appointments">Request an appointment</Link></article>
    </div>}
  </section>;
}
