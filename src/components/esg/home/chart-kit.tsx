/**
 * Small chart pieces for Home, in the same style as Monitoring → Overview:
 * a titled card, a recessive grid, a hover tooltip and a plain legend.
 */
import type { ReactElement, ReactNode } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { ResponsiveContainer } from "recharts";
import { PanelCard } from "../primitives";

export function ChartCard({
  title,
  note,
  legend,
  height = 220,
  children,
}: {
  title: string;
  note: string;
  legend?: { label: string; color: string }[];
  height?: number;
  children: ReactNode;
}) {
  return (
    <PanelCard className="p-4">
      <p className="text-[13px] font-semibold">{title}</p>
      <p className="text-[11.5px] text-muted-foreground">{note}</p>
      {legend && legend.length > 1 && <Legend items={legend} className="mt-1.5" />}
      <div className="mt-2" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          {children as ReactElement}
        </ResponsiveContainer>
      </div>
    </PanelCard>
  );
}

export function Legend({
  items,
  className,
}: {
  items: { label: string; color: string; outline?: boolean }[];
  className?: string;
}) {
  return (
    <div
      className={`flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground ${className ?? ""}`}
    >
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1">
          <span
            className="h-2.5 w-2.5 rounded-sm"
            style={
              i.outline
                ? { border: `1.5px solid ${i.color}`, background: "transparent" }
                : { background: i.color }
            }
          />
          {i.label}
        </span>
      ))}
    </div>
  );
}

export function Tip({
  active,
  payload,
  label,
  format,
  total,
  hideZero,
}: {
  active?: boolean;
  payload?: { name: string; value: number | null; color?: string; fill?: string }[];
  label?: string;
  format: (v: number) => string;
  /** Adds a total row (stacked bars). */
  total?: boolean;
  /** Leaves out zero rows (status breakdowns). */
  hideZero?: boolean;
}) {
  if (!active || !payload?.length) return null;
  const rows = payload.filter((p) => p.value != null && !(hideZero && p.value === 0));
  if (!rows.length)
    return (
      <div className="rounded-md border border-border bg-popover px-2.5 py-1.5 text-[11.5px] shadow-md">
        <p className="font-medium">{label}</p>
        <p className="text-muted-foreground">No submitted data</p>
      </div>
    );
  const sum = rows.reduce((s, p) => s + (p.value ?? 0), 0);
  return (
    <div className="min-w-[160px] rounded-md border border-border bg-popover px-2.5 py-1.5 text-[11.5px] shadow-md">
      <p className="font-medium">{label}</p>
      {rows.map((p) => (
        <p key={p.name} className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color ?? p.fill }} />
          <span className="text-muted-foreground">{p.name}</span>
          <span className="num ml-auto pl-3 font-medium">{format(p.value ?? 0)}</span>
        </p>
      ))}
      {total && rows.length > 1 && (
        <p className="mt-0.5 flex border-t border-border/60 pt-0.5">
          <span className="text-muted-foreground">Total</span>
          <span className="num ml-auto pl-3 font-medium">{format(sum)}</span>
        </p>
      )}
    </div>
  );
}

export function CardHead({
  icon: Icon,
  title,
  right,
  onOpen,
}: {
  icon: typeof ArrowRight;
  title: string;
  right?: string;
  onOpen?: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-border/50 px-4 py-2.5">
      <span className="flex items-center gap-1.5 text-[13px] font-semibold">
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden /> {title}
        {right && (
          <span className="num rounded-full bg-muted px-1.5 text-[11px] font-medium">{right}</span>
        )}
      </span>
      {onOpen && (
        <button
          type="button"
          onClick={onOpen}
          className="inline-flex items-center gap-1 text-[12px] text-primary hover:underline"
        >
          Open <ArrowRight className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

export function Muted({ children, spin }: { children: ReactNode; spin?: boolean }) {
  return (
    <p className="flex items-center justify-center gap-2 px-4 py-6 text-center text-[12.5px] text-muted-foreground">
      {spin && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </p>
  );
}
