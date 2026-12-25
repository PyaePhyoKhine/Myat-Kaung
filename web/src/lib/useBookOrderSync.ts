import { useCallback, useRef } from "react";
import { api } from "../api";
import { orderedLineIdsByDate } from "./bookOrderSync";
import { isIsoDate } from "./bookGrid/dates";

export function useBookOrderSync({
  endpoint,
  sequence,
  dateField,
}: {
  endpoint: string;
  sequence: number;
  dateField: string;
}): {
  markDirty: () => void;
  flush: (workingRows: Array<{ lineId?: string; date: string }>) => Promise<boolean>;
} {
  const orderDirty = useRef(false);

  const markDirty = useCallback(() => {
    orderDirty.current = true;
  }, []);

  const flush = useCallback(
    async (workingRows: Array<{ lineId?: string; date: string }>) => {
      if (!orderDirty.current) return false;
      try {
        const groups = orderedLineIdsByDate(workingRows, (row) => row.date);
        for (const [date, lineIds] of groups) {
          if (!isIsoDate(date) || lineIds.length === 0) continue;
          await api(endpoint, {
            method: "PUT",
            json: { [dateField]: date, sequence, lineIds },
          });
        }
        orderDirty.current = false;
        return false;
      } catch {
        return true;
      }
    },
    // flushBookOrder depended only on sequence; endpoint and dateField are fixed per book.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sequence],
  );

  return { markDirty, flush };
}
