import { useState } from "react";
import { Check, ChevronsUpDown, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useSiteOpsPeople, type SiteOpsPerson } from "@/lib/esg-siteops";

/**
 * Pick a SiteOps user as an owner. Lists the people mapped to the site first;
 * typing searches everyone in SiteOps. Returns id + name — owners are stored
 * as a SiteOps user id with a name snapshot.
 */
export function PersonPicker({
  id,
  siteopsSiteId,
  value,
  valueName,
  onChange,
  placeholder = "Select person",
}: {
  id?: string;
  siteopsSiteId?: string;
  value?: string;
  valueName?: string;
  onChange: (person: Pick<SiteOpsPerson, "id" | "name">) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const { people, source, loading } = useSiteOpsPeople(siteopsSiteId, q, open);

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQ("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-9 w-full justify-between px-3 text-[13px] font-normal"
        >
          <span className={cn("truncate", !value && "text-muted-foreground")}>
            {value ? valueName || value : placeholder}
          </span>
          <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      {/* Tailwind v4 CSS-variable syntax: w-(--var). The v3 form w-[--var] is
          ignored by v4, which let the list stretch across the whole screen. */}
      <PopoverContent
        className="w-(--radix-popover-trigger-width) min-w-[280px] max-w-[min(420px,calc(100vw-2rem))] p-0"
        align="start"
      >
        <div className="relative border-b border-border/60">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, employee code or email"
            className="h-9 rounded-none border-0 pl-8 text-[12.5px] shadow-none focus-visible:ring-0"
            aria-label="Search people"
          />
        </div>
        {source === "sample" && (
          <p className="border-b border-border/60 bg-warning/10 px-3 py-1.5 text-[11.5px] text-muted-foreground">
            SiteOps users could not be loaded — sample people shown. They cannot sign in, so their
            tasks will not appear in My Tasks.
          </p>
        )}
        <ul className="max-h-64 overflow-y-auto py-1" role="listbox">
          {loading && people.length === 0 ? (
            <li className="flex items-center gap-2 px-3 py-2 text-[12px] text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Loading SiteOps users…
            </li>
          ) : people.length === 0 ? (
            <li className="px-3 py-2 text-[12px] text-muted-foreground">
              {q.trim().length < 2
                ? "No users on this site — type to search everyone."
                : "No one matches."}
            </li>
          ) : (
            people.map((p, i) => {
              const firstOther = !p.onSite && (i === 0 || people[i - 1].onSite);
              return (
                <li key={p.id} role="option" aria-selected={p.id === value}>
                  {firstOther && people.some((x) => x.onSite) && (
                    <div className="mt-1 border-t border-border/50 px-3 pb-1 pt-2 text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">
                      Other SiteOps users
                    </div>
                  )}
                  {i === 0 && p.onSite && (
                    <div className="px-3 pb-1 pt-1 text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">
                      On this site
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onChange({ id: p.id, name: p.name });
                      setOpen(false);
                      setQ("");
                    }}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
                  >
                    <Check
                      className={cn(
                        "h-3.5 w-3.5 shrink-0",
                        p.id === value ? "opacity-100" : "opacity-0",
                      )}
                      aria-hidden
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-[12.5px]">
                        {p.name}
                        {p.code && (
                          <span className="num ml-1.5 text-[11px] text-muted-foreground">
                            {p.code}
                          </span>
                        )}
                      </span>
                      {(p.role || p.email) && (
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {[p.role, p.email].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
