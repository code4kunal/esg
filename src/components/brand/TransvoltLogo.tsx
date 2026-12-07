import { cn } from "@/lib/utils";

/**
 * Transvolt wordmark: white wordmark on dark theme, black on light; the chevrons keep brand green/blue.
 * Both are rendered and swapped with CSS so there is no flash while the theme
 * is read from storage.
 */
export function TransvoltLogo({ className }: { className?: string }) {
  return (
    <>
      <img
        src="/transvolt-logo-white.svg"
        alt="Transvolt"
        className={cn("hidden w-auto dark:block", className)}
      />
      <img
        src="/transvolt-logo.svg"
        alt="Transvolt"
        className={cn("block w-auto dark:hidden", className)}
      />
    </>
  );
}
