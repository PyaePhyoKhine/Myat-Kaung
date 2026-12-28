import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { todayYangon } from "./format";

export type NegativeStockMode = "BLOCK" | "WARN" | "ALLOW";
export type DefaultDateMode = "LAST_USED" | "TODAY";
export type DefaultSettlement = "FULL_CREDIT" | "CASH_DOWN" | "PARTIAL_PAY" | "CASH_DOWN_PCT";

export type ShopDefaults = {
  suggestedDate: string;
  defaultDateMode: DefaultDateMode;
  defaultSettlement: DefaultSettlement;
  negativeStockMode: NegativeStockMode;
};

export function fallbackShopDefaults(): ShopDefaults {
  return {
    suggestedDate: todayYangon(),
    defaultDateMode: "TODAY",
    defaultSettlement: "FULL_CREDIT",
    negativeStockMode: "BLOCK",
  };
}

export async function loadShopDefaults(): Promise<ShopDefaults> {
  const row = await api<Partial<ShopDefaults> & { suggestedDate?: string }>("/api/shop-settings");
  const fallback = fallbackShopDefaults();
  return {
    suggestedDate: row.suggestedDate || fallback.suggestedDate,
    defaultDateMode: row.defaultDateMode === "LAST_USED" ? "LAST_USED" : "TODAY",
    defaultSettlement:
      row.defaultSettlement === "CASH_DOWN" || row.defaultSettlement === "PARTIAL_PAY" || row.defaultSettlement === "CASH_DOWN_PCT"
        ? row.defaultSettlement
        : "FULL_CREDIT",
    negativeStockMode: row.negativeStockMode === "WARN" || row.negativeStockMode === "ALLOW" ? row.negativeStockMode : "BLOCK",
  };
}

export function useShopDefaults() {
  const [defaults, setDefaults] = useState<ShopDefaults>(fallbackShopDefaults);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    void loadShopDefaults()
      .then((row) => {
        if (live) setDefaults(row);
      })
      .catch(() => undefined)
      .finally(() => {
        if (live) setReady(true);
      });
    return () => {
      live = false;
    };
  }, []);
  return { defaults, ready };
}

/**
 * Date field of a new entry. It starts from the shop's date setting (today or last used)
 * unless the field was already set. reset() starts the next entry from the setting again.
 */
export function useEntryDate() {
  const [date, setValue] = useState(() => todayYangon());
  const touched = useRef(false);

  const applyDefault = useCallback(() => {
    void loadShopDefaults()
      .then((row) => {
        if (!touched.current) setValue(row.suggestedDate);
      })
      .catch(() => undefined);
  }, []);

  useEffect(applyDefault, [applyDefault]);

  const setDate = useCallback((next: string) => {
    touched.current = true;
    setValue(next);
  }, []);

  const reset = useCallback(() => {
    touched.current = false;
    setValue(todayYangon());
    applyDefault();
  }, [applyDefault]);

  return [date, setDate, reset] as const;
}
