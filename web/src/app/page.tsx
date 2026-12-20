import Image from "next/image";
import Link from "next/link";
import { HeroStory } from "./hero-story";

import { StudioMarquee } from "./studio-ui";
import { services } from "./services";

export default function Home() {
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ "@context": "https://schema.org", "@type": "BeautySalon", name: "Catchy Brows Beauty Studio", address: { "@type": "PostalAddress", addressLocality: "Matsulu", addressRegion: "Mpumalanga", addressCountry: "ZA" } }) }} />
    <HeroStory>
      <div className="hero-copy">
        <p className="eyebrow">Catchy Brows Beauty Studio <span className="hero-location">· Matsulu</span></p>
        <h1 id="hero-title">Find your signature look.</h1>
        <p className="hero-description">Explore semi-permanent eyebrows, nails, professional makeup and lashes, with personal attention at every visit.</p>
        <div className="hero-actions"><Link className="button" href="/appointments">Request an appointment</Link><Link className="outline-button" href="/services">Explore services</Link></div>
      </div>
    </HeroStory>

    <StudioMarquee />
    <section className="section home-section services" id="services">
      <div className="home-section-head"><div><p className="eyebrow">Studio menu</p><h2>Beauty services</h2></div><Link className="outline-button" href="/services">Full service menu</Link></div>
      <div className="service-grid home-services">{services.map(service => <article className="service-card" key={service.slug} id={`service-${service.slug}`}>
        <Link href={`/services/${service.slug}`} className="service-image" aria-label={`Explore ${service.name}`}><Image src={service.image} alt={service.alt} fill sizes="(max-width: 600px) 90vw, (max-width: 1100px) 45vw, 23vw" /></Link>
        <div className="service-body"><h3>{service.name}</h3><p>{service.description}</p><Link className="text-link" href={`/services/${service.slug}`}>Details and pricing</Link></div>
      </article>)}</div>
    </section>
    <section className="section home-section studio-about" id="about-studio">
      <div className="studio-about-heading">
        <p className="eyebrow">About the studio</p>
        <h2>Beauty is personal.</h2>
        <p>Discover Catchy Brows Beauty Studio in Matsulu, Mpumalanga, and explore the services available for your next visit.</p>
      </div>
      <div className="studio-about-layout">
        <div className="studio-about-image"><Image src="/beauty/8558434.jpg" alt="Brow and lash tools arranged on slate" fill sizes="(max-width: 700px) 100vw, 58vw" /></div>
        <div className="studio-about-panel">
          <p className="eyebrow">The studio</p>
          <h3>Catchy Brows Beauty Studio</h3>
          <p>Explore semi-permanent eyebrows, nails, professional makeup and lashes, with personal attention at every visit.</p>
          <p className="studio-about-location">Matsulu, Mpumalanga</p>
          <Link className="button" href="/about">About the studio</Link>
        </div>
      </div>
    </section>
    <section className="section home-section gallery" id="gallery">
      <div className="home-section-head"><div><p className="eyebrow">Beauty inspiration</p><h2>Studio details</h2></div><Link className="outline-button" href="/gallery">Explore the gallery</Link></div>
      <div className="gallery-grid home-gallery">{[
        {src:"/beauty/8558434.jpg",alt:"Brow and lash brushes on slate",title:"Beauty tools"},
        {src:"/beauty/20694109.jpg",alt:"Nail art on a dark-skinned hand",title:"Nail detail"},
        {src:"/beauty/12969218.jpg",alt:"Makeup brushes and cosmetic palettes",title:"Makeup kit"},
      ].map(photo => <figure key={photo.title}><Link href="/gallery" className="gallery-image" aria-label={`View gallery: ${photo.title}`}><Image src={photo.src} alt={photo.alt} fill sizes="(max-width: 600px) 90vw, 32vw" /></Link><figcaption>{photo.title}</figcaption></figure>)}</div>
      <p className="section-note">Licensed editorial photography. Images do not show CBBS client work.</p>
    </section>
    <section className="section home-section training" id="training">
      <div className="home-section-head"><div><p className="eyebrow">More from the studio</p><h2>Training & events</h2></div></div>
      <div className="feature-grid home-features">{[
        {title:"Beauty training",image:"/beauty/10107505.jpg",alt:"Hands arranging makeup brushes",href:"/training",description:"Explore in-person training enquiries and course information."},
        {title:"Event beauty",image:"/beauty/37975406.jpg",alt:"A decorated celebration table",href:"/events",description:"Plan beauty services for your celebration or group."},
      ].map(feature => <article className="feature-card" key={feature.href}><Link href={feature.href} className="feature-image" aria-label={feature.title}><Image src={feature.image} alt={feature.alt} fill sizes="(max-width: 700px) 90vw, 45vw" /></Link><div className="feature-body"><h3>{feature.title}</h3><p>{feature.description}</p><Link className="text-link" href={feature.href}>Explore {feature.title.toLowerCase()}</Link></div></article>)}</div>
    </section>
    <section className="section home-section customer-links">
      <div className="home-section-head"><div><p className="eyebrow">Customer area</p><h2>Visits & rewards</h2></div></div>
      <div className="resource-list">{[
        {title:"Request an appointment",description:"Choose services and a preferred time.",href:"/appointments"},
        {title:"Loyalty programme",description:"Learn about planned customer rewards.",href:"/information/loyalty"},
        {title:"Promotions",description:"Explore published studio offers.",href:"/information/promotions"},
        {title:"Customer reviews",description:"Read approved customer feedback.",href:"/reviews"},
      ].map(item => <Link href={item.href} key={item.href}><strong>{item.title}</strong><span>{item.description}</span><span className="resource-action">View page</span></Link>)}</div>
    </section>
  </>;
}





