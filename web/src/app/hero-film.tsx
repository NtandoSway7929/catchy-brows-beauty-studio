"use client";
import { useEffect, useRef, useState } from "react";

export function HeroFilm() {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      if (preference.matches) { video.current?.pause(); setPlaying(false); }
      else { video.current?.play().then(() => setPlaying(true)).catch(() => setPlaying(false)); }
    };
    sync();
    preference.addEventListener("change", sync);
    return () => preference.removeEventListener("change", sync);
  }, []);
  const toggle = () => {
    if (playing) { video.current?.pause(); setPlaying(false); }
    else video.current?.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  };
  return <div className="hero-film">
    <video ref={video} muted loop playsInline preload="metadata" poster="/film/beauty-tools.webp" aria-label="Editorial film of makeup tools">
      <source src="/film/beauty-tools.mp4" type="video/mp4" />
    </video>
    <div className="film-caption"><span>Beauty in detail</span><button type="button" onClick={toggle} aria-pressed={!playing}>{playing ? "Pause film" : "Play film"}</button></div>
  </div>;
}

