import { useState } from "react";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import type { Site } from "@/lib/esg-sites";
import {
  REGION_LABEL,
  TIER_LABEL,
  VEHICLE_TYPE_LABEL,
  fmtNum,
  sumMonths,
  type DataBookMonth,
  type Profile,
  type ProfileDraft,
} from "@/lib/esg-site-monitoring";
import { PanelCard } from "../primitives";

const sel = "h-8 w-full rounded-md border border-input bg-background px-2 text-[12.5px]";

/** Per site: TMPL-ESG project mapping + assumed kWh per vehicle (pre-metering). */
export function ProjectDetails({
  site,
  profile,
  save,
  gridFactor,
}: {
  site: Site;
  profile?: Profile;
  save: (siteId: string, d: ProfileDraft) => Promise<Profile>;
  gridFactor: number;
}) {
  const [open, setOpen] = useState(!profile);
  const [d, setD] = useState<ProfileDraft>(() => ({ ...profile }));
  const [kwh, setKwh] = useState(profile?.assumedKwhPerVehicle?.toString() ?? "");
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<ProfileDraft>) => setD((x) => ({ ...x, ...p }));
  // Accept a unit typed after the number ("10.5 kWh", "5,043").
  const kwhClean = kwh
    .replace(/,/g, "")
    .replace(/\s*kwh\s*$/i, "")
    .trim();
  const kwhN = kwhClean === "" ? undefined : Number(kwhClean);
  const bad = kwhN != null && (Number.isNaN(kwhN) || kwhN <= 0);

  const summary = profile
    ? [
        profile.dataBookCode,
        profile.client,
        profile.segment,
        profile.vehicleType && VEHICLE_TYPE_LABEL[profile.vehicleType],
        profile.state,
        profile.cityTier && TIER_LABEL[profile.cityTier],
        profile.gridRegion && `${REGION_LABEL[profile.gridRegion]} grid`,
      ]
        .filter(Boolean)
        .join(" · ")
    : "Not set — needed for the E-Bus / E-Truck and B2G / B2B splits";

  return (
    <PanelCard>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center gap-2 px-4 py-2.5 text-left text-[12.5px] hover:bg-muted/30"
      >
        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        <span className="font-semibold">Project details</span>
        <span className="text-muted-foreground">{summary}</span>
        <span className="ml-auto text-[11.5px] text-muted-foreground">
          Grid factor {gridFactor} t CO₂/MWh
        </span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-border/50 p-4">
          <div className="grid gap-3 text-[12px] sm:grid-cols-3 lg:grid-cols-4">
            <Field label="Data book code (sheet)">
              <Input
                value={d.dataBookCode ?? ""}
                onChange={(e) => set({ dataBookCode: e.target.value })}
                placeholder="e.g. TMBPL"
                className="h-8 text-[12.5px]"
              />
            </Field>
            <Field label="Segment">
              <select
                className={sel}
                value={d.segment ?? ""}
                onChange={(e) =>
                  set({ segment: (e.target.value || undefined) as ProfileDraft["segment"] })
                }
              >
                <option value="">—</option>
                <option value="B2G">B2G (government)</option>
                <option value="B2B">B2B (business)</option>
              </select>
            </Field>
            <Field label="Vehicle type">
              <select
                className={sel}
                value={d.vehicleType ?? ""}
                onChange={(e) =>
                  set({ vehicleType: (e.target.value || undefined) as ProfileDraft["vehicleType"] })
                }
              >
                <option value="">—</option>
                <option value="e_bus">E-Bus</option>
                <option value="e_truck">E-Truck</option>
              </select>
            </Field>
            <Field label="State">
              <Input
                value={d.state ?? ""}
                onChange={(e) => set({ state: e.target.value })}
                className="h-8 text-[12.5px]"
              />
            </Field>
            <Field label="City tier">
              <select
                className={sel}
                value={d.cityTier ?? ""}
                onChange={(e) =>
                  set({ cityTier: (e.target.value || undefined) as ProfileDraft["cityTier"] })
                }
              >
                <option value="">—</option>
                {Object.entries(TIER_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Grid region">
              <select
                className={sel}
                value={d.gridRegion ?? ""}
                onChange={(e) =>
                  set({ gridRegion: (e.target.value || undefined) as ProfileDraft["gridRegion"] })
                }
              >
                <option value="">—</option>
                {Object.entries(REGION_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Assumed kWh per vehicle / month">
              <Input
                value={kwh}
                inputMode="decimal"
                onChange={(e) => setKwh(e.target.value)}
                placeholder="e.g. 5043 — only before metering"
                aria-invalid={bad}
                className={cn("h-8 text-[12.5px]", bad && "border-destructive")}
              />
            </Field>
            <Field label="Client / authority">
              <Input
                value={d.client ?? ""}
                onChange={(e) => set({ client: e.target.value })}
                placeholder="e.g. MBMT, UMC, Ultratech"
                className="h-8 text-[12.5px]"
              />
            </Field>
            <Field label="Location note">
              <Input
                value={d.locationNote ?? ""}
                onChange={(e) => set({ locationNote: e.target.value })}
                className="h-8 text-[12.5px]"
              />
            </Field>
          </div>
          <p className="text-[11.5px] text-muted-foreground">
            The assumed kWh is used only for months with no metered energy (vehicles × this, shown
            as "est."). The regional grid factor applies only when Factors → grid method is
            regional.
          </p>
          <div className="flex items-center justify-end gap-3">
            {bad && (
              <span className="text-[12px] text-destructive">
                Assumed kWh per vehicle must be a number above 0 (e.g. 5043).
              </span>
            )}
            <Button
              size="sm"
              disabled={busy || bad}
              onClick={async () => {
                setBusy(true);
                try {
                  await save(site.id, {
                    ...d,
                    dataBookCode: d.dataBookCode?.trim() || undefined,
                    assumedKwhPerVehicle: kwhN,
                  });
                  toast.success("Project details saved");
                  setOpen(false);
                } catch (e) {
                  toast.error("Could not save", {
                    description: e instanceof Error ? e.message : String(e),
                  });
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Save details
            </Button>
          </div>
        </div>
      )}
    </PanelCard>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="space-y-1">
      <span className="block text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

/** E-Bus vs E-Truck and B2G vs B2B totals (TMPL-ESG "Charts" / "KPI Bus vs Truck"). */
export function Splits({
  months,
  profiles,
}: {
  months: DataBookMonth[];
  profiles: Map<string, Profile>;
}) {
  const group = (key: (p?: Profile) => string | undefined) => {
    const g = new Map<string, DataBookMonth[]>();
    for (const m of months) {
      const k = key(profiles.get(m.siteId)) ?? "Not set";
      g.set(k, [...(g.get(k) ?? []), m]);
    }
    return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  };
  const blocks = [
    {
      title: "By vehicle type",
      rows: group((p) => (p?.vehicleType ? VEHICLE_TYPE_LABEL[p.vehicleType] : undefined)),
    },
    { title: "By segment", rows: group((p) => p?.segment) },
  ];
  if (months.length === 0) return null;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {blocks.map((b) => (
        <PanelCard key={b.title} className="p-3">
          <p className="mb-1.5 text-[12px] font-semibold">{b.title}</p>
          <table className="w-full text-[12px]">
            <thead className="text-left text-[10.5px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="py-1" />
                <th className="py-1 text-right">Run km</th>
                <th className="py-1 text-right">kWh</th>
                <th className="py-1 text-right">CO₂ avoided t</th>
                <th className="py-1 text-right">CO₂ emitted t (Scope 2)</th>
                <th className="py-1 text-right">Net CO₂ emitted t</th>
              </tr>
            </thead>
            <tbody>
              {b.rows.map(([k, ms]) => {
                const t = sumMonths(ms);
                return (
                  <tr key={k} className="border-t border-border/40">
                    <td
                      className={
                        k === "Not set" ? "py-1 text-muted-foreground" : "py-1 font-medium"
                      }
                    >
                      {k}
                    </td>
                    <td className="num py-1 text-right">{fmtNum(t.runKm)}</td>
                    <td className="num py-1 text-right">{fmtNum(t.energyKwh)}</td>
                    <td className="num py-1 text-right">{fmtNum(t.co2AvoidedT, 1)}</td>
                    <td className="num py-1 text-right">{fmtNum(t.co2EmittedT, 1)}</td>
                    <td className="num py-1 text-right">{fmtNum(t.netCo2EmittedT, 1)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </PanelCard>
      ))}
    </div>
  );
}
