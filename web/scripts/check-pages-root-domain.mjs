import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const output = path.resolve("out");
const requiredFiles = [
  "index.html",
  "studio/index.html",
  "studio/security/index.html",
  "account/index.html",
];

for (const relative of requiredFiles) {
  const file = path.join(output, relative);
  assert.ok(fs.existsSync(file), `Expected root-domain export file: ${relative}`);
}

const cname = fs.readFileSync(path.join(output, "CNAME"), "utf8").trim();
assert.equal(cname, "catchybrowsbeautystudio.co.za", "Pages export must preserve its configured apex custom domain.");

const homepage = fs.readFileSync(path.join(output, "index.html"), "utf8");
const studio = fs.readFileSync(path.join(output, "studio/index.html"), "utf8");

assert.ok(homepage.includes("Catchy Brows Beauty Studio"), "Public apex homepage must be exported.");
assert.ok(studio.includes("Studio overview"), "Admin route must be available for the admin hostname proxy.");
assert.ok(!homepage.includes("/catchy-brows-beauty-studio/_next/"), "Root export must not retain the old repository base path.");
assert.ok(!studio.includes("/catchy-brows-beauty-studio/_next/"), "Studio export must not retain the old repository base path.");
assert.ok(fs.existsSync(path.join(output, "_next", "static")), "Next static chunks must be exported at the root for the admin Worker proxy.");
assert.ok(fs.existsSync(path.join(output, "beauty")), "Public asset folder must be exported at the root.");

console.log("Apex Pages root-path export and admin route checks passed.");
