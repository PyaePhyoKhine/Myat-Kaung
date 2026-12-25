import { Link } from "react-router-dom";
import { MoneyAccountBadge } from "../MoneyAccountBadge";
import { DataTable, Num, Panel, TableWrap } from "../ui";
import { fmtDate, fmtMoney, fmtQty } from "../../lib/format";
import { useMoneyAccounts } from "../../lib/useMoneyAccounts";
import type { VoucherReturn } from "./config";

export function ReturnsPanel({
  returns,
  creditLabel,
  itemMissing,
  unitMissing,
  voucherPath,
  listPath,
}: {
  returns: VoucherReturn[];
  creditLabel: string;
  itemMissing: string;
  unitMissing: string;
  voucherPath?: (id: string) => string;
  listPath?: string;
}) {
  const { byId } = useMoneyAccounts();
  return (
    <Panel
      className="mk-voucher-returns"
      title="ပြန်အမ်းစာရင်း"
      actions={listPath ? <Link to={listPath}>Return စာရင်း</Link> : null}
    >
      {returns.map((row) => {
        const account = row.moneyAccountId ? (byId.get(row.moneyAccountId) ?? null) : null;
        return (
          <article key={row.id} className="mk-voucher-returns__item">
            <p className="mk-voucher-returns__head">
              <strong>{fmtDate(row.returnDate)}</strong>
              {" · "}
              {row.reason}
            </p>
            <TableWrap className="mk-table-wrap--open">
              <DataTable compact>
                <thead>
                  <tr>
                    <th>အမျိုးအမည်</th>
                    <th>ယူနစ်</th>
                    <th className="num">ဦးရေ</th>
                    <th className="num">ကျသင့်ငွေ</th>
                  </tr>
                </thead>
                <tbody>
                  {row.lines.map((line) => (
                    <tr key={line.id}>
                      <td>{line.item?.name ?? itemMissing}</td>
                      <td>{line.unit?.label ?? unitMissing}</td>
                      <td className="num">{fmtQty(line.quantity)}</td>
                      <td className="num">
                        <Num value={line.lineAmount} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </TableWrap>
            <p className="mk-voucher-returns__money">
              လက်ခံရက် {fmtDate(row.returnDate)}
              {row.refundDate ? ` · ငွေပြန်ရက် ${fmtDate(row.refundDate)}` : ""}
              {" · "}
              ငွေပြန် {fmtMoney(row.refundAmount)}
              {row.moneyAccountId ? (
                <>
                  {" · "}
                  <MoneyAccountBadge account={account} />
                </>
              ) : null}
              {" · "}
              {creditLabel} {fmtMoney(row.credit)}
              {row.appliedToTransactionId && voucherPath ? (
                <>
                  {" · "}
                  <Link to={voucherPath(row.appliedToTransactionId)}>နှုတ်ပေးသော ဘောက်ချာ</Link>
                </>
              ) : null}
              {row.sourceTransactionId && voucherPath ? (
                <>
                  {" · "}
                  <Link to={voucherPath(row.sourceTransactionId)}>ပစ္စည်းလာသည့်မူလဘောက်ချာ</Link>
                </>
              ) : null}
            </p>
          </article>
        );
      })}
    </Panel>
  );
}
