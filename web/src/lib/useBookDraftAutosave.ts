import { useEffect, useRef } from "react";

export function useBookDraftAutosave<T>({
  rows,
  date,
  sequence,
  activeRow,
  save,
}: {
  rows: T[];
  date: string;
  sequence: number;
  activeRow: number;
  save: (date: string, sequence: number, rows: T[], activeRow: number) => void;
}): void {
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    const t = window.setTimeout(() => {
      saveRef.current(date, sequence, rows, activeRow);
    }, 450);
    return () => window.clearTimeout(t);
    // save stays in a ref so this timer restarts only when rows, date, sequence, or activeRow change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, date, sequence, activeRow]);
}
