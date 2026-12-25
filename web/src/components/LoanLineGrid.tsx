import { useCallback, useMemo, useState, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { CellAutocomplete } from "./CellAutocomplete";
import {
  BookGridShell,
  BookGridTable,
  BookGridToolbar,
  BookGridTotals,
  BookGridWrap,
  BookRowDelete,
} from "./BookGridShell";
import { unitChoiceLabel } from "../lib/labels";
import { makeFocusCell } from "../lib/bookGrid/dom";
import { nextGridCell } from "../lib/bookGrid/keys";
import { insertRowNear } from "../lib/bookGrid/rowOps";
import { handleLineWrapTab } from "../lib/lineTab";
import { uid } from "../lib/uid";

export type LoanGridItem = {
  id: string;
  name: string;
  units: Array<{ id: string; label: string; quantityInBase?: string }>;
};
export type LoanGridParty = { id: string; name: string };
export type LoanGridBuyer = { id: string; name: string };

export type LoanGridRow = {
  key: string;
  partyId: string;
  partyText: string;
  itemId: string;
  itemName: string;
  unitId: string;
  quantity: string;
  buyerId: string;
  buyerText: string;
};

const COLS = 5;
const MIN_ROWS = 6;
const MAX_ROWS = 40;
const ROW_ATTR = "data-lgrid-row";
const COL_ATTR = "data-lgrid-col";
const focusCell = makeFocusCell(ROW_ATTR, COL_ATTR);

export function emptyLoanRow(buyer?: { id: string; name: string } | null): LoanGridRow {
  return {
    key: uid(),
    partyId: "",
    partyText: "",
    itemId: "",
    itemName: "",
    unitId: "",
    quantity: "",
    buyerId: buyer?.id ?? "",
    buyerText: buyer?.name ?? "",
  };
}

export function initialLoanRows(buyer?: { id: string; name: string } | null): LoanGridRow[] {
  return Array.from({ length: MIN_ROWS }, () => emptyLoanRow(buyer));
}

function rowFilled(row: LoanGridRow) {
  return Boolean(row.partyId || row.itemName.trim() || row.quantity.trim());
}

export function LoanLineGrid({
  sale,
  items,
  parties,
  buyers,
  rows,
  onRowsChange,
  currentBuyer,
  onSave,
  onCancel,
  saving,
  notice,
  bannerError,
}: {
  sale: boolean;
  items: LoanGridItem[];
  parties: LoanGridParty[];
  buyers: LoanGridBuyer[];
  rows: LoanGridRow[];
  onRowsChange: (rows: LoanGridRow[]) => void;
  currentBuyer?: { id: string; name: string } | null;
  onSave?: () => void;
  onCancel?: () => void;
  saving?: boolean;
  notice?: string | null;
  bannerError?: string | null;
}) {
  const [activeRow, setActiveRow] = useState(0);
  const kind = sale ? "sale" : "purchase";
  const partyOptions = useMemo(() => parties.map((row) => ({ id: row.id, label: row.name })), [parties]);
  const itemOptions = useMemo(() => items.map((row) => ({ id: row.id, label: row.name })), [items]);
  const buyerOptions = useMemo(() => buyers.map((row) => ({ id: row.id, label: row.name })), [buyers]);
  const unsavedCount = rows.filter(rowFilled).length;

  const updateRow = useCallback(
    (index: number, patch: Partial<LoanGridRow>) => {
      onRowsChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
    },
    [onRowsChange, rows],
  );

  const insertFrom = useCallback(
    (index: number, place: "above" | "below") => {
      const next = insertRowNear(rows, index, place, MAX_ROWS, () => emptyLoanRow(currentBuyer));
      onRowsChange(next);
      const at = place === "above" ? index : index + 1;
      setActiveRow(at);
      window.requestAnimationFrame(() => focusCell(at, 0));
    },
    [currentBuyer, onRowsChange, rows],
  );

  const deleteRow = useCallback(
    (index: number) => {
      const next = rows.filter((_, i) => i !== index);
      onRowsChange(next.length > 0 ? next : [emptyLoanRow(currentBuyer)]);
      setActiveRow((cur) => Math.max(0, Math.min(cur, Math.max(next.length - 1, 0))));
    },
    [currentBuyer, onRowsChange, rows],
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent, row: number, col: number) => {
      handleLineWrapTab(event, row, col, {
        lastCol: COLS - 1,
        rowCount: rows.length,
        focus: focusCell,
        appendRow: () => onRowsChange([...rows, emptyLoanRow(currentBuyer)]),
      });
      if (event.defaultPrevented) return;
      const comboOpen = Boolean(document.body.querySelector(".cell-combo__menu"));
      const next = nextGridCell(event.key, event.shiftKey, row, col, {
        lastCol: COLS - 1,
        rowCount: rows.length,
        maxRows: MAX_ROWS,
        target: event.target,
        comboOpen,
      });
      if (!next) return;
      event.preventDefault();
      if (next.append) {
        onRowsChange([...rows, emptyLoanRow(currentBuyer)]);
        window.requestAnimationFrame(() => focusCell(next.row, next.col));
        return;
      }
      focusCell(next.row, next.col);
    },
    [currentBuyer, onRowsChange, rows],
  );

  return (
    <BookGridShell kind={kind} extraClass="book-grid--loan">
      <BookGridToolbar kind={kind} activeRow={activeRow}>
        <button type="button" className="btn btn-line" title="ယခုမျဉ်းအပေါ်မှာလိုင်းထပ်ထည့်မည်" onClick={() => insertFrom(activeRow, "above")}>
          <ArrowUp size={15} aria-hidden />
          အပေါ်
        </button>
        <button type="button" className="btn btn-line" title="ယခုမျဉ်းအောက်မှာလိုင်းထပ်ထည့်မည်" onClick={() => insertFrom(activeRow, "below")}>
          <ArrowDown size={15} aria-hidden />
          အောက်
        </button>
        {currentBuyer && (
          <button
            type="button"
            className="btn btn-line"
            onClick={() => updateRow(activeRow, { buyerId: currentBuyer.id, buyerText: currentBuyer.name })}
          >
            ဒီလိုင်းကို {currentBuyer.name}
          </button>
        )}
      </BookGridToolbar>
      <BookGridWrap kind={kind}>
        <BookGridTable>
          <colgroup>
            <col className="w-party" />
            <col className="w-item" />
            <col className="w-unit" />
            <col className="w-qty" />
            <col className="w-buyer" />
            <col className="w-actions-sm" />
          </colgroup>
          <thead>
            <tr>
              <th>{sale ? "ဖောက်သည်" : "ဖြန့်ဖြူးရောင်းချသူ"}</th>
              <th>ပစ္စည်း</th>
              <th>ယူနစ်</th>
              <th className="num">ဦးရေ</th>
              <th>{sale ? "ရောင်းပေးသူ" : "ဝယ်ပေးသူ"}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, ri) => {
              const item = items.find((entry) => entry.id === row.itemId);
              return (
                <tr key={row.key} onFocusCapture={() => setActiveRow(ri)} onPointerDownCapture={() => setActiveRow(ri)}>
                  <td>
                    <CellAutocomplete
                      requireIntentToEnter
                      openOnTypeOnly
                      row={ri}
                      col={0}
                      rowAttr={ROW_ATTR}
                      colAttr={COL_ATTR}
                      value={row.partyText}
                      options={partyOptions}
                      placeholder={sale ? "ဖောက်သည်..." : "ဖြန့်ဖြူးရောင်းချသူ..."}
                      onChange={(value) => updateRow(ri, { partyText: value, partyId: "" })}
                      onSelect={(opt) => updateRow(ri, { partyId: opt.id, partyText: opt.label })}
                      onGridKeyDown={(event) => onKeyDown(event, ri, 0)}
                    />
                  </td>
                  <td>
                    <CellAutocomplete
                      requireIntentToEnter
                      openOnTypeOnly
                      row={ri}
                      col={1}
                      rowAttr={ROW_ATTR}
                      colAttr={COL_ATTR}
                      value={row.itemName}
                      options={itemOptions}
                      placeholder="ပစ္စည်း..."
                      onChange={(value) => updateRow(ri, { itemName: value, itemId: "", unitId: "" })}
                      onSelect={(opt) => {
                        const picked = items.find((entry) => entry.id === opt.id);
                        updateRow(ri, { itemId: opt.id, itemName: opt.label, unitId: picked?.units[0]?.id ?? "" });
                      }}
                      onGridKeyDown={(event) => onKeyDown(event, ri, 1)}
                    />
                  </td>
                  <td>
                    <CellAutocomplete
                      requireIntentToEnter
                      openOnTypeOnly
                      row={ri}
                      col={2}
                      rowAttr={ROW_ATTR}
                      colAttr={COL_ATTR}
                      readOnly={!item}
                      value={item?.units.find((unit) => unit.id === row.unitId) ? unitChoiceLabel(item.units.find((unit) => unit.id === row.unitId)!, item.units) : ""}
                      options={(item?.units ?? []).map((unit) => ({ id: unit.id, label: unitChoiceLabel(unit, item?.units ?? []) }))}
                      placeholder="ယူနစ်..."
                      onSelect={(opt) => updateRow(ri, { unitId: opt.id })}
                      onGridKeyDown={(event) => onKeyDown(event, ri, 2)}
                    />
                  </td>
                  <td className="num">
                    <input
                      data-lgrid-row={ri}
                      data-lgrid-col={3}
                      value={row.quantity}
                      onChange={(event) => updateRow(ri, { quantity: event.target.value })}
                      onKeyDown={(event) => onKeyDown(event, ri, 3)}
                    />
                  </td>
                  <td>
                    <CellAutocomplete
                      requireIntentToEnter
                      openOnTypeOnly
                      row={ri}
                      col={4}
                      rowAttr={ROW_ATTR}
                      colAttr={COL_ATTR}
                      value={row.buyerText}
                      options={buyerOptions}
                      placeholder={sale ? "ရောင်းပေးသူ..." : "ဝယ်ပေးသူ..."}
                      onChange={(value) => updateRow(ri, { buyerText: value, buyerId: "" })}
                      onSelect={(opt) => updateRow(ri, { buyerId: opt.id, buyerText: opt.label })}
                      onGridKeyDown={(event) => onKeyDown(event, ri, 4)}
                    />
                  </td>
                  <td className="book-actions">
                    <BookRowDelete onClick={() => deleteRow(ri)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </BookGridTable>
      </BookGridWrap>
      <BookGridTotals
        onCancel={onCancel}
        cancelDisabled={saving}
        onSave={onSave}
        saveDisabled={saving}
        saving={saving}
      >
        <span>မသိမ်းရသေး {unsavedCount.toLocaleString()} လိုင်း</span>
        {notice ? <span className="status-ok" title={notice}>{notice}</span> : null}
        {bannerError ? <span className="status-error" title={bannerError}>{bannerError}</span> : null}
      </BookGridTotals>
    </BookGridShell>
  );
}
