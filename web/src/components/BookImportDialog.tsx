import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, XCircle } from "lucide-react";
import {
  lineHasError,
  lineHasWarning,
  reassessPreviewLine,
  selectedPreviewLines,
  type ImportCatalog,
  type ImportPreviewLine,
  type SaveRunSummary,
} from "../lib/bookImport";

type Mode = "append" | "replace";
type Filter = "all" | "error" | "warning";

type Props = {
  catalog: ImportCatalog;
  fileName: string;
  fileError: string | null;
  initialLines: ImportPreviewLine[];
  overflow: number;
  fileAlreadySaved: boolean;
  unsavedCount: number;
  occupiedRows: number;
  onCancel: () => void;
  onApply: (mode: Mode, lines: ImportPreviewLine[]) => Promise<void>;
};

function partyLabel(kind: ImportCatalog["kind"]) {
  return kind === "purchase" ? "ဖြန့်ဖြူးရောင်းချသူ" : "ဝယ်သူ/ဖောက်သည်";
}

function itemLabel(item: { name: string; code?: string }) {
  return item.code?.trim() ? `${item.code} - ${item.name}` : item.name;
}

function StatusText({ level, detail }: { level: "ok" | "warning" | "error"; detail: string }) {
  const icon =
    level === "error" ? <XCircle size={14} aria-hidden /> : level === "warning" ? <AlertTriangle size={14} aria-hidden /> : <Check size={14} aria-hidden />;
  const label = level === "error" ? "မှား" : level === "warning" ? "သတိ" : "အဆင်ပြေ";
  return (
    <span className="book-import-status">
      {icon}
      <span>
        {label}
        {detail ? ` ${detail}` : ""}
      </span>
    </span>
  );
}

