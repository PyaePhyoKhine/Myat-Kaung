import { useEffect, useState } from "react";
import { Button, DataTable, EmptyState, InlineAlert, Num, Panel, TableWrap } from "../ui";
import { fmtQty } from "../../lib/format";
import type { LinePatch, VoucherLine } from "./config";

function LineEditor({
  line,
  itemMissing,
  unitMissing,
  onSave,
  onCancel,
  onDelete,
  locked,
  lockTitle,
}: {
  line: VoucherLine;
  itemMissing: string;
  unitMissing: string;
  onSave: (line: VoucherLine, patch: LinePatch) => Promise<void>;
  onCancel: () => void;
  onDelete: () => void;
  locked?: boolean;
  lockTitle?: string;
}) {
  const [q, setQ] = useState(line.quantity);
  const [p, setP] = useState(line.unitPrice);
  const [d, setD] = useState(line.discountPercent ?? "0");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setQ(line.quantity);
    setP(line.unitPrice);
    setD(line.discountPercent ?? "0");
  }, [line.quantity, line.unitPrice, line.discountPercent]);

  async function save() {
    setSaving(true);
    try {
      await onSave(line, { quantity: q, unitPrice: p, discountPercent: d });
      onCancel();
    } catch {
      // The page surfaces the error.
    } finally {
      setSaving(false);
    }
  }

  return (
    <tr>
      <td>{line.item?.name ?? itemMissing}</td>
      <td className="num">
        <input aria-label="ဦးရေ" value={q} inputMode="decimal" onChange={(event) => setQ(event.target.value)} />
      </td>
      <td>{line.unit?.label ?? unitMissing}</td>
      <td className="num">
        <input aria-label="ယူနစ်ဈေး" value={p} inputMode="decimal" onChange={(event) => setP(event.target.value)} />
      </td>
      <td className="num">
        <input aria-label="နှုတ် %" value={d} inputMode="decimal" onChange={(event) => setD(event.target.value)} />
      </td>
      <td className="num">
        <Num value={line.lineAmount} />
      </td>
      <td>
        <div className="mk-row-actions">
          <Button size="sm" variant="secondary" disabled={saving || locked} title={locked ? lockTitle : undefined} onClick={() => void save()}>
            {saving ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
          </Button>
          <Button size="sm" variant="ghost" disabled={saving} onClick={onCancel}>
            မလုပ်တော့ပါ
          </Button>
          <Button size="sm" variant="danger-ghost" disabled={saving || locked} title={locked ? lockTitle : undefined} onClick={onDelete}>
            ဖျက်မယ်
          </Button>
        </div>
      </td>
    </tr>
  );
}

function ReadRow({
  line,
  editing,
  itemMissing,
  unitMissing,
  onEdit,
  onDelete,
  locked,
  lockTitle,
}: {
  line: VoucherLine;
  editing: boolean;
  itemMissing: string;
  unitMissing: string;
  onEdit: () => void;
  onDelete: () => void;
  locked?: boolean;
  lockTitle?: string;
}) {
  return (
    <tr>
      <td>{line.item?.name ?? itemMissing}</td>
      <td className="num">{fmtQty(line.quantity)}</td>
      <td>{line.unit?.label ?? unitMissing}</td>
      <td className="num">
        <Num value={line.unitPrice} />
      </td>
      <td className="num">{fmtQty(line.discountPercent ?? "0")}</td>
      <td className="num">
        <Num value={line.lineAmount} />
      </td>
      {editing ? (
        <td>
          <div className="mk-row-actions">
            <Button size="sm" variant="ghost" disabled={locked} title={locked ? lockTitle : undefined} onClick={onEdit}>
              ပြင်
            </Button>
            <Button size="sm" variant="danger-ghost" disabled={locked} title={locked ? lockTitle : undefined} onClick={onDelete}>
              ဖျက်မယ်
            </Button>
          </div>
        </td>
      ) : null}
    </tr>
  );
}

export function VoucherLinesTable({
  lines,
  canEdit,
  editing,
  warning,
  itemMissing,
  unitMissing,
  onToggle,
  onSave,
  onDelete,
  editLocked,
  editLockTitle,
}: {
  lines: VoucherLine[];
  canEdit: boolean;
  editing: boolean;
  warning: string;
  itemMissing: string;
  unitMissing: string;
  onToggle: () => void;
  onSave: (line: VoucherLine, patch: LinePatch) => Promise<void>;
  onDelete: (lineId: string) => void;
  editLocked?: boolean;
  editLockTitle?: string;
}) {
  const [rowId, setRowId] = useState<string | null>(null);
  useEffect(() => {
    if (!editing) setRowId(null);
  }, [editing]);

  const toggle = canEdit ? (
    <span title={editLocked ? editLockTitle : undefined}>
      <Button size="sm" variant="secondary" disabled={editLocked} title={editLocked ? editLockTitle : undefined} onClick={onToggle}>
        {editing ? "ပြင်ဆင်မှု ပိတ်မယ်" : "ပြင်ဆင်မှု ဖွင့်မယ်"}
      </Button>
    </span>
  ) : null;

  return (
    <Panel className="mk-voucher-lines" title="ပစ္စည်းလိုင်း" actions={toggle}>
      {editing ? <InlineAlert tone="info">{warning}</InlineAlert> : null}
      {lines.length === 0 ? (
        <EmptyState className="mk-voucher-empty" title="လိုင်း မရှိပါ။" />
      ) : (
        <TableWrap className={lines.length > 8 ? undefined : "mk-table-wrap--open"} maxHeight={lines.length > 8 ? "55vh" : undefined}>
          <DataTable compact className="mk-voucher-lines__table">
            <thead>
              <tr>
                <th>အမျိုးအမည်</th>
                <th className="num">ဦးရေ</th>
                <th>ယူနစ်</th>
                <th className="num">ယူနစ်ဈေး</th>
                <th className="num">နှုတ် %</th>
                <th className="num">ကျသင့်ငွေ</th>
                {editing ? (
                  <th>
                    <span className="mk-sr">လုပ်ဆောင်ချက်</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {lines.map((line) =>
                editing && rowId === line.id ? (
                  <LineEditor
                    key={line.id}
                    line={line}
                    itemMissing={itemMissing}
                    unitMissing={unitMissing}
                    onSave={onSave}
                    onCancel={() => setRowId(null)}
                    onDelete={() => onDelete(line.id)}
                    locked={editLocked}
                    lockTitle={editLockTitle}
                  />
                ) : (
                  <ReadRow
                    key={line.id}
                    line={line}
                    editing={editing}
                    itemMissing={itemMissing}
                    unitMissing={unitMissing}
                    onEdit={() => setRowId(line.id)}
                    onDelete={() => onDelete(line.id)}
                    locked={editLocked}
                    lockTitle={editLockTitle}
                  />
                ),
              )}
            </tbody>
          </DataTable>
        </TableWrap>
      )}
    </Panel>
  );
}
