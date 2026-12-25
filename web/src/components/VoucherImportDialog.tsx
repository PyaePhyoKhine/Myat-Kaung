import { useState } from "react";
import { AlertTriangle, Check, XCircle } from "lucide-react";
import { Button, Dialog } from "./ui";
import {
  voucherPartyLabel,
  type VoucherImportConfirm,
  type VoucherImportKind,
  type VoucherImportLevel,
  type VoucherImportResolved,
} from "../lib/voucherImport";

type Mode = "append" | "replace";
type Filter = "all" | "error" | "warning";

type Props = {
  kind: VoucherImportKind;
  fileName: string;
  resolved: VoucherImportResolved;
  hasExistingLines: number;
  onConfirm: (result: VoucherImportConfirm) => void;
  onCancel: () => void;
  busy?: boolean;
};

function StatusText({ level, messages }: { level: VoucherImportLevel; messages: string[] }) {
  const icon =
    level === "error" ? <XCircle size={14} aria-hidden /> : level === "warning" ? <AlertTriangle size={14} aria-hidden /> : <Check size={14} aria-hidden />;
  const label = level === "error" ? "မှား" : level === "warning" ? "သတိ" : "အဆင်ပြေ";
  return (
    <span className="book-import-status">
      {icon}
      <span>
        {label}
        {messages.length > 0 ? ` ${messages.join(" ")}` : ""}
      </span>
    </span>
  );
}

