import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  REGION_LABEL,
  TIER_LABEL,
  VEHICLE_TYPE_LABEL,
  fmtNum,
  periodLabel,
  type DataBookMonth,
} from "@/lib/esg-site-monitoring";
import type { SiteRow } from "./overview-data";

/** "Details" of one project from the comparison table (earlier module's drawer). */
export function ProjectDrawer({
  row,
  months,
  onClose,
}: {
  row: SiteRow | null;
  months: DataBookMonth[];
  onClose: () => void;
}) {
  const ms = [...months].sort((a, b) => b.period.localeCompare(a.period));
  const p = row?.profile;
  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-[720px]">
        {row && (
          <>
            <SheetHeader className="space-y-1 text-left">
              <SheetTitle className="text-[18px]">{row.site.name}</SheetTitle>
              <SheetDescription>
                {[
                  row.site.companyName,
                  p?.client,
                  p?.vehicleType && VEHICLE_TYPE_LABEL[p.vehicleType],
                  p?.segment,
                  p?.state,
                  p?.cityTier && TIER_LABEL[p.cityTier],
                  p?.gridRegion && `${REGION_LABEL[p.gridRegion]} grid`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </SheetDescription>
            </SheetHeader>
            <div className="mt-4 grid grid-cols-2 gap-3 text-[12.5px] sm:grid-cols-4">
              {(
                [
                  ["Active vehicles", fmtNum(row.latestVehicles)],
                  ["Distance", `${fmtNum(row.km)} km`],
                  ["Energy", row.kwh ? `${fmtNum(row.kwh)} kWh` : "No energy data"],
                  ["kWh/km", row.kwhPerKm != null ? row.kwhPerKm.toFixed(2) : "—"],
                  ["CO₂ avoided", `${fmtNum(row.co2, 1)} t`],
                  ["Passengers", row.passengers ? fmtNum(row.passengers) : "—"],
                  ["Months reported", String(row.months)],
                  ["Period", row.first ? `${row.first} – ${row.last}` : "—"],
                ] as const
              ).map(([l, v]) => (
                <div key={l} className="rounded-lg border border-border/60 p-2.5">
                  <p className="text-[11px] text-muted-foreground">{l}</p>
                  <p className="font-semibold num">{v}</p>
                </div>
              ))}
            </div>
            <table className="mt-4 w-full text-[12px]">
              <thead className="bg-muted/40 text-left text-[10.5px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-2 py-1.5">Month</th>
                  <th className="px-2 py-1.5 text-right">Vehicles</th>
                  <th className="px-2 py-1.5 text-right">km</th>
                  <th className="px-2 py-1.5 text-right">kWh</th>
                  <th className="px-2 py-1.5 text-right">kWh/km</th>
                  <th className="px-2 py-1.5 text-right">CO₂ t</th>
                  <th className="px-2 py-1.5">Source</th>
                </tr>
              </thead>
              <tbody>
                {ms.map((m) => {
                  const kwh = m.derived.energyKwhUsed;
                  return (
                    <tr key={m.id} className="border-t border-border/50">
                      <td className="px-2 py-1">{periodLabel(m.period)}</td>
                      <td className="num px-2 py-1 text-right">{fmtNum(m.vehicleCount)}</td>
                      <td className="num px-2 py-1 text-right">{fmtNum(m.runKm)}</td>
                      <td className="num px-2 py-1 text-right">
                        {fmtNum(kwh)}
                        {m.derived.energyEstimated && (
                          <span className="ml-1 text-[10px] text-warning">est.</span>
                        )}
                      </td>
                      <td className="num px-2 py-1 text-right">
                        {kwh && m.runKm ? (kwh / m.runKm).toFixed(2) : "—"}
                      </td>
                      <td className="num px-2 py-1 text-right">
                        {fmtNum(m.derived.co2AvoidedT, 2)}
                      </td>
                      <td className="px-2 py-1 text-muted-foreground">
                        {m.source === "import" ? "Workbook" : "Data portal"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
