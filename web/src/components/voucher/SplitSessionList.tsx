import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Badge, Button, DataTable, Num, Panel, TableWrap } from "../ui";
import { formatCents } from "../../lib/decimalText";
import { fmtMoney, moneyTone } from "../../lib/format";
import type { SessionItem, VoucherKind } from "./config";

const ROW_LIMIT = 6;

function moneyCents(value: string): bigint {
  const text = value.trim().replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(text)) return 0n;
  const neg = text.startsWith("-");
  const body = neg ? text.slice(1) : text;
  const [whole, frac = ""] = body.split(".");
  const head = (frac + "00").slice(0, 2);
  const roundUp = (frac[2] ?? "0") >= "5" ? 1n : 0n;
  const cents = BigInt(whole || "0") * 100n + BigInt(head || "0") + roundUp;
  return neg ? -cents : cents;
}

export function sumSessionAmounts(values: string[]): string {
  let total = 0n;
  for (const value of values) total += moneyCents(value);
  return formatCents(total);
}

function visibleRows(items: SessionItem[], currentId: string, expanded: boolean) {
  if (expanded || items.length <= ROW_LIMIT) return items;
  const index = items.findIndex((item) => item.id === currentId);
  const currentAt = index < 0 ? 0 : index;
  let start = currentAt >= ROW_LIMIT ? currentAt - (ROW_LIMIT - 1) : 0;
  const end = Math.min(items.length, start + ROW_LIMIT);
  if (end - start < ROW_LIMIT) start = Math.max(0, end - ROW_LIMIT);
  return items.slice(start, end);
}

function DueBadge({ outstanding }: { outstanding: string }) {
  if (moneyTone(outstanding) === "pos") return <Badge tone="warn">ကျန် {fmtMoney(outstanding)}</Badge>;
  return <Badge tone="ok">ရှင်းပြီး</Badge>;
}

export function SplitSessionList({
  kind,
  items,
  currentId,
  href,
  settleHref,
}: {
  kind: VoucherKind;
  items: SessionItem[];
  currentId: string;
  href: (id: string) => string;
  settleHref: (partyId: string) => string;
}) {
  const nav = useNavigate();
  const [expanded, setExpanded] = useState(false);
  if (items.length <= 1) return null;

  const noun = kind === "sale" ? "ဝယ်သူများ" : "ဆိုင်များ";
  const partyHead = kind === "sale" ? "ဝယ်သူ" : "ဆိုင်";
  const showDue = items.some((item) => item.outstanding != null);
  const rows = visibleRows(items, currentId, expanded);
  const hidden = items.length - rows.length;
  const total = sumSessionAmounts(items.map((item) => item.totalAmount));

  return (
    <Panel className="mk-split-session" title={`ဒီဘောက်ချာနံပါတ်မှာ ပါတဲ့ ${noun} (${items.length})`}>
      <TableWrap className="mk-table-wrap--open">
        <DataTable compact>
          <thead>
            <tr>
              <th>{partyHead}</th>
              <th className="num">လိုင်း</th>
              <th className="num">ပမာဏ</th>
              {showDue ? <th>ကျန်ငွေ</th> : null}
              <th>
                <span className="mk-sr">လုပ်ဆောင်ချက်</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => {
              const current = item.id === currentId;
              return (
                <tr
                  key={item.id}
                  className={current ? "is-current" : "mk-click-row"}
                  aria-current={current ? "page" : undefined}
                  onClick={current ? undefined : () => nav(href(item.id))}
                >
                  <td>
                    <span className="mk-split-session__name">
                      {current ? <strong>{item.partyName}</strong> : item.partyName}
                      {current ? <Badge tone="info">ယခု</Badge> : null}
                    </span>
                    {item.entryLabel ? <div className="mk-sub">{item.entryLabel}</div> : null}
                  </td>
                  <td className="num">{item.lineCount}</td>
                  <td className="num">
                    <Num value={item.totalAmount} />
                  </td>
                  {showDue ? <td>{item.outstanding != null ? <DueBadge outstanding={item.outstanding} /> : "—"}</td> : null}
                  <td onClick={(event) => event.stopPropagation()}>
                    <div className="mk-row-actions">
                      {current ? null : (
                        <Link className="mk-btn mk-btn--secondary mk-btn--sm" to={href(item.id)}>
                          ဖွင့်မယ်
                        </Link>
                      )}
                      {item.partyId ? (
                        <Link className="mk-btn mk-btn--ghost mk-btn--sm" to={settleHref(item.partyId)}>
                          ငွေရှင်း
                        </Link>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td>စုစုပေါင်း</td>
              <td />
              <td className="num">
                <strong>
                  <Num value={total} />
                </strong>
              </td>
              {showDue ? <td /> : null}
              <td />
            </tr>
          </tfoot>
        </DataTable>
      </TableWrap>
      {items.length > ROW_LIMIT ? (
        <Button variant="ghost" size="sm" onClick={() => setExpanded((open) => !open)}>
          {expanded ? "ခေါက်မယ်" : `နောက်ထပ် ${hidden} ခု ပြမယ်`}
        </Button>
      ) : null}
    </Panel>
  );
}
