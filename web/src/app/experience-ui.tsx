"use client";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          action: string;
          callback: (token: string) => void;
          "expired-callback": () => void;
          "error-callback": () => void;
          theme?: "light" | "dark" | "auto";
        },
      ) => string;
      remove?: (widgetId: string) => void;
    };
  }
}

let turnstileScriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("Security verification is only available in a browser."));
  if (window.turnstile) return Promise.resolve();
  if (!turnstileScriptPromise) {
    turnstileScriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      script.dataset.cbbsTurnstile = "true";
      script.onload = () => window.turnstile ? resolve() : reject(new Error("Security verification did not initialize."));
      script.onerror = () => reject(new Error("Security verification could not be loaded."));
      document.head.appendChild(script);
    }).catch(error => {
      turnstileScriptPromise = null;
      throw error;
    });
  }
  return turnstileScriptPromise;
}

export function TurnstileChallenge({ siteKey, action, onToken }: { siteKey: string; action: string; onToken: (token: string) => void }) {
  const container = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("Loading security verification…");

  useEffect(() => {
    let mounted = true;
    let widgetId: string | null = null;

    loadTurnstileScript().then(() => {
      if (!mounted || !container.current || !window.turnstile) return;
      widgetId = window.turnstile.render(container.current, {
        sitekey: siteKey,
        action,
        theme: "light",
        callback: token => {
          if (mounted) {
            onToken(token);
            setStatus("Security check completed.");
          }
        },
        "expired-callback": () => {
          if (mounted) {
            onToken("");
            setStatus("The security check expired. Complete it again.");
          }
        },
        "error-callback": () => {
          if (mounted) {
            onToken("");
            setStatus("Security verification failed to load. Refresh the challenge and try again.");
          }
        },
      });
      setStatus("Complete the security check to submit your request.");
    }).catch(() => {
      if (mounted) {
        onToken("");
        setStatus("Security verification could not be loaded. Check your connection and refresh the page.");
      }
    });

    return () => {
      mounted = false;
      if (widgetId && window.turnstile?.remove) window.turnstile.remove(widgetId);
      onToken("");
    };
  }, [siteKey, action, onToken]);

  return <div className="turnstile-challenge">
    <div ref={container} />
    <p className="form-note" role="status">{status}</p>
  </div>;
}
import { services } from "./services";

const gallery = [
  { category: "Nails", image: "/beauty/16041437.jpg", alt: "A manicure in progress", title: "Manicure detail" },
  { category: "Nails", image: "/beauty/34671620.jpg", alt: "Hands during a pink manicure", title: "Nail care" },
  { category: "Nails", image: "/beauty/36166206.jpg", alt: "Red manicure on a dark-skinned hand", title: "Red manicure" },
  { category: "Make-up", image: "/beauty/4960067.jpg", alt: "Make-up brushes and powder in daylight", title: "Make-up detail" },
];

export function GalleryBrowser() {
  const [filter, setFilter] = useState("All");
  return <>
    <div className="filter-row" aria-label="Filter gallery">{["All", "Nails", "Make-up"].map(item =>
      <button className="filter-chip" key={item} aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>)}</div>
    <div className="gallery-grid gallery-browser">{gallery.filter(item => filter === "All" || item.category === filter).map(item =>
      <figure key={item.title}><div className="gallery-image"><Image src={item.image} alt={item.alt} fill sizes="(max-width: 600px) 90vw, 32vw" /></div><figcaption>{item.title}</figcaption><p>{item.category} inspiration</p></figure>)}</div>
    {["Before and after", "Studio"].includes(filter) && <div className="empty-state">No approved studio photographs have been published in this category yet.</div>}
    <p className="section-note">Editorial images are for inspiration only and are not photographs of CBBS clients or premises. No studio photographs were supplied with the onboarding form.</p>
  </>;
}

