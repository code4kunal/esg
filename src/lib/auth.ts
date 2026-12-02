/**
 * Lightweight client-side auth/session helpers.
 *
 * This is intentionally front-end only (localStorage) so it can be swapped for
 * a real session/JWT layer later without changing call sites. The signed-in
 * identity is persisted under `voltline-user` and read by route guards.
 */

export type AuthProvider = "microsoft" | "password";

export interface AuthUser {
  email: string;
  provider: AuthProvider;
  name?: string;
}

const USER_KEY = "voltline-user";

/**
 * Bearer token storage key. Shared with the SiteOps REST client
 * (`src/lib/readiness/api.ts`) so authenticated calls reuse the same session.
 */
const TOKEN_KEY = "token";

/**
 * SiteOps (ea-platform) — the same platform ea-voltline signs in with. Absolute
 * URL, ends in `/api/v1`. Microsoft SSO must start on this domain (its OAuth
 * state cookie is set there).
 */
export const SITEOPS_API_URL =
  (import.meta.env.VITE_SITE_OPS_API_URL as string | undefined) ||
  "https://platform-service.transvolt.in/api/v1";

/**
 * Base for browser `fetch` calls to SiteOps (`auth/me`, sites, dev login).
 * In `vite dev` it goes through the dev-server proxy `/siteops-api` (see
 * vite.config.ts), because SiteOps CORS does not list localhost — same approach
 * as ea-voltline. In a deployed build it calls SiteOps directly.
 */
export const AUTH_API_BASE = import.meta.env.DEV ? "/siteops-api" : SITEOPS_API_URL;

/**
 * Builds the Microsoft (Entra ID) sign-in URL exactly the way the ea-platform
 * backend expects: it kicks off the OAuth flow and, on success, redirects the
 * browser back to `redirectPath` with the tokens in the URL hash fragment
 * (`#access_token=…&refresh_token=…`). Always the absolute SiteOps URL.
 */
export function buildMicrosoftLoginUrl(redirectPath = "/auth/callback"): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const callbackUrl = `${origin}${redirectPath}`;
  return `${SITEOPS_API_URL}/auth/microsoft/login?redirect_uri=${encodeURIComponent(callbackUrl)}`;
}

export function getAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(TOKEN_KEY, token);
}

export function clearAuthToken(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(TOKEN_KEY);
}

/**
 * Resolves the signed-in identity from the backend using the stored bearer
 * token (`GET {AUTH_API_BASE}/auth/me`). The Microsoft callback returns only
 * tokens, so this is how we learn the user's email for the Data Sync allowlist.
 */
export async function fetchCurrentUserFromApi(
  provider: AuthProvider = "microsoft",
): Promise<AuthUser | null> {
  const token = getAuthToken();
  if (!token) return null;
  try {
    const res = await fetch(`${AUTH_API_BASE}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const body = await res.json();
    // The backend wraps the payload as `{ data: { ... } }`; tolerate either shape.
    const data = body?.data ?? body ?? {};
    const email: string = (data.email || data.username || "").trim();
    if (!email) return null;
    const name: string | undefined = data.full_name || data.name || data.username || undefined;
    return { email, provider, name };
  } catch {
    return null;
  }
}

/** Email/name from a SiteOps JWT, used when `/auth/me` can't be reached. */
export function userFromJwt(token: string, provider: AuthProvider = "microsoft"): AuthUser | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const json = decodeURIComponent(
      Array.from(window.atob(part.replace(/-/g, "+").replace(/_/g, "/")))
        .map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`)
        .join(""),
    );
    const p = JSON.parse(json);
    const email = p.email || p.preferred_username || p.upn || p.unique_name || p.username;
    if (!email) return null;
    return {
      email,
      provider,
      name: p.full_name || p.name || p.user_name || String(email).split("@")[0],
    };
  } catch {
    return null;
  }
}

/** A sign-in failure with a message that can be shown to the user as is. */
export class AuthError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

/** SiteOps errors come as `{detail}` (FastAPI) or `{message}` / `{data:{message}}`. */
function siteOpsMessage(body: unknown): string | null {
  const b = body as { detail?: unknown; message?: unknown; data?: { message?: unknown } } | null;
  const m = b?.detail ?? b?.message ?? b?.data?.message;
  return typeof m === "string" && m.trim() ? m.trim() : null;
}

/**
 * SiteOps username/password sign-in (`POST {AUTH_API_BASE}/auth/login`, form
 * encoded). Stores the SiteOps token and returns the signed-in user. Throws an
 * {@link AuthError} with a user-facing message on failure.
 */
export async function loginWithPassword(username: string, password: string): Promise<AuthUser> {
  let res: Response;
  try {
    res = await fetch(`${AUTH_API_BASE}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ username, password }).toString(),
    });
  } catch {
    throw new AuthError(0, "Can't reach the SiteOps sign-in service. Check your connection.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const msg =
      res.status === 401 || res.status === 400 || res.status === 422
        ? "Wrong username or password."
        : res.status === 403
          ? (siteOpsMessage(body) ?? "This SiteOps account is not allowed to sign in.")
          : res.status === 404
            ? "No SiteOps account found for that username."
            : (siteOpsMessage(body) ?? `SiteOps sign-in failed (${res.status}).`);
    throw new AuthError(res.status, msg);
  }
  const token: string | undefined = (body?.data ?? body)?.access_token;
  if (!token) throw new AuthError(500, "SiteOps signed you in but returned no session token.");

  setAuthToken(token);
  return (
    (await fetchCurrentUserFromApi("password")) ??
    userFromJwt(token, "password") ?? {
      email: username,
      provider: "password",
      name: username.split("@")[0],
    }
  );
}

/**
 * Emails permitted to open the Data Sync page. Edit this list to grant/revoke
 * access. Comparison is case-insensitive.
 */
export const DATA_SYNC_ALLOWLIST: string[] = [
  "jafar.k@transvolt.in",
  "kunal.s@transvolt.in",
  "sumit.k@transvolt.in",
  "saud.s@transvolt.in",
];

export function getCurrentUser(): AuthUser | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

export function setCurrentUser(user: AuthUser): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearCurrentUser(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(USER_KEY);
  window.localStorage.removeItem(TOKEN_KEY);
  window.localStorage.removeItem("esg_api_token"); // ESG backend session (src/lib/esg-api.ts)
}

export function canAccessDataSync(user: AuthUser | null): boolean {
  if (!user?.email) return false;
  const email = user.email.trim().toLowerCase();
  return DATA_SYNC_ALLOWLIST.some((allowed) => allowed.toLowerCase() === email);
}
