import { useEffect, useRef } from "react";

export function useAppliedTemplate<T>(templateRows: T[] | null | undefined, apply: (rows: T[]) => void): void {
  const applied = useRef<T[] | null>(null);
  const applyRef = useRef(apply);
  applyRef.current = apply;

  useEffect(() => {
    if (!templateRows || templateRows.length === 0) {
      applied.current = null;
      return;
    }
    if (applied.current === templateRows) return;
    applied.current = templateRows;
    applyRef.current(templateRows);
    // apply stays in a ref so this effect re-runs only when templateRows changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateRows]);
}
