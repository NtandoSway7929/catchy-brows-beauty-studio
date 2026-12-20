import type { Metadata } from "next";
import localFont from "next/font/local";
import { Header, EnquiryDialog } from "./studio-ui";
import { Footer } from "./site-footer";
import "./globals.css";

const editorial = localFont({
  src: [
    { path: "./fonts/cormorant.ttf", weight: "300 700", style: "normal" },
    { path: "./fonts/cormorant-italic.ttf", weight: "300 700", style: "italic" },
  ],
  variable: "--font-editorial",
  display: "swap",
});

const sans = localFont({ src: "./fonts/plus-jakarta-sans.ttf", weight: "200 800", variable: "--font-sans", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3100"),
  title: { default: "Catchy Brows Beauty Studio | Matsulu", template: "%s | Catchy Brows Beauty Studio" },
  description: "Explore semi-permanent eyebrows, nails, professional makeup and lashes at Catchy Brows Beauty Studio in Matsulu, Mpumalanga.",
  openGraph: {
    title: "Catchy Brows Beauty Studio",
    description: "Beauty services in Matsulu, Mpumalanga.",
    images: [{ url: "/beauty/20694109.jpg", alt: "Editorial nail photography" }],
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const whatsapp = (process.env.NEXT_PUBLIC_CBBS_WHATSAPP || "").replace(/\D/g, "");
  const email = process.env.NEXT_PUBLIC_CBBS_EMAIL || "";
  return <html lang="en-ZA" className={`${editorial.variable} ${sans.variable}`}><body>
    <a className="skip-link" href="#main">Skip to content</a>
    <Header />
    <main id="main">{children}</main>
    <Footer />
    <EnquiryDialog whatsapp={whatsapp} email={email} />
  </body></html>;
}
