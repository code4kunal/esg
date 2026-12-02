import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { TransvoltLogo } from "@/components/brand/TransvoltLogo";
import { fetchCurrentUserFromApi, setAuthToken, setCurrentUser, userFromJwt } from "@/lib/auth";
import { clearEsgToken } from "@/lib/esg-api";

export const Route = createFileRoute("/auth/callback")({
  head: () => ({
    meta: [{ title: "Signing in · Transvolt ESG Command" }],
  }),
  component: AuthCallbackPage,
});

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
    <div className="relative flex min-h-screen flex-col items-center justify-center gap-6 bg-background px-6 text-center text-foreground">
      <TransvoltLogo className="h-6" />

      {error ? (
        <>
          <div className="flex items-center gap-2 text-[15px] font-medium">
            <AlertTriangle className="h-4 w-4 text-warning" />
            {error}
          </div>
          <button
            onClick={() => navigate({ to: "/login" })}
            className="rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition hover:opacity-90 active:scale-[0.99]"
          >
            Back to sign in
          </button>
        </>
      ) : (
        <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          Completing Microsoft sign-in…
        </div>
      )}
    </div>
  );
}
