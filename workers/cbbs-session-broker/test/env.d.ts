import type { BrokerEnv } from "../src/types";

declare module "cloudflare:workers" {
  interface ProvidedEnv extends BrokerEnv {}
}
