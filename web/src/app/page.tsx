import Image from "next/image";
import Link from "next/link";
import { HeroStory } from "./hero-story";


import { services } from "./services";

export default function Home() {
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ "@context": "https://schema.org", "@type": "BeautySalon", name: "Catchy Brows Beauty Studio", address: { "@type": "PostalAddress", addressLocality: "Matsulu", addressRegion: "Mpumalanga", addressCountry: "ZA" } }) }} />
    <HeroStory>
      <div className="hero-copy">
        <p className="eyebrow">Catchy Brows Beauty Studio</p>
        <h1 id="hero-title">Find your signature look.</h1>
        <p className="hero-description">Explore semi-permanent eyebrows, nails, professional makeup and lashes, with personal attention at every visit.</p>
        <div className="hero-actions"><Link className="button" href="/appointments">Request an appointment</Link><Link className="outline-button" href="/services">Explore services</Link></div>
      </div>
    </HeroStory>


    <nav className="brand-strip" aria-label="Explore studio services"><span>Explore the studio</span>
      {services.map(service => <a key={service.slug} href={"#service-" + service.slug}>{service.name}</a>)}
    </nav>
    <section className="section home-section services" id="services">
      <div className="home-section-head"><div><p className="eyebrow">Studio menu</p><h2>Beauty services</h2></div><Link className="outline-button" href="/services">Full service menu</Link></div>
      <div className="service-grid home-services">{services.map(service => <article className="service-card" key={service.slug} id={`service-${service.slug}`}>
        <Link href={`/services/${service.slug}`} className="service-image" aria-label={`Explore ${service.name}`}><Image src={service.image} alt={service.alt} fill sizes="(max-width: 600px) 90vw, (max-width: 1100px) 45vw, 23vw" /></Link>
        <div className="service-body"><h3>{service.name}</h3><p>{service.description}</p><Link className="text-link" href={`/services/${service.slug}`}>Details and pricing</Link></div>
      </article>)}</div>
    </section>
    <section className="section home-section" id="event-booking">
      <div className="home-section-head"><div><p className="eyebrow">Occasion beauty</p><h2>Event booking</h2></div></div>
      <article className="service-card event-highlight">
        <Link href="/events" className="service-image"><Image src="/beauty/6479597.jpg" alt="Delicate floral arrangement on a wedding table" fill sizes="(max-width: 700px) 90vw, 55vw" /></Link>
        <div className="service-body"><h3>Beauty for your event</h3><p>Enquire about services for weddings, graduations, memorials and other occasions. Share your date, group size and requested services for a studio quote.</p><Link className="button" href="/events">Enquire about an event</Link></div>
      </article>
    </section>
    <section className="section home-section gallery" id="gallery">
      <div className="home-section-head"><div><p className="eyebrow">Beauty inspiration</p><h2>Studio details</h2></div><Link className="outline-button" href="/gallery">Explore the gallery</Link></div>
      <div className="service-grid home-gallery-cards">{[
        
        {src:"/beauty/16041437.jpg",alt:"A manicure in progress",title:"Nail detail"},
        {src:"/beauty/34671620.jpg",alt:"Hands during a pink manicure",title:"Nail care"},
        {src:"/beauty/6479597.jpg",alt:"Wedding flowers on a table",title:"Event inspiration"}
      ].map(photo => <article className="service-card" key={photo.title}>
        <Link href="/gallery" className="service-image" aria-label={`View gallery: ${photo.title}`}><Image src={photo.src} alt={photo.alt} fill sizes="(max-width: 700px) 90vw, 45vw" /></Link>
        <div className="service-body"><h3>{photo.title}</h3><Link className="text-link" href="/gallery">View gallery</Link></div>
      </article>)}</div>
      <p className="section-note">Licensed editorial photography. Images do not show CBBS client work.</p>
    </section>
    <section className="section home-section testimonials" id="testimonials">
      <div className="home-section-head"><div><p className="eyebrow">Customer experiences</p><h2>Testimonials</h2></div></div>
      <div className="service-grid"><article className="service-card"><div className="service-body">
        <h3>Customer feedback</h3>
        <p>Approved customer testimonials will appear here when available.</p>
        <Link className="text-link" href="/reviews">View reviews and share feedback</Link>
      </div></article></div>
    </section>
    <section className="section home-section booking-guide" id="how-to-book">

      <div className="home-section-head"><div><p className="eyebrow">Appointment requests</p><h2>How to book</h2></div></div>

      <ol className="booking-steps">

        <li><strong>Choose your services</strong><p>Compare the menu and select the services you want.</p></li>

        <li><strong>Share your preferred time</strong><p>Prepare an enquiry with your contact details and preferred date and time.</p></li>

        <li><strong>Wait for confirmation</strong><p>The studio reviews availability and confirms your appointment personally.</p></li>

      </ol>

      <Link className="button" href="/appointments">Request an appointment</Link>

    </section>
    <section className="section home-section training" id="training">
      <div className="home-section-head"><div><p className="eyebrow">Learn with CBBS</p><h2>Beauty training</h2></div></div>
      <article className="service-card event-highlight">
        <Link href="/training" className="service-image"><Image src="/beauty/36166206.jpg" alt="Red manicure and jewellery on a dark-skinned hand" fill sizes="(max-width: 700px) 90vw, 55vw" /></Link>
        <div className="service-body"><h3>Explore training</h3><p>Enquire about in-person training. The studio confirms course details, dates and fees.</p><Link className="button" href="/training">Explore training</Link></div>
      </article>
    </section>
    <section className="section home-section studio-about" id="about-studio">
      <div className="studio-about-heading">
        <p className="eyebrow">About the studio</p>
        <h2>Beauty is personal.</h2>
        <p>Discover the studio and explore the services available for your next visit.</p>
      </div>
      <div className="studio-about-layout">
        <div className="studio-about-image"><Image src="/beauty/20694109.jpg" alt="Manicured nails on a dark-skinned hand" fill sizes="(max-width: 700px) 100vw, 58vw" /></div>
        <div className="studio-about-panel">
          <p className="eyebrow">The studio</p>
          <h3>Catchy Brows Beauty Studio</h3>
          <p>Explore semi-permanent eyebrows, nails, professional makeup and lashes, with personal attention at every visit.</p>
          <Link className="button" href="/about">About the studio</Link>
        </div>
      </div>
    </section>
    <section className="section home-section" id="faqs">
      <div className="home-section-head"><div><p className="eyebrow">Studio information</p><h2>Frequently asked questions</h2></div><Link className="outline-button" href="/faq">All FAQs</Link></div>
      <div className="faq-list">
        <details><summary>Does a request confirm my appointment?</summary><p>The studio reviews your request and confirms availability personally.</p></details>
        <details><summary>Do eyebrow services require a deposit?</summary><p>Semi-permanent eyebrow services require a 30% deposit. Confirm arrangements with the studio.</p></details>
        <details><summary>Can I request a house call?</summary><p>House calls around Matsulu carry a R150 fee. Other locations require an owner quotation.</p></details>
      </div>
    </section>
    <section className="section home-section rewards-feature" id="visits-rewards" aria-labelledby="rewards-title">
      <div className="rewards-heading"><h2 id="rewards-title">Visits & rewards</h2><p>Plan your next visit and explore future rewards.</p></div>
      <div className="rewards-grid">
        <article><h3>Plan your next visit</h3><p>Choose your services and request a preferred time.</p><Link className="button" href="/appointments">Request an appointment</Link></article>
        <article><h3>Loyalty programme</h3><p>Rewards are planned. Explore how the programme is intended to work.</p><Link className="outline-button" href="/information/loyalty">Explore loyalty</Link></article>
        <article><h3>Promotions</h3><p>Check for published studio offers and their conditions.</p><Link className="outline-button" href="/information/promotions">View promotions</Link></article>
      </div>
    </section>
  </>;
}
