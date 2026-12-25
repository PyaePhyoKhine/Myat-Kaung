export type Settlement = "FULL_CREDIT" | "CASH_DOWN" | "PARTIAL_PAY" | "CASH_DOWN_PCT";

const OPTIONS: Array<{ value: Settlement; label: string }> = [
  { value: "FULL_CREDIT", label: "အကြွေး" },
  { value: "CASH_DOWN", label: "ငွေချေ" },
  { value: "PARTIAL_PAY", label: "တစ်စိတ်တစ်ပိုင်း" },
  { value: "CASH_DOWN_PCT", label: "ရာခိုင်နှုန်း" },
];

export function SettlementFields({
  name,
  settlement,
  onSettlement,
  paymentDate,
  onPaymentDate,
  paymentAmount,
  onPaymentAmount,
  cashDownPercent,
  onCashDownPercent,
  preview,
}: {
  name: string;
  settlement: Settlement;
  onSettlement: (value: Settlement) => void;
  paymentDate: string;
  onPaymentDate: (value: string) => void;
  paymentAmount: string;
  onPaymentAmount: (value: string) => void;
  cashDownPercent: string;
  onCashDownPercent: (value: string) => void;
  preview?: string | null;
}) {
  return (
    <div className="voucher-sheet__pay">
      {OPTIONS.map((option) => (
        <label key={option.value}>
          <input type="radio" name={name} checked={settlement === option.value} onChange={() => onSettlement(option.value)} />
          {option.label}
        </label>
      ))}
      {settlement !== "FULL_CREDIT" ? (
        <label className="voucher-bar__field">
          <span>ပေးရက်</span>
          <input className="voucher-bar__date" type="date" value={paymentDate} onChange={(e) => onPaymentDate(e.target.value)} />
        </label>
      ) : null}
      {settlement === "PARTIAL_PAY" ? (
        <label className="voucher-bar__field">
          <span>တစ်စိတ်ပမာဏ</span>
          <input className="voucher-bar__inv" value={paymentAmount} onChange={(e) => onPaymentAmount(e.target.value)} />
        </label>
      ) : null}
      {settlement === "CASH_DOWN_PCT" ? (
        <label className="voucher-bar__field">
          <span>ရာခိုင်နှုန်း</span>
          <input className="voucher-bar__seq" value={cashDownPercent} onChange={(e) => onCashDownPercent(e.target.value)} />
        </label>
      ) : null}
      {settlement === "CASH_DOWN_PCT" && preview ? (
        <span className="muted">
          ကြိုတွက်ပေးငွေ ≈ <strong>{preview}</strong> ကျပ်
        </span>
      ) : null}
    </div>
  );
}
