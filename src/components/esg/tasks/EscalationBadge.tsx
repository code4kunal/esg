import { fmtDate } from "@/lib/esg-data";
import type { Escalation } from "@/lib/esg-alerts";

/** "L2 → Rohan Desai (Site manager)" — shown on overdue tasks. */
export function EscalationBadge({ esc }: { esc: Escalation }) {
  if (!esc.level) return null;
  return (
    <span
      className="mt-0.5 inline-flex max-w-full items-center gap-1 rounded bg-destructive/10 px-1.5 py-0.5 text-[10.5px] font-medium text-destructive"
      title={`Escalation level ${esc.level}: ${esc.daysOverdue} days overdue${esc.dueDate ? ` (due ${fmtDate(esc.dueDate)})` : ""} — now with ${esc.escalatedTo}`}
    >
      <span className="shrink-0">L{esc.level}</span>
      <span className="truncate">→ {esc.escalatedTo}</span>
    </span>
  );
}
