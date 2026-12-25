const PAYABLE: Record<string, string> = {
  OPEN: "မပေးရသေး",
  PARTIAL: "တစ်စိတ်တစ်ပိုင်း",
  PAID: "ပေးပြီး",
};

const RECEIVABLE: Record<string, string> = {
  OPEN: "မရသေး",
  PARTIAL: "တစ်စိတ်တစ်ပိုင်း",
  PAID: "ရပြီး",
};

export function payableStatusLabel(status: string) {
  return PAYABLE[status] ?? status;
}

export function receivableStatusLabel(status: string) {
  return RECEIVABLE[status] ?? status;
}

function cents(value: string | number | null | undefined): number {
  const n = typeof value === "number" ? value : Number(String(value ?? "0").replace(/,/g, ""));
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/** Same outstanding formula as the API: total − returnCredit − settled. Result is currency units. */
export function outstandingAmount(
  totalAmount: string | number,
  returnCredit: string | number | null | undefined,
  settledAmount: string | number | null | undefined,
): number {
  return (cents(totalAmount) - cents(returnCredit) - cents(settledAmount)) / 100;
}
