import type { Metadata } from "next";
import localFont from "next/font/local";
import { SiteChrome } from "./site-chrome";
import { businessProfile } from "./business-profile";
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
  title: { default: "Catchy Brows Beauty Studio | Matsulu and Barberton", template: "%s | Catchy Brows Beauty Studio" },
  description: "View current beauty services, prices and opening hours at Catchy Brows Beauty Studio, serving Matsulu and Barberton, Mpumalanga.",
  openGraph: {
    title: "Catchy Brows Beauty Studio",
    description: "Beauty services in Matsulu and Barberton, Mpumalanga.",
    images: [{ url: "/beauty/20694109.jpg", alt: "Editorial beauty photograph" }],
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const whatsapp = (process.env.NEXT_PUBLIC_CBBS_WHATSAPP || "").replace(/\D/g, "");
  const email = process.env.NEXT_PUBLIC_CBBS_EMAIL || "";
  return <html lang="en-ZA" className={`${editorial.variable} ${sans.variable}`}><body>
    <a className="skip-link" href="#main">Skip to content</a>
    <SiteChrome whatsapp={whatsapp} email={email}>
      <main id="main">{children}</main>
    </SiteChrome>
  </body></html>;
}
