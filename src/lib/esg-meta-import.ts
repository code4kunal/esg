/**
 * Monitoring → Import: read one site's META DATA Environment / META DATA Social
 * workbook (the templates the sites fill in) into data book months, register
 * rows, an OHS inspection and the annual SE tracker.
 *
 * Sheets and columns are found by their header text, not by position, so a
 * sheet with an extra or moved column still reads. Unknown sheets are ignored.
 * Each sheet reports how many rows it read and what it could not read.
 */
import * as XLSX from "xlsx";
import { esgApi } from "./esg-api";
import type { RegisterKey } from "./esg-site-monitoring";

export type MetaKind = "environment" | "social";

export type MetaMonth = {
  period: string;
  vehicleCount?: number;
  runKm?: number;
  energyKwh?: number;
  waterLitres?: number;
  drinkingWaterLitres?: number;
  drinkingPeople?: number;
  washWaterLitres?: number;
  recycledWaterLitres?: number;
};

export type MetaEvent = {
  register: RegisterKey;
  eventDate: string;
  category: string;
  description?: string;
  quantity?: number;
  unit?: string;
  person?: string;
  actionTaken?: string;
  details?: Record<string, string>;
  nextDue?: string;
  status?: "open" | "closed";
  closedOn?: string;
};

export type MetaChecklistItem = {
  key: string;
  label: string;
  category: string;
  result: "yes" | "no" | "na";
  remark?: string;
  risk?: "low" | "medium" | "high";
  correctiveAction?: string;
};

export type MetaSePlan = { activity: string; plannedMonths: number[]; doneMonths: number[] };

export type SheetReport = {
  sheet: string;
  target: string;
  rows: number;
  warnings: string[];
};

export type ParsedMeta = {
  kind: MetaKind;
  fileName: string;
  months: MetaMonth[];
  events: MetaEvent[];
  /** OHS sheet — the inspection date is not in the sheet; the user picks it. */
  ohs: { checklist: MetaChecklistItem[]; inspectorName?: string } | null;
  sePlan: MetaSePlan[];
  sheets: SheetReport[];
  /** Sheets in the file that are not part of the template. */
  ignored: string[];
};

export type ImportCounts = {
  monthsAdded: number;
  monthsUpdated: number;
  monthsSkipped: number;
  eventsAdded: number;
  eventsSkipped: number;
  inspections: number;
  findings: number;
  sePlanRows: number;
  byRegister: Record<string, number>;
  notes: string[];
};

export type ImportLogEntry = {
  id: string;
  siteId: string;
  siteName?: string | null;
  companyName?: string | null;
  kind: MetaKind | "databook";
  fileName: string;
  hasFile: boolean;
  counts: Partial<ImportCounts>;
  importedByName: string;
  createdAt: string;
  undoneAt?: string | null;
  undoneByName?: string | null;
  undoNote?: string | null;
};

export const TEMPLATE_URL: Record<MetaKind, string> = {
  environment: "/templates/META DATA Environment.xlsx",
  social: "/templates/META DATA Social.xlsx",
};

/* ------------------------------- cell helpers ------------------------------ */

