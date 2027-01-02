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
  // Counting changes keeps a reorder made during a save from being marked as saved.
  const changes = useRef(0);
  const saved = useRef(0);

  const markDirty = useCallback(() => {
    changes.current += 1;
  }, []);

  const flush = useCallback(
    async (workingRows: Array<{ lineId?: string; date: string }>) => {
      const target = changes.current;
      if (target === saved.current) return false;
      try {
        const groups = orderedLineIdsByDate(workingRows, (row) => row.date);
        for (const [date, lineIds] of groups) {
          if (!isIsoDate(date) || lineIds.length === 0) continue;
          await api(endpoint, {
            method: "PUT",
            json: { [dateField]: date, sequence, lineIds },
          });
        }
        saved.current = target;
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
