import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** Header used by every Setup step: icon + title, one plain sentence, main action. */
export function SectionHeader({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 px-5 py-4">
      <div className="min-w-0 max-w-[640px]">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
          <Icon className="h-4 w-4 text-primary" aria-hidden /> {title}
        </h3>
        <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
  );
}
