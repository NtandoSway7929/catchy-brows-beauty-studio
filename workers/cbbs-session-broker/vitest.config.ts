import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      config: "./cloudflare.config.ts",
      remoteBindings: false,
      miniflare: {
        bindings: {
          APP_ORIGIN: "https://cbbs.example.test",
          ASSET_ORIGIN: "https://catchybrowsbeautystudio.co.za",
          SUPABASE_URL: "https://cbbs-auth.example.test",
          SUPABASE_ANON_KEY: "synthetic-anon-key",
          SESSION_ENCRYPTION_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
        }
      }
    })
  ],
  test: {
    include: ["test/**/*.test.ts"],
    restoreMocks: true,
    unstubGlobals: true
  }
});
