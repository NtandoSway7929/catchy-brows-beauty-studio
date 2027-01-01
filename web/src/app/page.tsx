import Image from "next/image";
import Link from "next/link";
import { HeroStory } from "./hero-story";
import { services } from "./services";
import { businessProfile } from "./business-profile";

export default function Home() {
  const structuredData = {
    "@context": "https://schema.org",
    "@type": "BeautySalon",
    name: businessProfile.name,
    areaServed: businessProfile.serviceAreas.map(area => ({
      "@type": "Place",
      name: area,
      address: {
        "@type": "PostalAddress",
        addressLocality: area,
        addressRegion: "Mpumalanga",
        addressCountry: "ZA",
      },
    })),
    openingHoursSpecification: [{
      "@type": "OpeningHoursSpecification",
      dayOfWeek: businessProfile.operatingHours.days,
      opens: businessProfile.operatingHours.opens,
      closes: businessProfile.operatingHours.closes,
    }],
  };

  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }} />
    <HeroStory>
      <div className="hero-copy">
        <p className="eyebrow">{businessProfile.name}</p>
        <h1 id="hero-title">Find your signature look.</h1>
        <p className="hero-description">Explore brows, nails, eyelashes, skin treatments and make-up at Catchy Brows Beauty Studio.</p>
        <div className="hero-actions"><Link className="button" href="/appointments">Request an appointment</Link><Link className="outline-button" href="/services">View services and prices</Link></div>
      </div>
    </HeroStory>

    <nav className="brand-strip" aria-label="Explore studio services"><span>Explore the studio</span>
      {services.map(service => <a key={service.slug} href={"#service-" + service.slug}>{service.name}</a>)}
    </nav>

    <section className="section home-section services" id="services">
      <div className="home-section-head"><div><p className="eyebrow">Current service menu</p><h2>Services and prices</h2></div><Link className="outline-button" href="/services">Full service menu</Link></div>
      <div className="service-grid home-services">{services.map(service => <article className="service-card" key={service.slug} id={"service-" + service.slug}>
        <Link href={"/services/" + service.slug} className="service-image" aria-label={"Explore " + service.name}><Image src={service.image} alt={service.alt} fill sizes="(max-width: 600px) 90vw, (max-width: 1100px) 45vw, 23vw" /></Link>
        <div className="service-body"><h3>{service.name}</h3><dl className="price-list">{service.prices.map(([name, price]) => <div key={name}><dt>{name}</dt><dd>{price}</dd></div>)}</dl><Link className="text-link" href={"/services/" + service.slug}>Service details</Link></div>
      </article>)}</div>
      <p className="section-note">Prices are shown in South African rand. Service inclusions have not been supplied yet.</p>
    </section>

    <section className="section home-section" id="locations-hours">
      <div className="home-section-head"><div><p className="eyebrow">Find the studio</p><h2>Service areas and hours</h2></div></div>
      <div className="feature-grid">
        <article className="feature-card"><div className="feature-body"><h3>Service areas</h3><p>{businessProfile.serviceAreas.join(" and ")}</p><p>The exact appointment venue is confirmed by the studio when your request is reviewed.</p></div></article>
        <article className="feature-card"><div className="feature-body"><h3>Operating hours</h3><p>{businessProfile.operatingHours.label}</p><Link className="card-button" href="/appointments">Request an appointment</Link></div></article>
      </div>
    </section>

    <section className="section home-section booking-guide" id="how-to-book">
      <div className="home-section-head"><div><p className="eyebrow">Appointments</p><h2>Request a booking online</h2></div></div>
      <ol className="booking-steps">
        <li><strong>Choose your services</strong><p>Select one or more services from the current menu.</p></li>
        <li><strong>Choose your preferred area and time</strong><p>Submit your contact details and preferred appointment time at least 24 hours ahead.</p></li>
        <li><strong>Wait for studio confirmation</strong><p>The studio owner reviews the request and confirms availability. Submitting a request does not confirm an appointment.</p></li>
      </ol>
      <Link className="button" href="/appointments">Start appointment request</Link>
    </section>

    <section className="section home-section rewards-feature" id="vouchers-promotions">
      <div className="rewards-heading"><h2>Vouchers and promotions</h2><p>Daddy’s Deals vouchers are accepted. There are no current promotions.</p></div>
      <div className="rewards-grid"><article><h3>Daddy’s Deals</h3><p>Vouchers are accepted by the studio. Voucher terms and redemption instructions have not yet been supplied.</p><Link className="outline-button" href="/information/promotions">Voucher and promotion information</Link></article><article><h3>Current offers</h3><p>No current promotions are available.</p><Link className="button" href="/appointments">Request an appointment</Link></article></div>
    </section>

    <section className="section home-section gallery" id="gallery">
      <div className="home-section-head"><div><p className="eyebrow">Visual inspiration</p><h2>Beauty details</h2></div><Link className="outline-button" href="/gallery">Explore the gallery</Link></div>
      <div className="service-grid home-gallery-cards">{[
        {src:"/beauty/16041437.jpg",alt:"A manicure in progress",title:"Nail detail"},
        {src:"/beauty/34671620.jpg",alt:"Hands during a pink manicure",title:"Nail care"},
        {src:"/beauty/4960067.jpg",alt:"Make-up brushes and powder",title:"Make-up tools"}
      ].map(photo => <article className="service-card" key={photo.title}>
        <Link href="/gallery" className="service-image" aria-label={"View gallery: " + photo.title}><Image src={photo.src} alt={photo.alt} fill sizes="(max-width: 700px) 90vw, 45vw" /></Link>
        <div className="service-body"><h3>{photo.title}</h3><Link className="text-link" href="/gallery">View inspiration</Link></div>
      </article>)}</div>
      <p className="section-note">Editorial images are for inspiration and are not photographs of CBBS clients or premises. No studio photographs or logos were supplied with the onboarding form.</p>
    </section>

    <section className="section home-section testimonials" id="testimonials">
      <div className="home-section-head"><div><p className="eyebrow">Customer experiences</p><h2>Testimonials</h2></div></div>
      <div className="service-grid"><article className="service-card"><div className="service-body"><h3>Customer feedback</h3><p>Approved customer testimonials will appear here when available.</p><Link className="text-link" href="/reviews">Reviews and feedback</Link></div></article></div>
    </section>

    <section className="section home-section studio-about" id="about-studio">
      <div className="studio-about-heading"><p className="eyebrow">About the studio</p><h2>Catchy Brows Beauty Studio</h2><p>Serving Matsulu and Barberton, with a service menu and opening hours published here for customers.</p></div>
      <div className="studio-about-layout">
        <div className="studio-about-image"><Image src="/beauty/20694109.jpg" alt="Beauty treatment editorial photograph" fill sizes="(max-width: 700px) 100vw, 58vw" /></div>
        <div className="studio-about-panel"><p className="eyebrow">Plan your visit</p><h3>Monday to Saturday</h3><p>07:00 to 17:00. Closed on Sundays.</p><Link className="button" href="/about">Studio information</Link></div>
      </div>
    </section>

    <section className="section home-section" id="faqs">
      <div className="home-section-head"><div><p className="eyebrow">Studio information</p><h2>Frequently asked questions</h2></div><Link className="outline-button" href="/faq">All FAQs</Link></div>
      <div className="faq-list">
        <details><summary>Where does the studio operate?</summary><p>Catchy Brows Beauty Studio serves Matsulu and Barberton.</p></details>
        <details><summary>What are the operating hours?</summary><p>Monday to Saturday, 07:00 to 17:00. Closed on Sundays.</p></details>
        <details><summary>Does a request confirm my appointment?</summary><p>No. The studio owner checks availability and confirms the appointment after reviewing the request.</p></details>
      </div>
    </section>
  </>;
}
