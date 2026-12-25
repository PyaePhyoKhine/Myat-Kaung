import type { ReactNode } from "react";
import { forgetSavedImportLines } from "../../lib/bookImport";
import { forgetPurchaseDraft } from "../../lib/purchaseDraft";
import { forgetSaleDraft } from "../../lib/salesDraft";

export type VoucherKind = "purchase" | "sale";

export type VoucherLine = {
  id: string;
  quantity: string;
  unitPrice: string;
  discountPercent?: string;
  lineAmount: string;
  item: { id: string; name: string } | null;
  unit: { id: string; label: string } | null;
};

export type VoucherPayment = {
  id: string;
  paymentDate: string;
  amount: string;
  note: string | null;
  moneyAccountId: string | null;
};

export type VoucherReturnLine = {
  id: string;
  quantity: string;
  lineAmount: string;
  item: { name: string } | null;
  unit: { label: string } | null;
};

export type VoucherReturn = {
  id: string;
  returnDate: string;
  reason: string;
  refundAmount: string;
  credit: string;
  moneyAccountId: string | null;
  refundDate?: string | null;
  appliedToTransactionId?: string | null;
  sourceTransactionId?: string | null;
  lines: VoucherReturnLine[];
};

export type VoucherView = {
  id: string;
  party: { id: string; name: string };
  date: string;
  sequence: number;
  locationName: string | null;
  totalAmount: string;
  settledAmount: string;
  returnCredit: string;
  status: string;
  entrySource: string;
  entryLabel: string | null;
  invoiceRef: string | null;
  subtotalDiscountPercent: string | null;
  showGrossNote: boolean;
  buyer: { id: string; name: string } | null;
  payments: VoucherPayment[];
  lines: VoucherLine[];
};

export type SessionItem = {
  id: string;
  partyId: string;
  partyName: string;
  lineCount: number;
  totalAmount: string;
  entrySource: string;
  entryLabel: string | null;
  paidAmount?: string;
  outstanding?: string;
};

export type SessionView = {
  date: string;
  sequence: number;
  transactions: SessionItem[];
};

export type LineDeleteResult = {
  transactionDeleted?: boolean;
  transactionId?: string;
  lineIds?: string[];
};

export type LinePatch = {
  quantity?: string;
  unitPrice?: string;
  discountPercent?: string;
};

type Party = { id: string; name: string };
type RawPayment = {
  id: string;
  paymentDate: string;
  amount: string;
  note: string | null;
  moneyAccountId?: string | null;
};

type RawLine = {
  id: string;
  quantity: string;
  unitPrice: string;
  discountPercent?: string;
  lineAmount: string;
  item: { id: string; name: string } | null;
  unit: { id: string; label: string } | null;
};

type RawPurchase = {
  id: string;
  purchaseDate: string;
  sequence: number;
  totalAmount: string;
  paidAmount: string;
  returnCredit?: string;
  apStatus: string;
  entrySource: string;
  supplierInvoiceRef: string | null;
  supplierSubtotalDiscountPercent?: string;
  supplier: Party;
  location?: { name: string } | null;
  buyer: Party | null;
  payments: RawPayment[];
  lines: RawLine[];
};

type RawSale = {
  id: string;
  saleDate: string;
  sequence: number;
  totalAmount: string;
  receivedAmount: string;
  returnCredit?: string;
  arStatus: string;
  entrySource: string;
  customerInvoiceRef: string | null;
  saleSubtotalDiscountPercent?: string;
  customer: Party;
  location?: { name: string } | null;
  buyer: Party | null;
  payments: RawPayment[];
  lines: RawLine[];
};

type RawSessionTx = {
  id: string;
  entrySource: string;
  totalAmount: string | number;
  paidAmount?: string | number | null;
  outstanding?: string | number | null;
  supplier?: Party;
  customer?: Party;
  _count?: { lines: number };
  lines?: unknown[];
};

type RawSession = {
  purchaseDate?: string;
  saleDate?: string;
  sequence: number;
  transactions: RawSessionTx[];
};

export type VoucherConfig = {
  kind: VoucherKind;
  module: "purchases" | "sales";
  entrySwitch: "purchase" | "sale";
  print: boolean;
  listPath: string;
  deletedPath: string;
  settlePath: (partyId: string) => string;
  settleLabel: string;
  detailPath: (id: string) => string;
  paymentTitle: string;
  paymentKind: "payment" | "receipt";
  paymentEmpty: string;
  payAction: string;
  settledLabel: string;
  successNotice: string;
  discountCaption: string;
  itemMissing: string;
  unitMissing: string;
  editWarning: string;
  buyersPath: string;
  txPath: (id: string) => string;
  returnsPath: (id: string) => string;
  returnCreditLabel: string;
  sessionPath?: (id: string) => string;
  patchTxPath: (id: string) => string;
  patchLinePath: (lineId: string) => string;
  deleteLinePath: (lineId: string) => string;
  deleteTxPath: (id: string) => string;
  paymentPath: (id: string) => string;
  deletePaymentPath: (paymentId: string) => string;
  templatePath: (id: string, entrySource: string) => string;
  deleteLineBody: (last: boolean) => string;
  deleteTxBody: (party: string, date: string) => string;
  sessionHelp?: (session: SessionView) => ReactNode;
  normalize: (raw: unknown) => VoucherView;
  normalizeReturns: (raw: unknown) => VoucherReturn[];
  normalizeSession?: (raw: unknown) => SessionView;
  forgetLine: (result: LineDeleteResult, lineId: string) => void;
  forgetTx: (id: string, lineIds: string[]) => void;
};

