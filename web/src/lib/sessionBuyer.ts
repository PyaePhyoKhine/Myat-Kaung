import { useEffect, useState } from "react";
import { api } from "../api";

export type SessionBuyer = { id: string; name: string; phone: string | null };

export function buyerFieldLabel(
  id: string,
  buyers: Array<{ id: string; name: string }>,
  me: { id: string; name: string } | null,
  saved?: { id: string; name: string } | null,
) {
  if (!id) return "";
  return buyers.find((row) => row.id === id)?.name || (me && id === me.id ? me.name : "") || (saved && id === saved.id ? saved.name : "");
}

export function buyerFieldOptions(
  buyers: Array<{ id: string; name: string }>,
  extra: Array<{ id: string; name: string } | null | undefined>,
) {
  const list = [...buyers];
  for (const row of extra) {
    if (row?.id && row.name && !list.some((item) => item.id === row.id)) list.push({ id: row.id, name: row.name });
  }
  return list.map((row) => ({ id: row.id, label: row.name }));
}

export function useSessionBuyer() {
  const [buyer, setBuyer] = useState<SessionBuyer | null>(null);

  useEffect(() => {
    let cancelled = false;
    void api<SessionBuyer>("/api/buyers/me", { method: "POST" })
      .then((row) => {
        if (!cancelled) setBuyer(row);
      })
      .catch(() => {
        if (!cancelled) setBuyer(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return buyer;
}
