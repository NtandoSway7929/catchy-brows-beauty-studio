import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/app");
const rootLayout = fs.readFileSync(path.join(root, "layout.tsx"), "utf8");
const studioLayout = fs.readFileSync(path.join(root, "studio/layout.tsx"), "utf8");
const siteChrome = fs.readFileSync(path.join(root, "site-chrome.tsx"), "utf8");
const studioShell = fs.readFileSync(path.join(root, "studio/studio-shell.tsx"), "utf8");
const css = fs.readFileSync(path.join(root, "globals.css"), "utf8");

// Public customer-facing chrome must not be rendered inside the owner portal.
assert.ok(rootLayout.includes("<SiteChrome whatsapp={whatsapp} email={email}>"));
assert.ok(siteChrome.includes('pathname.startsWith("/studio/")'));
assert.ok(siteChrome.includes("<Header />"));
assert.ok(siteChrome.includes("<Footer />"));
assert.ok(siteChrome.includes("<EnquiryDialog whatsapp={whatsapp} email={email} />"));

// Every owner workspace must remain behind the auth gate and available in navigation.
assert.ok(studioLayout.includes("<StudioShell>"));
assert.ok(studioLayout.includes("<StudioAuthGate>"));
assert.ok(studioShell.includes("STUDIO_WORKSPACE_GROUPS"));
assert.ok(studioShell.includes('aria-current={active ? "page" : undefined}'));
assert.ok(studioShell.includes("signOutWithBroker()"));
assert.ok(studioShell.includes("https://catchybrowsbeautystudio.co.za/"));
assert.ok(studioShell.includes('aria-controls="studio-admin-navigation"'));
assert.ok(studioShell.includes('id="studio-admin-navigation"'));
assert.ok(studioShell.includes('event.key === "Escape"'));
assert.ok(studioShell.includes("onClick={() => setMobileOpen(false)}"));
assert.ok(studioShell.includes('router.push("/studio/security/")'));

// Responsive and reduced-motion states are part of the portal contract.
assert.ok(css.includes('.studio-admin-sidebar[data-open="true"]'));
assert.ok(css.includes(".studio-admin-backdrop"));
assert.ok(css.includes("@media (max-width: 860px)"));
assert.ok(css.includes("@media (prefers-reduced-motion: reduce)"));

console.log("CBBS admin portal shell, route separation, navigation and responsive checks passed.");
