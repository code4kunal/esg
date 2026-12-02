import { cn } from "@/lib/utils";

/**
 * Transvolt wordmark: the white SVG on dark theme, the black one on light.
 * Both are rendered and swapped with CSS so there is no flash while the theme
 * is read from storage.
 */
export function TransvoltLogo({ className }: { className?: string }) {
  return (
    <>
      <img
        src="/Transvolt%20Logo%20-%20White.svg"
        alt="Transvolt"
        className={cn("hidden w-auto dark:block", className)}
      />
      <img
        src="/Transvolt_logo_black.svg"
        alt="Transvolt"
        className={cn("block w-auto dark:hidden", className)}
      />
    </>
  );
}
