import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, "../..");
const formPath = resolve(repositoryRoot, "web/src/app/experience-ui.tsx");
const privacyPath = resolve(repositoryRoot, "web/src/app/information/[slug]/page.tsx");

const [formSource, privacySource] = await Promise.all([
  readFile(formPath, "utf8"),
  readFile(privacyPath, "utf8")
]);

const failures = [];

function requireText(source, value, description, file) {
  if (!source.includes(value)) {
    failures.push(file + ": missing " + description);
  }
}

const privacyNotice = "We use the details you provide to respond to this enquiry";
const formStart = formSource.indexOf('<form onSubmit={submit}');
const noticePosition = formSource.indexOf(privacyNotice);
const firstFieldPosition = formSource.indexOf('{field("Name", "Your name")}');

if (formStart < 0 || noticePosition < formStart || firstFieldPosition < 0 ||
    noticePosition > firstFieldPosition) {
  failures.push("web/src/app/experience-ui.tsx: privacy disclosure must appear inside the public form before personal-data fields");
}

requireText(
  formSource,
  '<Link href="/information/privacy">draft Privacy Policy</Link>',
  "a visible link to the draft Privacy Policy",
  "web/src/app/experience-ui.tsx"
);
requireText(
  formSource,
  "does not enrol you in marketing",
  "a clear statement that an enquiry is not marketing consent",
  "web/src/app/experience-ui.tsx"
);
requireText(
  formSource,
  "or give permission to publish feedback or photographs",
  "a clear separation between enquiry submission and publication permission",
  "web/src/app/experience-ui.tsx"
);
requireText(
  formSource,
  "Please do not include passwords, payment-card details or sensitive personal information",
  "a warning against submitting highly sensitive details in free text",
  "web/src/app/experience-ui.tsx"
);

requireText(
  privacySource,
  "Studio approval is required before publication as a final policy",
  "a clear draft/non-final status",
  "web/src/app/information/[slug]/page.tsx"
);
requireText(
  privacySource,
  'title: "Service providers and overseas processing"',
  "a service-provider and cross-border disclosure section",
  "web/src/app/information/[slug]/page.tsx"
);
requireText(
  privacySource,
  'title: "How long information is kept"',
  "a retention disclosure section",
  "web/src/app/information/[slug]/page.tsx"
);
requireText(
  privacySource,
  'title: "Who is responsible and how to contact the studio"',
  "a responsible-party/contact disclosure section",
  "web/src/app/information/[slug]/page.tsx"
);
requireText(
  privacySource,
  "exact legal entity name, privacy contact and Information Officer contact details are awaiting confirmation",
  "an explicit note that responsible-party contact details remain unconfirmed",
  "web/src/app/information/[slug]/page.tsx"
);
requireText(
  privacySource,
  "CBBS does not send the message until you choose to send it",
  "a clear explanation of user-controlled WhatsApp/email handoff",
  "web/src/app/information/[slug]/page.tsx"
);
requireText(
  privacySource,
  "Cloudflare Turnstile to help distinguish visitors from automated requests",
  "a conditional Turnstile security disclosure",
  "web/src/app/information/[slug]/page.tsx"
);
requireText(
  privacySource,
  "visitor IP address, TLS fingerprint, browser User-Agent, site key and website origin",
  "the categories of Turnstile anti-bot signals",
  "web/src/app/information/[slug]/page.tsx"
);
requireText(
  privacySource,
  "does not access, store or transmit the form entries or other page inputs",
  "the distinction between Turnstile signals and submitted form content",
  "web/src/app/information/[slug]/page.tsx"
);
requireText(
  privacySource,
  "a separate controller when improving its Turnstile bot-detection capability",
  "the distinction between Cloudflare processor and controller purposes",
  "web/src/app/information/[slug]/page.tsx"
);
requireText(
  privacySource,
  "https://www.cloudflare.com/turnstile-privacy-policy/",
  "a link to the provider Turnstile Privacy Addendum",
  "web/src/app/information/[slug]/page.tsx"
);

if (failures.length) {
  console.error("Public intake privacy disclosure check failed:");
  for (const failure of failures) console.error("- " + failure);
  process.exitCode = 1;
} else {
  console.log("Public intake privacy disclosure passed: form notice is visible before personal-data fields, separate from marketing/publication consent, and linked to the clearly marked draft policy.");
}
