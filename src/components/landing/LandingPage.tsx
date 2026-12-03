/**
 * Transvolt ESG sign-in page (shown at /login).
 *
 * Two ways in, both through SiteOps (ea-platform):
 *  - Microsoft SSO (Entra ID), and
 *  - a SiteOps username / email and password.
 * The route (src/routes/login.tsx) owns the sign-in calls; this file is only
 * the layout. Colours come from the app tokens in styles.css, and the theme
 * toggle uses the app theme (stored under `voltline-theme`).
 *
 * Desktop: full-viewport two-column split with no page scroll.
 * Mobile: the sign-in card alone, centred.
 */
import { useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { AlertCircle, Eye, EyeOff, Loader2, Moon, Sun } from "lucide-react";
import { TransvoltLogo } from "@/components/brand/TransvoltLogo";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTheme } from "@/hooks/use-theme";

type Props = {
  /** Start the Microsoft (SiteOps) SSO redirect. */
  onMicrosoftSignIn: () => void;
  /** SiteOps username/password sign-in. Throw an Error with a user-facing message on failure. */
  onPasswordSignIn: (username: string, password: string) => Promise<void>;
  /** Extra content under the card (the local dev bypass). */
  footer?: ReactNode;
};

const MicrosoftMark = () => (
  <svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true">
    <rect x="0" y="0" width="9.5" height="9.5" fill="#F25022" />
    <rect x="11.5" y="0" width="9.5" height="9.5" fill="#7FBA00" />
    <rect x="0" y="11.5" width="9.5" height="9.5" fill="#00A4EF" />
    <rect x="11.5" y="11.5" width="9.5" height="9.5" fill="#FFB900" />
  </svg>
);

/** The ESG pillars, shown as a ledger index on the brand panel. */
const PILLARS = [
  { tag: "PRM", name: "Permits & Consents", note: "Validity, renewals, expiry alerts" },
  { tag: "ESMS", name: "ESMS & Site Audits", note: "Inspections, findings, action plans" },
  { tag: "GHG", name: "GHG & Indicator Ledger", note: "Monthly data book, reviewed and approved" },
  { tag: "RPT", name: "Lender & BRSR Reports", note: "AMR, BRSR and month-wise views" },
];

/** Entrance delay for the staggered `.si-rise` / `.si-card-in` animations (landing.css). */
const delay = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

function ThemeToggle() {
  const { dark, toggle } = useTheme();
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      className="flex h-9 w-9 items-center justify-center rounded-xl border border-border/70 bg-card/60 text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <TransvoltLogo className={compact ? "h-[18px]" : "h-5"} />
      <span className="h-4 w-px bg-border" aria-hidden />
      <span className="flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
        <span className="si-dot h-1.5 w-1.5 rounded-full bg-primary" aria-hidden />
        ESG Command
      </span>
    </div>
  );
}

