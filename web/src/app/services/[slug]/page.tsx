import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { services } from "../../services";
import { StudioPageHeading } from "../../studio-page-heading";
export function generateStaticParams() { return services.map(s => ({slug:s.slug})); }
export async function generateMetadata({params}:{params:Promise<{slug:string}>}) {
  const {slug} = await params; return {title:services.find(s => s.slug === slug)?.name || "Service"};
}
export default async function ServiceDetail({params}:{params:Promise<{slug:string}>}) {
  const {slug} = await params; const service = services.find(s => s.slug === slug); if (!service) notFound();
  return <section className="section content-page studio-page"><StudioPageHeading label="Studio menu" title={service.name} intro={service.description} />
    <div className="detail-grid"><div className="detail-image"><Image src={service.image} alt={service.alt} fill sizes="(max-width: 700px) 90vw, 45vw" /></div>
      <div className="detail-panel"><h2>Pricing</h2>
        <dl className="price-list">{service.prices.map(([name,price]) => <div key={name}><dt>{name}</dt><dd>{price}</dd></div>)}</dl>
        {slug === "semi-permanent-eyebrows" && <p className="form-note">A 30% deposit is required for semi-permanent eyebrow services.</p>}
        <p className="form-note">Ask the studio about suitability, preparation and availability. Appointment times require confirmation.</p>
        <div className="inline-links"><Link className="button" href="/appointments">Request an appointment</Link><Link className="outline-button" href="/services">All services</Link></div>
      </div></div>
  </section>;
}