function paymentsOf(rows: RawPayment[]): VoucherPayment[] {
  return rows.map((row) => ({
    id: row.id,
    paymentDate: row.paymentDate,
    amount: row.amount,
    note: row.note,
    moneyAccountId: row.moneyAccountId ?? null,
  }));
}

function linesOf(rows: RawLine[]): VoucherLine[] {
  return rows.map((row) => ({
    id: row.id,
    quantity: row.quantity,
    unitPrice: row.unitPrice,
    discountPercent: row.discountPercent,
    lineAmount: row.lineAmount,
    item: row.item,
    unit: row.unit,
  }));
}

type RawReturnLine = {
  id: string;
  quantity: string;
  lineAmount: string;
  item?: { name: string } | null;
  unit?: { label: string } | null;
};

type RawReturn = {
  id: string;
  returnDate: string;
  reason: string;
  refundAmount: string;
  arReduction?: string;
  apReduction?: string;
  moneyAccountId?: string | null;
  refundDate?: string | null;
  appliedToTransactionId?: string | null;
  saleId?: string;
  purchaseId?: string;
  sale?: { id: string } | null;
  purchase?: { id: string } | null;
  lines?: RawReturnLine[];
};

function returnsOf(raw: unknown, creditKey: "arReduction" | "apReduction"): VoucherReturn[] {
  if (!Array.isArray(raw)) return [];
  return (raw as RawReturn[]).map((row) => ({
    id: row.id,
    returnDate: row.returnDate,
    reason: row.reason,
    refundAmount: row.refundAmount,
    credit: row[creditKey] ?? "0",
    moneyAccountId: row.moneyAccountId ?? null,
    refundDate: row.refundDate ?? null,
    appliedToTransactionId: row.appliedToTransactionId ?? null,
    sourceTransactionId: row.saleId ?? row.purchaseId ?? row.sale?.id ?? row.purchase?.id ?? null,
    lines: (row.lines ?? []).map((line) => ({
      id: line.id,
      quantity: line.quantity,
      lineAmount: line.lineAmount,
      item: line.item ?? null,
      unit: line.unit ?? null,
    })),
  }));
}

function purchaseEntryLabel(source: string): string | null {
  if (source === "COMPANY_INVOICE_T2") return "အဝယ်စာရင်း(Single %)";
  if (source === "COMPANY_INVOICE_T3") return "အဝယ်(Voucher)";
  return null;
}

function saleEntryLabel(source: string): string | null {
  if (source === "CUSTOMER_INVOICE_T1") return "အရောင်း(Voucher)";
  if (source === "CUSTOMER_INVOICE_T2") return "အရောင်းစာရင်း(Single %)";
  return null;
}

function templateQuery(id: string) {
  return `templateTxId=${encodeURIComponent(id)}`;
}

function optionalMoney(value: string | number | null | undefined) {
  if (value == null || value === "") return undefined;
  return String(value);
}

function sessionItems(rows: RawSessionTx[], kind: VoucherKind): SessionItem[] {
  return rows.map((row) => {
    const party = kind === "sale" ? row.customer : row.supplier;
    return {
      id: row.id,
      partyId: party?.id ?? "",
      partyName: party?.name ?? "",
      lineCount: row._count?.lines ?? row.lines?.length ?? 0,
      totalAmount: String(row.totalAmount),
      entrySource: row.entrySource,
      entryLabel: kind === "sale" ? saleEntryLabel(row.entrySource) : purchaseEntryLabel(row.entrySource),
      paidAmount: optionalMoney(row.paidAmount),
      outstanding: optionalMoney(row.outstanding),
    };
  });
}

function sessionView(raw: unknown, kind: VoucherKind): SessionView {
  const session = raw as RawSession;
  return {
    date: session.purchaseDate ?? session.saleDate ?? "",
    sequence: session.sequence,
    transactions: sessionItems(session.transactions ?? [], kind),
  };
}

