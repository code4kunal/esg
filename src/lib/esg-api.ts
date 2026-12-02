/**
 * ESG backend client (FastAPI, `VITE_API_URL`).
 *
 * Auth: the user signs in through SiteOps (Microsoft). The ESG backend issues
 * its own token in exchange for the SiteOps one (`POST /auth/microsoft/exchange`),
 * cached here. On a 401 the ESG token is dropped and exchanged once more.
 */
import { buildMicrosoftLoginUrl, clearAuthToken, getAuthToken } from "./auth";

export const ESG_API_BASE =
  (import.meta.env.VITE_API_URL as string | undefined) || "http://localhost:8010/api/v1";

/** "api" (default) uses the ESG backend; "local" keeps sample data in this browser. */
export const ESG_DATA_SOURCE: "api" | "local" =
  (import.meta.env.VITE_ESG_DATA_SOURCE as string | undefined) === "local" ? "local" : "api";

const ESG_TOKEN_KEY = "esg_api_token";

export class EsgApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "EsgApiError";
  }
}

function readToken(): string | null {
  try {
    return typeof window !== "undefined" ? window.localStorage.getItem(ESG_TOKEN_KEY) : null;
  } catch {
    return null;
  }
}

function writeToken(token: string | null) {
  try {
    if (token) window.localStorage.setItem(ESG_TOKEN_KEY, token);
    else window.localStorage.removeItem(ESG_TOKEN_KEY);
  } catch {
    /* storage blocked — the token just won't be cached */
  }
}

/** FastAPI errors: `detail` is a string, or a list of validation errors. */
function errorMessage(body: unknown, fallback: string): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail.length) {
    return detail
      .map((d: { msg?: string }) => (d?.msg ?? "").replace(/^Value error, /, ""))
      .filter(Boolean)
      .join("; ");
  }
  return fallback;
}

let exchanging: Promise<string> | null = null;

async function exchangeSiteOpsToken(): Promise<string> {
  const siteopsToken = getAuthToken();
  if (!siteopsToken) {
    throw new EsgApiError(401, "Sign in with SiteOps to load ESG data.");
  }
  exchanging ??= (async () => {
    let res: Response;
    try {
      res = await fetch(`${ESG_API_BASE}/auth/microsoft/exchange`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ea_platform_token: siteopsToken }),
      });
    } catch {
      throw new EsgApiError(0, `ESG backend is not reachable at ${ESG_API_BASE}.`);
    }
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const msg =
        res.status === 401
          ? "Your SiteOps sign-in is missing or expired."
          : res.status === 403
            ? errorMessage(body, "Your SiteOps account is not allowed to use ESG.")
            : res.status === 404
              ? "Your SiteOps account has no ESG access yet — ask the ESG admin."
              : errorMessage(body, "ESG sign-in failed.");
      throw new EsgApiError(res.status, msg);
    }
    writeToken(body.token);
    return body.token as string;
  })().finally(() => {
    exchanging = null;
  });
  return exchanging;
}

export async function esgFetch<T>(
  path: string,
  init: RequestInit = {},
  retried = false,
): Promise<T> {
  const token = readToken() ?? (await exchangeSiteOpsToken());
  let res: Response;
  try {
    res = await fetch(`${ESG_API_BASE}${path}`, {
      ...init,
      headers: {
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    throw new EsgApiError(0, `ESG backend is not reachable at ${ESG_API_BASE}.`);
  }
  if (res.status === 401 && !retried) {
    writeToken(null);
    return esgFetch<T>(path, init, true);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok)
    throw new EsgApiError(res.status, errorMessage(body, `Request failed (${res.status}).`));
  return body as T;
}

/** POST and receive a file (reports). Returns the blob and the file name
 *  the backend gave it. */
export async function esgDownload(
  path: string,
  body: unknown,
  retried = false,
): Promise<{ blob: Blob; fileName: string }> {
  const token = readToken() ?? (await exchangeSiteOpsToken());
  let res: Response;
  try {
    res = await fetch(`${ESG_API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new EsgApiError(0, `ESG backend is not reachable at ${ESG_API_BASE}.`);
  }
  if (res.status === 401 && !retried) {
    writeToken(null);
    return esgDownload(path, body, true);
  }
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new EsgApiError(res.status, errorMessage(err, `Request failed (${res.status}).`));
  }
  const cd = res.headers.get("Content-Disposition") ?? "";
  const fileName = /filename="([^"]+)"/.exec(cd)?.[1] ?? "report";
  return { blob: await res.blob(), fileName };
}

export const esgApi = {
  get: <T>(path: string) => esgFetch<T>(path),
  post: <T>(path: string, body?: unknown) =>
    esgFetch<T>(path, {
      method: "POST",
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  put: <T>(path: string, body: unknown) =>
    esgFetch<T>(path, { method: "PUT", body: JSON.stringify(body) }),
  patch: <T>(path: string, body: unknown) =>
    esgFetch<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
  del: <T>(path: string) => esgFetch<T>(path, { method: "DELETE" }),
};

/**
 * Start a fresh ESG session for the stored SiteOps token (right after sign-in),
 * so a user without ESG access is told on the sign-in page, not inside ESG.
 * Throws {@link EsgApiError} with a user-facing message.
 */
export async function startEsgSession(): Promise<void> {
  writeToken(null);
  await exchangeSiteOpsToken();
}

/** Drop the cached ESG token (e.g. on sign-out). */
export function clearEsgToken() {
  writeToken(null);
}

/** True when an ESG error means the SiteOps / ESG sign-in is missing or expired. */
export function needsSignIn(message?: string | null): boolean {
  if (!message) return false;
  return /sign in with siteops|sign-in is missing or expired|invalid or expired token|not authenticated/i.test(
    message,
  );
}

/** Drop both tokens and go straight to the Microsoft (SiteOps) login; it returns to /esg. */
export function signInAgain() {
  writeToken(null);
  clearAuthToken();
  window.location.href = buildMicrosoftLoginUrl();
}
