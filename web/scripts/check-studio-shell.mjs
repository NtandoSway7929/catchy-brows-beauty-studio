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

// Public navigation and enquiry UI must not be rendered inside the owner portal.
assert.match(rootLayout, /<SiteChrome\\b/);
assert.match(siteChrome, /pathname\\.startsWith\\("\/studio\/"\\)/);
assert.match(siteChrome, /<Header \/>/);
assert.match(siteChrome, /<Footer \/>/);
assert.match(siteChrome, /<EnquiryDialog whatsapp=\{whatsapp\} email=\{email\} \/>/);

// Every admin workspace must be available from the persistent navigation shell.
assert.match(studioLayout, /<StudioShell>/);
assert.match(studioLayout, /<StudioAuthGate>/);
assert.match(studioShell, /STUDIO_WORKSPACE_GROUPS/);
assert.match(studioShell, /aria-current=\{active \? "page" : undefined\}/);
assert.match(studioShell, /signOutWithBroker\(\)/);
assert.match(studioShell, /https:\/\/catchybrowsbeautystudio\\.co\\.za\//);

// Mobile navigation and responsive layout must exist, and remain keyboard operable.
assert.match(studioShell, /aria-expanded=\{mobileOpen\}/);
assert.match(studioShell, /event\.key === "Escape"/);
assert.match(css, /\.studio-admin-sidebar\[data-open="true"\]/);
assert.match(css, /\.studio-admin-backdrop/);
assert.match(css, /@media \\(max-width: 860px\\)/);

console.log("CBBS admin portal shell, navigation, public-site separation and responsive checks passed.");
