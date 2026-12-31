import { bindings, defineConfig, exports as cfExports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "cbbs-session-broker",
    compatibilityDate: "2026-12-28",
    entrypoint,
    workersDev: false,
    env: {
      // Deliberately blank until the custom domain and production values are approved.
      APP_ORIGIN: bindings.text(""),
      ASSET_ORIGIN: bindings.text(""),
      SUPABASE_URL: bindings.text(""),
      SUPABASE_ANON_KEY: bindings.text(""),
      SESSION_ENCRYPTION_KEY: bindings.secret()
    },
    exports: {
      SessionVault: cfExports.durableObject({ storage: "sqlite" }),
      RateGate: cfExports.durableObject({ storage: "sqlite" })
    }
  }
});
