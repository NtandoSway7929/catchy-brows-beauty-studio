import Link from "next/link";
export function Footer() {
  return <footer className="site-footer"><div className="footer-grid">
    <div><p className="footer-name">Catchy Brows <em>Beauty Studio</em></p><p>Matsulu, Mpumalanga</p><p className="footer-slogan">The earliest bird catches the best eyebrows.</p></div>
    <div><h2>Studio</h2><Link href="/about">About</Link><Link href="/services">Services</Link><Link href="/gallery">Gallery</Link><Link href="/training">Training</Link><Link href="/events">Events</Link><Link href="/contact">Contact</Link></div>
    <div><h2>Information</h2><Link href="/information/privacy">Privacy Policy</Link><Link href="/information/terms">Terms & Conditions</Link><Link href="/information/cancellations">Cancellation & Refund Policy</Link><Link href="/faq">FAQs</Link><Link href="/hygiene">Hygiene & customer care</Link></div>
    <div><h2>Accounts & rewards</h2><Link href="https://admin.catchybrowsbeautystudio.co.za/account">My account</Link><Link href="/information/loyalty">Loyalty programme</Link><Link href="/information/promotions">Promotions</Link><h2 className="social-title">Social media</h2><p>Instagram <span>Coming soon</span></p><p>Facebook <span>Coming soon</span></p><p>TikTok <span>Coming soon</span></p></div>
  </div><div className="footer-bottom"><span>© Catchy Brows Beauty Studio</span><span>Website by <a href="https://swayphics.co.za">Swayphics</a></span><Link href="/#home">Back to top</Link></div></footer>;
}

