import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { SaleVoucher, type SaleVoucherData } from "../components/SaleVoucher";
import { useAuth } from "../auth/AuthContext";
import { isReadOnlyRole } from "../auth/roles";
import {
  DEFAULT_PRINT_LAYOUT,
  PAPER_SIZES,
  PRINT_COLUMN_LABELS,
  normalizePrintLayout,
  paperSpec,
  type PaperSize,
  type PrintAlign,
  type PrintLayout,
} from "../lib/printLayout";

const SAMPLE: SaleVoucherData = {
  saleDate: "2026-11-17",
  sequence: 1,
  totalAmount: "330000",
  receivedAmount: "330000",
  arStatus: "PAID",
  entrySource: "CUSTOMER_INVOICE_T2",
  customerInvoiceRef: null,
  customer: { name: "နမူနာ ဝယ်သူ" },
  buyer: null,
  lines: [
    {
      id: "sample-1",
      item: { name: "မိဂသီ အကြောပြေလိမ်းဆေး" },
      unit: { label: "ဖာ" },
      quantity: "2",
      unitPrice: "165000",
      lineAmount: "330000",
    },
  ],
};

export function PrintLayoutPage() {
  const { user } = useAuth();
  const readOnly = isReadOnlyRole(user?.role);
  const [layout, setLayout] = useState<PrintLayout>(DEFAULT_PRINT_LAYOUT);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void api<PrintLayout>("/api/print-layout")
      .then((row) => setLayout(normalizePrintLayout(row)))
      .catch((e) => setError(e instanceof Error ? e.message : "ဖတ်မရပါ"));
  }, []);

  const widthTotal = useMemo(
    () => layout.columns.reduce((sum, col) => sum + Number(col.width || 0), 0),
    [layout.columns],
  );

  function patch(partial: Partial<PrintLayout>) {
    setLayout((prev) => ({ ...prev, ...partial }));
    setMessage(null);
  }

  function patchColumn(index: number, partial: { align?: PrintAlign; width?: number; label?: string }) {
    setLayout((prev) => ({
      ...prev,
      columns: prev.columns.map((col, i) => (i === index ? { ...col, ...partial } : col)),
    }));
    setMessage(null);
  }

  async function save() {
    setError(null);
    setMessage(null);
    const next = normalizePrintLayout(layout);
    if (!next.shopName.trim() || !next.title.trim()) {
      setError("ဆိုင်နာမည်နဲ့ ခေါင်းစဉ် ဖြည့်ပါ");
      return;
    }
    setSaving(true);
    try {
      const saved = await api<PrintLayout>("/api/print-layout", { method: "PUT", json: next });
      setLayout(normalizePrintLayout(saved));
      setMessage("သိမ်းပြီးပါပြီ။ နောက်ပုံနှိပ်တွေ ဒီပုံစံကို သုံးပါမယ်။");
    } catch (e) {
      setError(e instanceof Error ? e.message : "သိမ်းမရပါ");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="topbar no-print">
        <h2 style={{ margin: 0 }}>Print Voucher Form</h2>
      </div>
      <p className="muted no-print" style={{ marginTop: 0 }}>
        ဆိုင်နာမည်၊ ခေါင်းစဉ်၊ အောက်ခြေစာသားကို ဒီမှာပဲ သိမ်းပါတယ်။ ပုံနှိပ်ထုတ်တိုင်း ပြန်မမေးပါ။
      </p>
      <div className="print-layout">
        <div className="card no-print">
          <div className="field">
            <label>ဆိုင်နာမည်</label>
            <input value={layout.shopName} onChange={(e) => patch({ shopName: e.target.value })} disabled={readOnly} />
          </div>
          <div className="field">
            <label>ဘောက်ချာခေါင်းစဉ်</label>
            <input value={layout.title} onChange={(e) => patch({ title: e.target.value })} disabled={readOnly} />
          </div>
          <div className="field">
            <label>လိပ်စာ / ဖုန်းနံပါတ်</label>
            <input
              value={layout.contact}
              maxLength={160}
              placeholder="လိပ်စာ၊ ဖုန်းနံပါတ်"
              onChange={(e) => patch({ contact: e.target.value })}
              disabled={readOnly}
            />
          </div>
          <div className="field">
            <label>လိပ်စာ / ဖုန်းနံပါတ် ၂</label>
            <input
              value={layout.contact2}
              maxLength={160}
              placeholder="လိုအပ်မှ ထပ်ဖြည့်ပါ"
              onChange={(e) => patch({ contact2: e.target.value })}
              disabled={readOnly}
            />
          </div>
          <div className="field">
            <label>အောက်ခြေစာသား</label>
            <input value={layout.footer} onChange={(e) => patch({ footer: e.target.value })} disabled={readOnly} />
          </div>
          <div className="field">
            <label>စာရွက်</label>
            <select
              value={layout.paperSize}
              disabled={readOnly}
              onChange={(e) => patch({ paperSize: e.target.value as PaperSize })}
            >
              {PAPER_SIZES.map((paper) => (
                <option key={paper.id} value={paper.id}>
                  {paper.label}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
            <div className="field">
              <label>Font size (pt)</label>
              <input
                type="number"
                min={8}
                max={28}
                step={0.5}
                value={layout.fontSizePt}
                onChange={(e) => patch({ fontSizePt: Number(e.target.value) })}
                disabled={readOnly}
              />
            </div>
            <div className="field">
              <label>Row spacing (pt)</label>
              <input
                type="number"
                min={0}
                max={20}
                step={0.5}
                value={layout.rowSpacingPt}
                onChange={(e) => patch({ rowSpacingPt: Number(e.target.value) })}
                disabled={readOnly}
              />
            </div>
          </div>
          <div className="field">
            <label>ခေါင်းစဉ်စာကြောင်း Font size (pt)</label>
            <input
              type="number"
              min={6}
              max={28}
              step={0.5}
              value={layout.headerFontSizePt}
              onChange={(e) => patch({ headerFontSizePt: Number(e.target.value) })}
              disabled={readOnly}
            />
          </div>
          <p className="muted" style={{ marginTop: 0 }}>
            အမျိုးအမည်၊ ဦးရေ၊ ယူနစ်၊ ဈေး၊ ကျသင့်ငွေ စာကြောင်းအတွက် သီးသန့်ပါ။ လိုင်းထဲက စာသားက အပေါ်က Font size ကို သုံးပါတယ်။
          </p>
          <table className="data print-columns">
            <thead>
              <tr>
                <th>ကော်လံ</th>
                <th>ပုံနှိပ်စာသား</th>
                <th>Align</th>
                <th>Width %</th>
              </tr>
            </thead>
            <tbody>
              {layout.columns.map((col, index) => (
                <tr key={col.key}>
                  <td>{PRINT_COLUMN_LABELS[col.key]}</td>
                  <td>
                    <input
                      value={col.label}
                      maxLength={40}
                      placeholder={PRINT_COLUMN_LABELS[col.key]}
                      disabled={readOnly}
                      onChange={(e) => patchColumn(index, { label: e.target.value })}
                    />
                  </td>
                  <td>
                    <select
                      value={col.align}
                      disabled={readOnly}
                      onChange={(e) => patchColumn(index, { align: e.target.value as PrintAlign })}
                    >
                      <option value="left">Left</option>
                      <option value="center">Center</option>
                      <option value="right">Right</option>
                    </select>
                  </td>
                  <td>
                    <input
                      type="number"
                      min={4}
                      max={80}
                      value={col.width}
                      disabled={readOnly}
                      onChange={(e) => patchColumn(index, { width: Number(e.target.value) })}
                      style={{ width: "4.125rem" }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">ကော်လံအကျယ် စုစုပေါင်း {widthTotal}% — 100% နားကပ်ရင် စာရွက်အပြည့် ပြည့်ပါမယ်။</p>
          {paperSpec(layout.paperSize).roll && (
            <p className="muted">
              Thermal စာရွက်မှာ ခေါင်းစဉ်ကို တိုအောင် ပြင်ပြီး ဖောင့်ကို 7–9 pt လောက်ထားရင် တစ်ကြောင်းထဲ ပိုဝင်ပါတယ်။
            </p>
          )}
          {!readOnly && (
            <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
              {saving ? "…" : "Save"}
            </button>
          )}
          {message && <p className="muted">{message}</p>}
          {error && <p className="error">{error}</p>}
        </div>
        <div>
          <p className="muted no-print" style={{ marginTop: 0 }}>နမူနာ {paperSpec(layout.paperSize).label}</p>
          <SaleVoucher tx={SAMPLE} layout={normalizePrintLayout(layout)} preview />
        </div>
      </div>
    </div>
  );
}
