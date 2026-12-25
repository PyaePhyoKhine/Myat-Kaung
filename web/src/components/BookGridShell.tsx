import type { ReactNode } from "react";
import { Trash2 } from "lucide-react";

export type BookKind = "sale" | "purchase";

export const BOOK_GRID_TABLE_CLASS = "data grid-table line-grid";

export function bookGridRootClass(kind: BookKind, extra?: string) {
  const base = kind === "sale" ? "sales-grid-root book-grid" : "purchase-grid-root book-grid book-grid--purchase";
  return extra ? `${base} ${extra}` : base;
}

export function bookGridWrapClass(kind: BookKind) {
  return kind === "sale" ? "sales-grid-wrap" : "purchase-grid-wrap";
}

export function bookGridToolbarClass(kind: BookKind) {
  return kind === "sale" ? "sgrid-toolbar book-toolbar" : "pgrid-toolbar book-toolbar";
}

export function BookGridShell({
  kind,
  extraClass,
  children,
}: {
  kind: BookKind;
  extraClass?: string;
  children: ReactNode;
}) {
  return <div className={bookGridRootClass(kind, extraClass)}>{children}</div>;
}

export function BookGridToolbar({
  kind,
  activeRow,
  children,
}: {
  kind: BookKind;
  activeRow: number;
  children: ReactNode;
}) {
  return (
    <div className={bookGridToolbarClass(kind)} aria-label={`လက်ရှိလိုင်း ${activeRow + 1} · လိုင်းထပ်ထည့်မည်`}>
      {children}
    </div>
  );
}

export function BookGridWrap({ kind, children }: { kind: BookKind; children: ReactNode }) {
  return <div className={bookGridWrapClass(kind)}>{children}</div>;
}

export function BookGridTable({ children }: { children: ReactNode }) {
  return <table className={BOOK_GRID_TABLE_CLASS}>{children}</table>;
}

export function BookGridTotals({
  children,
  onCancel,
  cancelDisabled,
  onSave,
  saveDisabled,
  saving,
}: {
  children: ReactNode;
  onCancel?: () => void;
  cancelDisabled?: boolean;
  onSave?: () => void;
  saveDisabled?: boolean;
  saving?: boolean;
}) {
  const showActions = Boolean(onCancel || onSave);
  return (
    <div className="entry-actionbar book-totals">
      {children}
      {showActions ? (
        <div className="book-totals__actions">
          {onCancel ? (
            <button type="button" className="btn btn-delete" disabled={cancelDisabled} onClick={onCancel}>
              ပယ်ဖျက်
            </button>
          ) : null}
          {onSave ? (
            <button type="button" className="btn btn-primary" disabled={saveDisabled} onClick={onSave}>
              {saving ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function BookGridFlash({
  tone = "muted",
  children,
}: {
  tone?: "ok" | "error" | "muted";
  children: ReactNode;
}) {
  const cls =
    tone === "ok" ? "status-ok book-entry__flash" : tone === "error" ? "error book-entry__flash" : "muted book-entry__flash";
  return <p className={cls}>{children}</p>;
}

export function BookRowDelete({ disabled, onClick }: { disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="btn btn-ghost book-row-delete" aria-label="ဖျက်" title="ဖျက်" disabled={disabled} onClick={onClick}>
      <Trash2 size={16} aria-hidden />
    </button>
  );
}
