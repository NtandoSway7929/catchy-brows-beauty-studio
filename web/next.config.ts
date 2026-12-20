import type { NextConfig } from "next";
const pages = process.env.GITHUB_PAGES === "1";
const config: NextConfig = {
  ...(pages ? { output: "export", basePath: "/catchy-brows-beauty-studio", trailingSlash: true, images: { unoptimized: true } } : { cacheComponents: true, partialPrefetching: true }),
  turbopack: { rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } } },
};
export default config;
