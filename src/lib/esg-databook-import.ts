/**
 * Reads the TMPL-ESG data book workbook (Inception → Oct-26) in the browser:
 * one sheet per project (TMBPL, TUPL, TEOPL, UCL, SCL, NTSPL, JM BAXI, GTI,
 * JBM Ichalkaranji) with a "Month" header row, and the "Emission Factors"
 * sheet's project mapping (segment, vehicle type, state, tier, grid region).
 *
 * Only the INPUT columns are taken (vehicles, km, kWh, passengers, tonnage,
 * TEUs); diesel saved, CO2, NOx, SO2, PM and trees are recalculated by the
 * system from the factors, so they always follow one set of formulas.
 * Energy written as a formula over a fixed cell (TMBPL "=B6*$C$4", the
 * pre-metering assumption) is imported as ESTIMATED.
 */
import * as XLSX from "xlsx";
import type { ProfileDraft } from "./esg-site-monitoring";

export type ImportMonth = {
  period: string; // YYYY-MM
  vehicleCount?: number;
  runKm?: number;
  energyKwh?: number;
  energyEstimated: boolean;
  passengerCount?: number;
  tonnageMt?: number;
  teuCount?: number;
};

export type ParsedSheet = {
  code: string; // sheet name, e.g. "TMBPL"
  title: string; // row 2, e.g. "Transvolt Mira Bhayandar Private Limited"
  location: string; // row 3 without "Location: "
  months: ImportMonth[];
  /** Pre-metering assumption (kWh per vehicle per month), if the sheet has one. */
  assumedKwhPerVehicle?: number;
  profile?: ProfileDraft;
  warnings: string[];
};

export type ParsedWorkbook = {
  fileName: string;
  sheets: ParsedSheet[];
  gridMethod?: "all_india" | "regional";
};

const norm = (v: unknown) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

function cell(ws: XLSX.WorkSheet, r: number, c: number): XLSX.CellObject | undefined {
  return ws[XLSX.utils.encode_cell({ r, c })];
}

