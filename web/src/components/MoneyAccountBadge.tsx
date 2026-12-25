import { Badge } from "./ui";
import { moneyAccountKindLabel } from "../lib/labels";

const SYSTEM_CASH = "ငွေသား";

export function MoneyAccountBadge({ account }: { account: { name: string; kind: string } | null }) {
  if (!account) return <Badge tone="neutral">{SYSTEM_CASH}</Badge>;
  const tone = account.kind === "BANK" ? "info" : "neutral";
  const suffix = account.kind === "CASH" || account.kind === "BANK" ? moneyAccountKindLabel(account.kind) : null;
  return (
    <Badge tone={tone}>
      {account.name}
      {suffix ? <span className="mk-sub"> · {suffix}</span> : null}
    </Badge>
  );
}
