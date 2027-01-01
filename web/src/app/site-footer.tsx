import Link from "next/link";
import { businessProfile } from "./business-profile";

export function Footer() {
  return <footer className="site-footer"><div className="footer-grid">
    <div><p className="footer-name">Catchy Brows <em>Beauty Studio</em></p><p>{businessProfile.serviceAreas.join(" and ")}</p><p>{businessProfile.operatingHours.label}</p></div>
    <div><h2>Studio</h2><Link href="/about">About the studio</Link><Link href="/services">Services and prices</Link><Link href="/gallery">Beauty inspiration</Link><Link href="/appointments">Request an appointment</Link><Link href="/contact">Contact</Link></div>
    <div><h2>Customer information</h2><Link href="/faq">FAQs</Link><Link href="/information/privacy">Privacy Policy</Link><Link href="/information/terms">Terms & Conditions</Link><Link href="/information/cancellations">Cancellation & Refund information</Link><Link href="/information/promotions">Daddy’s Deals and promotions</Link></div>
    <div><h2>Vouchers and social media</h2><p>Daddy’s Deals vouchers accepted.</p><p>No social media profiles were supplied.</p></div>
  </div><div className="footer-bottom"><span>© Catchy Brows Beauty Studio</span><span>Website by <a href="https://swayphics.co.za">Swayphics</a></span><Link href="/#home">Back to top</Link></div></footer>;
}
