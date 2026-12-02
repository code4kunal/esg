import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { LandingPage } from "@/components/landing/LandingPage";
import {
  AUTH_API_BASE,
  buildMicrosoftLoginUrl,
  fetchCurrentUserFromApi,
  setAuthToken,
  setCurrentUser,
} from "@/lib/auth";
import { clearEsgToken } from "@/lib/esg-api";

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [
      { title: "Sign in · ESG" },
      {
        name: "description",
        content: "ESG compliance for Transvolt sites. Sign in with your Microsoft account.",
      },
    ],
  }),
  component: LoginPage,
});

/**
 * Same sign-in as ea-voltline (fleet-insights-pro): Microsoft SSO through
 * SiteOps (ea-platform). SiteOps runs the OAuth flow and redirects back to
 * /auth/callback with `#access_token=…`. The ESG backend later exchanges that
 * SiteOps token for its own session (src/lib/esg-api.ts).
 *
 * Dev bypass (localhost + `vite dev` only): signs into SiteOps with a username
 * and password from the git-ignored `.env.local` (VITE_DEV_BYPASS_USER /
 * VITE_DEV_BYPASS_PASSWORD) — never from source.
 */
function LoginPage() {
  const navigate = useNavigate();
  const [bypassPending, setBypassPending] = useState(false);

  const handleMicrosoftLogin = () => {
    clearEsgToken();
    window.location.href = buildMicrosoftLoginUrl("/auth/callback");
  };

  const handleDevBypass = async () => {
    const username = import.meta.env.VITE_DEV_BYPASS_USER as string | undefined;
    const password = import.meta.env.VITE_DEV_BYPASS_PASSWORD as string | undefined;
    if (!username || !password) {
      toast.error("Dev bypass is not configured", {
        description: "Set VITE_DEV_BYPASS_USER and VITE_DEV_BYPASS_PASSWORD in .env.local.",
      });
      return;
    }
    setBypassPending(true);
    try {
      const res = await fetch(`${AUTH_API_BASE}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ username, password }).toString(),
      });
      if (!res.ok) throw new Error(`SiteOps login failed (${res.status}) at ${AUTH_API_BASE}.`);
      const data = await res.json();
      const token: string | undefined = (data.data ?? data).access_token;
      if (!token) throw new Error("SiteOps returned no token.");

      clearEsgToken();
      setAuthToken(token);
      const user = (await fetchCurrentUserFromApi()) ?? {
        email: `${username}@siteops.local`,
        provider: "password" as const,
        name: username,
      };
      setCurrentUser(user);
      void navigate({ to: "/esg" });
    } catch (err) {
      toast.error("Dev bypass failed", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBypassPending(false);
    }
  };

  return (
    <>
      <LandingPage onSignIn={handleMicrosoftLogin} />

      {/* import.meta.env.DEV is false in production builds, so this is stripped from prod. */}
      {import.meta.env.DEV &&
        typeof window !== "undefined" &&
        window.location.hostname === "localhost" && (
          <div className="fixed bottom-6 left-6 z-[100]">
            <button
              type="button"
              onClick={handleDevBypass}
              disabled={bypassPending}
              className="flex items-center gap-2 rounded-xl border border-dashed border-border bg-card px-4 py-2.5 text-[13px] font-medium text-foreground shadow-md transition-opacity disabled:opacity-60"
            >
              {bypassPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4 text-primary" />
              )}
              {bypassPending ? "Signing in…" : "Dev bypass (SiteOps)"}
            </button>
          </div>
        )}
    </>
  );
}
