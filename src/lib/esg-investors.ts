/**
 * Investors and the sites each one invested in (Setup → Investors). Home's
 * investor view shows one investor only their sites, with approved monthly
 * data only (backend/app/routers/investors.py).
 */
import { useCallback, useEffect, useState } from "react";
import { esgApi } from "@/lib/esg-api";

export type Investor = {
  id: string;
  name: string;
  note: string | null;
  active: boolean;
  siteIds: string[];
  createdByName: string | null;
  updatedAt: string;
};

export type InvestorInput = { name: string; note?: string | null; siteIds: string[] };

export const listInvestors = () => esgApi.get<{ investors: Investor[] }>("/investors");

export const createInvestor = (body: InvestorInput) => esgApi.post<Investor>("/investors", body);

export const updateInvestor = (id: string, body: Partial<InvestorInput> & { active?: boolean }) =>
  esgApi.patch<Investor>(`/investors/${id}`, body);

/** The investor list, loaded once per page and reloadable after a change. */
export function useInvestorList() {
  const [investors, setInvestors] = useState<Investor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setInvestors((await listInvestors()).investors);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setInvestors((prev) => prev ?? []);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { investors, error, reload };
}

export type InvestorList = ReturnType<typeof useInvestorList>;
