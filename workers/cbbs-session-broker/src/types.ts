export interface BrokerEnv {
  APP_ORIGIN: string;
  ASSET_ORIGIN: string;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SESSION_ENCRYPTION_KEY: string;
}

export interface SessionUser {
  id: string;
  email?: string;
}

export interface ProviderSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  user: SessionUser;
}

export type SessionLookup =
  | { status: "missing" }
  | { status: "ready"; session: ProviderSession }
  | { status: "refresh"; session: ProviderSession }
  | { status: "refreshing" };
