export const dynamic = "force-static";
import type { MetadataRoute } from "next";
import { services } from "./services";
export default function sitemap(): MetadataRoute.Sitemap {
  const site = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/,"");
  if (!site) return [];
  const paths = ["","/about","/services","/gallery","/reviews","/training","/events","/contact","/faq","/hygiene","/appointments","/information/privacy","/information/terms","/information/cancellations","/information/loyalty","/information/promotions", ...services.map(s => "/services/" + s.slug)];
  return paths.map(path => ({url:site + path}));
}