const purchaseDeleteLast =
  "နောက်ဆုံးလိုင်းပါ။ အဝယ်စာရင်း၊ ငွေပေးမှတ်တမ်း၊ စတော့ခ်နဲ့ ဂျာနယ်ပါ တစ်ခါတည်း ဖျက်ပါမယ်။";
const saleDeleteLast =
  "နောက်ဆုံးလိုင်းပါ။ အရောင်းစာရင်း၊ ငွေရမှတ်တမ်း၊ စတော့ခ်နဲ့ ဂျာနယ်ပါ တစ်ခါတည်း ဖျက်ပါမယ်။";

export const purchaseVoucherConfig: VoucherConfig = {
  kind: "purchase",
  module: "purchases",
  entrySwitch: "purchase",
  print: false,
  listPath: "/purchases/transactions",
  deletedPath: "/purchases/transactions",
  settlePath: (partyId) => `/settle/payable/${partyId}`,
  settleLabel: "ဒီဆိုင် ငွေရှင်း",
  detailPath: (id) => `/purchases/transactions/${id}`,
  paymentTitle: "ငွေပေးချေမှု",
  paymentKind: "payment",
  paymentEmpty: "ငွေပေးမှတ်တမ်း မရှိသေးပါ။",
  payAction: "ငွေပေးမယ်",
  settledLabel: "ပေးပြီး",
  successNotice: "ငွေပေးမှတ်ပြီးပါပြီ။",
  discountCaption: "Supplier နှုတ် %",
  itemMissing: "အမျိုးအမည်ဖျက်ထားသည်",
  unitMissing: "ယူနစ်ဖျက်ထားသည်",
  editWarning: `သိမ်းမယ် နှိပ်မှ လိုင်းပြင်ချက် မှတ်ပါတယ်။ ${purchaseDeleteLast}`,
  buyersPath: "/api/buyers",
  txPath: (id) => `/api/purchases/transactions/${id}`,
  returnsPath: (id) => `/api/returns/purchases?purchaseId=${encodeURIComponent(id)}`,
  returnCreditLabel: "ပေးရန်လျှော့",
  sessionPath: (id) => `/api/purchases/transactions/${id}/session`,
  patchTxPath: (id) => `/api/purchases/transactions/${id}`,
  patchLinePath: (lineId) => `/api/purchases/lines/${lineId}`,
  deleteLinePath: (lineId) => `/api/purchases/lines/${lineId}?purgeIfEmpty=1`,
  deleteTxPath: (id) => `/api/purchases/transactions/${id}`,
  paymentPath: (id) => `/api/purchases/transactions/${id}/payments`,
  deletePaymentPath: (paymentId) => `/api/purchases/payments/${paymentId}`,
  templatePath: (id, entrySource) => {
    const q = templateQuery(id);
    if (entrySource === "COMPANY_INVOICE_T2" || entrySource === "COMPANY_INVOICE_T3") {
      return `/purchases/company-invoice-t3?${q}`;
    }
    return `/purchases/entry?${q}`;
  },
  deleteLineBody: (last) => (last ? purchaseDeleteLast : "လိုင်း ဖျက်မလား?"),
  deleteTxBody: (party, date) =>
    `${party} · ${date} အဝယ်ကို ဖျက်မလား? လိုင်း၊ ငွေပေးမှတ်တမ်း၊ စတော့ခ်နဲ့ ဂျာနယ်ပါ ပျက်ပါမယ်။`,
  sessionHelp: () => "တစ်ဘောက်ချာနံပါတ်တည်းမှာ ဆိုင်အမျိုးမျိုး ပါလို့ ဆိုင်တစ်ခုချင်းစီအလိုက် ခွဲသိမ်းထားသည်။",
  normalizeReturns: (raw) => returnsOf(raw, "apReduction"),
  normalize: (raw) => {
    const tx = raw as RawPurchase;
    return {
      id: tx.id,
      party: tx.supplier,
      date: tx.purchaseDate,
      sequence: tx.sequence,
      locationName: tx.location?.name ?? null,
      totalAmount: tx.totalAmount,
      settledAmount: tx.paidAmount,
      returnCredit: tx.returnCredit ?? "0",
      status: tx.apStatus,
      entrySource: tx.entrySource,
      entryLabel: purchaseEntryLabel(tx.entrySource),
      invoiceRef: tx.supplierInvoiceRef,
      subtotalDiscountPercent: tx.supplierSubtotalDiscountPercent ?? null,
      showGrossNote: tx.entrySource === "COMPANY_INVOICE_T3" && tx.lines.length > 0,
      buyer: tx.buyer,
      payments: paymentsOf(tx.payments),
      lines: linesOf(tx.lines),
    };
  },
  normalizeSession: (raw) => sessionView(raw, "purchase"),
  forgetLine: (result, lineId) => {
    const ids = result.lineIds ?? [lineId];
    forgetSavedImportLines(ids);
    forgetPurchaseDraft({
      lineIds: ids,
      transactionIds: result.transactionDeleted && result.transactionId ? [result.transactionId] : [],
    });
  },
  forgetTx: (id, lineIds) => {
    forgetSavedImportLines(lineIds);
    forgetPurchaseDraft({ lineIds, transactionIds: [id] });
  },
};

