import type { CSSProperties, ReactNode } from "react";
import { fmtMoney, fmtQty, moneyTone } from "../../lib/format";

export type NumProps = {
  value: string | number | null | undefined;
  mode?: "money" | "qty";
  maxDecimals?: number;
  className?: string;
};

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/** Table cell text. Zero and empty values render as —. Negatives use a red minus. */
export function Num({ value, mode = "money", maxDecimals = 4, className }: NumProps) {
  const missing = value == null || (typeof value === "string" && value.trim() === "");
  if (mode === "qty") {
    const text = fmtQty(value, maxDecimals);
    const shown = missing || text === "0" ? "—" : text;
    return <span className={cx("mk-num", shown === "—" && "mk-num--zero", className)}>{shown}</span>;
  }
  const tone = moneyTone(value);
  const shown = missing || tone === "zero" ? "—" : fmtMoney(value);
  return <span className={cx("mk-num", tone === "neg" && "mk-num--neg", shown === "—" && "mk-num--zero", className)}>{shown}</span>;
}

export type DataTableProps = {
  children: ReactNode;
  compact?: boolean;
  className?: string;
};

export function DataTable({ children, compact = false, className }: DataTableProps) {
  return <table className={cx("mk-table", compact && "mk-table--compact", className)}>{children}</table>;
}

export type TableWrapProps = {
  children: ReactNode;
  /** CSS max-height. Omit it and the table grows with the page. */
  maxHeight?: string;
  /** Cap the wrap to about one screen under the ribbon. */
  viewport?: boolean;
  className?: string;
};

export function TableWrap({ children, maxHeight, viewport = false, className }: TableWrapProps) {
  const style: CSSProperties | undefined = maxHeight ? { maxHeight } : undefined;
  return (
    <div className={cx("mk-table-wrap", viewport && "mk-table-wrap--viewport", className)} style={style}>
      {children}
    </div>
  );
}
