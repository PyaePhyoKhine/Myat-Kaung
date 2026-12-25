import type { ReactNode } from "react";
import { Button } from "./Button";
import { FilterBar } from "./FilterBar";
import { PageHeader } from "./PageHeader";

export type ReportSheetProps = {
  title: string;
  /** Period or as-of line. It prints with the title; filters do not. */
  period?: string;
  help?: ReactNode;
  /** Passed only by a page that already exports. Renders "ထုတ်မယ်". */
  onExport?: () => void;
  exportBusy?: boolean;
  filters?: ReactNode;
  children: ReactNode;
  className?: string;
};

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function ReportSheet({
  title,
  period,
  help,
  onExport,
  exportBusy = false,
  filters,
  children,
  className,
}: ReportSheetProps) {
  return (
    <div className={cx("desk", "mk-page", "mk-sheet", className)}>
      <div className="mk-sticky-head">
        <PageHeader
          title={title}
          subtitle={period}
          help={help}
          actions={
            <div className="no-print mk-inline">
              {onExport ? (
                <Button variant="secondary" disabled={exportBusy} onClick={onExport}>
                  {exportBusy ? "ထုတ်နေသည်…" : "ထုတ်မယ်"}
                </Button>
              ) : null}
              <Button variant="secondary" onClick={() => window.print()}>
                ပုံနှိပ်
              </Button>
            </div>
          }
        />
        {filters ? <FilterBar className="no-print">{filters}</FilterBar> : null}
      </div>
      {children}
    </div>
  );
}
