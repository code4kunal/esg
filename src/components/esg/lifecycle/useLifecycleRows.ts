import { useMemo } from "react";
import {
  deriveLifecycle,
  useLifecycles,
  type LifecycleView,
  type SiteLifecycle,
} from "@/lib/esg-lifecycle";
import type { Site } from "@/lib/esg-sites";
import { useEsg } from "../primitives";

export type LifecycleRow = {
  site: Site;
  type: string;
  data: SiteLifecycle;
  view: LifecycleView;
};

/**
 * Every active site joined with its lifecycle and the derived view (current
 * step, days, overdue). Shared by Lifecycle, Tasks → Lifecycle steps and Home.
 */
export function useLifecycleRows() {
  const { sites } = useEsg();
  const lc = useLifecycles();

  const rows = useMemo<LifecycleRow[]>(() => {
    const typeById = new Map(
      sites.state.siteTypes.map((t) => [t.id, t.key ?? t.label.toLowerCase()]),
    );
    return sites.state.sites
      .filter((s) => s.active && lc.bySite.has(s.id))
      .map((s) => {
        const data = lc.bySite.get(s.id)!;
        const type = data.siteTypeKey ?? typeById.get(s.siteTypeId) ?? "brownfield";
        return { site: s, type, data, view: deriveLifecycle(data, type, s.onboardedOn) };
      });
  }, [sites.state.sites, sites.state.siteTypes, lc.bySite]);

  return { ...lc, rows };
}
