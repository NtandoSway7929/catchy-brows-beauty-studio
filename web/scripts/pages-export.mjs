import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
const rawBasePath = (process.env.GITHUB_PAGES_BASE_PATH ?? "").trim();
const base = rawBasePath
  ? (rawBasePath.startsWith("/") ? rawBasePath : "/" + rawBasePath).replace(/\/+$/, "")
  : "";
if (base.includes("..") || (base && !/^\/[A-Za-z0-9._/-]+$/.test(base))) {
  throw new Error("GITHUB_PAGES_BASE_PATH must be an absolute, traversal-free path.");
}
async function visit(dir) {
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    if (item.isDirectory()) await visit(path);
    else if ([".html", ".js", ".txt", ".xml"].some(ext => path.endsWith(ext))) {
      let text = await readFile(path, "utf8");
      for (const asset of ["/beauty/", "/film/", "/cbbs-symbol.png"]) {
        text = text.replaceAll(asset, base + asset);
      }
      await writeFile(path, text);
    }
  }
}
await visit("out");
await writeFile("out/.nojekyll", "");
await writeFile("out/CNAME", "catchybrowsbeautystudio.co.za\n");
