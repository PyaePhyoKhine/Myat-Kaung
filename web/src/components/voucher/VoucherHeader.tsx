import type { ReactNode } from "react";
import { Badge, Button, PageHeader, type BadgeTone } from "../ui";

const TEMPLATE_TIP = "ဒီဘောက်ချာရဲ့ ပစ္စည်းတွေကို ကူးပြီး ဘောက်ချာအသစ် ဖွင့်မယ်";

export function VoucherHeader({
  title,
  help,
  status,
  entryLabel,
  invoiceRef,
  canEdit,
  deleteLocked,
  deleteLockTitle,
  payLabel,
  onPay,
  onTemplate,
  onPrint,
  onDelete,
}: {
  title: string;
  help?: ReactNode;
  status: { label: string; tone: BadgeTone };
  entryLabel: string | null;
  invoiceRef: string | null;
  canEdit: boolean;
  deleteLocked?: boolean;
  deleteLockTitle?: string;
  payLabel: string;
  onPay: () => void;
  onTemplate: () => void;
  onPrint?: () => void;
  onDelete: () => void;
}) {
  return (
    <>
      <PageHeader
        title={title}
        help={help}
        actions={
          <>
            {canEdit ? (
              <Button variant="secondary" size="sm" onClick={onPay}>
                {payLabel}
              </Button>
            ) : null}
            <Button variant="secondary" size="sm" title={TEMPLATE_TIP} onClick={onTemplate}>
              ဒီဘောက်ချာအတိုင်း အသစ်ရိုက်မယ်
            </Button>
            {onPrint ? (
              <Button variant="secondary" size="sm" onClick={onPrint}>
                ပုံနှိပ်
              </Button>
            ) : null}
            {canEdit ? (
              <details className="mk-kebab">
                <summary aria-label="နောက်ထပ်လုပ်ဆောင်ချက်">⋯</summary>
                <div className="mk-kebab__menu">
                  <span title={deleteLocked ? deleteLockTitle : undefined}>
                    <Button
                      variant="danger-ghost"
                      size="sm"
                      disabled={deleteLocked}
                      title={deleteLocked ? deleteLockTitle : undefined}
                      onClick={(event) => {
                        if (deleteLocked) return;
                        event.currentTarget.closest("details")?.removeAttribute("open");
                        onDelete();
                      }}
                    >
                      ဘောက်ချာဖျက်မယ်
                    </Button>
                  </span>
                </div>
              </details>
            ) : null}
          </>
        }
      />
      <div className="mk-voucher-head__badges">
        <Badge tone={status.tone}>{status.label}</Badge>
        {entryLabel ? <Badge tone="info">{entryLabel}</Badge> : null}
        {invoiceRef ? <Badge>Invoice ref: {invoiceRef}</Badge> : null}
      </div>
    </>
  );
}
