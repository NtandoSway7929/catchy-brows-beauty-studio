import { readdir, readFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, "../..");
const sourceRoot = resolve(repositoryRoot, "web/src");
const supabaseConfigPath = resolve(repositoryRoot, "supabase/config.toml");

const publicApiFiles = new Map([
  [
    "app/experience-ui.tsx",
    new Set([
      "cbbs-public-appointment-intake",
      "cbbs-public-event-enquiry",
      "cbbs-public-training-enquiry"
    ])
  ],
  [
    "app/event-quote/event-quote-client.tsx",
    new Set(["cbbs-public-event-quote"])
  ]
]);

const forbiddenPatterns = [
  ["Supabase JavaScript client import", /@supabase\/(?:supabase-js|ssr)/i],
  ["direct Supabase client construction", /\bcreate(?:Browser|Server)?Client\s*\(/i],
  ["direct Supabase Auth API", /\b(?:supabase|supabaseClient|supabaseAdmin)\s*\.\s*auth\s*\./i],
  ["direct Supabase table or RPC client call", /\b(?:supabase|supabaseClient|supabaseAdmin)\s*\.\s*(?:from|rpc)\s*\(/i],
  ["direct Supabase REST/Auth endpoint", /\/(?:rest|auth)\/v1\//i],
  ["hard-coded Supabase project host", /https?:\/\/[a-z0-9-]+\.supabase\.co/i],
  ["public Supabase URL or anon key outside the public API boundary", /\bNEXT_PUBLIC_SUPABASE_(?:URL|ANON_KEY)\b/i],
  ["direct Supabase Edge Function outside the public API boundary", /\/functions\/v1\//i],
  ["browser-held bearer token header", /(?:authorization|Authorization)\s*:\s*[\x22'\x60][^\n]{0,80}Bearer\s/i],
  ["browser-persisted Supabase token", /(?:localStorage|sessionStorage)\s*\.\s*setItem\s*\([^\n]*(?:access_token|refresh_token|supabase\.auth\.token)/i]
];

const publicFileForbiddenPatterns = [
  ["Supabase JavaScript client import", /@supabase\/(?:supabase-js|ssr)/i],
  ["direct Supabase client construction", /\bcreate(?:Browser|Server)?Client\s*\(/i],
  ["direct Supabase Auth API", /\b(?:supabase|supabaseClient|supabaseAdmin)\s*\.\s*auth\s*\./i],
  ["direct Supabase table or RPC client call", /\b(?:supabase|supabaseClient|supabaseAdmin)\s*\.\s*(?:from|rpc)\s*\(/i],
  ["direct Supabase REST/Auth endpoint", /\/(?:rest|auth)\/v1\//i],
  ["hard-coded Supabase project host", /https?:\/\/[a-z0-9-]+\.supabase\.co/i],
  ["service-role key reference in browser code", /\bservice_role\b/i],
  ["browser-held bearer token header", /(?:authorization|Authorization)\s*:\s*[\x22'\x60][^\n]{0,80}Bearer\s/i],
  ["browser-persisted Supabase token", /(?:localStorage|sessionStorage)\s*\.\s*setItem\s*\([^\n]*(?:access_token|refresh_token|supabase\.auth\.token)/i]
];

async function collectSourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const absolutePath = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await collectSourceFiles(absolutePath));
    } else if (/\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) {
      files.push(absolutePath);
    }
  }

  return files;
}

function extractPublicFunctionNames(source) {
  return new Set(
    [...source.matchAll(/\bcbbs-public-[a-z0-9-]+\b/g)].map((match) => match[0])
  );
}

function extractEdgeFunctionEndpoints(source) {
  return new Set(
    [...source.matchAll(/\/functions\/v1\/([a-z0-9_-]+)/g)]
      .map((match) => match[1])
  );
}

function getFunctionConfig(config, functionName) {
  const header = `[functions.${functionName}]`;
  const start = config.indexOf(header);
  if (start < 0) return null;

  const contentStart = start + header.length;
  const remainder = config.slice(contentStart);
  const nextSection = remainder.indexOf("\n[");
  return nextSection < 0 ? remainder : remainder.slice(0, nextSection);
}

function extractSetEntries(source, setName) {
  const declaration = `const ${setName} = new Set([`;
  const start = source.indexOf(declaration);
  if (start < 0) return null;

  const contentStart = start + declaration.length;
  const end = source.indexOf("]);", contentStart);
  if (end < 0) return null;

  return [...source.slice(contentStart, end).matchAll(/"([^"]+)"/g)]
    .map((match) => match[1]);
}

const errors = [];
const sourceFiles = await collectSourceFiles(sourceRoot);
const sourceFileSet = new Set(
  sourceFiles.map((file) => relative(sourceRoot, file).split("\\").join("/"))
);

for (const expectedPath of publicApiFiles.keys()) {
  if (!sourceFileSet.has(expectedPath)) {
    errors.push(`Expected public API boundary file is missing: web/src/${expectedPath}`);
  }
}

for (const absolutePath of sourceFiles) {
  const relativePath = relative(sourceRoot, absolutePath).split("\\").join("/");
  const source = await readFile(absolutePath, "utf8");
  const isPublicBoundary = publicApiFiles.has(relativePath);
  const patterns = isPublicBoundary ? publicFileForbiddenPatterns : forbiddenPatterns;

  for (const [description, pattern] of patterns) {
    pattern.lastIndex = 0;
    const match = pattern.exec(source);
    if (match) {
      const line = source.slice(0, match.index).split("\n").length;
      errors.push(`web/src/${relativePath}:${line}: ${description}`);
    }
  }

  if (!isPublicBoundary) continue;

  const expectedFunctions = publicApiFiles.get(relativePath);
  const actualFunctions = extractPublicFunctionNames(source);
  const missing = [...expectedFunctions].filter((name) => !actualFunctions.has(name));
  const unexpected = [...actualFunctions].filter((name) => !expectedFunctions.has(name));

  for (const name of missing) {
    errors.push(`web/src/${relativePath}: expected public function is missing: ${name}`);
  }
  for (const name of unexpected) {
    errors.push(`web/src/${relativePath}: unreviewed public function reference: ${name}`);
  }

  const actualEndpoints = extractEdgeFunctionEndpoints(source);
  const missingEndpoints = [...expectedFunctions].filter((name) => !actualEndpoints.has(name));
  const unexpectedEndpoints = [...actualEndpoints].filter((name) => !expectedFunctions.has(name));
  for (const name of missingEndpoints) {
    errors.push(`web/src/${relativePath}: expected Edge Function endpoint is missing: ${name}`);
  }
  for (const name of unexpectedEndpoints) {
    errors.push(`web/src/${relativePath}: unreviewed Edge Function endpoint: ${name}`);
  }

  if (!source.includes("NEXT_PUBLIC_SUPABASE_URL") ||
      !source.includes("NEXT_PUBLIC_SUPABASE_ANON_KEY") ||
      !/turnstileToken|turnstile_token/i.test(source)) {
    errors.push(`web/src/${relativePath}: expected public URL/key and Turnstile request flow was not found`);
  }
}

const browserApiPath = resolve(sourceRoot, "lib/cbbs-api.ts");
const workerApiPath = resolve(
  repositoryRoot,
  "workers/cbbs-session-broker/src/index.ts"
);
const [browserApiSource, workerApiSource] = await Promise.all([
  readFile(browserApiPath, "utf8"),
  readFile(workerApiPath, "utf8")
]);

for (const setName of ["OWNER_RPC_ALLOWLIST", "CUSTOMER_RPC_ALLOWLIST"]) {
  const browserEntries = extractSetEntries(browserApiSource, setName);
  const workerEntries = extractSetEntries(workerApiSource, setName);

  if (!browserEntries || !workerEntries) {
    errors.push(`API contract: unable to read ${setName} from browser helper or Worker.`);
    continue;
  }

  const browserSet = new Set(browserEntries);
  const workerSet = new Set(workerEntries);
  if (browserSet.size !== browserEntries.length) {
    errors.push(`web/src/lib/cbbs-api.ts: duplicate entries in ${setName}.`);
  }
  if (workerSet.size !== workerEntries.length) {
    errors.push(`workers/cbbs-session-broker/src/index.ts: duplicate entries in ${setName}.`);
  }

  const onlyBrowser = [...browserSet].filter((name) => !workerSet.has(name));
  const onlyWorker = [...workerSet].filter((name) => !browserSet.has(name));
  for (const name of onlyBrowser) {
    errors.push(`${setName}: browser helper exposes ${name}, but the Worker does not allow it.`);
  }
  for (const name of onlyWorker) {
    errors.push(`${setName}: Worker allows ${name}, but the browser helper does not expose it.`);
  }
}

const supabaseConfig = await readFile(supabaseConfigPath, "utf8");
for (const functionName of [...publicApiFiles.values()].flatMap((set) => [...set])) {
  const section = getFunctionConfig(supabaseConfig, functionName);
  if (!section) {
    errors.push(`supabase/config.toml: missing function configuration for ${functionName}`);
  } else if (!/^\s*verify_jwt\s*=\s*false\s*$/m.test(section)) {
    errors.push(`supabase/config.toml: ${functionName} must remain explicitly public with verify_jwt = false`);
  }
}

if (errors.length > 0) {
  console.error("First-party browser API boundary check failed:");
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  console.log(
    `First-party browser API boundary passed across ${sourceFiles.length} source files. ` +
    `Authenticated application code is restricted to the same-origin API broker; ` +
    `browser and Worker owner/customer RPC allowlists match; three guest-facing public Edge Functions ` +
    `remain in two explicit, reviewed files.`
  );
}