const questions = [
  ["Services", "Which services are available?", "The current menu includes Microblading, Microshading, Combination, Nails, Eyelashes, Facial, Dermaplaning and Make-up."],
  ["Prices", "Where can I see service prices?", "The website lists the prices supplied by the studio in South African rand. Service inclusions have not yet been provided, so confirm the scope of your selected service with the studio."],
  ["Locations", "Where does the studio operate?", "Catchy Brows Beauty Studio serves Matsulu and Barberton. The exact appointment venue is confirmed by the studio when it reviews your request."],
  ["Hours", "What are the operating hours?", "Monday to Saturday, 07:00 to 17:00. The studio is closed on Sundays."],
  ["Appointments", "How do I request an appointment?", "Use the appointment form on this website. Select your services, preferred area, date and time, then submit the request for owner review."],
  ["Booking notice", "How far in advance should I book?", "Submit appointment requests at least 24 hours before your preferred time."],
  ["Confirmation", "Is my appointment confirmed when I submit a request?", "No. The studio owner checks availability and confirms the appointment. Submitting a request does not reserve or confirm a time."],
  ["Vouchers", "Does the studio accept Daddy’s Deals vouchers?", "Yes. Daddy’s Deals vouchers are accepted. Voucher terms and redemption instructions have not yet been supplied."],
  ["Promotions", "Are there current promotions?", "There are no current promotions."],
];
export function FAQBrowser() {
  const [query, setQuery] = useState("");
  const filtered = questions.filter(row => row.join(" ").toLowerCase().includes(query.toLowerCase().trim()));
  return <><label className="field-label">Search questions<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search services, prices, locations or hours" /></label>
    <div className="faq-list">{filtered.map(([category, question, answer]) => <details key={question}><summary><span>{category}</span>{question}</summary><p>{answer}</p></details>)}</div>
    {!filtered.length && <p className="empty-state">No matching questions. Try another search.</p>}
  </>;
}