export function LandingPage({ onMicrosoftSignIn, onPasswordSignIn, footer }: Props) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState<"password" | "microsoft" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const year = new Date().getFullYear();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    if (!username.trim() || !password) {
      setError("Enter your username or email and your password.");
      return;
    }
    setError(null);
    setPending("password");
    try {
      await onPasswordSignIn(username.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPending(null);
    }
  };

  const microsoft = () => {
    if (pending) return;
    setError(null);
    setPending("microsoft");
    onMicrosoftSignIn();
  };

  return (
    <div className="grid min-h-screen bg-background text-foreground lg:h-screen lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:overflow-hidden">
      {/* ── Brand showcase (desktop) ─────────────────────────────── */}
      <aside className="relative hidden overflow-hidden border-r border-border/60 bg-surface lg:flex lg:flex-col">
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <span className="si-orb si-orb-a" />
          <span className="si-orb si-orb-b" />
          <div className="si-grid absolute inset-0 opacity-70" />
        </div>
        <div className="relative flex h-full flex-col justify-between px-12 py-10 xl:px-16">
          <div className="si-rise flex items-center justify-between">
            <Brand />
            <ThemeToggle />
          </div>

          <div className="max-w-[560px]">
            <h1
              className="si-rise font-display text-[38px] font-semibold leading-[1.12] tracking-tight xl:text-[44px]"
              style={delay(120)}
            >
              Audit-grade ESG compliance across{" "}
              <span className="si-accent">every Transvolt site.</span>
            </h1>
            <p
              className="si-rise mt-4 max-w-[480px] text-[15px] leading-relaxed text-muted-foreground"
              style={delay(220)}
            >
              Permits, site audits and indicator data in one reviewed record, from onboarding to the
              reports lenders and investors read.
            </p>

            <div className="si-rule mt-10 h-px bg-border/70" style={delay(320)} aria-hidden />
            <ol>
              {PILLARS.map((p, i) => (
                <li
                  key={p.tag}
                  className="si-rise si-row grid grid-cols-[2.25rem_4rem_minmax(0,1fr)] items-baseline gap-3 border-b border-border/70 px-1 py-3.5"
                  style={delay(380 + i * 90)}
                >
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className="si-row-tag font-mono text-[11px] font-medium tracking-wider text-primary">
                    {p.tag}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[14.5px] font-medium">{p.name}</span>
                    <span className="mt-0.5 block text-[12.5px] text-muted-foreground">
                      {p.note}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </div>

          <p className="si-rise font-mono text-[11px] text-muted-foreground" style={delay(800)}>
            © {year} Transvolt Mobility Pvt. Ltd.
          </p>
        </div>
      </aside>

      {/* ── Sign-in ──────────────────────────────────────────────── */}
      <main className="relative flex min-h-screen flex-col px-4 py-6 sm:px-8 lg:min-h-0 lg:overflow-y-auto">
        <div className="flex items-center justify-between lg:hidden">
          <Brand compact />
          <ThemeToggle />
        </div>

        <div className="flex flex-1 items-center justify-center py-8 lg:justify-end lg:pr-10 xl:pr-20 2xl:pr-28">
          <div className="si-card-in w-full max-w-[420px]" style={delay(180)}>
            <div className="shadow-elevated relative rounded-2xl border border-border bg-card p-7 sm:p-9">
              <span className="si-topline" aria-hidden />
              <h2 className="font-display text-[24px] font-semibold tracking-tight">
                Sign in to ESG
              </h2>
              <p className="mt-1.5 text-[14px] text-muted-foreground">
                Use your Transvolt Microsoft account or your platform credentials.
              </p>

              <button
                type="button"
                onClick={microsoft}
                disabled={pending !== null}
                className="si-lift mt-7 flex h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-border bg-background text-[14px] font-medium transition-colors hover:border-primary/40 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
              >
                {pending === "microsoft" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <MicrosoftMark />
                )}
                {pending === "microsoft" ? "Redirecting to Microsoft…" : "Continue with Microsoft"}
              </button>

              <div className="my-6 flex items-center gap-3 text-[12px] text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                or continue with credentials
                <span className="h-px flex-1 bg-border" />
              </div>

              <form onSubmit={submit} noValidate className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="login-username" className="text-[13px]">
                    Username or email
                  </Label>
                  <Input
                    id="login-username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="name@transvolt.in"
                    disabled={pending !== null}
                    aria-invalid={error ? true : undefined}
                    className="h-11 rounded-xl text-[14px]"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="login-password" className="text-[13px]">
                    Password
                  </Label>
                  <div className="relative">
                    <Input
                      id="login-password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      disabled={pending !== null}
                      aria-invalid={error ? true : undefined}
                      className="h-11 rounded-xl pr-11 text-[14px]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      aria-pressed={showPassword}
                      className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {error && (
                  <div
                    key={error}
                    role="alert"
                    className="si-shake flex items-start gap-2 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-[13px] font-medium text-destructive"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={pending !== null}
                  className="si-lift si-shine flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-[14px] font-semibold text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {pending === "password" && <Loader2 className="h-4 w-4 animate-spin" />}
                  {pending === "password" ? "Signing in…" : "Sign in"}
                </button>
              </form>
            </div>

            <p className="mt-5 text-center font-mono text-[11px] tracking-wide text-muted-foreground">
              Managed via Transvolt Platform Access
            </p>
            {footer}
          </div>
        </div>
      </main>
    </div>
  );
}
