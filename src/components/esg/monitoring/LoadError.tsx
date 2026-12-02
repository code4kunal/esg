import { Button } from "@/components/ui/button";
import { needsSignIn, signInAgain } from "@/lib/esg-api";

export function LoadError({
  what,
  error,
  retry,
}: {
  what: string;
  error: string;
  retry: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-[12.5px]"
    >
      <p className="font-medium">Could not load {what}</p>
      <p className="mt-0.5 text-muted-foreground">{error}</p>
      {needsSignIn(error) ? (
        <Button size="sm" className="mt-2 h-7" onClick={signInAgain}>
          Sign in again
        </Button>
      ) : (
        <Button size="sm" variant="outline" className="mt-2 h-7" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}