export function BookImportDialog({
  catalog,
  fileName,
  fileError,
  initialLines,
  overflow,
  fileAlreadySaved,
  unsavedCount,
  occupiedRows,
  onCancel,
  onApply,
}: Props) {
  const [lines, setLines] = useState(initialLines);
  const [mode, setMode] = useState<Mode>("append");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [createNewParties, setCreateNewParties] = useState(false);
  const [replaceArmed, setReplaceArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const catalogKey = `${catalog.kind}:${catalog.sequence}:${catalog.currentBuyer?.id ?? ""}:${catalog.vouchers.map((row) => `${row.partyId}|${row.date}|${row.sequence}|${row.entrySource}`).join(";")}`;

  useEffect(() => {
    setLines((prev) => prev.map((line) => reassessPreviewLine(line, catalogRef.current)));
  }, [catalogKey]);

  const counts = useMemo(() => {
    const errors = lines.filter(lineHasError).length;
    const warnings = lines.filter((line) => lineHasWarning(line)).length;
    return { total: lines.length, errors, warnings, ready: selectedPreviewLines(lines).length };
  }, [lines]);

  const selected = selectedPreviewLines(lines);
  const newPartyCount = new Set(selected.filter((line) => line.partyIsNew).map((line) => line.party.trim().toLowerCase())).size;
  const needsCreate = newPartyCount > 0 && !createNewParties;
  const room = catalog.maxRows - occupiedRows;
  const appendOverflow = mode === "append" && selected.length > room;

  const visible = lines.filter((line) => {
    if (line.overLimit) return false;
    if (filter === "error" && !lineHasError(line)) return false;
    if (filter === "warning" && (lineHasError(line) || !lineHasWarning(line))) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      String(line.excelRow).includes(q) ||
      line.party.toLowerCase().includes(q) ||
      line.item.toLowerCase().includes(q) ||
      line.issues.some((issue) => issue.message.toLowerCase().includes(q))
    );
  });

  const issueRows = lines.flatMap((line) => line.issues.map((issue) => ({ excelRow: line.excelRow, ...issue })));

  function patch(excelRow: number, partial: Partial<ImportPreviewLine>) {
    setLines((prev) =>
      prev.map((line) => (line.excelRow === excelRow ? reassessPreviewLine({ ...line, ...partial }, catalog) : line)),
    );
  }

  async function apply() {
    if (fileError || selected.length === 0 || needsCreate || appendOverflow) return;
    if (mode === "replace" && !replaceArmed) {
      setReplaceArmed(true);
      return;
    }
    setBusy(true);
    setLocalError(null);
    try {
      await onApply(mode, selected);
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : "Import မအောင်မြင်ပါ။");
      setBusy(false);
    }
  }

  return (
    <div className="book-import-backdrop" role="presentation" onClick={() => { if (!busy) onCancel(); }}>
      <div
        className="book-import-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="book-import-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="book-import-head">
          <h3 id="book-import-title">{catalog.kind === "purchase" ? "အဝယ် Book သွင်းမည်" : "အရောင်း Book သွင်းမည်"}</h3>
          <p className="muted">{fileName} — စစ်ဆေးပြီးမှ ဇယားထဲထည့်ပါမည်။ ဒီအဆင့်မှာ Database ထဲ မသိမ်းသေးပါ။</p>
        </header>

        {fileError && <p className="error">{fileError}</p>}
        {localError && <p className="error">{localError}</p>}
        {fileAlreadySaved && (
          <p className="book-import-warn-banner">ဒီဖိုင်ထဲက လိုင်းတွေကို အရင်သိမ်းပြီးပါပြီ။ ထပ်သိမ်းချင်တဲ့ လိုင်းကို ကိုယ်တိုင်ခြစ်ပါ။</p>
        )}

        <div className="book-import-counts">
          <span>စုစုပေါင်း {counts.total.toLocaleString()}</span>
          <span>အောင်မြင်နိုင် {counts.ready.toLocaleString()}</span>
          <span>မှား {counts.errors.toLocaleString()}</span>
          <span>သတိ {counts.warnings.toLocaleString()}</span>
          {overflow > 0 && <span className="is-error">Limit ကျော် {overflow.toLocaleString()}</span>}
        </div>

        <div className="book-import-modes">
          <label>
            <input type="radio" name="import-mode" checked={mode === "append"} onChange={() => { setMode("append"); setReplaceArmed(false); }} />
            Append — ရှိပြီးသားစာရင်းနောက်မှာ ထပ်ထည့်မည်
          </label>
          <label>
            <input type="radio" name="import-mode" checked={mode === "replace"} onChange={() => { setMode("replace"); setReplaceArmed(false); }} />
            Replace — လက်ရှိဇယားကို အစားထိုးမည်
          </label>
        </div>
        {mode === "replace" && unsavedCount > 0 && (
          <p className="book-import-warn-banner">
            လက်ရှိဇယားထဲက မသိမ်းရသေးသော {unsavedCount.toLocaleString()} လိုင်း ပျောက်ပါမည်။ အစားထိုးရန် ထပ်မံအတည်ပြုရပါမည်။
          </p>
        )}
        {appendOverflow && (
          <p className="error">
            ဇယားမှာ နေရာ {Math.max(0, room).toLocaleString()} လိုင်းပဲ ကျန်ပါတယ်။ လိုင်းလျှော့ပါ သို့မဟုတ် Replace ရွေးပါ။
          </p>
        )}

        <div className="book-import-tools">
          <button type="button" className={filter === "all" ? "btn btn-primary" : "btn btn-line"} onClick={() => setFilter("all")}>အားလုံး</button>
          <button type="button" className={filter === "error" ? "btn btn-primary" : "btn btn-line"} onClick={() => setFilter("error")}>မှား</button>
          <button type="button" className={filter === "warning" ? "btn btn-primary" : "btn btn-line"} onClick={() => setFilter("warning")}>သတိ</button>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="လိုင်း / အမည် ရှာမည်" />
          <button
            type="button"
            className="btn btn-line"
            onClick={() =>
              setLines((prev) =>
                prev.map((line) =>
                  line.duplicate && !lineHasError(line) && !line.overLimit ? { ...line, include: true, includeTouched: true } : line,
                ),
              )
            }
          >
            အရင်သိမ်းပြီးသားကို ထည့်မည်
          </button>
        </div>

        <div className="book-import-table-wrap">
          <table className="data book-import-table">
            <thead>
              <tr>
                <th>ထည့်</th>
                <th>လိုင်း</th>
                <th>ရက်စွဲ</th>
                <th>{partyLabel(catalog.kind)}</th>
                <th>အမျိုးအမည်</th>
                <th>ဦးရေ</th>
                <th>ယူနစ်</th>
                <th>ယူနစ်ဈေး</th>
                <th>နှုတ် %</th>
                <th>ရောင်းပေးသူ/ဝယ်ပေးသူ</th>
                <th>တန်ဖိုး</th>
                <th>အခြေအနေ</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((line) => {
                const rowClass = lineHasError(line) ? "is-error" : lineHasWarning(line) ? "is-warn" : "";
                return (
                  <tr key={line.excelRow} className={rowClass}>
                    <td>
                      <input
                        type="checkbox"
                        checked={line.include}
                        disabled={lineHasError(line) || line.overLimit}
                        onChange={(event) =>
                          setLines((prev) =>
                            prev.map((row) =>
                              row.excelRow === line.excelRow ? { ...row, include: event.target.checked, includeTouched: true } : row,
                            ),
                          )
                        }
                      />
                    </td>
                    <td>{line.excelRow}</td>
                    <td>
                      <input value={line.date} placeholder="YYYY-MM-DD" onChange={(event) => patch(line.excelRow, { date: event.target.value })} />
                    </td>
                    <td>
                      <input value={line.party} onChange={(event) => patch(line.excelRow, { party: event.target.value })} />
                    </td>
                    <td>
                      <input value={line.item} onChange={(event) => patch(line.excelRow, { item: event.target.value, forcedItemId: "", forcedUnitId: "" })} />
                      {(lineHasError(line) || !line.itemId) && (
                        <select
                          value={line.itemId}
                          onChange={(event) => {
                            const item = catalog.items.find((row) => row.id === event.target.value);
                            if (item) patch(line.excelRow, { item: item.name, forcedItemId: item.id, forcedUnitId: "", unit: "" });
                          }}
                        >
                          <option value="">ကုန်ပစ္စည်းရွေးပါ</option>
                          {catalog.items.map((item) => (
                            <option key={item.id} value={item.id}>{itemLabel(item)}</option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td>
                      <input value={line.quantity} onChange={(event) => patch(line.excelRow, { quantity: event.target.value })} />
                    </td>
                    <td>
                      {line.unitChoices.length > 0 ? (
                        <select
                          value={line.unitId}
                          onChange={(event) => {
                            const unit = line.unitChoices.find((row) => row.id === event.target.value);
                            if (unit) patch(line.excelRow, { unit: unit.value, forcedUnitId: unit.id });
                          }}
                        >
                          <option value="">ယူနစ်ရွေးပါ</option>
                          {line.unitChoices.map((unit) => (
                            <option key={unit.id} value={unit.id}>{unit.label}</option>
                          ))}
                        </select>
                      ) : (
                        <input value={line.unit} onChange={(event) => patch(line.excelRow, { unit: event.target.value })} />
                      )}
                    </td>
                    <td>
                      <input value={line.unitPrice} onChange={(event) => patch(line.excelRow, { unitPrice: event.target.value })} />
                    </td>
                    <td>
                      <input value={line.discountPercent} onChange={(event) => patch(line.excelRow, { discountPercent: event.target.value })} />
                    </td>
                    <td>
                      <select
                        value={line.buyerId}
                        onChange={(event) => {
                          const buyer = catalog.buyers.find((row) => row.id === event.target.value);
                          patch(line.excelRow, { buyer: buyer?.name ?? "", buyerId: buyer?.id ?? "" });
                        }}
                      >
                        <option value="">လက်ရှိအကောင့်</option>
                        {catalog.buyers.map((buyer) => (
                          <option key={buyer.id} value={buyer.id}>{buyer.name}</option>
                        ))}
                      </select>
                    </td>
                    <td>{line.amount.toLocaleString()}</td>
                    <td>
                      <StatusText
                        level={lineHasError(line) ? "error" : lineHasWarning(line) ? "warning" : "ok"}
                        detail={line.issues.map((issue) => issue.message).join(" ")}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="book-import-issues">
          <strong>မှား / သတိ အားလုံး ({issueRows.length.toLocaleString()})</strong>
          {issueRows.length === 0 ? (
            <p className="muted">မှား မရှိပါ။</p>
          ) : (
            <ul>
              {issueRows.map((issue, index) => (
                <li key={`${issue.excelRow}-${index}`}>
                  လိုင်း {issue.excelRow} — {issue.message}
                </li>
              ))}
            </ul>
          )}
        </div>

        {newPartyCount > 0 && (
          <label className="book-import-confirm">
            <input type="checkbox" checked={createNewParties} onChange={(event) => setCreateNewParties(event.target.checked)} />
            {partyLabel(catalog.kind)} အမည်အသစ် {newPartyCount.toLocaleString()} ဦးကို ဖန်တီးရန် အတည်ပြုသည်
          </label>
        )}
        {needsCreate && <p className="error">အမည်အသစ်ကို အတည်ပြုမှ ဇယားထဲထည့်ပါမည်။</p>}
        {replaceArmed && (
          <p className="book-import-warn-banner">
            Replace လုပ်ပါက မသိမ်းရသေးသော စာရင်းများ ပျောက်ပါမည်။ ဆက်လုပ်မလား?
          </p>
        )}

        <footer className="book-import-actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>ပယ်ဖျက်</button>
          {replaceArmed && (
            <button type="button" className="btn btn-line" onClick={() => setReplaceArmed(false)} disabled={busy}>မလုပ်တော့ပါ</button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || Boolean(fileError) || selected.length === 0 || needsCreate || appendOverflow}
            onClick={() => void apply()}
          >
            {busy ? "ထည့်နေသည်..." : replaceArmed ? "အစားထိုးမည်" : `ဇယားထဲထည့်မည် (${selected.length.toLocaleString()})`}
          </button>
        </footer>
      </div>
    </div>
  );
}

export function SaveResultSummary({ summary }: { summary: SaveRunSummary | null }) {
  if (!summary) return null;
  return (
    <div className="book-save-summary">
      <strong>Save ရလဒ်</strong>
      <span>ကြိုးစားသော လိုင်း {summary.attempted.toLocaleString()}</span>
      <span>အောင်မြင် {summary.saved.toLocaleString()}</span>
      <span>မအောင်မြင် {summary.failed.toLocaleString()}</span>
      <span>မသိမ်းရသေး {summary.pending.toLocaleString()}</span>
      <span>သတိ {summary.warnings.toLocaleString()}</span>
      {summary.errors.length > 0 && (
        <ul>
          {summary.errors.map((error, index) => (
            <li key={index}>{error}</li>
          ))}
        </ul>
      )}
      {summary.saved > 0 && summary.failed > 0 && (
        <p className="muted">အောင်မြင်ပြီးသားလိုင်းတွေကို ထပ်မသိမ်းပါ။ ကျန်လိုင်းတွေကို ပြင်ပြီး Save ထပ်နှိပ်ပါ။</p>
      )}
    </div>
  );
}