export function VoucherImportDialog({ kind, fileName, resolved, hasExistingLines, onConfirm, onCancel, busy = false }: Props) {
  const [included, setIncluded] = useState(() => resolved.lines.map((line) => line.include));
  const [partyPick, setPartyPick] = useState("");
  const [createNew, setCreateNew] = useState(false);
  const [mode, setMode] = useState<Mode>(hasExistingLines > 0 ? "append" : "replace");
  const [replaceArmed, setReplaceArmed] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");

  const party = resolved.header.party;
  const buyer = resolved.header.buyer;
  const partyName = voucherPartyLabel(kind);
  const chosen = resolved.lines.filter((line, index) => line.level !== "error" && included[index]);
  const partyBlocked = party.status === "new" && !createNew;
  const confirmDisabled = busy || chosen.length === 0 || partyBlocked;

  function requestClose() {
    if (busy) return;
    onCancel();
  }

  function partyAction(): VoucherImportConfirm["party"] {
    if (party.status === "matched" && party.matchedId) return { action: "select", id: party.matchedId };
    if ((party.status === "new" || party.status === "similar") && createNew) return { action: "create", name: party.raw.trim() };
    if (party.status === "similar" && partyPick) return { action: "select", id: partyPick };
    return { action: "keep" };
  }

  function submit() {
    if (confirmDisabled) return;
    if (mode === "replace" && hasExistingLines > 0 && !replaceArmed) {
      setReplaceArmed(true);
      return;
    }
    onConfirm({
      mode,
      header: {
        date: resolved.header.date,
        invoiceNo: resolved.header.invoiceNo,
        discountPercent: resolved.header.discountPercent,
      },
      party: partyAction(),
      buyerId: buyer.status === "matched" ? buyer.matchedId ?? null : null,
      lines: chosen.map((line) => ({ ...line, include: true })),
      problems: resolved.problems,
    });
  }

  const visible = resolved.lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => (filter === "all" ? true : line.level === filter));
  const matchedLabel = party.candidates.find((candidate) => candidate.id === party.matchedId)?.label ?? party.raw;

  return (
    <Dialog
      open
      size="lg"
      onClose={requestClose}
      title={`${fileName} — စစ်ဆေးပြီးမှ ဘောက်ချာထဲ ထည့်ပါမည်။ ဒီအဆင့်မှာ Database ထဲ မသိမ်းသေးပါ။`}
      footer={
        <>
          <Button variant="ghost" onClick={requestClose} disabled={busy}>
            ပယ်ဖျက်
          </Button>
          {replaceArmed ? (
            <Button variant="ghost" onClick={() => setReplaceArmed(false)} disabled={busy}>
              မလုပ်တော့ပါ
            </Button>
          ) : null}
          <Button variant="primary" disabled={confirmDisabled} onClick={submit}>
            ဇယားထဲထည့်မည် ({chosen.length.toLocaleString()})
          </Button>
        </>
      }
    >
      <header className="book-import-head">
        <h3>ဘောက်ချာအချက်အလက်</h3>
      </header>
      <div className="book-import-counts">
        <span>ရက်စွဲ {resolved.header.date || "—"}</span>
        <span>ဘောက်ချာနံပါတ် {resolved.header.invoiceNo || "—"}</span>
        <span>နှုတ် % {resolved.header.discountPercent || "—"}</span>
      </div>
      <div className="book-import-modes">
        {party.status === "matched" ? <span>{partyName} {matchedLabel}</span> : null}
        {party.status === "none" ? <span>{partyName} —</span> : null}
        {party.status === "similar" ? (
          <label>
            {partyName}
            <select
              aria-label={partyName}
              value={partyPick}
              onChange={(event) => {
                setPartyPick(event.target.value);
                if (event.target.value) setCreateNew(false);
              }}
            >
              <option value="">ဘာမှ မရွေးဘဲ ထားမယ်</option>
              {party.candidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {party.status === "similar" ? (
        <label className="book-import-confirm">
          <input
            type="checkbox"
            checked={createNew}
            onChange={(event) => {
              setCreateNew(event.target.checked);
              if (event.target.checked) setPartyPick("");
            }}
          />
          အမည်အသစ်အဖြစ် ဖန်တီးမယ်
        </label>
      ) : null}
      {party.status === "new" ? (
        <label className="book-import-confirm">
          <input type="checkbox" checked={createNew} onChange={(event) => setCreateNew(event.target.checked)} />
          {partyName} အမည်အသစ် '{party.raw}' ကို ဖန်တီးရန် အတည်ပြုသည်
        </label>
      ) : null}
      {buyer.status === "notFound" ? <p>ရောင်းပေးသူ/ဝယ်ပေးသူ '{buyer.raw}' မတွေ့ပါ — မပြောင်းပါ။</p> : null}
      {buyer.status === "matched" ? <p>ရောင်းပေးသူ/ဝယ်ပေးသူ {buyer.raw}</p> : null}

      <div className="book-import-counts">
        <span>
          လိုင်း {resolved.counts.total.toLocaleString()} · မှား {resolved.counts.errors.toLocaleString()} · သတိ{" "}
          {resolved.counts.warnings.toLocaleString()}
        </span>
      </div>
      <div className="book-import-tools">
        <Button size="sm" variant={filter === "all" ? "secondary" : "ghost"} aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
          အားလုံး
        </Button>
        <Button size="sm" variant={filter === "error" ? "secondary" : "ghost"} aria-pressed={filter === "error"} onClick={() => setFilter("error")}>
          မှား
        </Button>
        <Button size="sm" variant={filter === "warning" ? "secondary" : "ghost"} aria-pressed={filter === "warning"} onClick={() => setFilter("warning")}>
          သတိ
        </Button>
      </div>

      {resolved.lines.length === 0 ? (
        <div className="book-import-issues">
          {resolved.problems.length === 0 ? (
            <p>သွင်းစရာ လိုင်းမရှိပါ။</p>
          ) : (
            <ul>
              {resolved.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="book-import-table-wrap">
          <table className="data book-import-table">
            <thead>
              <tr>
                <th>ထည့်</th>
                <th>Excel row</th>
                <th>ပစ္စည်း</th>
                <th>ယူနစ်</th>
                <th className="num">အရေအတွက်</th>
                <th className="num">ဈေး</th>
                <th className="num">နှုတ် %</th>
                <th className="num">တန်ဖိုး</th>
                <th>အခြေအနေ</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ line, index }) => (
                <tr key={line.excelRow}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`လိုင်း ${line.excelRow} ထည့်မယ်`}
                      checked={line.level !== "error" && Boolean(included[index])}
                      disabled={line.level === "error"}
                      onChange={(event) =>
                        setIncluded((current) => current.map((value, row) => (row === index ? event.target.checked : value)))
                      }
                    />
                  </td>
                  <td>{line.excelRow}</td>
                  <td>{line.itemRaw || "—"}</td>
                  <td>{line.unitRaw || "—"}</td>
                  <td className="num">{line.quantity || "—"}</td>
                  <td className="num">{line.unitPrice || "—"}</td>
                  <td className="num">{line.discountPercent || "—"}</td>
                  <td className="num">{line.amount.toLocaleString()}</td>
                  <td>
                    <StatusText level={line.level} messages={line.messages} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {hasExistingLines > 0 ? (
        <div className="book-import-modes">
          <label>
            <input
              type="radio"
              name="voucher-import-mode"
              checked={mode === "append"}
              onChange={() => {
                setMode("append");
                setReplaceArmed(false);
              }}
            />
            ရှိပြီးသား လိုင်းတွေအောက်မှာ ထပ်ထည့်မယ်
          </label>
          <label>
            <input
              type="radio"
              name="voucher-import-mode"
              checked={mode === "replace"}
              onChange={() => {
                setMode("replace");
                setReplaceArmed(false);
              }}
            />
            လက်ရှိ လိုင်းတွေကို အစားထိုးမယ်
          </label>
        </div>
      ) : null}
      {replaceArmed ? (
        <p className="book-import-warn-banner">
          မသိမ်းရသေးသော {hasExistingLines.toLocaleString()} လိုင်း ပျောက်ပါမည်။ ဆက်လုပ်မလား?
        </p>
      ) : null}
    </Dialog>
  );
}
