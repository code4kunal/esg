import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { ChevronDown, LogOut, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { TransvoltLogo } from "@/components/brand/TransvoltLogo";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useTheme } from "@/hooks/use-theme";
import { cn } from "@/lib/utils";
import { clearCurrentUser, getCurrentUser, type AuthUser } from "@/lib/auth";

export function AppNav() {
  const { dark, toggle } = useTheme();
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [user, setUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    setUser(getCurrentUser());
  }, [path]);

  const handleSignOut = () => {
    clearCurrentUser();
    setUser(null);
    void navigate({ to: "/login" });
  };

  return (
    <header className="sticky top-0 z-40 border-b border-border/50 glass">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-3 px-4 lg:px-6">
        <Link
          to="/esg"
          className={cn(
            "group flex shrink-0 items-center gap-3",
            (path === "/esg" || path.startsWith("/esg/")) && "lg:hidden",
          )}
          aria-label="Transvolt ESG home"
        >
          <TransvoltLogo className="h-[18px] transition-opacity group-hover:opacity-80" />
        </Link>

        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 rounded-xl"
            onClick={toggle}
            aria-label="Toggle theme"
          >
            {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>

          {user ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex h-9 items-center gap-2 rounded-xl border border-border/60 bg-card/50 pl-1 pr-2 text-[12px] font-medium transition-colors hover:border-primary/30 hover:bg-card/80"
                  aria-label="Account menu"
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/12 text-[11px] font-semibold uppercase text-primary ring-1 ring-primary/25">
                    {user.email.slice(0, 2)}
                  </span>
                  <span className="hidden max-w-[160px] truncate text-foreground md:inline">
                    {user.email}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel className="flex flex-col gap-0.5">
                  <span className="text-[10px] font-normal uppercase tracking-wider text-muted-foreground">
                    Signed in as
                  </span>
                  <span className="truncate text-[13px] font-medium">{user.email}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={handleSignOut}
                  className="cursor-pointer text-destructive focus:text-destructive"
                >
                  <LogOut className="h-4 w-4" />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Link
              to="/login"
              className="inline-flex h-9 items-center rounded-xl border border-border/60 bg-card/50 px-3 text-[12px] font-medium text-foreground transition-colors hover:border-primary/30 hover:bg-card/80"
            >
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}

export function PageShell({
  eyebrow,
  title,
  titleAccent,
  description,
  meta,
  bare,
  children,
}: {
  eyebrow?: string;
  title?: string;
  titleAccent?: string;
  description?: string;
  meta?: React.ReactNode;
  bare?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="noise-bg min-h-screen bg-background">
      <div className="pointer-events-none fixed inset-0 grid-bg opacity-[0.22]" aria-hidden />
      <div
        className="pointer-events-none fixed inset-x-0 top-0 h-[480px] hero-glow opacity-80"
        aria-hidden
      />

      <div className="relative z-[1]">
        <AppNav />
        <main className={`mx-auto max-w-[1600px] space-y-8 px-6 ${bare ? "py-4" : "py-8"}`}>
          {!bare && (
            <section className="flex flex-wrap items-end justify-between gap-5">
              <div className="max-w-2xl">
                {eyebrow && (
                  <div className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/8 px-3 py-1 text-[11px] font-medium text-primary">
                    {eyebrow}
                  </div>
                )}
                <h1 className="mt-4 text-balance text-[30px] font-semibold leading-[1.15] tracking-tight md:text-[36px]">
                  {titleAccent ? (
                    <>
                      {title} <span className="text-gradient-brand">{titleAccent}</span>
                    </>
                  ) : (
                    title
                  )}
                </h1>
                {description && (
                  <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">
                    {description}
                  </p>
                )}
              </div>
              {meta}
            </section>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
