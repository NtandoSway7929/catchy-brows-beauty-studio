import { bindings, defineConfig, exports as cfExports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// Cloudflare Builds supplies these values at build time. Keeping the values
// outside the repository lets production and preview settings stay separate.
const buildEnv = (
  globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  }
).process?.env ?? {};

const buildValue = (name: string): string => buildEnv[name]?.trim() ?? "";

export default defineConfig({
  worker: {
    name: "cbbs-session-broker",
    compatibilityDate: "2026-12-28",
    entrypoint,
    workersDev: false,
    env: {
      APP_ORIGIN: bindings.text(buildValue("CBBS_APP_ORIGIN")),
      ASSET_ORIGIN: bindings.text(buildValue("CBBS_ASSET_ORIGIN")),
      SUPABASE_URL: bindings.text(buildValue("CBBS_SUPABASE_URL")),
      SUPABASE_ANON_KEY: bindings.text(buildValue("CBBS_SUPABASE_ANON_KEY")),
      SESSION_ENCRYPTION_KEY: bindings.secret()
    },
    exports: {
      SessionVault: cfExports.durableObject({ storage: "sqlite" }),
      RateGate: cfExports.durableObject({ storage: "sqlite" })
    }
  }
});