type Row = unknown[];
const norm = (v: unknown) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
const str = (v: unknown): string | undefined => {
  if (v == null) return undefined;
  if (v instanceof Date) return isoDate(v);
  const s = String(v).replace(/\s+/g, " ").trim();
  return s ? s : undefined;
};
const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function num(v: unknown): number | undefined {
  if (v == null || v === "") return undefined;
  // figures are never negative: a negative cell is left out, not sent
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : undefined;
  const m = String(v)
    .replace(/,/g, "")
    .match(/-?\d+(\.\d+)?/);
  if (!m) return undefined;
  const n = Number(m[0]);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A date cell → YYYY-MM-DD (Excel date, serial, dd-mm-yyyy, yyyy-mm-dd, 5 Apr 2025). */
export function toDate(v: unknown): string | undefined {
  if (v == null || v === "") return undefined;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : isoDate(v);
  if (typeof v === "number") {
    if (v < 20000 || v > 80000) return undefined;
    const p = XLSX.SSF.parse_date_code(v);
    return p ? `${p.y}-${pad(p.m)}-${pad(p.d)}` : undefined;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) return valid(year(+m[3]), +m[2], +m[1]);
  m = s.match(/^(\d{1,2})[\s-]*([a-z]{3})[a-z]*[\s,-]*(\d{2,4})/i);
  if (m) {
    const mo = MONTHS.indexOf(m[2].toLowerCase()) + 1;
    if (mo) return valid(year(+m[3]), mo, +m[1]);
  }
  return undefined;
}
/** The time part of a date-time cell ("14:30"), if it has one. */
function timeOf(v: unknown): string | undefined {
  if (typeof v === "number") {
    const p = XLSX.SSF.parse_date_code(v);
    return p && (p.H || p.M) ? `${pad(p.H)}:${pad(p.M)}` : undefined;
  }
  return String(v ?? "").match(/\d{1,2}:\d{2}/)?.[0];
}
const year = (y: number) => (y < 100 ? 2000 + y : y);
function valid(y: number, m: number, d: number): string | undefined {
  if (m < 1 || m > 12 || d < 1 || y < 2000 || y > 2100) return undefined;
  // 31/02 or 31/04 is not a date (the backend would refuse the whole file)
  if (d > new Date(y, m, 0).getDate()) return undefined;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** A month cell → YYYY-MM (a date, "Apr-25", "April 2025", "04/2025", "2025-04"). */
export function toPeriod(v: unknown): string | undefined {
  if (v == null || v === "") return undefined;
  if (typeof v === "string") {
    const s = v.trim();
    let m = s.match(/^([a-z]{3})[a-z]*[\s'’,-]*(\d{2,4})$/i);
    if (m) {
      const mo = MONTHS.indexOf(m[1].toLowerCase()) + 1;
      if (mo) return `${year(+m[2])}-${pad(mo)}`;
    }
    m = s.match(/^(\d{1,2})[-/.](\d{4})$/);
    if (m && +m[1] >= 1 && +m[1] <= 12) return `${m[2]}-${pad(+m[1])}`;
    m = s.match(/^(\d{4})[-/.](\d{1,2})$/);
    if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[1]}-${pad(+m[2])}`;
  }
  return toDate(v)?.slice(0, 7);
}

/* ------------------------------- sheet reader ------------------------------ */

type Col = { key: string; match: (h: string) => boolean };
const has =
  (...words: string[]) =>
  (h: string) =>
    words.every((w) => h.includes(w));

/**
 * Find the header row (first 8 rows) with the most matching columns, map each
 * column key to its index, and return the data rows under it.
 */
function readTable(rows: Row[], cols: Col[], minHits = 2, startCol = 0, endCol = 999) {
  let best = { at: -1, map: {} as Record<string, number>, hits: 0 };
  for (let r = 0; r < Math.min(rows.length, 8); r++) {
    const map: Record<string, number> = {};
    const row = rows[r] ?? [];
    for (let c = startCol; c < Math.min(row.length, endCol); c++) {
      const h = norm(row[c]);
      if (!h) continue;
      const col = cols.find((x) => !(x.key in map) && x.match(h));
      if (col) map[col.key] = c;
    }
    const hits = Object.keys(map).length;
    if (hits > best.hits) best = { at: r, map, hits };
  }
  if (best.hits < minHits) return null;
  const data: Record<string, unknown>[] = [];
  for (let r = best.at + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const o: Record<string, unknown> = {};
    let any = false;
    for (const [k, c] of Object.entries(best.map)) {
      const v = row[c];
      o[k] = v;
      if (k !== "sr" && v != null && String(v).trim() !== "") any = true;
    }
    if (any) data.push({ ...o, _row: r + 1 });
  }
  return { map: best.map, data };
}

const pick = (text: string, rules: [RegExp, string][], fallback: string) =>
  rules.find(([re]) => re.test(text))?.[1] ?? fallback;

/* --------------------------------- mapping --------------------------------- */

const HAZ_51: [RegExp, string][] = [
  [/brake/i, "Used brake fluid (5.1)"],
  [/coolant|glycol/i, "Spent coolant / glycol (5.1)"],
  [/grease/i, "Grease (5.1)"],
  [/diesel/i, "Diesel (5.1)"],
  [/thinner|chemical|solvent/i, "Thinner / chemical (5.1)"],
  [/oil/i, "Used engine / gear / hydraulic oil (5.1)"],
];
const HAZ_52: [RegExp, string][] = [
  [/ppe|glove|mask/i, "Used PPE (5.2)"],
  [/filter/i, "Used oil filter cartridges (5.2)"],
  [/sludge|degreas/i, "Chemical degreaser sludge (5.2)"],
  [/greas/i, "Greasing cloths (5.2)"],
  [/rag|cloth|cotton/i, "Oil-contaminated cotton rags (5.2)"],
];
const DRY: [RegExp, string][] = [
  [/plastic|film|bottle|wrap/i, "Dry — plastic (films, bottles, wraps)"],
  [/card|paper|carton|packag/i, "Dry — cardboard & packaging paper"],
  [/metal|iron|steel|fastener|scrap/i, "Dry — scrap metal & fasteners"],
  [/rubber|tyre|tire/i, "Dry — rubber / worn tyres"],
  [/glass|cullet/i, "Dry — glass bottles & cullet"],
  [/electric|wire|cable/i, "Dry — non-hazardous electrical scrap"],
  [/bandage|medic|sanitary/i, "Domestic hazardous — bandage, medicine"],
];
const WET: [RegExp, string][] = [
  [/bandage|medic|sanitary/i, "Domestic hazardous — bandage, medicine"],
  [/food|canteen|kitchen|tea|peel|veg/i, "Wet — canteen food scraps"],
  [/leaf|leaves|garden|horti|prun|grass/i, "Wet — horticulture leaves & prunings"],
  [/compost/i, "Wet — composted organic matter"],
];
const MATERIAL: [RegExp, string][] = [
  [/brake/i, "Brake fluid"],
  [/coolant/i, "Coolant"],
  [/grease/i, "Grease"],
  [/electrolyte|acid/i, "Battery electrolyte"],
  [/degreas/i, "Degreaser"],
  [/thinner|chemical|solvent/i, "Chemical / thinner"],
  [/oil/i, "Oil"],
];
const GRIEVANCE: [RegExp, string][] = [
  [/wage|salary|pay|bonus|pf|esic|deduct/i, "Wages / payment"],
  [/hour|overtime|shift|duty/i, "Working hours"],
  [/safety|ppe|injur|accident/i, "Safety"],
  [/harass|behav|abuse|misbehav|discrimin/i, "Behaviour / harassment"],
  [/leave|holiday|off/i, "Leave"],
  [/communit|villag|neighbo/i, "Community"],
  [/toilet|water|canteen|food|rest|facility|amenit|uniform|light|fan/i, "Facilities / amenities"],
];
const INCIDENT: [RegExp, string][] = [
  [/near/i, "Near miss"],
  [/dangerous/i, "Dangerous occurrence"],
  [/lost time|lti/i, "Lost time injury"],
  [/fire/i, "Fire"],
  [/spill|leak/i, "Spill"],
  [/property|damage/i, "Property damage"],
  [/accident/i, "Accident"],
];
const PPE: [RegExp, string][] = [
  [/insulat|hv|electric/i, "Insulated gloves (HV)"],
  [/helmet/i, "Helmet"],
  [/shoe|boot/i, "Safety shoes"],
  [/glove/i, "Gloves"],
  [/reflect|jacket|vest/i, "Reflective jacket"],
  [/goggle|glass/i, "Goggles"],
  [/ear/i, "Ear plugs"],
];
const AID: [RegExp, string][] = [
  [/hospital|refer/i, "Referred to hospital"],
  [/burn/i, "Burn care"],
  [/eye/i, "Eye wash"],
  [/dress|bandage|plaster|cotton|wound/i, "Dressing"],
  [/medic|tablet|ointment|spray/i, "Medicine"],
];
const EXT: [RegExp, string][] = [
  [/abc|dcp|powder/i, "ABC"],
  [/co2|co₂|carbon/i, "CO2"],
  [/foam|afff/i, "Foam"],
  [/water/i, "Water"],
  [/clean|agent|hfc|fe-?36/i, "Clean agent"],
];

const join = (...xs: (string | undefined)[]) => xs.filter(Boolean).join(" · ") || undefined;
const detailsOf = (o: Record<string, string | undefined>) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v)) as Record<string, string>;
const isClosed = (v: unknown) => /clos|resolv|done|yes/i.test(String(v ?? ""));

/* ------------------------------ Environment -------------------------------- */

function parseEnvironment(wb: XLSX.WorkBook, out: ParsedMeta) {
  const months = new Map<string, MetaMonth>();
  const month = (p: string) => {
    let m = months.get(p);
    if (!m) months.set(p, (m = { period: p }));
    return m;
  };
  const add = (m: MetaMonth, k: keyof MetaMonth, v?: number) => {
    if (v == null) return;
    (m as Record<string, unknown>)[k] = ((m[k] as number | undefined) ?? 0) + v;
  };

  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<Row>(wb.Sheets[name], {
      header: 1,
      raw: true,
      defval: null,
    });
    const n = norm(name);
    const rep: SheetReport = { sheet: name, target: "", rows: 0, warnings: [] };
    const badDate = (r: Record<string, unknown>, what = "date") =>
      rep.warnings.push(`Row ${r._row}: no readable ${what} — skipped`);

    if (n === "summary") continue;
    if (n === "vehicle data") {
      rep.target = "Data book — vehicles, km, kWh";
      const t = readTable(rows, [
        { key: "month", match: has("month") },
        { key: "count", match: has("vehicle", "count") },
        { key: "km", match: (h) => h.includes("run") || h.includes("km") },
        { key: "kwh", match: (h) => h.includes("kwh") || h.includes("energy") },
      ]);
      for (const r of t?.data ?? []) {
        const p = toPeriod(r.month);
        if (!p) {
          badDate(r, "month");
          continue;
        }
        const m = month(p);
        const c = num(r.count);
        if (c != null) m.vehicleCount = Math.round(c);
        add(m, "runKm", num(r.km));
        add(m, "energyKwh", num(r.kwh));
        rep.rows++;
      }
    } else if (n === "drinking water") {
      rep.target = "Data book — drinking water";
      const t = readTable(rows, [
        { key: "date", match: (h) => h.includes("month") || h.includes("date") },
        { key: "people", match: has("people") },
        { key: "qty", match: (h) => h.includes("qty") || h.includes("litre") },
      ]);
      for (const r of t?.data ?? []) {
        const p = toPeriod(r.date);
        if (!p) {
          badDate(r);
          continue;
        }
        const m = month(p);
        const ppl = num(r.people);
        if (ppl != null) m.drinkingPeople = Math.max(m.drinkingPeople ?? 0, Math.round(ppl));
        add(m, "drinkingWaterLitres", num(r.qty));
        rep.rows++;
      }
    } else if (n === "water consumption") {
      rep.target = "Data book — water consumed (bill)";
      const t = readTable(rows, [
        { key: "month", match: (h) => h.includes("month") || h.includes("date") },
        { key: "bill", match: has("bill") },
        { key: "qty", match: (h) => h.includes("consum") || h.includes("litre") },
      ]);
      for (const r of t?.data ?? []) {
        const p = toPeriod(r.month);
        if (!p) {
          badDate(r, "month");
          continue;
        }
        add(month(p), "waterLitres", num(r.qty));
        rep.rows++;
      }
    } else if (n === "waste water") {
      rep.target = "Data book — washing / recycled water (summed per month)";
      const t = readTable(rows, [
        { key: "date", match: (h) => h.includes("date") || h.includes("month") },
        { key: "fresh", match: (h) => h.includes("fresh") || h.includes("washing") },
        { key: "recycled", match: has("recycl") },
      ]);
      for (const r of t?.data ?? []) {
        const p = toPeriod(r.date);
        if (!p) {
          badDate(r);
          continue;
        }
        const m = month(p);
        add(m, "washWaterLitres", num(r.fresh));
        add(m, "recycledWaterLitres", num(r.recycled));
        rep.rows++;
      }
    } else if (n === "dry waste" || n === "wet waste") {
      const wet = n === "wet waste";
      rep.target = "Register — solid waste";
      const tables = [
        readTable(
          rows,
          [
            { key: "sr", match: has("sr") },
            { key: "date", match: has("date") },
            { key: "type", match: has("waste type") },
            { key: "qty", match: has("qty") },
          ],
          2,
          0,
          5,
        ),
      ];
      // Dry Waste has a second table on the right for plastic (F–I).
      if (!wet)
        tables.push(
          readTable(
            rows,
            [
              { key: "sr", match: has("sr") },
              { key: "date", match: has("date") },
              { key: "type", match: has("plastic") },
              { key: "qty", match: has("qty") },
            ],
            2,
            5,
          ),
        );
      tables.forEach((t, i) => {
        for (const r of t?.data ?? []) {
          const d = toDate(r.date);
          if (!d) {
            badDate(r);
            continue;
          }
          const text = str(r.type) ?? (i === 1 ? "plastic" : "");
          const category =
            i === 1
              ? "Dry — plastic (films, bottles, wraps)"
              : pick(
                  text,
                  wet ? WET : DRY,
                  wet ? "Wet — mixed biodegradable" : "Dry — mixed recyclables",
                );
          out.events.push({
            register: "solid_waste",
            eventDate: d,
            category,
            quantity: num(r.qty),
            unit: "kg",
            description:
              i === 1 ? (str(r.type) ? `Plastic: ${str(r.type)}` : undefined) : str(r.type),
          });
          rep.rows++;
        }
      });
    } else if (n === "5.1" || n === "5.2" || n === "33.3") {
      rep.target = "Register — hazardous waste";
      const t = readTable(rows, [
        { key: "date", match: has("date") },
        { key: "vehicle", match: has("vehicle") },
        { key: "snag", match: (h) => h.includes("snag") || h.includes("complaint") },
        { key: "waste", match: (h) => h === "waste" || h.startsWith("waste") },
        { key: "qty", match: has("qty") },
      ]);
      const unit = n === "5.2" ? "kg" : "L";
      for (const r of t?.data ?? []) {
        const d = toDate(r.date);
        if (!d) {
          badDate(r);
          continue;
        }
        const w = str(r.waste) ?? "";
        const category =
          n === "33.3"
            ? "Discarded containers / barrels (33.3)"
            : pick(w, n === "5.1" ? HAZ_51 : HAZ_52, w ? `${w} (${n})` : `Hazardous waste (${n})`);
        out.events.push({
          register: "hazardous_waste",
          eventDate: d,
          category: category.slice(0, 200),
          quantity: num(r.qty),
          unit,
          person: str(r.vehicle),
          description: join(str(r.snag), n === "33.3" ? w : undefined),
        });
        rep.rows++;
      }
    } else if (n === "hazardous") {
      rep.target = "Register — hazardous material used";
      const t = readTable(rows, [
        { key: "date", match: has("date") },
        { key: "vehicle", match: has("vehicle") },
        { key: "purpose", match: has("purpose") },
        { key: "material", match: has("material") },
        { key: "qty", match: has("qty") },
      ]);
      for (const r of t?.data ?? []) {
        const d = toDate(r.date);
        if (!d) {
          badDate(r);
          continue;
        }
        const mat = str(r.material) ?? "";
        out.events.push({
          register: "hazardous_material",
          eventDate: d,
          category: pick(mat, MATERIAL, mat || "Other").slice(0, 200),
          quantity: num(r.qty),
          unit: "kg",
          person: str(r.vehicle),
          description: str(r.purpose),
        });
        rep.rows++;
      }
    } else {
      out.ignored.push(name);
      continue;
    }
    out.sheets.push(rep);
  }
  out.months = [...months.values()].sort((a, b) => a.period.localeCompare(b.period));
}

/* --------------------------------- Social ---------------------------------- */

function parseSocial(wb: XLSX.WorkBook, out: ParsedMeta) {
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<Row>(wb.Sheets[name], {
      header: 1,
      raw: true,
      defval: null,
    });
    const n = norm(name);
    const rep: SheetReport = { sheet: name, target: "", rows: 0, warnings: [] };
    const badDate = (r: Record<string, unknown>) =>
      rep.warnings.push(`Row ${r._row}: no readable date — skipped`);

    if (n.includes("grievance tracker") && !n.includes("stakeholder")) {
      rep.target = "Register — grievance tracker";
      const t = readTable(rows, [
        { key: "sr", match: has("s-no") },
        { key: "date", match: has("date") },
        { key: "empId", match: has("emp-id") },
        { key: "empName", match: has("emp-name") },
        { key: "empStatus", match: has("status") },
        { key: "channel", match: has("came through") },
        { key: "nature", match: has("nature") },
        { key: "dept", match: has("department") },
        {
          key: "resolution",
          match: (h) => h.includes("clarification") || h.includes("resolution"),
        },
        { key: "resolved", match: has("resolved") },
      ]);
      for (const r of t?.data ?? []) {
        const d = toDate(r.date);
        if (!d) {
          badDate(r);
          continue;
        }
        const nature = str(r.nature) ?? "";
        const st = str(r.empStatus) ?? "";
        const closed = isClosed(r.resolved) && !/open/i.test(String(r.resolved));
        out.events.push({
          register: "grievance",
          eventDate: d,
          category: pick(nature, GRIEVANCE, "Other"),
          description: nature || undefined,
          person: join(str(r.empName), str(r.empId) && `ID ${str(r.empId)}`),
          actionTaken: str(r.resolution),
          status: closed ? "closed" : "open",
          details: detailsOf({
            employeeStatus: /contract/i.test(st)
              ? "Contract"
              : /company|roll|perm/i.test(st)
                ? "Company roll"
                : st || undefined,
            channel: str(r.channel),
            department: str(r.dept),
          }),
        });
        rep.rows++;
      }
    } else if (n.startsWith("accident")) {
      rep.target = "Register — accident & incident";
      const t = readTable(rows, [
        { key: "sr", match: has("sr") },
        { key: "date", match: has("date") },
        { key: "location", match: has("location") },
        { key: "type", match: (h) => h.startsWith("type") },
        { key: "details", match: (h) => h.includes("details") || h.includes("description") },
        { key: "persons", match: (h) => h.includes("injured") || h.includes("involved") },
        { key: "injury", match: has("nature of injury") },
        { key: "immediate", match: has("immediate") },
        { key: "reportedBy", match: has("reported") },
        { key: "remarks", match: has("remarks") },
        { key: "capa", match: (h) => h.includes("capa") || h.includes("corrective") },
        { key: "closure", match: has("closure") },
      ]);
      for (const r of t?.data ?? []) {
        const d = toDate(r.date);
        if (!d) {
          badDate(r);
          continue;
        }
        const type = str(r.type) ?? "";
        const closedOn = toDate(r.closure);
        const time = timeOf(r.date);
        out.events.push({
          register: "incident",
          eventDate: d,
          category: pick(type, INCIDENT, type || "Accident").slice(0, 200),
          description: str(r.details),
          person: str(r.persons),
          actionTaken: str(r.capa),
          status: closedOn ? "closed" : "open",
          closedOn,
          details: detailsOf({
            time,
            location: str(r.location),
            injury: str(r.injury),
            immediateAction: str(r.immediate),
            reportedBy: str(r.reportedBy),
            remarks: str(r.remarks),
          }),
        });
        rep.rows++;
      }
    } else if (n.startsWith("ppe")) {
      rep.target = "Register — PPE";
      const t = readTable(rows, [
        { key: "sr", match: has("sr") },
        { key: "date", match: has("date") },
        { key: "name", match: has("employee name") },
        { key: "id", match: has("emp id") },
        { key: "designation", match: has("designation") },
        { key: "dept", match: (h) => h.includes("contractor") || h.includes("department") },
        { key: "type", match: has("type of ppe") },
        { key: "qty", match: has("quantity") },
        { key: "condition", match: has("condition") },
        { key: "issuedBy", match: has("issued by") },
        { key: "remarks", match: has("remarks") },
      ]);
      for (const r of t?.data ?? []) {
        const d = toDate(r.date);
        if (!d) {
          badDate(r);
          continue;
        }
        const type = str(r.type) ?? "";
        const cond = str(r.condition) ?? "";
        out.events.push({
          register: "ppe",
          eventDate: d,
          category: pick(type, PPE, type || "PPE").slice(0, 200),
          quantity: num(r.qty),
          unit: "nos",
          person: join(str(r.name), str(r.id) && `ID ${str(r.id)}`),
          description: str(r.remarks),
          details: detailsOf({
            designation: str(r.designation),
            department: str(r.dept),
            condition: /used/i.test(cond) ? "Used" : /new/i.test(cond) ? "New" : cond || undefined,
            issuedBy: str(r.issuedBy),
          }),
        });
        rep.rows++;
      }
    } else if (n.startsWith("first aid")) {
      rep.target = "Register — first aid";
      const t = readTable(rows, [
        { key: "sr", match: has("sr") },
        { key: "date", match: has("date") },
        { key: "name", match: has("employee name") },
        { key: "id", match: has("emp id") },
        { key: "designation", match: has("designation") },
        { key: "dept", match: (h) => h.includes("contractor") || h.includes("department") },
        { key: "injury", match: has("injury") },
        { key: "aid", match: has("type of aid") },
        { key: "materials", match: has("materials") },
        { key: "issuedBy", match: has("issued by") },
        { key: "remarks", match: has("remarks") },
      ]);
      for (const r of t?.data ?? []) {
        const d = toDate(r.date);
        if (!d) {
          badDate(r);
          continue;
        }
        const aid = str(r.aid) ?? "";
        out.events.push({
          register: "first_aid",
          eventDate: d,
          category: pick(aid, AID, aid || "Dressing").slice(0, 200),
          person: join(str(r.name), str(r.id) && `ID ${str(r.id)}`),
          description: join(str(r.injury), str(r.remarks)),
          details: detailsOf({
            designation: str(r.designation),
            department: str(r.dept),
            materials: str(r.materials),
            issuedBy: str(r.issuedBy),
          }),
        });
        rep.rows++;
      }
    } else if (n.startsWith("fire extinguisher")) {
      rep.target = "Register — fire extinguisher checks";
      const t = readTable(rows, [
        { key: "sr", match: has("sr") },
        { key: "location", match: has("location") },
        { key: "type", match: has("extinguisher type") },
        { key: "capacity", match: has("capacity") },
        { key: "make", match: has("make") },
        { key: "pin", match: has("pin") },
        { key: "physical", match: has("physical") },
        { key: "hose", match: has("hose") },
        { key: "mounting", match: has("mounting") },
        { key: "lastRefill", match: has("last refill") },
        { key: "nextDue", match: has("next due") },
        { key: "inspected", match: has("inspection date") },
        { key: "by", match: has("inspected by") },
        { key: "remarks", match: has("remarks") },
      ]);
      const ok = (v: unknown) => {
        const s = str(v);
        return s ? (/not|damag|no\b/i.test(s) ? "Not OK" : "OK") : undefined;
      };
      for (const r of t?.data ?? []) {
        const d = toDate(r.inspected);
        if (!d) {
          rep.warnings.push(`Row ${r._row}: no inspection date — skipped`);
          continue;
        }
        const type = str(r.type) ?? "";
        out.events.push({
          register: "fire_extinguisher",
          eventDate: d,
          category: pick(type, EXT, type || "ABC").slice(0, 200),
          person: str(r.location),
          description: join(str(r.by) && `Inspected by ${str(r.by)}`, str(r.remarks)),
          nextDue: toDate(r.nextDue),
          details: detailsOf({
            capacity: str(r.capacity),
            makeId: str(r.make),
            pinSeal: ok(r.pin),
            condition: str(r.physical)
              ? /damag/i.test(String(r.physical))
                ? "Damaged"
                : "OK"
              : undefined,
            hose: ok(r.hose),
            mounting: ok(r.mounting),
            lastRefill: toDate(r.lastRefill) ?? str(r.lastRefill),
          }),
        });
        rep.rows++;
      }
    } else if (n.startsWith("stakeholder engagement")) {
      rep.target = "Register — stakeholder engagement";
      const t = readTable(rows, [
        { key: "date", match: has("date of grievance") },
        { key: "name", match: has("name of aggrieved") },
        { key: "mode", match: has("mode") },
        { key: "details", match: has("details of grievance") },
        { key: "recordedBy", match: has("recording") },
        { key: "action", match: has("details of action") },
        { key: "communicatedOn", match: has("date of action") },
        { key: "remarks", match: has("remarks") },
      ]);
      for (const r of t?.data ?? []) {
        const d = toDate(r.date);
        if (!d) {
          if (str(r.name) || str(r.details)) badDate(r);
          continue;
        }
        const mode = str(r.mode) ?? "";
        out.events.push({
          register: "stakeholder",
          eventDate: d,
          category: "Grievance from community",
          person: str(r.name),
          description: join(str(r.details), str(r.remarks)),
          actionTaken: str(r.action),
          details: detailsOf({
            mode: pick(
              mode,
              [
                [/person|visit|face/i, "In person"],
                [/phone|call/i, "Phone"],
                [/mail/i, "Email"],
                [/letter|written/i, "Letter"],
                [/meeting/i, "Meeting"],
              ],
              mode || "",
            ),
            recordedBy: str(r.recordedBy),
            communicatedOn: toDate(r.communicatedOn) ?? str(r.communicatedOn),
          }),
        });
        rep.rows++;
      }
    } else if (n.startsWith("annual se")) {
      rep.target = "Annual SE tracker (pick the FY below)";
      const head = (rows[0] ?? []).map(norm);
      const colOf = (mon: string, kind: "p" | "c") =>
        head.findIndex((h) => h.startsWith(mon) && h.includes(`(${kind})`));
      const mark = (v: unknown) =>
        v != null && /^(?!\s*(0|no|n|-|false)\s*$).+/i.test(String(v).trim());
      for (let r = 1; r < rows.length; r++) {
        const act = str(rows[r]?.[0]);
        if (!act || /^\d+$/.test(act) || /^total$/i.test(act)) continue;
        const planned: number[] = [];
        const done: number[] = [];
        MONTHS.forEach((mon, i) => {
          const p = colOf(mon, "p");
          const c = colOf(mon, "c");
          if (p >= 0 && mark(rows[r]?.[p])) planned.push(i + 1);
          if (c >= 0 && mark(rows[r]?.[c])) done.push(i + 1);
        });
        out.sePlan.push({ activity: act.slice(0, 300), plannedMonths: planned, doneMonths: done });
        rep.rows++;
      }
    } else if (n === "mom") {
      rep.target = "Register — MOM (consultation minutes)";
      const field = (label: RegExp) => {
        for (const row of rows) {
          if (label.test(norm(row?.[0]))) return row?.[1];
        }
        return undefined;
      };
      const d = toDate(field(/date of consultation/));
      const idx = (re: RegExp, col = 0) => rows.findIndex((row) => re.test(norm(row?.[col])));
      const kdp = idx(/key discussion/);
      const qa = idx(/name of person/);
      const act = idx(/^action$/, 1);
      const ppl = rows.findIndex(
        (row) => norm(row?.[1]) === "name" && /resid/.test(norm(row?.[2])),
      );
      const between = (a: number, b: number, f: (row: Row) => string | undefined) => {
        const outL: string[] = [];
        if (a < 0) return outL;
        for (let r = a + 1; r < (b > a ? b : rows.length); r++) {
          const s = f(rows[r] ?? []);
          if (s) outL.push(s);
        }
        return outL;
      };
      const points = [
        str(field(/key discussion/)),
        ...between(kdp, qa, (row) => join(str(row[0]), str(row[1]))),
      ].filter(Boolean) as string[];
      const questions = between(qa, act, (row) =>
        str(row[1]) ? `${str(row[0]) ?? "—"}: ${str(row[1])} → ${str(row[2]) ?? ""}` : undefined,
      );
      const actions = between(act, ppl, (row) =>
        str(row[1]) ? `${str(row[1])}${str(row[2]) ? ` — ${str(row[2])}` : ""}` : undefined,
      );
      const people = between(ppl, -1, (row) =>
        str(row[1]) ? `${str(row[1])}${str(row[2]) ? ` (${str(row[2])})` : ""}` : undefined,
      );
      const purpose = str(field(/purpose of consultation/)) ?? "";
      if (d) {
        out.events.push({
          register: "mom",
          eventDate: d,
          category: pick(
            purpose,
            [
              [/worker|employee|staff|driver/i, "Worker consultation"],
              [/authorit|government|municipal|police|rto/i, "Authority meeting"],
              [/client/i, "Client meeting"],
            ],
            "Community consultation",
          ),
          person: str(field(/name of team/)),
          description:
            [points.join("\n"), questions.length ? `Questions:\n${questions.join("\n")}` : ""]
              .filter(Boolean)
              .join("\n\n")
              .slice(0, 4000) || undefined,
          actionTaken: actions.join("\n").slice(0, 4000) || undefined,
          details: detailsOf({
            facility: str(field(/name of the facility/)),
            purpose: purpose || undefined,
            place: str(field(/place of consultation/)),
            participants: people.join(", ").slice(0, 1900) || undefined,
          }),
        });
        rep.rows = 1;
      } else if (points.length || questions.length || actions.length) {
        rep.warnings.push("No date of consultation — the MOM was not read");
      }
    } else if (n === "ohs") {
      rep.target = "OH&S inspection (pick the inspection date below)";
      const t = readTable(rows, [
        { key: "sr", match: has("sr") },
        { key: "category", match: has("category") },
        { key: "checkpoint", match: (h) => h.includes("checkpoint") || h.includes("description") },
        { key: "compliance", match: has("compliance") },
        { key: "remark", match: (h) => h.includes("observation") || h.includes("remark") },
        { key: "risk", match: has("risk") },
        { key: "capa", match: has("corrective") },
        { key: "responsible", match: has("responsible") },
        { key: "target", match: has("target") },
        { key: "status", match: (h) => h === "status" },
        { key: "inspector", match: has("inspector") },
      ]);
      const items: MetaChecklistItem[] = [];
      let inspector: string | undefined;
      for (const r of t?.data ?? []) {
        const label = str(r.checkpoint);
        if (!label) continue;
        const c = norm(r.compliance);
        const risk = norm(r.risk);
        inspector ??= str(r.inspector);
        items.push({
          key: `ohs-${items.length + 1}`,
          label: label.slice(0, 300),
          category: (str(r.category) ?? "General").slice(0, 120),
          result: /^n(o|on)?\b|not/.test(c) ? "no" : /^y/.test(c) ? "yes" : "na",
          remark: str(r.remark)?.slice(0, 2000),
          risk: /high/.test(risk)
            ? "high"
            : /med/.test(risk)
              ? "medium"
              : /low/.test(risk)
                ? "low"
                : undefined,
          correctiveAction: join(
            str(r.capa),
            str(r.responsible) && `Responsible: ${str(r.responsible)}`,
            (toDate(r.target) ?? str(r.target)) && `Target: ${toDate(r.target) ?? str(r.target)}`,
          )?.slice(0, 2000),
        });
      }
      if (items.length) out.ohs = { checklist: items, inspectorName: inspector };
      rep.rows = items.length;
    } else {
      out.ignored.push(name);
      continue;
    }
    out.sheets.push(rep);
  }
}

/** Read a META DATA Environment / Social workbook. */
export async function parseMetaWorkbook(file: File, kind: MetaKind): Promise<ParsedMeta> {
  // Dates stay Excel serial numbers (no cellDates): converting them to JS Dates
  // shifts them by the browser's time zone and can land on the day before.
  const wb = XLSX.read(await file.arrayBuffer());
  const out: ParsedMeta = {
    kind,
    fileName: file.name,
    months: [],
    events: [],
    ohs: null,
    sePlan: [],
    sheets: [],
    ignored: [],
  };
  if (kind === "environment") parseEnvironment(wb, out);
  else parseSocial(wb, out);
  return out;
}

/** Which template a workbook looks like (to warn when the wrong type is picked). */
export function looksLike(p: ParsedMeta): MetaKind | null {
  return p.sheets.length ? p.kind : null;
}

/* ----------------------------------- API ----------------------------------- */

export type SiteImportBody = {
  kind: MetaKind | "databook";
  fileName: string;
  fileKey?: string;
  overwrite: boolean;
  months?: unknown[];
  events?: MetaEvent[];
  inspection?: {
    inspectedOn: string;
    inspectorName: string;
    checklist: MetaChecklistItem[];
  };
  sePlan?: (MetaSePlan & { fy: number })[];
};

export const postSiteImport = (siteId: string, body: SiteImportBody) =>
  esgApi.post<ImportLogEntry>(`/sites/${siteId}/imports`, body);

export const listImports = (siteId?: string) =>
  esgApi.get<{ imports: ImportLogEntry[] }>(
    `/imports${siteId ? `?siteId=${encodeURIComponent(siteId)}` : ""}`,
  );

export const undoImport = (id: string) => esgApi.post<ImportLogEntry>(`/imports/${id}/undo`, {});
