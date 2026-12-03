import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { LandingPage } from "@/components/landing/LandingPage";
import {
  buildMicrosoftLoginUrl,
  clearCurrentUser,
  loginWithPassword,
  setCurrentUser,
} from "@/lib/auth";
import { clearEsgToken, startEsgSession } from "@/lib/esg-api";

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [
      { title: "Sign in · Transvolt ESG Command" },
      {
        name: "description",
        content:
          "Sign in to Transvolt ESG Command with your Microsoft account or SiteOps credentials.",
      },
    ],
  }),
  component: LoginPage,
});

/** Local dev bypass: only in `vite dev`, and only when the git-ignored .env.local sets it. */
const DEV_BYPASS_USER = import.meta.env.DEV
  ? (import.meta.env.VITE_DEV_BYPASS_USER as string | undefined)
  : undefined;

/**
 * Sign-in through SiteOps (ea-platform), two ways:
 *  - Microsoft SSO: SiteOps runs the OAuth flow and returns to /auth/callback.
 *  - Username/password: `POST {AUTH_API_BASE}/auth/login`.
 * After a password sign-in the ESG backend session is started straight away
 * (`POST /auth/microsoft/exchange`), so a SiteOps account without ESG access
 * gets a clear message here instead of an empty ESG page.
 */
function LoginPage() {
  const navigate = useNavigate();
  const [bypassPending, setBypassPending] = useState(false);

  const handleMicrosoftLogin = () => {
    clearEsgToken();
    window.location.href = buildMicrosoftLoginUrl("/auth/callback");
  };

  const signIn = async (username: string, password: string) => {
    clearCurrentUser(); // drop any previous SiteOps / ESG session first
    const user = await loginWithPassword(username, password);
    try {
      await startEsgSession();
    } catch (err) {
      clearCurrentUser();
      throw err;
    }
    setCurrentUser(user);
    void navigate({ to: "/esg" });
  };

  const handleDevBypass = async () => {
    const password = import.meta.env.VITE_DEV_BYPASS_PASSWORD as string | undefined;
    if (!DEV_BYPASS_USER || !password) return;
    setBypassPending(true);
    try {
      await signIn(DEV_BYPASS_USER, password);
    } catch (err) {
      toast.error("Dev bypass failed", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBypassPending(false);
    }
  };

  return (
    <LandingPage
      onMicrosoftSignIn={handleMicrosoftLogin}
      onPasswordSignIn={signIn}
      footer={
        // import.meta.env.DEV is false in production builds, so this is stripped from prod.
        import.meta.env.DEV && DEV_BYPASS_USER ? (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              onClick={handleDevBypass}
              disabled={bypassPending}
              className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-1.5 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60"
            >
              {bypassPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-primary" />
              )}
              {bypassPending ? "Signing in…" : "Dev bypass (local only)"}
            </button>
          </div>
        ) : null
      }
    />
  );
}
