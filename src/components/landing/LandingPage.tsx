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
import {
  AlertCircle,
  Eye,
  EyeOff,
  FileBarChart2,
  FileCheck2,
  Leaf,
  Loader2,
  Moon,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { TransvoltLogo } from "@/components/brand/TransvoltLogo";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTheme } from "@/hooks/use-theme";
import { cn } from "@/lib/utils";
import { LoginScene } from "./LoginScene";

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

/** What the record stands for, as chips under the headline. */
const IMPACT: { icon: LucideIcon; label: string }[] = [
  { icon: Leaf, label: "Zero tailpipe emissions" },
  { icon: FileCheck2, label: "Permits & audits tracked" },
  { icon: FileBarChart2, label: "BRSR & AMR ready" },
];

/** Entrance delay for the staggered `.si-rise` / `.si-card-in` animations (landing.css). */
const delay = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

function ThemeToggle({ onDark = false }: { onDark?: boolean }) {
  const { dark, toggle } = useTheme();
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      className={cn(
        "flex h-9 w-9 items-center justify-center rounded-xl border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        onDark
          ? "border-white/15 bg-white/5 text-white/70 hover:border-white/40 hover:text-white"
          : "border-border/70 bg-card/60 text-muted-foreground hover:border-primary/40 hover:text-foreground",
      )}
    >
      {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}

function Brand({ compact = false, onDark = false }: { compact?: boolean; onDark?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <TransvoltLogo className={compact ? "h-[18px]" : "h-5"} />
      <span className={cn("h-4 w-px", onDark ? "bg-white/25" : "bg-border")} aria-hidden />
      <span
        className={cn(
          "flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-[0.18em]",
          onDark ? "text-white/70" : "text-muted-foreground",
        )}
      >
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
      {/* ── Brand showcase (desktop): deep teal, as the app's side menu ── */}
      <aside className="si-hero-panel relative hidden overflow-hidden text-slate-900 lg:flex lg:flex-col dark:text-white">
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <span className="si-orb si-orb-a si-orb-ondark" />
          <div className="si-grid si-grid-ondark absolute inset-0" />
          <span className="si-spark" style={{ left: "18%", ["--d" as string]: "0s" }} />
          <span className="si-spark" style={{ left: "46%", ["--d" as string]: "3.5s" }} />
          <span className="si-spark" style={{ left: "72%", ["--d" as string]: "7s" }} />
          <LoginScene />
        </div>
        <div className="relative flex h-full flex-col px-12 py-9 xl:px-16">
          <div className="si-rise flex items-center justify-between">
            <Brand />
            <ThemeToggle />
          </div>

          <div className="mt-[6vh] max-w-[620px]">
            <p
              className="si-rise mb-4 inline-flex items-center gap-2 rounded-full border border-emerald-700/20 bg-white/60 px-3 py-1 text-[11.5px] font-medium text-emerald-800 dark:border-emerald-300/25 dark:bg-emerald-300/10 dark:text-emerald-200"
              style={delay(60)}
            >
              <span
                className="si-dot h-1.5 w-1.5 rounded-full bg-emerald-500 dark:bg-emerald-300"
                aria-hidden
              />
              Transvolt ESG Command
            </p>
            <h1
              className="si-rise si-hero font-display text-[40px] font-bold leading-[1.06] tracking-tight xl:text-[52px]"
              style={delay(120)}
            >
              <span className="si-line" style={delay(140)}>
                <span>Electric fleets.</span>
              </span>
              <span className="si-line" style={delay(260)}>
                <span>Cleaner cities.</span>
              </span>
              <span className="si-line" style={delay(380)}>
                <span className="si-accent si-accent-ondark">Proof in every number.</span>
              </span>
            </h1>
            <p
              className="si-rise mt-4 max-w-[520px] text-[15px] leading-relaxed text-slate-600 dark:text-white/75"
              style={delay(220)}
            >
              One audit-grade ESG record for every Transvolt site — permits, inspections, emissions
              and reports, all in one place.
            </p>
            <ul className="si-rise mt-5 flex flex-wrap gap-2" style={delay(320)}>
              {IMPACT.map((c) => (
                <li
                  key={c.label}
                  className="si-pillar inline-flex items-center gap-1.5 rounded-full border border-teal-900/10 bg-white/70 px-3 py-1.5 text-[12px] font-medium text-slate-700 shadow-sm backdrop-blur-sm dark:border-white/12 dark:bg-white/[0.06] dark:text-white/85 dark:shadow-none"
                >
                  <c.icon
                    className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-300"
                    aria-hidden
                  />
                  {c.label}
                </li>
              ))}
            </ul>
          </div>

          <p
            className="si-rise absolute bottom-2.5 left-12 font-mono text-[10.5px] text-white/60 xl:left-16"
            style={delay(800)}
          >
            © Transvolt Mobility Pvt. Ltd.
          </p>
        </div>
      </aside>

      {/* ── Sign-in ──────────────────────────────────────────────── */}
      <main className="relative flex min-h-screen flex-col overflow-hidden px-4 py-6 sm:px-8 lg:min-h-0 lg:overflow-y-auto">
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
          <span className="si-orb si-orb-c" />
          <span className="si-orb si-aurora-a" />
          <span className="si-orb si-aurora-b" />
          <div className="si-dots absolute inset-0" />
          {[8, 22, 38, 61, 77, 90].map((l, k) => (
            <Leaf
              key={l}
              className="si-float-leaf absolute h-4 w-4 text-primary"
              style={{
                left: `${l}%`,
                ["--d" as string]: `${k * 2.3}s`,
                ["--s" as string]: `${14 + (k % 3) * 4}s`,
              }}
            />
          ))}
        </div>
        <div className="relative flex items-center justify-between lg:hidden">
          <Brand compact />
          <ThemeToggle />
        </div>

        <div className="relative flex flex-1 items-center justify-center py-8">
          <div className="si-card-in w-full max-w-[420px]" style={delay(180)}>
            <div className="si-ring si-float shadow-elevated rounded-[1.05rem]">
              <div className="relative rounded-2xl bg-card p-7 sm:p-9">
                <span
                  className="si-badge relative mb-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-600 text-white shadow-lg shadow-teal-600/30"
                  aria-hidden
                >
                  <Leaf className="h-5 w-5" />
                </span>
                <h2 className="font-display text-[26px] font-semibold tracking-tight">
                  Sign in to ESG
                </h2>

                <button
                  type="button"
                  onClick={microsoft}
                  disabled={pending !== null}
                  style={delay(420)}
                  className="si-rise si-lift mt-6 flex h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-border bg-background text-[14px] font-medium transition-colors hover:border-primary/40 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {pending === "microsoft" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <MicrosoftMark />
                  )}
                  {pending === "microsoft"
                    ? "Redirecting to Microsoft…"
                    : "Continue with Microsoft"}
                </button>

                <div
                  className="si-rise my-6 flex items-center gap-3 text-[12px] text-muted-foreground"
                  style={delay(500)}
                >
                  <span className="h-px flex-1 bg-border" />
                  or continue with credentials
                  <span className="h-px flex-1 bg-border" />
                </div>

                <form
                  onSubmit={submit}
                  noValidate
                  className="si-rise si-fields space-y-4"
                  style={delay(580)}
                >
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
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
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
                    className="si-lift si-shine si-cta flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-[14px] font-semibold text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {pending === "password" && <Loader2 className="h-4 w-4 animate-spin" />}
                    {pending === "password" ? "Signing in…" : "Sign in"}
                  </button>
                </form>
              </div>
            </div>
            {footer}
          </div>
        </div>
      </main>
    </div>
  );
}
