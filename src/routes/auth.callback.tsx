import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, Zap } from "lucide-react";
import { fetchCurrentUserFromApi, setAuthToken, setCurrentUser, type AuthUser } from "@/lib/auth";
import { clearEsgToken } from "@/lib/esg-api";

export const Route = createFileRoute("/auth/callback")({
  head: () => ({
    meta: [{ title: "Signing in · ESG" }],
  }),
  component: AuthCallbackPage,
});

const VOLT = "#5B8CFF";

/** Email/name from the SiteOps JWT, if `/auth/me` can't be reached. */
function userFromJwt(token: string): AuthUser | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const json = decodeURIComponent(
      Array.from(window.atob(part.replace(/-/g, "+").replace(/_/g, "/")))
        .map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`)
        .join(""),
    );
    const p = JSON.parse(json);
    const email = p.email || p.preferred_username || p.upn || p.unique_name;
    if (!email) return null;
    return {
      email,
      provider: "microsoft",
      name: p.full_name || p.name || p.user_name || email.split("@")[0],
    };
  } catch {
    return null;
  }
}

/**
 * Microsoft SSO landing page (same flow as ea-voltline / fleet-insights-pro).
 *
 * SiteOps completes the OAuth handshake and redirects here with the tokens in
 * the URL hash (`#access_token=…&refresh_token=…`). We keep the SiteOps token,
 * resolve the user via SiteOps `/auth/me`, and land on ESG. The ESG backend
 * session is created on first ESG API call by exchanging this token.
 */
function AuthCallbackPage() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function finish() {
      const hash = window.location.hash.replace(/^#/, "");
      const accessToken = new URLSearchParams(hash).get("access_token");
      // Never leave tokens in the address bar / history.
      window.history.replaceState(null, "", window.location.pathname);

      if (!accessToken) {
        if (!cancelled) setError("Microsoft sign-in didn't return a session. Please try again.");
        return;
      }

      clearEsgToken(); // new SiteOps identity → get a fresh ESG session
      setAuthToken(accessToken);

      const user = (await fetchCurrentUserFromApi()) ?? userFromJwt(accessToken);
      if (cancelled) return;
      if (!user) {
        setError("Signed in, but your SiteOps profile could not be read. Please try again.");
        return;
      }
      setCurrentUser(user);
      void navigate({ to: "/esg" });
    }

    void finish();
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  return (
    <div
      className="relative flex min-h-screen flex-col items-center justify-center gap-5 px-6 text-center text-foreground"
      style={{ background: "var(--color-background)" }}
    >
      <span
        className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border"
        style={{ background: `linear-gradient(160deg, ${VOLT}26, transparent)` }}
      >
        <Zap className="h-6 w-6" style={{ color: VOLT }} fill={VOLT} />
      </span>

      {error ? (
        <>
          <div className="flex items-center gap-2 text-[15px] font-medium">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
            {error}
          </div>
          <button
            onClick={() => navigate({ to: "/login" })}
            className="rounded-xl px-5 py-2.5 text-sm font-semibold text-white transition active:scale-[0.99]"
            style={{ background: `linear-gradient(180deg, ${VOLT}, #3f6fe0)` }}
          >
            Back to sign in
          </button>
        </>
      ) : (
        <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" style={{ color: VOLT }} />
          Completing Microsoft sign-in…
        </div>
      )}
    </div>
  );
}
