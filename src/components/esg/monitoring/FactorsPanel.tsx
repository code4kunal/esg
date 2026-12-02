import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFactors, useMonitoringSettings, type Factor } from "@/lib/esg-site-monitoring";
import { PanelCard } from "../primitives";
import { LoadError } from "./LoadError";

/** Emission factors behind the data book's calculated figures (Setup-level). */
export function FactorsPanel() {
  const api = useFactors();
  const settings = useMonitoringSettings();
  if (api.error) return <LoadError what="the factors" error={api.error} retry={api.reload} />;
  if (api.loading && api.factors.length === 0)
    return (
      <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  return (
    <PanelCard>
      <div className="flex flex-wrap items-center gap-2 border-b border-border/50 px-3 py-2.5 text-[12.5px]">
        <span className="font-medium">Grid emission factor method</span>
        <select
          value={settings.gridMethod}
          onChange={async (e) => {
            try {
              await settings.save(e.target.value as "all_india" | "regional");
              toast.success("Grid method updated");
            } catch (err) {
              toast.error("Could not save", {
                description: err instanceof Error ? err.message : String(err),
              });
            }
          }}
          aria-label="Grid emission factor method"
          className="h-8 rounded-md border border-input bg-background px-2"
        >
          <option value="all_india">All-India (CEA) — official, default</option>
          <option value="regional">Regional (site's grid region; unofficial proxies)</option>
        </select>
        <span className="text-[11.5px] text-muted-foreground">
          Regional uses each site's grid region from its project details.
        </span>
      </div>
      <table className="w-full text-[12.5px]">
        <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="px-3 py-2">Factor</th>
            <th className="px-3 py-2">Value</th>
            <th className="px-3 py-2">Unit</th>
            <th className="px-3 py-2">Note</th>
            <th className="px-3 py-2">Last changed</th>
          </tr>
        </thead>
        <tbody>
          {api.factors.map((f) => (
            <FactorRow key={f.key} f={f} set={api.set} />
          ))}
        </tbody>
      </table>
      <p className="border-t border-border/50 px-3 py-2 text-[11.5px] text-muted-foreground">
        From the TMPL-ESG data book. A change applies to every month's calculated figures (they are
        not stored).
      </p>
    </PanelCard>
  );
}

function FactorRow({ f, set }: { f: Factor; set: (k: string, v: number) => Promise<void> }) {
  const [v, setV] = useState(String(f.value));
  const [busy, setBusy] = useState(false);
  const n = Number(v);
  const changed = v.trim() !== "" && n !== f.value;
  const bad = Number.isNaN(n) || n <= 0;
  return (
    <tr className="border-t border-border/50">
      <td className="px-3 py-1.5 font-medium">{f.label}</td>
      <td className="px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <Input
            value={v}
            inputMode="decimal"
            onChange={(e) => setV(e.target.value)}
            aria-label={f.label}
            className="h-7 w-[110px] text-[12.5px]"
          />
          {changed && (
            <Button
              size="sm"
              className="h-7 px-2 text-[12px]"
              disabled={busy || bad}
              onClick={async () => {
                setBusy(true);
                try {
                  await set(f.key, n);
                  toast.success(`${f.label} updated`);
                } catch (e) {
                  toast.error("Could not save", {
                    description: e instanceof Error ? e.message : String(e),
                  });
                } finally {
                  setBusy(false);
                }
              }}
            >
              Save
            </Button>
          )}
        </div>
      </td>
      <td className="px-3 py-1.5 text-muted-foreground">{f.unit}</td>
      <td className="px-3 py-1.5 text-muted-foreground">{f.note}</td>
      <td className="px-3 py-1.5 text-muted-foreground">
        {f.updatedByName ? `${f.updatedByName} · ` : ""}
        {f.updatedAt.slice(0, 10)}
      </td>
    </tr>
  );
}
