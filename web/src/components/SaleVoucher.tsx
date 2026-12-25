import { DEFAULT_PRINT_LAYOUT, paperSpec, type PrintLayout } from "../lib/printLayout";

type VoucherLine = {
  id: string;
  quantity: string;
  unitPrice: string;
  lineAmount: string;
  item: { name: string } | null;
  unit: { label: string } | null;
};

export type SaleVoucherData = {
  saleDate: string;
  sequence: number;
  totalAmount: string;
  receivedAmount: string;
  arStatus: string;
  entrySource: string;
  customerInvoiceRef: string | null;
  saleSubtotalDiscountPercent?: string;
  customer: { name: string; phone?: string | null; address?: string | null };
  buyer: { name: string } | null;
  lines: VoucherLine[];
};

function money(value: string | number) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function qty(value: string) {
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
}

function cellText(line: VoucherLine, key: PrintLayout["columns"][number]["key"]) {
  if (key === "item") return line.item?.name ?? "—";
  if (key === "unit") return line.unit?.label ?? "—";
  if (key === "qty") return qty(line.quantity);
  if (key === "price") return money(line.unitPrice);
  return money(line.lineAmount);
}

export function SaleVoucher({
  tx,
  layout = DEFAULT_PRINT_LAYOUT,
  preview = false,
}: {
  tx: SaleVoucherData;
  layout?: PrintLayout;
  preview?: boolean;
}) {
  const total = Number(tx.totalAmount);
  const paper = paperSpec(layout.paperSize);
  const cellStyle = (align: PrintLayout["columns"][number]["align"], width: number) => ({
    textAlign: align,
    width: `${width}%`,
    paddingTop: `${layout.rowSpacingPt}pt`,
    paddingBottom: `${layout.rowSpacingPt}pt`,
  });

  return (
    <article
      className={
        "sale-voucher" +
        (preview ? " sale-voucher--preview" : "") +
        (paper.roll ? " sale-voucher--roll" : "")
      }
      style={{
        fontSize: `${layout.fontSizePt}pt`,
        ...(preview
          ? {
              width: `${paper.widthMm}mm`,
              padding: `${paper.marginMm}mm`,
              ...(paper.roll ? {} : { minHeight: `${Math.max(paper.heightMm - 20, 120)}mm` }),
            }
          : {}),
      }}
      aria-label="အရောင်းဘောက်ချာ"
    >
      <style>{`@media print { @page { size: ${paper.css}; margin: ${paper.marginMm}mm; } }`}</style>
      <header className="sale-voucher__head">
        <div className="sale-voucher__shop">{layout.shopName}</div>
        <div className="sale-voucher__title">{layout.title}</div>
        {layout.contact.trim() ? <div className="sale-voucher__contact">{layout.contact}</div> : null}
        {(layout.contact2 ?? "").trim() ? <div className="sale-voucher__contact">{layout.contact2}</div> : null}
      </header>
      <div className="sale-voucher__top">
        <dl className="sale-voucher__party">
          <div>
            <dt>ဝယ်သူ</dt>
            <dd>{tx.customer.name}</dd>
          </div>
          <div>
            <dt>ရက်စွဲ</dt>
            <dd>{tx.saleDate.slice(0, 10)}</dd>
          </div>
          <div>
            <dt>အရောင်းနံပါတ်</dt>
            <dd>{tx.sequence}</dd>
          </div>
        </dl>
      </div>
      {tx.customer.address || tx.customerInvoiceRef ? (
        <dl className="sale-voucher__meta">
          {tx.customer.address ? (
            <div>
              <dt>လိပ်စာ</dt>
              <dd>{tx.customer.address}</dd>
            </div>
          ) : null}
          {tx.customerInvoiceRef ? (
            <div>
              <dt>Invoice</dt>
              <dd>{tx.customerInvoiceRef}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      <table className="sale-voucher__lines">
        <thead>
          <tr>
            {layout.columns.map((col) => (
              <th
                key={col.key}
                style={{ ...cellStyle(col.align, col.width), fontSize: `${layout.headerFontSizePt}pt` }}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {tx.lines.map((line) => (
            <tr key={line.id}>
              {layout.columns.map((col) => (
                <td key={col.key} style={cellStyle(col.align, col.width)}>
                  {cellText(line, col.key)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="sale-voucher__totals">
        <div>
          <dt>စုစုပေါင်း</dt>
          <dd>{money(total)} Ks</dd>
        </div>
      </dl>
      {layout.footer.trim() ? <p className="sale-voucher__thanks">{layout.footer}</p> : null}
    </article>
  );
}
