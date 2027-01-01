 "use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Footer } from "./site-footer";
import { EnquiryDialog, Header } from "./studio-ui";

type SiteChromeProps = {
  children: ReactNode;
  whatsapp: string;
  email: string;
};

export function SiteChrome({ children, whatsapp, email }: SiteChromeProps) {
  const pathname = usePathname() || "/";
  const isStudioRoute =
    pathname === "/studio" ||
    pathname === "/studio/" ||
    pathname.startsWith("/studio/");

  if (isStudioRoute) return <>{children}</>;

  return (
    <>
      <Header />
      {children}
      <Footer />
      <EnquiryDialog whatsapp={whatsapp} email={email} />
    </>
  );
}
