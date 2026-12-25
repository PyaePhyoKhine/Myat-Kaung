import { PaymentForm, type PaymentPayload } from "../PaymentForm";
import { MoneyAccountBadge } from "../MoneyAccountBadge";
import { Button, DataTable, Dialog, EmptyState, Num, Panel, TableWrap } from "../ui";
import { fmtDate } from "../../lib/format";
import { useMoneyAccounts } from "../../lib/useMoneyAccounts";
import type { VoucherPayment } from "./config";

export function PaymentsPanel({
  title,
  kind,
  empty,
  payments,
  canEdit,
  wide,
  formKey,
  remaining,
  remainingCents,
  dialogOpen,
  onDialogClose,
  onSubmit,
  onDelete,
}: {
  title: string;
  kind: "payment" | "receipt";
  empty: string;
  payments: VoucherPayment[];
  canEdit: boolean;
  wide: boolean;
  formKey: number;
  remaining: number;
  remainingCents: number;
  dialogOpen: boolean;
  onDialogClose: () => void;
  onSubmit: (payload: PaymentPayload) => Promise<void>;
  onDelete: (paymentId: string) => void;
}) {
  const { byId } = useMoneyAccounts();
  const form = canEdit ? (
    <PaymentForm
      key={formKey}
      kind={kind}
      remaining={remaining}
      remainingCents={remainingCents}
      onSubmit={onSubmit}
    />
  ) : null;

  return (
    <div id="mk-voucher-pay">
      <Panel title={title}>
        {canEdit && wide ? <div className="mk-voucher__payform">{form}</div> : null}
        {payments.length === 0 ? (
          <EmptyState className="mk-voucher-empty" title={empty} />
        ) : (
          <TableWrap>
            <DataTable compact>
              <thead>
                <tr>
                  <th>ရက်စွဲ</th>
                  <th>အကောင့်</th>
                  <th className="num">ပမာဏ</th>
                  <th>မှတ်ချက်</th>
                  {canEdit ? (
                    <th>
                      <span className="mk-sr">ဖျက်မယ်</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {payments.map((payment) => {
                  const account = payment.moneyAccountId ? (byId.get(payment.moneyAccountId) ?? null) : null;
                  return (
                    <tr key={payment.id}>
                      <td>{fmtDate(payment.paymentDate)}</td>
                      <td>
                        <MoneyAccountBadge account={account} />
                      </td>
                      <td className="num">
                        <Num value={payment.amount} />
                      </td>
                      <td>{payment.note ?? "—"}</td>
                      {canEdit ? (
                        <td>
                          <Button size="sm" variant="danger-ghost" onClick={() => onDelete(payment.id)}>
                            ဖျက်မယ်
                          </Button>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
          </TableWrap>
        )}
      </Panel>
      {canEdit && !wide ? (
        <Dialog open={dialogOpen} onClose={onDialogClose} title={title} size="sm">
          {form}
        </Dialog>
      ) : null}
    </div>
  );
}
