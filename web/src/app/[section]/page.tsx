import Image from "next/image";

import Link from "next/link";

import { notFound } from "next/navigation";

import { FAQBrowser, GalleryBrowser, RequestForm } from "../experience-ui";

import { services } from "../services";



const pages: Record<string, {title:string; eyebrow:string; intro:string}> = {

  about: {title:"About the studio",eyebrow:"Catchy Brows Beauty Studio",intro:"CBBS offers semi-permanent eyebrows, nails, professional makeup and lashes. Beauty is personal. Your experience should be too."},

  services: {title:"Beauty services",eyebrow:"Studio menu",intro:"Explore the studio’s service categories and listed prices in South African rand."},

  gallery: {title:"Beauty gallery",eyebrow:"Visual inspiration",intro:"Browse beauty details by category. Approved studio work can be added as it becomes available."},

  reviews: {title:"Customer reviews",eyebrow:"Customer experiences",intro:"Genuine customer feedback will be published here when approved for sharing."},

  training: {title:"Beauty training",eyebrow:"Learn with CBBS",intro:"Enquire about in-person beauty training. The studio confirms course options, dates, fees and availability personally."},

  events: {title:"Event beauty",eyebrow:"Beauty for your occasion",intro:"Plan beauty services for a celebration or group. Share your date, location and requirements for an owner-prepared quote."},

  contact: {title:"Contact the studio",eyebrow:"Studio enquiries",intro:"Share a question or request with Catchy Brows Beauty Studio. The studio will confirm details personally."},

  faq: {title:"Frequently asked questions",eyebrow:"Studio information",intro:"Find answers about services, appointments, payments and the planned customer programme."},

  hygiene: {title:"Hygiene & customer care",eyebrow:"Studio information",intro:"Your comfort and informed choices matter. Ask the studio about hygiene procedures, suitability and preparation before your visit."},

  appointments: {title:"Request an appointment",eyebrow:"Studio enquiries",intro:"Choose your services and preferred time. The studio reviews each request before confirming an appointment."},

};

export function generateStaticParams() { return Object.keys(pages).map(section => ({section})); }

export async function generateMetadata({params}:{params:Promise<{section:string}>}) {

  const {section} = await params; return {title:pages[section]?.title || "Studio", description:pages[section]?.intro};

}

export default async function SectionPage({params}:{params:Promise<{section:string}>}) {

  const {section} = await params; const page = pages[section]; if (!page) notFound();

  const whatsapp = (process.env.NEXT_PUBLIC_CBBS_WHATSAPP || "").replace(/\D/g,"");

  const email = process.env.NEXT_PUBLIC_CBBS_EMAIL || "";

  const kind = section === "appointments" ? "appointment" : section === "training" ? "training" : section === "events" ? "event" : "contact";

  return <section className="section content-page"><p className="eyebrow">{page.eyebrow}</p><h1>{page.title}</h1><p className="page-intro">{page.intro}</p>

    {section === "services" && <div className="service-grid">{services.map(s => <article className="service-card" key={s.slug}>

      <div className="service-image"><Image src={s.image} alt={s.alt} fill sizes="(max-width: 600px) 90vw, 25vw" /></div>

      <div className="service-body"><h2>{s.name}</h2><p>{s.description}</p><dl className="price-list">{s.prices.map(([name,price]) => <div key={name}><dt>{name}</dt><dd>{price}</dd></div>)}</dl><Link className="card-button" href={`/services/${s.slug}`}>Service details</Link></div></article>)}</div>}

    {section === "gallery" && <GalleryBrowser />}

    {section === "training" && <div className="training-tools"><div className="detail-image"><Image src="/beauty/37377913.jpg" alt="Makeup brushes and tools arranged on a table" fill sizes="(max-width: 700px) 90vw, 45vw" /></div><p>Illustrative training tools. Course materials are confirmed individually.</p></div>}
    {section === "faq" && <FAQBrowser />}

    {["appointments","training","events","contact"].includes(section) && <RequestForm kind={kind} whatsapp={whatsapp} email={email} />}

    {section === "about" && <div className="prose-sections"><article><h2>Beauty, made personal.</h2><p>The earliest bird catches the best eyebrows.</p></article><article><h2>Explore the studio</h2><p>Review the menu and prepare a request that fits your needs.</p><div className="inline-links"><Link className="button" href="/services">Explore services</Link><Link className="outline-button" href="/appointments">Request an appointment</Link></div></article></div>}

    {section === "reviews" && <div className="empty-state"><h2>No published reviews yet</h2><p>There are no approved customer testimonials to display at present.</p><details className="feedback-details"><summary>Share your feedback</summary><RequestForm kind="feedback" whatsapp={whatsapp} email={email} /></details></div>}

    {section === "hygiene" && <div className="prose-sections">

      <article><h2>Before your visit</h2><p>Tell the studio which service you want and share any sensitivities or concerns that may affect your comfort. Ask about preparation before your appointment, especially for semi-permanent eyebrows or lash services.</p></article>

      <article><h2>Cleanliness and tools</h2><p>Ask the studio how its work surfaces, equipment and service tools are cleaned for your treatment. The studio’s specific hygiene procedures are awaiting owner confirmation for this page.</p></article>

      <article><h2>During your appointment</h2><p>Discuss your preferred look and comfort before the service starts. If anything feels uncomfortable, tell the practitioner so they can review the situation with you.</p></article>

      <article><h2>After your service</h2><p>Request guidance for your specific treatment, including how to care for your brows, nails, makeup or lashes afterwards. Contact the studio if you have questions about the instructions you receive.</p></article>

      <article><h2>Ask the studio</h2><Link className="outline-button" href="/contact">Contact the studio</Link></article>

    </div>}

  </section>;

}




