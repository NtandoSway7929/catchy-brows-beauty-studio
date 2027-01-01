import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

const account = read("src/app/account/customer-account.tsx");
const accountApi = read("src/lib/cbbs-api.ts");
const broker = fs.readFileSync(path.resolve(root, "../workers/cbbs-session-broker/src/index.ts"), "utf8");
const booking = read("src/app/experience-ui.tsx");
const pagesWorkflow = fs.readFileSync(path.resolve(root, "../.github/workflows/deploy-pages.yml"), "utf8");

// The customer account must use the same hostname that owns /api/customer/*.
const redirectAt = account.indexOf('window.location.replace(destination.toString())');
const sessionLoadAt = account.indexOf("const saved = await currentSession()");
assert.ok(redirectAt >= 0 && sessionLoadAt > redirectAt, "Public /account must redirect to the Worker host before account API calls.");
assert.ok(account.includes("admin.catchybrowsbeautystudio.co.za"), "Customer account Worker host is missing.");

// New customer registration must send profile details through the first-party broker.
assert.ok(accountApi.includes("fullName: string"), "Customer API helper must accept a full name.");
assert.ok(accountApi.includes("phone?: string"), "Customer API helper must accept an optional phone number.");
assert.ok(broker.includes("cbbs_customer_signup: true"), "Auth sign-up must mark CBBS customer registrations for verified onboarding.");
assert.ok(broker.includes("full_name: fullName"), "Customer full name must reach Auth user metadata.");

// Appointment requests must go to the public intake function in one customer action.
assert.ok(booking.includes("await submitAppointmentRequest(values)"), "Appointment form must submit directly instead of opening an enquiry review.");
assert.ok(booking.includes("Submit appointment request"), "Appointment form must expose a direct request-submit action.");
assert.ok(booking.includes('action="cbbs_appointment_request"'), "Appointment form must request the matching Turnstile action.");
assert.ok(booking.includes('review && kind !== "appointment"'), "Appointment requests must not fall back to the generic review-enquiry panel.");

// GitHub Pages must supply actual public browser configuration at build time.
assert.ok(pagesWorkflow.includes("NEXT_PUBLIC_SUPABASE_URL: https://bvqelwkeoqfzdacaoerp.supabase.co"), "Supabase project URL is missing from the Pages build.");
assert.ok(pagesWorkflow.includes("NEXT_PUBLIC_SUPABASE_ANON_KEY: sb_publishable_"), "A public Supabase publishable key is missing from the Pages build.");
assert.ok(pagesWorkflow.includes("NEXT_PUBLIC_TURNSTILE_SITE_KEY: 0x4"), "A Turnstile site key is missing from the Pages build.");
assert.ok(!pagesWorkflow.includes("secrets.NEXT_PUBLIC_SUPABASE_ANON_KEY"), "The build must not depend on an unset repository secret for the public key.");

console.log("CBBS customer account routing, sign-up and appointment intake integration checks passed.");
