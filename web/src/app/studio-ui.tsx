"use client";

import Link from "next/link";
import Image from "next/image";

import { useEffect, useRef, useState } from "react";
import { services } from "./services";

export function Header() {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && menu.current?.open) {
        menu.current.open = false;
        menu.current.querySelector("summary")?.focus();
      }
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);
  const links = (
    <>
      <Link href="/services">Services</Link>
      <Link href="/gallery">Gallery</Link>
      <Link href="/about">About</Link>
      <Link href="/account">My account</Link>
    </>
  );
  return (
    <header className="site-header">
      <div className="cbbs-header-inner">
        <Link className="brand" href="/" aria-label="Catchy Brows Beauty Studio home">
          <Image className="brand-symbol" src="/cbbs-symbol.png" alt="" width={42} height={42} priority />
          <span className="brand-type">
            <strong>Catchy Brows</strong>
            <small>Beauty Studio</small>
          </span>
        </Link>
        <nav className="desktop-nav" aria-label="Main navigation">
          {links}
        </nav>
        <Link className="button header-button" href="/appointments">
          Request appointment
        </Link>
        <details className="mobile-menu" ref={menu}>
          <summary aria-label="Open menu">Menu</summary>
          <nav
            aria-label="Mobile navigation"
            onClick={() => {
              if (menu.current) menu.current.open = false;
            }}
          >
            {links}
            <Link href="/contact">Contact</Link>
            <Link className="button mobile-menu-cta" href="/appointments">
              Request appointment
            </Link>
          </nav>
        </details>
      </div>
    </header>
  );
}

export function EnquiryButton({ service = "", label = "Make an enquiry", className = "button" }: {
  service?: string; label?: string; className?: string;
}) {
  return <button type="button" className={className} onClick={() => window.dispatchEvent(new CustomEvent("cbbs-enquiry", { detail: service }))}>{label}</button>;
}

export function StudioMarquee() {
  const scroller = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(preference.matches);
    sync();
    preference.addEventListener("change", sync);
    return () => preference.removeEventListener("change", sync);
  }, []);
  useEffect(() => {
    const element = scroller.current;
    const group = first.current;
    if (!element || !group || paused || interacting || reduced) return;
    let frame = 0;
    let previous = 0;
    let position = element.scrollLeft;
    const tick = (time: number) => {
      if (previous) {
        const width = group.getBoundingClientRect().width;
        position += Math.min(time - previous, 50) * .028;
        if (width && position >= width) position %= width;
        element.scrollLeft = position;
      }
      previous = time;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [paused, interacting, reduced]);
  const links = services.map((service) => <a key={service.slug} href={`#service-${service.slug}`}>{service.name}</a>);
  return <nav className="studio-index" aria-label="Explore the studio">
    <span className="index-label">Explore the studio</span>
    <div className="index-scroll" ref={scroller} onMouseEnter={() => setInteracting(true)} onMouseLeave={() => setInteracting(false)}
      onFocus={() => setInteracting(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setInteracting(false); }}>
      <div className="index-track" ref={first}>{links}</div>
      {[0, 1, 2].map((copy) => <div className="index-track duplicate" aria-hidden="true" key={copy}>{services.map((service) => <a tabIndex={-1} key={service.slug} href={`#service-${service.slug}`}>{service.name}</a>)}</div>)}
    </div>
    {!reduced && <button className="motion-toggle" onClick={() => setPaused(!paused)} aria-pressed={paused}>{paused ? "Resume motion" : "Pause motion"}</button>}
  </nav>;
}

export function EnquiryDialog({ whatsapp, email }: { whatsapp: string; email: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [service, setService] = useState("");
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => {
    const open = (event: Event) => {
      setService(event instanceof CustomEvent ? event.detail || "" : "");
      setName(""); setDate(""); setNote("");
      dialog.current?.showModal();
    };
    window.addEventListener("cbbs-enquiry", open);
    return () => window.removeEventListener("cbbs-enquiry", open);
  }, []);
  function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = ["Hello Catchy Brows Beauty Studio,", "Name: " + name, "Service: " + service, date ? "Preferred date: " + date : "", note].filter(Boolean).join("\n");
    const destination = whatsapp
      ? "https://wa.me/" + whatsapp + "?text=" + encodeURIComponent(body)
      : email ? "mailto:" + email + "?subject=" + encodeURIComponent("Studio enquiry") + "&body=" + encodeURIComponent(body) : "";
    if (destination) window.location.href = destination;
  }
  return <dialog ref={dialog} className="enquiry-dialog" aria-labelledby="enquiry-title"
    onClick={(event) => { if (event.target === dialog.current) dialog.current.close(); }}>
    <div className="dialog-inner">
      <div className="dialog-top"><span className="eyebrow">Studio enquiry</span><button className="close-button" onClick={() => dialog.current?.close()}>Close</button></div>
      <h2 id="enquiry-title">Send an enquiry</h2>
      <p>Tell the studio what you have in mind. An enquiry does not confirm a booking.</p>
      <form onSubmit={send}>
        <label>Your name<input required value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>Service<select required value={service} onChange={(event) => setService(event.target.value)}>
          <option value="">Select a service</option>
          {services.flatMap((service) => service.prices.map(([name]) => service.name + ": " + name)).map((item) => <option key={item}>{item}</option>)}
        </select></label>
        <label>Preferred date <span className="optional">Optional</span><input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
        <label>Message <span className="optional">Optional</span><textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} /></label>
        {!(whatsapp || email) && <p className="contact-notice">The studio’s enquiry contact is awaiting confirmation. Sending will be available once it is added.</p>}
        <button className="button dialog-action" type="submit" disabled={!(whatsapp || email)}>Send enquiry</button>
        {(whatsapp || email) && <p className="form-note">Opens {whatsapp ? "WhatsApp" : "your email app"} with your message ready to send.</p>}
      </form>
    </div>
  </dialog>;
}
