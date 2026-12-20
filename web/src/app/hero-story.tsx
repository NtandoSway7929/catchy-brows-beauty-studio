"use client";

import Image from "next/image";
import { useEffect, useRef, type ReactNode, type CSSProperties } from "react";

const labels = ["Nails", "Semi-permanent eyebrows", "Professional makeup", "Eyelashes"];

const photos = [
  "/beauty/20694109.jpg",
  "/beauty/8558432.jpg",
  "/beauty/7290687.jpg",
  "/beauty/11966581.jpg",
];

export function HeroStory({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const update = () => {
      frame = 0;
      const distance = Math.max(1, el.offsetHeight - (el.firstElementChild?.clientHeight ?? window.innerHeight));
      const p = Math.max(0, Math.min(1, -el.getBoundingClientRect().top / distance));
      el.style.setProperty("--travel", String(motion.matches ? 1 : p * p * (3 - 2 * p)));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    motion.addEventListener("change", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      motion.removeEventListener("change", schedule);
      cancelAnimationFrame(frame);
    };
  }, []);
  return <section className="hero-story" ref={ref} aria-labelledby="hero-title">
    <div className="hero-story-pin">
      <div className="hero">
        <div className="hero-story-photos">
          {photos.map((src, i) => <div className="hero-story-photo" key={src} style={{ "--i": i } as CSSProperties}>
            <Image src={src} alt="" fill sizes="(max-width: 700px) 40vw, 23vw" priority />
            <span className="hero-story-photo-label">{labels[i]}</span>
          </div>)}
        </div>
        <div className="hero-story-copy">{children}</div>
        <div className="hero-story-caption" aria-hidden="true">Explore the studio</div>
      </div>
    </div>
  </section>;
}

