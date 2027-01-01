import Image from "next/image";
import Link from "next/link";
import { HeroStory } from "./hero-story";
import { services } from "./services";
import { businessProfile } from "./business-profile";

export default function Home() {
  const [featuredService, ...otherServices] = services;

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "BeautySalon",
    name: businessProfile.name,
    areaServed: businessProfile.serviceAreas.map((area) => ({
      "@type": "Place",
      name: area,
      address: {
        "@type": "PostalAddress",
        addressLocality: area,
        addressRegion: "Mpumalanga",
        addressCountry: "ZA",
      },
    })),
    openingHoursSpecification: [
      {
        "@type": "OpeningHoursSpecification",
        dayOfWeek: businessProfile.operatingHours.days,
        opens: businessProfile.operatingHours.opens,
        closes: businessProfile.operatingHours.closes,
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />

      {/* Protected scroll-driven hero animation */}
      <HeroStory>
        <div className="hero-copy">
          <p className="eyebrow">{businessProfile.name}</p>
          <h1 id="hero-title">Find your signature look.</h1>
          <p className="hero-description">
            Explore brows, nails, eyelashes, skin treatments and make-up at Catchy Brows Beauty Studio.
          </p>
          <div className="hero-actions">
            <Link className="button" href="/appointments">
              Request an appointment
            </Link>
            <Link className="outline-button" href="/services">
              View services and prices
            </Link>
          </div>
        </div>
      </HeroStory>

      <nav className="cbbs-jump-bar" aria-label="Explore studio services">
        <div className="cbbs-container cbbs-jump-inner">
          <span className="cbbs-jump-label">Explore treatments</span>
          <div className="cbbs-jump-links">
            {services.map((service) => (
              <a key={service.slug} href={`#service-${service.slug}`}>
                {service.name}
              </a>
            ))}
          </div>
        </div>
      </nav>

      {/* Services and pricing */}
      <section className="cbbs-band" id="services" aria-labelledby="services-heading">
        <div className="cbbs-container">
          <div className="cbbs-section-header">
            <div>
              <h2 id="services-heading">Services and prices</h2>
              <p className="cbbs-section-lead">
                Clear South African rand pricing across every studio treatment. Choose a service to view details or request an appointment.
              </p>
            </div>
            <Link className="outline-button" href="/services">
              Full service menu
            </Link>
          </div>

          {featuredService && (
            <article
              className="cbbs-service-feature"
              id={`service-${featuredService.slug}`}
            >
              <Link
                href={`/services/${featuredService.slug}`}
                className="cbbs-service-feature-media"
                aria-label={`Explore ${featuredService.name}`}
              >
                <Image
                  src={featuredService.image}
                  alt={featuredService.alt}
                  fill
                  sizes="(max-width: 860px) 100vw, 52vw"
                />
              </Link>
              <div className="cbbs-service-feature-body">
                <h3>{featuredService.name}</h3>
                <p className="cbbs-service-desc">{featuredService.description}</p>
                <dl className="cbbs-price-list">
                  {featuredService.prices.map(([name, price]) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd>{price}</dd>
                    </div>
                  ))}
                </dl>
                <div className="cbbs-service-actions">
                  <Link className="button" href="/appointments">
                    Request appointment
                  </Link>
                  <Link className="text-link" href={`/services/${featuredService.slug}`}>
                    Service details
                  </Link>
                </div>
              </div>
            </article>
          )}

          <div className="cbbs-service-grid">
            {otherServices.map((service) => (
              <article
                className="cbbs-service-item"
                key={service.slug}
                id={`service-${service.slug}`}
              >
                <Link
                  href={`/services/${service.slug}`}
                  className="cbbs-service-media"
                  aria-label={`Explore ${service.name}`}
                >
                  <Image
                    src={service.image}
                    alt={service.alt}
                    fill
                    sizes="(max-width: 700px) 100vw, 46vw"
                  />
                </Link>
                <div className="cbbs-service-body">
                  <h3>{service.name}</h3>
                  <dl className="cbbs-price-list">
                    {service.prices.map(([name, price]) => (
                      <div key={name}>
                        <dt>{name}</dt>
                        <dd>{price}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="cbbs-service-actions">
                    <Link className="outline-button cbbs-btn-sm" href="/appointments">
                      Request appointment
                    </Link>
                    <Link className="text-link" href={`/services/${service.slug}`}>
                      Service details
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </div>

          <p className="cbbs-caption-note">
            Prices are shown in South African rand. Service inclusions have not been supplied yet.
          </p>
        </div>
      </section>

      {/* Booking explanation */}
      <section className="cbbs-band cbbs-band-tinted" id="how-to-book" aria-labelledby="booking-heading">
        <div className="cbbs-container">
          <div className="cbbs-section-header">
            <div>
              <h2 id="booking-heading">How appointment requests work</h2>
              <p className="cbbs-section-lead">
                Every appointment is reviewed personally by the studio owner before a time is confirmed.
              </p>
            </div>
            <Link className="button" href="/appointments">
              Start appointment request
            </Link>
          </div>

          <ol className="cbbs-steps">
            <li>
              <span className="cbbs-step-num" aria-hidden="true">1</span>
              <h3>Choose your services</h3>
              <p>Select one or more treatments from the current menu.</p>
            </li>
            <li>
              <span className="cbbs-step-num" aria-hidden="true">2</span>
              <h3>Share your preferred area and time</h3>
              <p>
                Submit your contact details and preferred appointment time at least{" "}
                {businessProfile.minimumBookingNoticeHours} hours ahead.
              </p>
            </li>
            <li>
              <span className="cbbs-step-num" aria-hidden="true">3</span>
              <h3>Wait for studio confirmation</h3>
              <p>
                The studio owner checks availability and confirms your booking. Submitting a request does not confirm an appointment.
              </p>
            </li>
          </ol>
        </div>
      </section>

      {/* Studio details, hours, vouchers and promotions */}
      <section className="cbbs-band" id="locations-hours" aria-labelledby="studio-info-heading">
        <div className="cbbs-container">
          <div className="cbbs-split-info">
            <div className="cbbs-info-block">
              <h2 id="studio-info-heading">Service areas and operating hours</h2>
              <dl className="cbbs-facts-list">
                <div>
                  <dt>Service areas</dt>
                  <dd>{businessProfile.serviceAreas.join(" and ")}</dd>
                </div>
                <div>
                  <dt>Operating hours</dt>
                  <dd>{businessProfile.operatingHours.label}</dd>
                </div>
                <div>
                  <dt>Booking notice</dt>
                  <dd>At least {businessProfile.minimumBookingNoticeHours} hours in advance.</dd>
                </div>
                <div>
                  <dt>Appointment venue</dt>
                  <dd>The exact venue is confirmed by the studio when your request is reviewed.</dd>
                </div>
              </dl>
              <div className="cbbs-service-actions">
                <Link className="button" href="/appointments">
                  Request an appointment
                </Link>
                <Link className="text-link" href="/contact">
                  Contact details
                </Link>
              </div>
            </div>

            <div className="cbbs-info-block cbbs-voucher-block" id="vouchers-promotions">
              <h2>Vouchers and promotions</h2>
              <div className="cbbs-voucher-item">
                <h3>Daddy’s Deals vouchers</h3>
                <p>
                  Daddy’s Deals vouchers are accepted by the studio. Voucher terms and redemption instructions have not yet been supplied.
                </p>
              </div>
              <div className="cbbs-voucher-item">
                <h3>Current promotions</h3>
                <p>There are no current promotions.</p>
              </div>
              <div className="cbbs-service-actions">
                <Link className="outline-button" href="/information/promotions">
                  Voucher and promotion details
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Beauty inspiration gallery */}
      <section className="cbbs-band cbbs-band-tinted" id="gallery" aria-labelledby="gallery-heading">
        <div className="cbbs-container">
          <div className="cbbs-section-header">
            <div>
              <h2 id="gallery-heading">Beauty inspiration</h2>
              <p className="cbbs-section-lead">
                Visual references for nails, brow finishes and make-up styling.
              </p>
            </div>
            <Link className="outline-button" href="/gallery">
              Explore the gallery
            </Link>
          </div>

          <div className="cbbs-editorial-gallery">
            <Link href="/gallery" className="cbbs-gallery-lead">
              <div className="cbbs-gallery-frame">
                <Image
                  src="/beauty/16041437.jpg"
                  alt="A manicure in progress"
                  fill
                  sizes="(max-width: 820px) 100vw, 55vw"
                />
              </div>
              <span className="cbbs-gallery-caption">Nail detail</span>
            </Link>
            <div className="cbbs-gallery-stack">
              <Link href="/gallery" className="cbbs-gallery-tile">
                <div className="cbbs-gallery-frame">
                  <Image
                    src="/beauty/34671620.jpg"
                    alt="Hands during a pink manicure"
                    fill
                    sizes="(max-width: 820px) 100vw, 40vw"
                  />
                </div>
                <span className="cbbs-gallery-caption">Nail care</span>
              </Link>
              <Link href="/gallery" className="cbbs-gallery-tile">
                <div className="cbbs-gallery-frame">
                  <Image
                    src="/beauty/4960067.jpg"
                    alt="Make-up brushes and powder"
                    fill
                    sizes="(max-width: 820px) 100vw, 40vw"
                  />
                </div>
                <span className="cbbs-gallery-caption">Make-up tools</span>
              </Link>
            </div>
          </div>

          <p className="cbbs-caption-note">
            Editorial images are for inspiration and are not photographs of CBBS clients or premises. No studio photographs or logos were supplied with the onboarding form.
          </p>
        </div>
      </section>

      {/* About and customer feedback */}
      <section className="cbbs-band" id="about-studio" aria-labelledby="about-heading">
        <div className="cbbs-container">
          <div className="cbbs-about-split">
            <div className="cbbs-about-media">
              <Image
                src="/beauty/20694109.jpg"
                alt="Beauty treatment editorial photograph"
                fill
                sizes="(max-width: 860px) 100vw, 50vw"
              />
            </div>
            <div className="cbbs-about-content">
              <h2 id="about-heading">{businessProfile.name}</h2>
              <p>
                Serving {businessProfile.serviceAreas.join(" and ")}, with our current treatment menu, prices and operating hours published clearly so you can plan your visit with confidence.
              </p>
              <p className="cbbs-about-hours">{businessProfile.operatingHours.label}</p>
              <div className="cbbs-about-feedback" id="testimonials">
                <h3>Customer feedback</h3>
                <p>Approved customer testimonials will appear here when available.</p>
                <Link className="text-link" href="/reviews">
                  Reviews and feedback
                </Link>
              </div>
              <div className="cbbs-service-actions">
                <Link className="outline-button" href="/about">
                  About the studio
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Frequently asked questions */}
      <section className="cbbs-band cbbs-band-tinted" id="faqs" aria-labelledby="faqs-heading">
        <div className="cbbs-container">
          <div className="cbbs-faq-layout">
            <div className="cbbs-faq-intro">
              <h2 id="faqs-heading">Frequently asked questions</h2>
              <p>Common answers about service areas, hours and how appointments are confirmed.</p>
              <Link className="outline-button" href="/faq">
                View all FAQs
              </Link>
            </div>
            <div className="cbbs-faq-items">
              <details>
                <summary>Where does the studio operate?</summary>
                <p>Catchy Brows Beauty Studio serves Matsulu and Barberton.</p>
              </details>
              <details>
                <summary>What are the operating hours?</summary>
                <p>Monday to Saturday, 07:00 to 17:00. Closed on Sundays.</p>
              </details>
              <details>
                <summary>Does a request confirm my appointment?</summary>
                <p>
                  No. The studio owner checks availability and confirms the appointment after reviewing the request.
                </p>
              </details>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