export const saleVoucherConfig: VoucherConfig = {
  kind: "sale",
  module: "sales",
  entrySwitch: "sale",
  print: true,
  listPath: "/sales/transactions",
  deletedPath: "/sales/transactions",
  settlePath: (partyId) => `/settle/receivable/${partyId}`,
  settleLabel: "ဒီဖောက်သည် ငွေရှင်း",
  detailPath: (id) => `/sales/transactions/${id}`,
  paymentTitle: "ငွေလက်ခံမှု",
  paymentKind: "receipt",
  paymentEmpty: "ငွေရမှတ်တမ်း မရှိသေးပါ။",
  payAction: "ငွေရမယ်",
  settledLabel: "ရပြီး",
  successNotice: "ငွေရမှတ်ပြီးပါပြီ။",
  discountCaption: "Customer နှုတ် %",
  itemMissing: "အမျိုးအမည်ဖျက်ထားသည်",
  unitMissing: "ယူနစ်ဖျက်ထားသည်",
  editWarning: `သိမ်းမယ် နှိပ်မှ လိုင်းပြင်ချက် မှတ်ပါတယ်။ ${saleDeleteLast}`,
  buyersPath: "/api/buyers",
  txPath: (id) => `/api/sales/transactions/${id}`,
  returnsPath: (id) => `/api/returns/sales?saleId=${encodeURIComponent(id)}`,
  returnCreditLabel: "ရရန်လျှော့",
  sessionPath: (id) => `/api/sales/transactions/${id}/session`,
  patchTxPath: (id) => `/api/sales/transactions/${id}`,
  patchLinePath: (lineId) => `/api/sales/lines/${lineId}`,
  deleteLinePath: (lineId) => `/api/sales/lines/${lineId}?purgeIfEmpty=1`,
  deleteTxPath: (id) => `/api/sales/transactions/${id}`,
  paymentPath: (id) => `/api/sales/transactions/${id}/payments`,
  deletePaymentPath: (paymentId) => `/api/sales/payments/${paymentId}`,
  templatePath: (id, entrySource) => {
    const q = templateQuery(id);
    if (entrySource === "CUSTOMER_INVOICE_T1") return `/sales/customer-invoice-t1?${q}`;
    if (entrySource === "CUSTOMER_INVOICE_T2") return `/sales/customer-invoice-t2?${q}`;
    return `/sales/entry?${q}`;
  },
  deleteLineBody: (last) => (last ? saleDeleteLast : "လိုင်း ဖျက်မလား?"),
  deleteTxBody: (party, date) =>
    `${party} · ${date} အရောင်းကို ဖျက်မလား? လိုင်း၊ ငွေရမှတ်တမ်း၊ စတော့ခ်နဲ့ ဂျာနယ်ပါ ပျက်ပါမယ်။`,
  sessionHelp: () => "တစ်ဘောက်ချာနံပါတ်တည်းမှာ ဝယ်သူအမျိုးမျိုး ပါလို့ ဝယ်သူအလိုက် ခွဲသိမ်းထားသည်။",
  normalizeReturns: (raw) => returnsOf(raw, "arReduction"),
  normalize: (raw) => {
    const tx = raw as RawSale;
    return {
      id: tx.id,
      party: tx.customer,
      date: tx.saleDate,
      sequence: tx.sequence,
      locationName: tx.location?.name ?? null,
      totalAmount: tx.totalAmount,
      settledAmount: tx.receivedAmount,
      returnCredit: tx.returnCredit ?? "0",
      status: tx.arStatus,
      entrySource: tx.entrySource,
      entryLabel: saleEntryLabel(tx.entrySource),
      invoiceRef: tx.customerInvoiceRef,
      subtotalDiscountPercent: tx.saleSubtotalDiscountPercent ?? null,
      showGrossNote: tx.entrySource === "CUSTOMER_INVOICE_T1" && tx.lines.length > 0,
      buyer: tx.buyer,
      payments: paymentsOf(tx.payments),
      lines: linesOf(tx.lines),
    };
  },
  normalizeSession: (raw) => sessionView(raw, "sale"),
  forgetLine: (result, lineId) => {
    const ids = result.lineIds ?? [lineId];
    forgetSavedImportLines(ids);
    forgetSaleDraft({
      lineIds: ids,
      transactionIds: result.transactionDeleted && result.transactionId ? [result.transactionId] : [],
    });
  },
  forgetTx: (id, lineIds) => {
    forgetSavedImportLines(lineIds);
    forgetSaleDraft({ lineIds, transactionIds: [id] });
  },
};
