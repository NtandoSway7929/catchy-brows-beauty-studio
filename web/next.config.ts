import type { NextConfig } from "next";
const pages = process.env.GITHUB_PAGES === "1";
const pagesBasePath = (process.env.GITHUB_PAGES_BASE_PATH ?? "").trim().replace(/\\/+$/, "");
if (pagesBasePath && (!pagesBasePath.startsWith("/") || pagesBasePath.includes(".."))) {
  throw new Error("GITHUB_PAGES_BASE_PATH must be an absolute, traversal-free path.");
}
const config: NextConfig = {
  ...(pages ? {
    output: "export",
    ...(pagesBasePath ? { basePath: pagesBasePath } : {}),
    trailingSlash: true,
    images: { unoptimized: true },
  } : { cacheComponents: true, partialPrefetching: true }),
  turbopack: { rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } } },
};
export default config;
