/**
 * Marks an earlier-module screen that is shown in the new flow but not yet
 * rebuilt on the ESG backend: it runs on sample data and saves nothing to ESG.
 * Removed screen by screen as each phase moves to the backend.
 */
export function LegacyNotice({ what = "This screen" }: { what?: string }) {
  return (
    <div
      role="note"
      className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-dashed border-border bg-muted/40 px-4 py-2.5 text-[12px] text-muted-foreground"
    >
      <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider">
        Sample data
      </span>
      <span>
        {what} still runs on the earlier module's sample data and is being rebuilt on the ESG
        backend. Changes here are not saved to ESG.
      </span>
    </div>
  );
}
