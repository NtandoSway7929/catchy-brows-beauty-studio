import { Suspense } from "react";
import { EventQuoteClient } from "./event-quote-client";

export const metadata = {
  title: "Private event quotation",
  description: "Review and respond to a Catchy Brows Beauty Studio event quotation.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function EventQuotePage() {
  return (
    <section className="section content-page">
      <Suspense fallback={<div className="account-panel" role="status">Opening your quote…</div>}>
        <EventQuoteClient />
      </Suspense>
    </section>
  );
}