export function RequestForm({ kind, whatsapp, email }: { kind: "appointment" | "training" | "event" | "contact" | "feedback"; whatsapp: string; email: string }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState(false);
  const [imageName, setImageName] = useState("");
  const [referenceImage, setReferenceImage] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const [location, setLocation] = useState("Matsulu");
  const [body, setBody] = useState("");
  const [requestFields, setRequestFields] = useState<Record<string, string>>({});
  const [submissionBusy, setSubmissionBusy] = useState(false);
  const [submissionError, setSubmissionError] = useState("");
  const [submissionReference, setSubmissionReference] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileReset, setTurnstileReset] = useState(0);
  const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
  const onlineIntakeConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL
    && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    && turnstileSiteKey
  );
  const onlineEventIntakeConfigured = onlineIntakeConfigured;
  const field = (key: string, label: string, type = "text", required = true) => <label className="field-label">{label}<input name={key} type={type} required={required} min={type === "number" ? 1 : undefined} /></label>;
  const appointmentChoices = services.flatMap(s => s.prices.map(([name, price, slug]) => ({
    label: `${s.name}: ${name} (${price})`,
    slug,
  })));
  const resetSubmission = () => { setSubmissionError(""); setSubmissionReference(""); setIdempotencyKey(""); setTurnstileToken(""); setTurnstileReset(value => value + 1); };
  const toggle = (value: string) => {
    setSelected(old => old.includes(value) ? old.filter(item => item !== value) : [...old,value]);
    setReview(false); resetSubmission();
  };
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if ((kind === "appointment" || kind === "event") && !selected.length) { setMessage("Select at least one service."); return; }
    const data = new FormData(e.currentTarget);
    const values = Object.fromEntries(Array.from(data.entries())
      .filter(([, value]) => typeof value === "string")
      .map(([key, value]) => [key, String(value)]));
    const entries = Object.entries(values).filter(([, value]) => value.trim()).map(([key, value]) => `${key}: ${value}`);
    setRequestFields(values);
    setBody([`Catchy Brows Beauty Studio: ${kind} enquiry`, ...entries, selected.length ? `Services: ${selected.join(", ")}` : "", kind === "appointment" ? `Location: ${location}` : ""].filter(Boolean).join("\n"));
    setMessage("");
    setSubmissionError("");
    if (kind === "appointment") {
      setReview(false);
      await submitAppointmentRequest(values);
      return;
    }
    setSubmissionReference("");
    setIdempotencyKey("");
    setReview(true);
  };

  async function submitAppointmentRequest(values: Record<string, string>) {
    const configuredSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    const supabaseUrl = configuredSupabaseUrl.endsWith("/")
      ? configuredSupabaseUrl.slice(0, -1)
      : configuredSupabaseUrl;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
    if (!supabaseUrl || !anonKey || !turnstileSiteKey) {
      setSubmissionError("Online appointment submission is not available at the moment. Your request has not been sent.");
      return;
    }
    if (!turnstileToken) {
      setSubmissionError("Complete the security check before submitting your appointment request.");
      return;
    }

    const serviceSlugs = selected.map(label => appointmentChoices.find(choice => choice.label === label)?.slug)
      .filter((slug): slug is string => Boolean(slug));
    if (serviceSlugs.length !== selected.length) {
      setSubmissionError("One of the selected services could not be matched to the studio catalogue. Review your selection and try again.");
      return;
    }

    setSubmissionBusy(true); setSubmissionError("");
    try {
      const localStart = `${values["Preferred date"]}T${values["Preferred time"]}:00+02:00`;
      const requestedStart = new Date(localStart);
      if (!Number.isFinite(requestedStart.getTime())) throw new Error("Enter a valid preferred date and time.");

      const key = idempotencyKey || crypto.randomUUID();
      setIdempotencyKey(key);
      const customerMessage = [
        values.Message || "",
        "Preferred area: " + location + ".",
        "The studio will confirm the exact appointment venue.",
      ].filter(Boolean).join(String.fromCharCode(10));

      const formData = new FormData();
      formData.set("turnstileToken", turnstileToken);
      formData.set("request", JSON.stringify({
        fullName: values.Name,
        contact: values.Contact,
        requestedStartAt: requestedStart.toISOString(),
        locationType: "studio",
        address: null,
        customerMessage: customerMessage || null,
        serviceSlugs,
        idempotencyKey: key,
      }));
      if (referenceImage) formData.set("referenceImage", referenceImage, referenceImage.name);
      const response = await fetch(`${supabaseUrl}/functions/v1/cbbs-public-appointment-intake?forceFunctionRegion=eu-west-1`, {
        method: "POST",
        headers: { apikey: anonKey },
        body: formData,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.message || data?.details || "The studio could not receive this appointment request.");
      if (typeof data?.appointmentId !== "string") throw new Error("The studio received an unexpected response. Contact CBBS before submitting again.");
      setSubmissionReference(data.appointmentId);
      setTurnstileToken("");
    } catch (error) {
      setSubmissionError(error instanceof Error ? error.message : "Could not submit the appointment request.");
      setTurnstileToken("");
      setTurnstileReset(value => value + 1);
    } finally {
      setSubmissionBusy(false);
    }
  }


  async function submitEventRequest() {
    const configuredSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    const supabaseUrl = configuredSupabaseUrl.endsWith("/")
      ? configuredSupabaseUrl.slice(0, -1)
      : configuredSupabaseUrl;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
    if (!supabaseUrl || !anonKey || !turnstileSiteKey) {
      setSubmissionError("Online event submission is not configured yet. Use the WhatsApp or email option below instead.");
      return;
    }
    if (!turnstileToken) {
      setSubmissionError("Complete the security check before submitting your event enquiry.");
      return;
    }

    const requestedServices = selected.map(value => value.trim()).filter(Boolean);
    if (!requestedServices.length) {
      setSubmissionError("Select at least one requested beauty service.");
      return;
    }

    setSubmissionBusy(true);
    setSubmissionError("");
    try {
      const key = idempotencyKey || crypto.randomUUID();
      setIdempotencyKey(key);
      const customerMessage = [
        requestFields["Services by person"] ? "Services by person: " + requestFields["Services by person"] : "",
        requestFields.Message || "",
      ].filter(Boolean).join(String.fromCharCode(10));

      const response = await fetch(`${supabaseUrl}/functions/v1/cbbs-public-event-enquiry?forceFunctionRegion=eu-west-1`, {
        method: "POST",
        headers: { apikey: anonKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          turnstileToken,
          request: {
            fullName: requestFields.Name,
            contact: requestFields.Contact,
            eventType: requestFields["Event type"],
            eventDate: requestFields["Event date"],
            venueName: requestFields.Venue || null,
            venueAddress: requestFields["Venue address"] || null,
            groupSize: Number(requestFields["Group size"]),
            preferredCompletionTime: requestFields["Completion time"] || null,
            requestedServices,
            customerMessage: customerMessage || null,
            idempotencyKey: key,
          },
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.message || data?.details || "The studio could not receive this event enquiry.");
      if (typeof data?.eventEnquiryId !== "string") {
        throw new Error("The studio received an unexpected response. Contact CBBS before submitting again.");
      }
      setSubmissionReference(data.eventEnquiryId);
      setTurnstileToken("");
    } catch (error) {
      setSubmissionError(error instanceof Error ? error.message : "Could not submit the event enquiry.");
      setTurnstileToken("");
      setTurnstileReset(value => value + 1);
    } finally {
      setSubmissionBusy(false);
    }
  }

  async function submitTrainingRequest() {
    const configuredSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    const supabaseUrl = configuredSupabaseUrl.endsWith("/")
      ? configuredSupabaseUrl.slice(0, -1)
      : configuredSupabaseUrl;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
    if (!supabaseUrl || !anonKey || !turnstileSiteKey) {
      setSubmissionError("Online training enquiry submission is not configured yet. Use the WhatsApp or email option below instead.");
      return;
    }
    if (!turnstileToken) {
      setSubmissionError("Complete the security check before submitting your training enquiry.");
      return;
    }

    setSubmissionBusy(true);
    setSubmissionError("");
    try {
      const key = idempotencyKey || crypto.randomUUID();
      setIdempotencyKey(key);
      const response = await fetch(`${supabaseUrl}/functions/v1/cbbs-public-training-enquiry?forceFunctionRegion=eu-west-1`, {
        method: "POST",
        headers: { apikey: anonKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          turnstileToken,
          request: {
            fullName: requestFields.Name,
            contact: requestFields.Contact,
            trainingInterest: requestFields["Training interest"],
            preferredDate: requestFields["Preferred date"] || null,
            customerMessage: requestFields.Message || null,
            idempotencyKey: key,
          },
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.message || data?.details || "The studio could not receive this training enquiry.");
      if (typeof data?.trainingEnquiryId !== "string") {
        throw new Error("The studio received an unexpected response. Contact CBBS before submitting again.");
      }
      setSubmissionReference(data.trainingEnquiryId);
      setTurnstileToken("");
    } catch (error) {
      setSubmissionError(error instanceof Error ? error.message : "Could not submit the training enquiry.");
      setTurnstileToken("");
      setTurnstileReset(value => value + 1);
    } finally {
      setSubmissionBusy(false);
    }
  }

  const destination = whatsapp ? `https://wa.me/${whatsapp}?text=${encodeURIComponent(body)}` : email ? `mailto:${email}?subject=${encodeURIComponent("Studio enquiry")}&body=${encodeURIComponent(body)}` : "";
  return <div className="form-panel">
    <p className="form-note">{kind === "event" ? "This is an event enquiry, not a booking. The studio will review the details and prepare a quote; no date or services are reserved by submitting this form." : kind === "appointment" ? "Submit your appointment request directly to the studio. It is recorded in the admin dashboard for owner review; the requested date and time are not confirmed until the studio approves them." : "Requests are reviewed by the studio. A preferred date does not confirm availability."}</p>
    <form onSubmit={submit} onChange={() => { setReview(false); resetSubmission(); }} className="request-form">
      <p className="form-note">We use the details you provide to respond to this enquiry and, where relevant, manage the resulting booking or service. Read the <Link href="/information/privacy">draft Privacy Policy</Link> for information about how details are handled. Please do not include passwords, payment-card details or sensitive personal information. Sending this form does not enrol you in marketing or give permission to publish feedback or photographs.</p>
      {field("Name", "Your name")}{field("Contact", "Your contact number or email")}
      {kind === "appointment" && <>
        <fieldset><legend>Choose one or more services</legend><div className="check-grid">{appointmentChoices.map(choice =>
          <label key={choice.slug}><input type="checkbox" checked={selected.includes(choice.label)} onChange={() => toggle(choice.label)} />{choice.label}</label>
        )}</div></fieldset>
        {field("Preferred date", "Preferred date", "date")}{field("Preferred time", "Preferred time", "time")}
        <label className="field-label">Preferred area<select value={location} onChange={e => { setLocation(e.target.value); setReview(false); resetSubmission(); }}><option>Matsulu</option><option>Barberton</option></select></label>
        <p className="form-note">The studio serves Matsulu and Barberton. The exact appointment venue is confirmed by the studio. Submit your request at least 24 hours ahead.</p>
        <label className="field-label">Reference image, optional<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => { const file = e.target.files?.[0] ?? null; setReferenceImage(file); setImageName(file?.name || ""); resetSubmission(); }} /></label>
        {imageName && <p className="form-note">Selected: {imageName}. The image will be sent securely with your appointment request. JPEG, PNG or WebP; maximum 5 MiB.</p>}
      </>}
      {kind === "training" && <>{field("Training interest", "Training interest")}{field("Preferred date", "Preferred date", "date", false)}<p className="form-note">Course dates, fees, materials and places are confirmed by the studio.</p></>}
      {kind === "event" && <>{field("Event type", "Event type")}{field("Event date", "Event date", "date")}{field("Venue", "Venue name")}{field("Venue address", "Venue address")}{field("Group size", "Number of people", "number")}{field("Completion time", "Preferred completion time", "time", false)}</>}
      {kind === "event" && <>
        <fieldset><legend>Requested beauty services</legend>
          <p className="form-note">Select all services needed for your event. The studio will prepare a quote based on your requirements.</p>
          <div className="check-grid">{services.flatMap(s => s.prices.map(([name]) => `${s.name}: ${name}`)).map(value =>
            <label key={value}><input type="checkbox" checked={selected.includes(value)} onChange={() => toggle(value)} />{value}</label>
          )}</div>
        </fieldset>
        <label className="field-label">Services for each person (optional)<textarea name="Services by person" rows={3} placeholder="For example, two makeup applications and one lash service" /></label>
      </>}
      {kind === "feedback" && <><label className="field-label">Your feedback<textarea name="Feedback" required rows={4} /></label><label className="consent-label"><input type="checkbox" name="Publication permission" value="I agree to be contacted about publishing this feedback" /> I agree to be contacted about publishing this feedback.</label></>}
      {kind !== "feedback" && <label className="field-label">Additional details<textarea name="Message" rows={4} /></label>}
      {message && <p role="alert">{message}</p>}
      {kind === "appointment" && onlineIntakeConfigured && !submissionReference && <TurnstileChallenge key={turnstileReset} siteKey={turnstileSiteKey} action="cbbs_appointment_request" onToken={setTurnstileToken} />}
      {kind === "appointment" && submissionReference && <div className="account-message" role="status">
        <strong>Appointment request received.</strong>
        <p>Your request is now recorded for the studio owner to review. This is not a confirmed appointment; the studio will check availability and confirm the booking.</p>
        <p>Reference: <strong>{submissionReference}</strong></p>
      </div>}
      {kind === "appointment" && submissionError && <p className="account-error" role="alert">{submissionError}</p>}
      {kind === "appointment" && !onlineIntakeConfigured && <p className="account-error" role="alert">Online appointment submission is temporarily unavailable. Your details have not been submitted.</p>}
      {kind === "appointment"
        ? <button className="button" type="submit" disabled={!onlineIntakeConfigured || submissionBusy || !turnstileToken || Boolean(submissionReference)}>{submissionBusy ? "Submitting request…" : "Submit appointment request"}</button>
        : <button className="button" type="submit">Review enquiry</button>}
    </form>
    {review && kind !== "appointment" && <div className="review-panel" role="status"><h2>Review your enquiry</h2><pre>{body}</pre>
      {(kind === "event" || kind === "training") && submissionReference
        ? <p className="account-message">{kind === "event" ? "Your event enquiry has been received. The studio will review it and prepare a quote; this is not a booking or reservation." : "Your training enquiry has been received. The studio will review requirements and send a quotation."} Reference: <strong>{submissionReference}</strong>.</p>
        : <>
            {kind === "event" && onlineEventIntakeConfigured
              ? <>
                  {!submissionReference && <TurnstileChallenge key={turnstileReset} siteKey={turnstileSiteKey} action="cbbs_event_enquiry" onToken={setTurnstileToken} />}
                  {!submissionReference && <button className="button" type="button" disabled={submissionBusy || !turnstileToken} onClick={submitEventRequest}>{submissionBusy ? "Submitting…" : "Submit event enquiry"}</button>}
                </>
              : kind === "training" && onlineIntakeConfigured
                ? <>
                    {!submissionReference && <TurnstileChallenge key={turnstileReset} siteKey={turnstileSiteKey} action="cbbs_training_enquiry" onToken={setTurnstileToken} />}
                    {!submissionReference && <button className="button" type="button" disabled={submissionBusy || !turnstileToken} onClick={submitTrainingRequest}>{submissionBusy ? "Submitting…" : "Submit training enquiry"}</button>}
                  </>
                : destination
                  ? <><p className="form-note">Online submission is not configured yet. You can still send the reviewed details directly.</p><a className="button" href={destination}>Open {whatsapp ? "WhatsApp" : "email"} to send</a></>
                  : <p>The studio contact is awaiting confirmation. This preview has not sent or saved your enquiry.</p>}
            {(kind === "event" || kind === "training") && submissionError && <p className="account-error" role="alert">{submissionError}</p>}
            {(kind === "event" || kind === "training") && destination && !submissionReference && <p className="form-note">Prefer direct contact or having trouble with the security check? <a className="text-link" href={destination}>Send these details through {whatsapp ? "WhatsApp" : "email"}</a>.</p>}
        </>}
      <button className="outline-button" onClick={() => setReview(false)}>Edit details</button>
    </div>}
  </div>;
}

export function AccountPreview() {
  const [tab,setTab] = useState("Appointments");
  return <><div className="filter-row">{["Appointments","Receipts","Settings"].map(item => <button className="filter-chip" key={item} aria-pressed={tab === item} onClick={() => setTab(item)}>{item}</button>)}</div>
    <div className="empty-state"><h2>{tab}</h2><p>{tab === "Settings" ? "Profile preferences will be available when account access is enabled." : `Your ${tab.toLowerCase()} will appear here when account access is enabled.`}</p></div>
    <div className="inline-links"><Link className="button" href="/appointments">Request an appointment</Link></div></>;
}

