import type { ReactNode } from "react";
import { StatCard } from "../ui";
import { fmtMoney, moneyTone } from "../../lib/format";
import { outstandingAmount } from "../../lib/payStatus";

function ks(value: string | number) {
  const tone = moneyTone(value);
  return <span className={tone === "neg" ? "mk-num mk-num--neg" : "mk-num"}>{fmtMoney(value)} Ks</span>;
}

function positive(value: string | number | null | undefined) {
  const n = Number(String(value ?? "0").replace(/,/g, ""));
  return Number.isFinite(n) && n > 0;
}

export function VoucherSummaryStrip({
  total,
  returnCredit,
  settled,
  settledLabel,
  note,
}: {
  total: string;
  returnCredit: string;
  settled: string;
  settledLabel: string;
  note?: ReactNode;
}) {
  const due = outstandingAmount(total, returnCredit, settled);
  const showReturn = positive(returnCredit);
  return (
    <div className="mk-voucher__summary">
      <div className="mk-voucher__stats">
        <StatCard label="စုစုပေါင်း" value={ks(total)} />
        {showReturn ? <StatCard label="ပြန်အမ်းကြွေး" value={ks(returnCredit)} /> : null}
        <StatCard label={settledLabel} value={ks(settled)} />
        <StatCard label="ကျန်" value={ks(due)} tone={due > 0 ? "warn" : "neutral"} />
      </div>
      {note ? <p className="mk-note mk-voucher__note">{note}</p> : null}
    </div>
  );
}