function num(c?: XLSX.CellObject): number | undefined {
  if (!c || c.v == null || c.v === "") return undefined;
  const n = typeof c.v === "number" ? c.v : Number(String(c.v).replace(/,/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function periodOf(c?: XLSX.CellObject): string | null {
  if (!c || c.v == null) return null;
  if (typeof c.v === "number") {
    // Excel serial date (1900 system): days since 1899-12-30, read in UTC.
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(c.v) * 864e5);
    if (Number.isNaN(d.getTime())) return null;
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  if (c.v instanceof Date) {
    return `${c.v.getFullYear()}-${String(c.v.getMonth() + 1).padStart(2, "0")}`;
  }
  const m = /^(\d{4})-(\d{2})/.exec(String(c.v));
  return m ? `${m[1]}-${m[2]}` : null;
}

const TIER: Record<string, ProfileDraft["cityTier"]> = {
  "tier 1": "tier_1",
  "tier 2": "tier_2",
  "tier 3": "tier_3",
};
const REGION: Record<string, ProfileDraft["gridRegion"]> = {
  western: "western",
  "north-eastern": "north_eastern",
  "north eastern": "north_eastern",
};

function readMapping(wb: XLSX.WorkBook): {
  map: Map<string, ProfileDraft>;
  gridMethod?: "all_india" | "regional";
} {
  const map = new Map<string, ProfileDraft>();
  const ws = wb.Sheets["Emission Factors"];
  if (!ws || !ws["!ref"]) return { map };
  const range = XLSX.utils.decode_range(ws["!ref"]);
  let gridMethod: "all_india" | "regional" | undefined;
  let header = -1;
  for (let r = range.s.r; r <= range.e.r; r++) {
    const a = norm(cell(ws, r, 0)?.v);
    if (a === "emission-factor method") {
      gridMethod = norm(cell(ws, r, 1)?.v).startsWith("all-india") ? "all_india" : "regional";
    }
    if (a === "project (sheet)") {
      header = r;
      continue;
    }
    if (header < 0 || r <= header) continue;
    if (!a) break;
    const code = String(cell(ws, r, 0)?.v).trim();
    const seg = String(cell(ws, r, 1)?.v ?? "").trim();
    const vt = norm(cell(ws, r, 2)?.v);
    map.set(code.toLowerCase(), {
      dataBookCode: code,
      segment: seg === "B2B" || seg === "B2G" ? seg : undefined,
      vehicleType: vt === "e-bus" ? "e_bus" : vt === "e-truck" ? "e_truck" : undefined,
      state: String(cell(ws, r, 3)?.v ?? "").trim() || undefined,
      cityTier: TIER[norm(cell(ws, r, 4)?.v)],
      gridRegion:
        REGION[norm(cell(ws, r, 5)?.v)] ?? (norm(cell(ws, r, 5)?.v) ? "other" : undefined),
      locationNote: String(cell(ws, r, 8)?.v ?? "").trim() || undefined,
    });
  }
  return { map, gridMethod };
}

function readSheet(code: string, ws: XLSX.WorkSheet): ParsedSheet | null {
  if (!ws["!ref"]) return null;
  const range = XLSX.utils.decode_range(ws["!ref"]);
  let header = -1;
  for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 10); r++) {
    if (norm(cell(ws, r, 0)?.v) === "month") {
      header = r;
      break;
    }
  }
  if (header < 0) return null;
  const col: Partial<Record<keyof ImportMonth, number>> = {};
  for (let c = 1; c <= range.e.c; c++) {
    const h = norm(cell(ws, header, c)?.v);
    if (!h) continue;
    if (h.startsWith("vehicle") && h.includes("count")) col.vehicleCount ??= c;
    else if (h.startsWith("run")) col.runKm ??= c;
    else if (h.startsWith("energy") && !h.includes("mwh")) col.energyKwh ??= c;
    else if (h.includes("passenger")) col.passengerCount ??= c;
    else if (h.includes("tonnage")) col.tonnageMt ??= c;
    else if (h.includes("teu")) col.teuCount ??= c;
  }
  if (col.runKm == null || col.vehicleCount == null) return null;

  const warnings: string[] = [];
  const months: ImportMonth[] = [];
  const seen = new Set<string>();
  const thisMonth = new Date().toISOString().slice(0, 7);
  for (let r = header + 1; r <= range.e.r; r++) {
    const a = cell(ws, r, 0);
    if (norm(a?.v) === "total") break;
    const period = periodOf(a);
    if (!period) continue;
    if (period > thisMonth) {
      warnings.push(`${period}: future month skipped`);
      continue;
    }
    if (seen.has(period)) {
      warnings.push(`${period}: appears twice — first row kept`);
      continue;
    }
    seen.add(period);
    const get = (k: keyof ImportMonth) => (col[k] != null ? num(cell(ws, r, col[k]!)) : undefined);
    const kwhCell = col.energyKwh != null ? cell(ws, r, col.energyKwh) : undefined;
    const row: ImportMonth = {
      period,
      vehicleCount: get("vehicleCount") != null ? Math.round(get("vehicleCount")!) : undefined,
      runKm: get("runKm"),
      energyKwh: get("energyKwh"),
      // "=B6*$C$4": vehicles × an assumed kWh in a fixed cell → estimated
      energyEstimated: !!kwhCell?.f && /\$[A-Z]+\$\d+/.test(kwhCell.f),
      passengerCount:
        get("passengerCount") != null ? Math.round(get("passengerCount")!) : undefined,
      tonnageMt: get("tonnageMt"),
      teuCount: get("teuCount"),
    };
    // The workbook writes 0 kWh for months not yet metered (UCL Mar-25).
    if (row.energyKwh === 0) {
      row.energyKwh = undefined;
      warnings.push(`${period}: energy 0 — left empty`);
    }
    if (row.runKm == null && row.vehicleCount == null) continue;
    months.push(row);
  }

  let assumed: number | undefined;
  for (let r = range.s.r; r < header; r++) {
    if (norm(cell(ws, r, 0)?.v).startsWith("assumption")) {
      for (let c = 1; c <= range.e.c; c++) {
        const n = num(cell(ws, r, c));
        if (n != null && n > 0) {
          assumed = n;
          break;
        }
      }
    }
  }

  return {
    code,
    title: String(cell(ws, 1, 0)?.v ?? code).trim(),
    location: String(cell(ws, 2, 0)?.v ?? "")
      .replace(/^location:\s*/i, "")
      .trim(),
    months,
    assumedKwhPerVehicle: assumed,
    warnings,
  };
}

export async function parseDataBook(file: File): Promise<ParsedWorkbook> {
  const wb = XLSX.read(await file.arrayBuffer(), { cellFormula: true });
  const { map, gridMethod } = readMapping(wb);
  const sheets: ParsedSheet[] = [];
  for (const name of wb.SheetNames) {
    // With a project mapping, only the mapped project sheets are data books.
    if (map.size && !map.has(name.toLowerCase())) continue;
    const s = readSheet(name, wb.Sheets[name]);
    if (!s || s.months.length === 0) continue;
    const profile = map.get(name.toLowerCase());
    // The sheet's pre-metering assumption is NOT copied into the project
    // details: those months already carry their (estimated) kWh, and copying
    // it would estimate any future month left without metered energy.
    s.profile = profile ?? { dataBookCode: name };
    sheets.push(s);
  }
  return { fileName: file.name, sheets, gridMethod };
}
