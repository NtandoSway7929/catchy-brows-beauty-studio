import Image from "next/image";
import Link from "next/link";
import { businessProfile } from "./business-profile";

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="cbbs-container">
        <div className="footer-grid">
          <div className="footer-brand-col">
            <div className="footer-brand-lockup">
              <Image
                src="/cbbs-symbol.png"
                alt=""
                width={40}
                height={40}
                className="footer-brand-symbol"
              />
              <p className="footer-name">
                Catchy Brows <span>Beauty Studio</span>
              </p>
            </div>
            <p>{businessProfile.serviceAreas.join(" and ")}</p>
            <p>{businessProfile.operatingHours.label}</p>
            <Link className="footer-cta" href="/appointments">
              Request an appointment
            </Link>
          </div>
          <div>
            <h2>Studio</h2>
            <Link href="/about">About the studio</Link>
            <Link href="/services">Services and prices</Link>
            <Link href="/gallery">Beauty inspiration</Link>
            <Link href="/appointments">Request an appointment</Link>
            <Link href="/contact">Contact</Link>
          </div>
          <div>
            <h2>Customer information</h2>
            <Link href="/faq">FAQs</Link>
            <Link href="/information/privacy">Privacy Policy</Link>
            <Link href="/information/terms">Terms &amp; Conditions</Link>
            <Link href="/information/cancellations">Cancellation &amp; Refund information</Link>
            <Link href="/information/promotions">Daddy’s Deals and promotions</Link>
          </div>
          <div>
            <h2>Vouchers and social media</h2>
            <p>Daddy’s Deals vouchers accepted.</p>
            <p>No current promotions.</p>
            <p>No social media profiles were supplied.</p>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© {businessProfile.name}</span>
          <span>
            Website by <a href="https://swayphics.co.za">Swayphics</a>
          </span>
          <a href="#main">Back to top</a>
        </div>
      </div>
    </footer>
  );
}
