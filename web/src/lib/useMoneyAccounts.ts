import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";

export type MoneyAccountRef = { id: string; name: string; kind: string };

const SYSTEM_CASH = "ငွေသား";

let cached: MoneyAccountRef[] | null = null;
let pending: Promise<MoneyAccountRef[]> | null = null;
let generation = 0;

function asAccounts(rows: MoneyAccountRef[]): MoneyAccountRef[] {
  return rows.map((row) => ({ id: row.id, name: row.name, kind: row.kind }));
}

function loadAccounts(force: boolean): Promise<MoneyAccountRef[]> {
  // A forced reload that a newer one overtook hands back the newer result.
  if (!force && cached) return Promise.resolve(cached);
  if (!force && pending) return pending;
  const ticket = ++generation;
  const request = api<MoneyAccountRef[]>("/api/cash/money-accounts")
    .then((rows) => {
      const next = asAccounts(rows);
      if (ticket === generation) {
        cached = next;
        pending = null;
      }
      return ticket === generation ? next : (pending ?? loadAccounts(false));
    })
    .catch((error: unknown) => {
      if (ticket === generation) pending = null;
      throw error;
    });
  pending = request;
  return request;
}

export function useMoneyAccounts() {
  const [accounts, setAccounts] = useState<MoneyAccountRef[]>(() => cached ?? []);
  const [loading, setLoading] = useState(cached == null);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback(async (force: boolean) => {
    setLoading(cached == null || force);
    setError(null);
    try {
      const rows = await loadAccounts(force);
      setAccounts(rows);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "ငွေစာရင်း မဖွင့်နိုင်ပါ");
    } finally {
      setLoading(false);
    }
  }, []);

  const reload = useCallback(() => apply(true), [apply]);

  useEffect(() => {
    let live = true;
    setLoading(cached == null);
    loadAccounts(false)
      .then((rows) => {
        if (live) setAccounts(rows);
      })
      .catch((caught: unknown) => {
        if (live) setError(caught instanceof Error ? caught.message : "ငွေစာရင်း မဖွင့်နိုင်ပါ");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, []);

  const byId = useMemo(() => new Map(accounts.map((row) => [row.id, row])), [accounts]);
  return { accounts, byId, loading, error, reload };
}

/** Account name, or ငွေသား when the id is null or not in the map. */
export function moneyAccountLabel(id: string | null | undefined, byId: ReadonlyMap<string, { name: string }>): string {
  if (id == null || id === "") return SYSTEM_CASH;
  return byId.get(id)?.name ?? SYSTEM_CASH;
}

const LAST_MONEY_ACCOUNT_KEY = "mk.lastMoneyAccountId";

export function pickDefaultMoneyAccountId(accounts: MoneyAccountRef[]): string {
  try {
    const stored = localStorage.getItem(LAST_MONEY_ACCOUNT_KEY);
    if (stored && accounts.some((row) => row.id === stored)) return stored;
  } catch {
    /* storage unavailable */
  }
  return accounts.find((row) => row.kind === "CASH")?.id ?? "";
}

export function resetMoneyAccountsCache() {
  generation += 1;
  cached = null;
  pending = null;
}
